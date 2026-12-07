# Vercel Services configuration

Use the existing [onevet-network-csusm project](https://vercel.com/thiagolin3-1231/onevet-network-csusm), connected to `OneVetNetwork/onevet-network`. Do not create a new project, reconnect the repository, move the domains, or reinstall the Supabase integration.

This configuration follows the current [`services` model](https://vercel.com/docs/services). Use the [release guide](release.md) for the environment and approval checklist.

## Configuration files

- The repository-root `vercel.json` declares a Vite frontend rooted at `frontend/` and a FastAPI backend rooted at `backend/`, with ASGI entrypoint `main:app`.
- Frontend dependencies install with `npm ci`; `npm run build` creates `dist` inside the frontend service.
- The Python service uses its existing `requirements.txt`. It does not run a persistent Uvicorn server or need Docker.
- `.vercelignore` excludes local environment files (including examples), virtual environments, dependencies, build artifacts, logs, and local tool state from CLI uploads. It does not remove files already tracked in Git.

## Routing

| Request | Destination |
| --- | --- |
| `/api/health`, `/api/programs`, and other implemented `/api/*` routes | FastAPI, with the original `/api/` prefix |
| `/api/anything-else` | FastAPI's 404, not the React HTML page |
| `/docs`, `/openapi.json` | FastAPI documentation and schema |
| Directory, portal, account and administration pages | Frontend service, with `index.html` for deep links |
| Existing `/assets/*` files | Frontend static build assets |

The API rules precede the frontend catch-all. The SPA fallback belongs inside the frontend service so it cannot swallow API requests. See [Services routing](https://vercel.com/docs/services/routing) and the [service configuration reference](https://vercel.com/docs/services/config-reference).

React defaults to same-origin `/api/*` requests in production and `http://127.0.0.1:8000` in Vite development. Separate-origin deployments can set `CORS_ALLOWED_ORIGINS` on the backend to the exact HTTPS frontend origins.

## Manual dashboard setup before a future deployment

No dashboard settings are changed by editing these files. In the **existing** project's Settings > Build and Deployment:

1. Set **Root Directory** to the repository root (clear `frontend` if it is set). Both service folders and the root `vercel.json` must be visible. `rootDirectory` is a dashboard setting, not a `vercel.json` property.
2. Clear the old project-wide Vite preset: select **Other** / automatic detection at the project level. The `services` declaration selects Services mode; each service explicitly declares its own Vite or FastAPI framework. Do not add a top-level `framework` to `vercel.json` or use the older Experimental Services setup.
3. Disable old project-wide Build Command, Install Command, Output Directory, and Development Command overrides if present. Build settings belong to the services. The frontend settings are declared in `vercel.json`; let FastAPI use its framework defaults.
4. Leave the Git connection, production branch, domains, integration, and deployment protection as they are. No DNS changes are needed.

The connected project reports framework `services`. Verify Root Directory and any build overrides in the dashboard before approval.

In Settings > Environment Variables:

- Keep the integration-provided **`SUPABASE_URL`** and **`SUPABASE_PUBLISHABLE_KEY`** available to the backend for the environments you intend to use. Their names are already configured for Development, Preview, and Production; no key values need to be copied into code or into `vercel.json`.
- The backend uses the public key for Supabase requests and forwards the verified user's access token for private profile requests. Supabase applies its RLS policies to both types of requests.
- Leave **`VITE_API_BASE_URL` unset** in Preview and Production so each deployment calls its own backend at the same origin. In particular, do not set it to localhost or append `/api` (the application already includes that prefix).
- Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the frontend build so it can use Supabase Auth. These values are public. Keep database passwords, secret keys, and service-role keys out of `VITE_*` variables. Follow the [release guide](release.md) for migration order and Auth setup.
- Add `SUPABASE_RECOMMENDATION_WRITE_KEY` as a backend secret in the approved environments before enabling recommendation generation. The data API uses this key for the recommendation replacement operation. The [Phase 3 guide](phase3.md) documents migration order and verification.
- For recommendation email, set `ONEVET_RESEND_API_KEY` as a backend secret and `ONEVET_EMAIL_FROM` as the verified sender. The [Phase 4 guide](phase4.md) documents delivery behavior.

These are setup instructions only. Do not choose Deploy, Redeploy, or Promote until deployment is authorized. Pushing to the connected repository can automatically trigger a Vercel build; no push is needed to review this configuration.

## Local development and checks

Keep using the existing two-terminal setup from the repository root:

```powershell
# Terminal 1 (after the backend environment/dependencies have been configured)
.\backend\.venv\Scripts\python.exe -m uvicorn main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

```powershell
# Terminal 2
Set-Location frontend
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Existing local `frontend/.env` may keep `VITE_API_BASE_URL=http://127.0.0.1:8000`. Do not upload it. This Services configuration does not change the standard Vite development workflow.

Build and API checks, without deploying:

```powershell
# From repository root
.\backend\.venv\Scripts\python.exe -m unittest backend.test_api -v
Set-Location frontend
npm run build
```

After a future authorized deployment, verify `/api/health`, `/api/organizations`, `/docs`, direct navigation and refresh on `/programs` and `/organizations/{existing-id}`, and `/api/not-a-route` returning JSON 404. Confirm requests stay on the deployment origin. These hosted checks require deployment and are intentionally deferred.

See the [verification checklist](verification.md) for the scope of the final local and hosted checks.
