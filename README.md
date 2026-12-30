# CampusConnect

CampusConnect is a React event dashboard backed by the Flask API and the existing Supabase `events`, `registrations`, and `users` tables. The frontend uses fields present in the database: event title, organizer, capacity, status, registrations, and student email/role.

## Frontend

From the repository root:

```powershell
cd frontend
npm ci
Copy-Item .env.example .env
npm run dev
```

Run the frontend workflow tests with `npm test` and create a production bundle with `npm run build`.

The frontend defaults to the deployed API at `https://campusconnect-dkgg.onrender.com`. Set `VITE_API_BASE_URL` in `frontend/.env` to use another API. It refreshes data every 15 seconds and immediately after actions. No authentication is added; the role switcher selects an existing `attendee` or `organizer` user row.

## Deploy the frontend to Vercel

Import this GitHub repository into Vercel and use these project settings:

- **Root Directory:** `frontend`
- **Framework Preset:** Vite
- **Install Command:** `npm ci`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Environment Variable:** `VITE_API_BASE_URL=https://campusconnect-dkgg.onrender.com` (set for Production and Preview)

The `frontend/vercel.json` rewrite keeps direct page loads on the React app. The API URL is public frontend configuration; do not put Supabase keys or other secrets in a `VITE_` variable. Flask already returns CORS headers for the frontend's JSON requests.

## Backend local setup

Use Python 3.12 or newer. From the repository root:

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `backend/.env`, then start the development server:

```powershell
python app.py
```

The API listens at `http://127.0.0.1:5000`. The frontend needs this updated API version for user switching, event management, applicant details, and deregistration.

## Supabase concurrency migration

The API serializes concurrent actions in a single process as a compatibility path. For database-level locking across multiple workers or Render instances, apply `backend/migrations/202612300001_campusconnect_atomic_actions.sql` in the Supabase SQL Editor. It creates transaction-backed functions over the existing tables and does not add or rename table columns. The API uses these functions automatically when installed.

## Deploy to Render

The existing `render.yaml` configures the Python API service. Push the updated backend and deploy it before using the new frontend features. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Render's environment settings. To host the frontend as a Render Static Site, use `frontend` as the root directory, `npm ci && npm run build` as the build command, and `dist` as the publish directory. Set `VITE_API_BASE_URL` to the deployed Flask API URL.

Do not commit `.env` files or service role keys. Configure secrets in Render's environment settings. The API accepts caller-supplied user IDs and does not authenticate callers, as requested.

## API routes

- `GET /` — service information and route list
- `GET /api/users` — list available student and organizer profiles
- `GET /api/events` — list events and live registration counts
- `GET /api/events/<event_id>` — get one event
- `POST /api/events` — create an event
- `PATCH /api/events/<event_id>` — edit or close/reopen an event
- `DELETE /api/events/<event_id>?organizer_id=<uuid>` — delete an event and its registrations
- `POST /api/registrations` — register a user for an event (`user_id`, `event_id` JSON fields)
- `DELETE /api/registrations/<registration_id>?user_id=<uuid>` — cancel a specific registration
- `GET /api/me/registrations?user_id=<uuid>` — list a user's registrations
- `GET /api/events/<event_id>/registrations?organizer_id=<uuid>` — list registered students
