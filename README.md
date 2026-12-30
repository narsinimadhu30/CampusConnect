# CampusConnect API

Flask API for CampusConnect events and registrations. Event and registration data is stored in Supabase.

## Local setup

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

The API listens at `http://127.0.0.1:5000`. The root endpoint lists available routes.

## Deploy to Render

Push this repository to GitHub and create a new Render Blueprint from the repository. Render reads `render.yaml`, installs `backend/requirements.txt`, and starts the app with Gunicorn. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` when Render prompts for the Blueprint's unsynced environment values. The `/` route is the health check.

Do not commit `.env` files or service role keys. Configure secrets in Render's environment settings. The API currently expects callers to provide a `user_id`; it does not authenticate callers itself.

## API routes

- `GET /` — service information and route list
- `GET /api/events` — list events
- `GET /api/events/<event_id>` — get one event
- `POST /api/registrations` — register a user for an event (`user_id`, `event_id` JSON fields)
- `GET /api/me/registrations?user_id=<uuid>` — list a user's registrations
- `GET /api/events/<event_id>/registrations?organizer_id=<uuid>` — list event registrations
