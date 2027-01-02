"""CampusConnect events API backed by the existing Supabase tables."""

import os
from threading import RLock
from typing import Any

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from postgrest import APIError
from supabase import Client, create_client

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))

app = Flask(__name__)

supabase_url = os.environ.get("SUPABASE_URL")
# This is a server-side Flask client. Prefer the Supabase secret key so
# backend-owned operations (including deregistration) are not silently
# restricted by the public/anon role's table-level RLS policies.
# Never expose SUPABASE_SECRET_KEY to the browser or put it in a VITE_ variable.
supabase_key = (
    os.environ.get("SUPABASE_SECRET_KEY")
    or os.environ.get("SUPABASE_PUBLISHABLE_KEY")
)
if not supabase_url or not supabase_key:
    raise RuntimeError(
        "SUPABASE_URL and either SUPABASE_SECRET_KEY or "
        "SUPABASE_PUBLISHABLE_KEY must be set"
    )
if not os.environ.get("SUPABASE_SECRET_KEY"):
    app.logger.warning(
        "SUPABASE_SECRET_KEY is not set; using the publishable key. "
        "Database writes may be blocked by Row Level Security policies."
    )

supabase: Client = create_client(supabase_url, supabase_key)

# The SQL migration uses PostgreSQL row locks and is the cross-process guarantee.
# This lock keeps the compatibility path safe for concurrent requests handled by
# the single-process Render command until that migration has been applied.
_event_lock = RLock()
_RPC_NOT_INSTALLED = object()


