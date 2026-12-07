# OneVet Network

CS 370 Software Engineering Project

OneVet Network helps veterans find published assistance programs and track their next steps.

## Current features

- Search and compare published programs by category, location, provider type, and delivery method. View listed coverage, eligibility sources, and official contact or application links.
- Create a verified account, manage a private profile, complete a multi-need assessment, and generate recommendations with reasons and history.
- Save programs, track progress, download or print results, and request an email copy when delivery is configured.
- Share and revoke results. Case managers can receive separate permission to track referral progress. Caregivers can practice the assessment and assist the veteran.
- Administer the catalog and user roles, resolve listing reports, and manage basic program listings from an assigned provider account.
- Use the larger-text control, report inaccurate listings, or confirm deletion of stored private OneVet data.

## Architecture and data

React and Vite render the interface. FastAPI serves `/api` and checks Supabase Auth bearer tokens before private operations. PostgreSQL uses ownership, verified sessions, row-level security, and scoped functions for account roles and sharing. Vercel's existing Services configuration routes frontend and backend requests on one origin.

Supabase Auth provisions an account row in `user_profiles` after email confirmation. A profile can own an assessment draft, submitted `needs_assessments`, saved programs, and support-plan referrals. Category selections are stored in `assessment_needs`. A submitted assessment links to recommendations and revocable recipient shares. Organizations own programs. Programs link to service categories, service areas, eligibility sources, and reports.

## How recommendations work

Published programs must match at least one selected category and satisfy the assessment's strict preferences. The engine assigns up to 70 points for the proportion of selected categories matched and up to 30 for documented geographic compatibility. It labels missing coverage, breaks ties by program name and ID, and groups results by need. Eligibility descriptions are displayed as guidance. The score measures relevance.

The directory reads the existing Supabase catalog of public listings from agencies and veterans' service organizations. Individual records link to the listing source or provider where available. The bundled seed contains a small set of real published listings for an empty local database. [Seed data sources](docs/sources.md)

## Limits

Providers determine eligibility and take applications on their own sites. OneVet records internal progress and sends no external applications. Listing coverage, contacts, and rules can change. Live Auth, recommendation generation, and email require the project configuration in the release guide. The privacy reset clears stored OneVet data while retaining the sign-in account.

## Running the Project

### Backend

From the main project folder:

```powershell
py -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
if (!(Test-Path backend\.env)) { Copy-Item backend\.env.example backend\.env }
```

Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `backend/.env` using your Supabase project URL and publishable key. `CORS_ALLOWED_ORIGINS` is optional for an API served from a separate origin. Use a comma-separated list of exact HTTPS frontend origins. Localhost Vite origins are already allowed.

Then start the server:

```powershell
.\backend\.venv\Scripts\python.exe -m uvicorn main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

### Frontend

Open another terminal:

```powershell
Set-Location frontend
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `frontend/.env` to the same project URL and public key. The example `VITE_API_BASE_URL` points to your local FastAPI server. Leave it unset when both services share a Vercel deployment.

```powershell
npm.cmd run dev -- --host localhost --port 5173 --strictPort
```

Open `http://localhost:5173`.

## Database

Review the ordered migrations, environment setup, and preview gates in the [release guide](docs/release.md). Use `supabase/seed.sql` only for an empty local development database.

## Verification

From the repository root, run the API tests, frontend lint and frontend build.

```powershell
.\backend\.venv\Scripts\python.exe -m unittest backend.test_api backend.test_phase2 backend.test_recommendations backend.test_veteran_actions backend.test_administration -v
npm.cmd run test:roles
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
```

See the [SRS and Lab 7 verification checklist](docs/verification.md) and the [five-minute demo and local fallback](docs/demo.md).

## Team

CS 370 - Team 11

Anthony Brunelle, Stan Stojanovich, Thiago Silva, Tristan Fababier
