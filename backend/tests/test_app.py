import threading
import unittest
from concurrent.futures import ThreadPoolExecutor

from postgrest import APIError

import app as api_module


class Result:
    def __init__(self, data=None, count=None):
        self.data = data or []
        self.count = count


class MemoryQuery:
    def __init__(self, database, table):
        self.database = database
        self.table_name = table
        self.operation = "select"
        self.fields = "*"
        self.payload = None
        self.filters = []
        self.returning = False
        self.limit_value = None
        self.order_by = None
        self.descending = False
        self.exact_count = False

    def select(self, fields="*", count=None):
        self.fields = fields
        self.returning = True
        self.exact_count = count == "exact"
        return self

    def insert(self, payload):
        self.operation = "insert"
        self.payload = payload
        return self

    def update(self, payload):
        self.operation = "update"
        self.payload = payload
        return self

    def delete(self):
        self.operation = "delete"
        return self

    def eq(self, field, value):
        self.filters.append((field, value))
        return self

    def limit(self, value):
        self.limit_value = value
        return self

    def order(self, field, desc=False):
        self.order_by = field
        self.descending = desc
        return self

    def _matches(self, row):
        return all(row.get(field) == value for field, value in self.filters)

    def execute(self):
        with self.database.lock:
            rows = self.database.tables[self.table_name]
            matches = [row for row in rows if self._matches(row)]

            if self.operation == "insert":
                payloads = self.payload if isinstance(self.payload, list) else [self.payload]
                inserted = []
                for raw in payloads:
                    row = dict(raw)
                    row.setdefault("id", self.database.next_id())
                    row.setdefault("created_at", "2026-12-30T00:00:00Z")
                    rows.append(row)
                    inserted.append(dict(row))
                return Result(inserted)

            if self.operation == "update":
                for row in matches:
                    row.update(self.payload)
                return Result([dict(row) for row in matches])

            if self.operation == "delete":
                deleted = [dict(row) for row in matches]
                for row in matches:
                    rows.remove(row)
                return Result(deleted if self.returning else [])

            count = len(matches) if self.exact_count else None
            output = [dict(row) for row in matches]
            if "registrations(count)" in self.fields:
                for row in output:
                    related = [reg for reg in self.database.tables["registrations"] if reg["event_id"] == row["id"]]
                    row["registrations"] = [{"count": len(related)}]
            if "users(" in self.fields:
                for row in output:
                    row["users"] = next((dict(user) for user in self.database.tables["users"] if user["id"] == row["user_id"]), None)
            if "events(" in self.fields:
                for row in output:
                    row["events"] = next((dict(event) for event in self.database.tables["events"] if event["id"] == row["event_id"]), None)
            if self.order_by:
                output.sort(key=lambda row: row.get(self.order_by) or "", reverse=self.descending)
            if self.limit_value is not None:
                output = output[:self.limit_value]
            return Result(output, count)


class MemorySupabase:
    def __init__(self):
        self.lock = threading.RLock()
        self.id_counter = 0
        self.tables = {
            "users": [
                {"id": f"student-{index}", "email": f"student{index}@campus.test", "role": "attendee"}
                for index in range(1, 12)
            ] + [
                {"id": "organizer-1", "email": "organizer@campus.test", "role": "organizer"},
                {"id": "organizer-2", "email": "other@campus.test", "role": "organizer"},
            ],
            "events": [
                {"id": "event-open", "title": "Open workshop", "capacity": 2, "status": "open", "organizer_id": "organizer-1"},
                {"id": "event-closed", "title": "Closed workshop", "capacity": 10, "status": "closed", "organizer_id": "organizer-1"},
                {"id": "event-other", "title": "Other workshop", "capacity": 10, "status": "open", "organizer_id": "organizer-2"},
            ],
            "registrations": [
                {"id": "registration-1", "event_id": "event-open", "user_id": "student-1", "created_at": "2026-12-30T00:00:00Z"},
            ],
        }

    def next_id(self):
        self.id_counter += 1
        return f"new-id-{self.id_counter}"

    def table(self, table_name):
        return MemoryQuery(self, table_name)

    def rpc(self, _name, _params):
        raise APIError({"code": "PGRST202", "message": "Could not find the function"})