@app.after_request
def add_cors_headers(response):
    """Allow browser clients from any origin to call this unauthenticated API."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return response


def api_error(message: str, status: int):
    return jsonify({"error": message}), status


def database_error(error: APIError):
    """Translate expected database conflicts and hide all other internals."""
    code = getattr(error, "code", None)
    message = str(getattr(error, "message", error)).lower()

    if code == "23505" or "already_registered" in message:
        return api_error("User is already registered for this event", 409)
    if "event_full" in message:
        return api_error("Event is at capacity", 409)
    if "event_closed" in message:
        return api_error("Registration is closed for this event", 409)
    if "capacity_below_registrations" in message:
        return api_error("Capacity cannot be lower than the current registration count", 409)
    if "event_not_found" in message:
        return api_error("Event not found", 404)
    if "not_event_organizer" in message:
        return api_error("This event is not managed by the selected organizer", 403)
    if "registration_not_found" in message:
        return api_error("Registration not found", 404)
    return api_error("Database request failed", 500)


def call_atomic_rpc(name: str, params: dict[str, Any]):
    """Use the transaction-backed SQL function when its migration is installed."""
    try:
        return supabase.rpc(name, params).execute().data
    except APIError as error:
        code = getattr(error, "code", None)
        message = str(getattr(error, "message", error)).lower()
        if code == "PGRST202" or "could not find the function" in message:
            return _RPC_NOT_INSTALLED
        raise


@app.get("/")
def index():
    return jsonify({
        "service": "CampusConnect API",
        "endpoints": [
            "GET /api/users?role=student|organizer",
            "GET /api/events",
            "GET /api/events/<id>",
            "POST /api/events",
            "PATCH /api/events/<id>",
            "DELETE /api/events/<id>?organizer_id=<uuid>",
            "POST /api/registrations",
            "DELETE /api/registrations/<registration_id>?user_id=<uuid>",
            "GET /api/me/registrations?user_id=<uuid>",
            "GET /api/events/<id>/registrations?organizer_id=<uuid>",
        ],
    })


@app.get("/api/users")
def list_users():
    role = request.args.get("role")
    try:
        query = supabase.table("users").select("id, email, role").order("email")
        if role:
            query = query.eq("role", role)
        result = query.limit(500).execute()
        return jsonify(result.data)
    except APIError as error:
        return database_error(error)


@app.get("/api/events")
def list_events():
    try:
        result = (
            supabase.table("events")
            .select("id, title, capacity, status, organizer_id, registrations(count)")
            .order("title")
            .execute()
        )
        events = []
        for event in result.data:
            event = dict(event)
            counts = event.pop("registrations", []) or []
            event["registration_count"] = int(counts[0].get("count", 0)) if counts else 0
            events.append(event)
        return jsonify(events)
    except APIError as error:
        return database_error(error)


@app.get("/api/events/<event_id>")
def get_event(event_id: str):
    try:
        result = (
            supabase.table("events")
            .select("id, title, capacity, status, organizer_id")
            .eq("id", event_id)
            .limit(1)
            .execute()
        )
        if not result.data:
            return api_error("Event not found", 404)
        event = dict(result.data[0])
        event["registration_count"] = (
            supabase.table("registrations")
            .select("id", count="exact")
            .eq("event_id", event_id)
            .execute()
            .count or 0
        )
        return jsonify(event)
    except APIError as error:
        return database_error(error)


def read_event(event_id: str):
    result = (
        supabase.table("events")
        .select("id, title, capacity, status, organizer_id")
        .eq("id", event_id)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


def registration_count(event_id: str) -> int:
    result = (
        supabase.table("registrations")
        .select("id", count="exact")
        .eq("event_id", event_id)
        .execute()
    )
    return result.count or 0


def validate_event_body(body: Any, *, creating: bool):
    if not isinstance(body, dict):
        return None, api_error("Request body must be a JSON object", 400)

    organizer_id = body.get("organizer_id")
    title = body.get("title")
    capacity = body.get("capacity")
    status = body.get("status", "open" if creating else None)
    if not organizer_id:
        return None, api_error("organizer_id is required", 400)
    if not isinstance(title, str) or not title.strip():
        return None, api_error("title is required", 400)
    if isinstance(capacity, bool) or not isinstance(capacity, int) or capacity < 1:
        return None, api_error("capacity must be a positive integer", 400)
    if status not in {"open", "closed"}:
        return None, api_error("status must be open or closed", 400)
    return {
        "organizer_id": organizer_id,
        "title": title.strip(),
        "capacity": capacity,
        "status": status,
    }, None


@app.post("/api/events")
def create_event():
    values, error_response = validate_event_body(request.get_json(silent=True), creating=True)
    if error_response:
        return error_response

    try:
        saved = call_atomic_rpc("campusconnect_save_event", {
            "p_event_id": None,
            "p_organizer_id": values["organizer_id"],
            "p_title": values["title"],
            "p_capacity": values["capacity"],
            "p_status": values["status"],
        })
        if saved is not _RPC_NOT_INSTALLED:
            return jsonify(saved), 201

        with _event_lock:
            result = supabase.table("events").insert({
                "organizer_id": values["organizer_id"],
                "title": values["title"],
                "capacity": values["capacity"],
                "status": values["status"],
            }).execute()
        return jsonify(result.data[0] if result.data else {}), 201
    except APIError as error:
        return database_error(error)


@app.patch("/api/events/<event_id>")
def update_event(event_id: str):
    values, error_response = validate_event_body(request.get_json(silent=True), creating=False)
    if error_response:
        return error_response

    try:
        saved = call_atomic_rpc("campusconnect_save_event", {
            "p_event_id": event_id,
            "p_organizer_id": values["organizer_id"],
            "p_title": values["title"],
            "p_capacity": values["capacity"],
            "p_status": values["status"],
        })
        if saved is not _RPC_NOT_INSTALLED:
            return jsonify(saved)

        with _event_lock:
            event = read_event(event_id)
            if not event:
                return api_error("Event not found", 404)
            if event.get("organizer_id") != values["organizer_id"]:
                return api_error("This event is not managed by the selected organizer", 403)
            if values["capacity"] < registration_count(event_id):
                return api_error("Capacity cannot be lower than the current registration count", 409)
            result = (
                supabase.table("events")
                .update({
                    "title": values["title"],
                    "capacity": values["capacity"],
                    "status": values["status"],
                })
                .eq("id", event_id)
                .eq("organizer_id", values["organizer_id"])
                .execute()
            )
        if not result.data:
            return api_error("Event not found", 404)
        return jsonify(result.data[0])
    except APIError as error:
        return database_error(error)


@app.delete("/api/events/<event_id>")
def delete_event(event_id: str):
    organizer_id = request.args.get("organizer_id")
    if not organizer_id:
        return api_error("organizer_id query parameter is required", 400)

    try:
        deleted = call_atomic_rpc("campusconnect_delete_event", {
            "p_event_id": event_id,
            "p_organizer_id": organizer_id,
        })
        if deleted is not _RPC_NOT_INSTALLED:
            return jsonify({"deleted": True})

        with _event_lock:
            event = read_event(event_id)
            if not event:
                return api_error("Event not found", 404)
            if event.get("organizer_id") != organizer_id:
                return api_error("This event is not managed by the selected organizer", 403)
            supabase.table("registrations").delete().eq("event_id", event_id).execute()
            supabase.table("events").delete().eq("id", event_id).eq("organizer_id", organizer_id).execute()
        return jsonify({"deleted": True})
    except APIError as error:
        return database_error(error)


@app.post("/api/registrations")
def create_registration():
    body: Any = request.get_json(silent=True)
    if not isinstance(body, dict):
        return api_error("Request body must be a JSON object", 400)

    user_id = body.get("user_id")
    event_id = body.get("event_id")
    if not user_id or not event_id:
        return api_error("user_id and event_id are required", 400)

    try:
        created = call_atomic_rpc("campusconnect_register", {
            "p_event_id": event_id,
            "p_user_id": user_id,
        })
        if created is not _RPC_NOT_INSTALLED:
            return jsonify(created), 201

        # Compatibility path; the included migration upgrades this to a database
        # row lock so it also serializes across workers and Render instances.
        with _event_lock:
            event = read_event(event_id)
            if not event:
                return api_error("Event not found", 404)
            if (event.get("status") or "open").lower() != "open":
                return api_error("Registration is closed for this event", 409)

            existing = (
                supabase.table("registrations")
                .select("id")
                .eq("user_id", user_id)
                .eq("event_id", event_id)
                .limit(1)
                .execute()
            )
            if existing.data:
                return api_error("User is already registered for this event", 409)

            capacity = event.get("capacity")
            if capacity is not None and registration_count(event_id) >= int(capacity):
                return api_error("Event is at capacity", 409)
            result = supabase.table("registrations").insert({
                "user_id": user_id,
                "event_id": event_id,
            }).execute()
        registration = result.data[0] if result.data else {"user_id": user_id, "event_id": event_id}
        return jsonify(registration), 201
    except APIError as error:
        return database_error(error)


@app.delete("/api/registrations/<registration_id>")
def delete_registration(registration_id: str):
    user_id = request.args.get("user_id")
    if not user_id:
        return api_error("user_id query parameter is required", 400)

    try:
        existing = (
            supabase.table("registrations")
            .select("id, event_id, user_id")
            .eq("id", registration_id)
            .limit(1)
            .execute()
        )
        if not existing.data:
            # DELETE is idempotent. A previous request may have removed the row
            # but lost its response, leaving a stale Registered button on screen.
            return jsonify({"deleted": True, "already_absent": True})
        registration = existing.data[0]
        if registration.get("user_id") != user_id:
            return api_error("This registration belongs to a different student profile", 403)
        event_id = registration["event_id"]

        try:
            deleted = call_atomic_rpc("campusconnect_deregister", {
                "p_event_id": event_id,
                "p_user_id": user_id,
            })
        except APIError as rpc_error:
            # Some deployed versions of the SQL function can report a stale
            # event/user lookup even though the exact registration row was
            # found above. Retry against the canonical registration primary key
            # rather than asking the user to register again.
            # PostgREST versions expose the PL/pgSQL message through different
            # APIError fields (message, details, or the serialized error).
            # Inspect all of them so a stale RPC lookup cannot prevent removal
            # of the exact registration row already verified above.
            rpc_error_text = " ".join(
                str(value)
                for value in (
                    getattr(rpc_error, "message", None),
                    getattr(rpc_error, "details", None),
                    getattr(rpc_error, "hint", None),
                    rpc_error,
                )
                if value is not None
            ).lower()
            if "registration_not_found" not in rpc_error_text:
                raise
            with _event_lock:
                retry = (
                    supabase.table("registrations")
                    .delete()
                    .eq("id", registration_id)
                    .eq("user_id", user_id)
                    .select("id")
                    .execute()
                )
            if retry.data:
                return jsonify({"deleted": True, "used_registration_id_fallback": True})
            still_present = (
                supabase.table("registrations")
                .select("id")
                .eq("id", registration_id)
                .eq("user_id", user_id)
                .limit(1)
                .execute()
            )
            if still_present.data:
                return api_error("Registration cancellation did not remove the registration", 500)
            return jsonify({"deleted": True, "already_absent": True})

        if deleted is not _RPC_NOT_INSTALLED:
            remaining = (
                supabase.table("registrations")
                .select("id")
                .eq("id", registration_id)
                .eq("user_id", user_id)
                .limit(1)
                .execute()
            )
            if remaining.data:
                with _event_lock:
                    retry = (
                        supabase.table("registrations")
                        .delete()
                        .eq("id", registration_id)
                        .eq("user_id", user_id)
                        .select("id")
                        .execute()
                    )
                if not retry.data:
                    still_present = (
                        supabase.table("registrations")
                        .select("id")
                        .eq("id", registration_id)
                        .eq("user_id", user_id)
                        .limit(1)
                        .execute()
                    )
                    if still_present.data:
                        return api_error("Registration cancellation did not remove the registration", 500)
            return jsonify({"deleted": True})

        with _event_lock:
            event = read_event(event_id)
            if not event:
                return api_error("Event not found", 404)
            result = (
                supabase.table("registrations")
                .delete()
                .eq("id", registration_id)
                .eq("user_id", user_id)
                .select("id")
                .execute()
            )
        if not result.data:
            return api_error("Registration not found", 404)
        return jsonify({"deleted": True})
    except APIError as error:
        return database_error(error)


@app.get("/api/me/registrations")
def my_registrations():
    user_id = request.args.get("user_id")
    if not user_id:
        return api_error("user_id query parameter is required", 400)

    try:
        result = (
            supabase.table("registrations")
            .select("*, events(id, title, capacity, status, organizer_id)")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .execute()
        )
        return jsonify(result.data)
    except APIError as error:
        return database_error(error)


@app.get("/api/events/<event_id>/registrations")
def event_registrations(event_id: str):
    organizer_id = request.args.get("organizer_id")
    if not organizer_id:
        return api_error("organizer_id query parameter is required", 400)

    try:
        event = read_event(event_id)
        if not event:
            return api_error("Event not found", 404)
        if event.get("organizer_id") != organizer_id:
            return api_error("This event is not managed by the selected organizer", 403)

        result = (
            supabase.table("registrations")
            .select("id, event_id, user_id, created_at, users(id, email, role)")
            .eq("event_id", event_id)
            .order("created_at", desc=True)
            .execute()
        )
        return jsonify(result.data)
    except APIError as error:
        return database_error(error)


if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG", "false").lower() == "true")