class CampusConnectApiTests(unittest.TestCase):
    def setUp(self):
        self.db = MemorySupabase()
        self.original_supabase = api_module.supabase
        api_module.supabase = self.db
        api_module.app.config.update(TESTING=True)
        self.client = api_module.app.test_client()

    def tearDown(self):
        api_module.supabase = self.original_supabase

    def test_cors_preflight_allows_frontend_json_requests(self):
        response = self.client.options(
            "/api/registrations",
            headers={
                "Origin": "https://campusconnect.vercel.app",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("Access-Control-Allow-Origin"), "*")
        self.assertIn("POST", response.headers.get("Access-Control-Allow-Methods", ""))
        self.assertIn("Content-Type", response.headers.get("Access-Control-Allow-Headers", ""))

    def test_live_user_profiles_and_event_counts(self):
        users = self.client.get("/api/users?role=attendee")
        self.assertEqual(users.status_code, 200)
        self.assertEqual(len(users.get_json()), 11)
        self.assertEqual(users.get_json()[0]["role"], "attendee")

        events = self.client.get("/api/events")
        open_event = next(row for row in events.get_json() if row["id"] == "event-open")
        self.assertEqual(open_event["registration_count"], 1)

    def test_registration_duplicate_full_closed_and_deregistration(self):
        first = self.client.post("/api/registrations", json={"event_id": "event-open", "user_id": "student-2"})
        self.assertEqual(first.status_code, 201)
        self.assertEqual(self.client.post("/api/registrations", json={"event_id": "event-open", "user_id": "student-2"}).status_code, 409)
        self.assertEqual(self.client.post("/api/registrations", json={"event_id": "event-open", "user_id": "student-3"}).status_code, 409)
        self.assertEqual(self.client.post("/api/registrations", json={"event_id": "event-closed", "user_id": "student-3"}).status_code, 409)

        wrong_profile = self.client.delete("/api/registrations/registration-1?user_id=student-2")
        self.assertEqual(wrong_profile.status_code, 403)
        cancelled = self.client.delete("/api/registrations/registration-1?user_id=student-1")
        self.assertEqual(cancelled.status_code, 200)
        retry_cancelled = self.client.delete("/api/registrations/registration-1?user_id=student-1")
        self.assertEqual(retry_cancelled.status_code, 200)
        self.assertTrue(retry_cancelled.get_json()["already_absent"])
        reopened_seat = self.client.post("/api/registrations", json={"event_id": "event-open", "user_id": "student-3"})
        self.assertEqual(reopened_seat.status_code, 201)

        legacy_cancel = self.client.delete("/api/registrations/event-open?user_id=student-3")
        self.assertEqual(legacy_cancel.status_code, 200)
        self.assertNotIn("student-3", [row["user_id"] for row in self.db.tables["registrations"]])

    def test_student_registration_list_includes_current_event(self):
        response = self.client.get("/api/me/registrations?user_id=student-1")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.get_json()), 1)
        self.assertEqual(response.get_json()[0]["events"]["title"], "Open workshop")

    def test_organizer_event_crud_and_capacity_protection(self):
        created = self.client.post("/api/events", json={
            "organizer_id": "organizer-1", "title": "New event", "capacity": 4,
        })
        self.assertEqual(created.status_code, 201)
        event_id = created.get_json()["id"]

        updated = self.client.patch(f"/api/events/{event_id}", json={
            "organizer_id": "organizer-1", "title": "Updated event", "capacity": 3, "status": "closed",
        })
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.get_json()["status"], "closed")

        denied = self.client.patch(f"/api/events/{event_id}", json={
            "organizer_id": "organizer-2", "title": "Changed by other organizer", "capacity": 3, "status": "open",
        })
        self.assertEqual(denied.status_code, 403)

        deleted = self.client.delete(f"/api/events/{event_id}?organizer_id=organizer-1")
        self.assertEqual(deleted.status_code, 200)
        self.assertTrue(deleted.get_json()["deleted"])

    def test_applicant_details_require_selected_organizer(self):
        self.db.tables["registrations"].append({
            "id": "registration-2", "event_id": "event-open", "user_id": "student-2", "created_at": "2026-12-30T00:00:00Z",
        })
        response = self.client.get("/api/events/event-open/registrations?organizer_id=organizer-1")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()[0]["users"]["email"], "student1@campus.test")
        denied = self.client.get("/api/events/event-open/registrations?organizer_id=organizer-2")
        self.assertEqual(denied.status_code, 403)

    def test_simultaneous_registration_requests_cannot_overbook(self):
        event_id = "event-closed"
        self.db.tables["events"][1]["status"] = "open"
        self.db.tables["events"][1]["capacity"] = 1

        def register(index):
            client = api_module.app.test_client()
            return client.post("/api/registrations", json={"event_id": event_id, "user_id": f"student-{index}"}).status_code

        with ThreadPoolExecutor(max_workers=8) as executor:
            results = list(executor.map(register, range(2, 10)))
        self.assertEqual(results.count(201), 1)
        self.assertEqual(results.count(409), 7)
        matching = [row for row in self.db.tables["registrations"] if row["event_id"] == event_id]
        self.assertEqual(len(matching), 1)


if __name__ == "__main__":
    unittest.main()
