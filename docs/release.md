# OneVet release and preview

## Database review and migration order

On December 5 the connected project reported baseline `20261103222229`, 99 organizations, 231 programs, 224 published programs, and zero Auth accounts or profiles. Read-only checks confirmed PostgreSQL can read the Auth session references used by the migrations. The hosted catalog should keep the same counts and IDs after applying the five files.

| Order | Migration | Review |
| --- | --- | --- |
| Baseline | `20261103222229_remote_schema.sql` | Already recorded on the connected project. Fresh local or test databases apply it first. |
| 1 | `20261205025945_phase1_veteran_profiles.sql` | Provisions verified profiles, scopes profile fields to the owner, and checks the Auth session. Verified profiles are synchronized by Auth triggers. Review duplicate email conflicts before applying to a project that already has accounts. |
| 2 | `20261205045551_phase2_needs_assessment.sql` | Adds draft storage, preferences and submission keys. One transaction validates and submits a revision while preserving prior assessments. |
| 3 | `20261205063203_phase3_recommendations.sql` | Backfills generation timestamps from existing recommendations. The write RPC is restricted to `service_role`. A transaction replaces one owner's result set. |
| 4 | `20261205072238_phase4_veteran_actions.sql` | Adds owner-scoped saves and referral updates. Removes shared access to intake rows and retains published recommendation visibility for authorized recipients. |
| 5 | `20261205074244_phase5_roles_and_administration.sql` | Adds account status, organization membership, reports, audit events and consent controls. Checks roles in PostgreSQL and keeps existing catalog IDs and statuses. Catalog changes occur only when an authorized user makes an explicit change. |

The pending migrations apply in order in the isolated PostgreSQL check. All five use transactions. The catalog is preserved during migration. Authenticated clients cannot set their own role or membership. Keep `onevet_private` outside the Data API's exposed schemas. Recheck Supabase Advisors after applying.

The pre-push schema comparison found no conflicts with the five pending migrations on the production PostgreSQL 17 schema. The Supabase CLI dry-run attempt returned `AccessTokenRequiredError`. Sign in to the CLI and repeat the dry run before applying migrations.

### Commands after project-owner approval

Use a separate Supabase project with representative catalog data for Preview. Use the existing project for production only after rehearsal. Open PowerShell at the feature worktree root.

```powershell
npm.cmd ci
.\node_modules\.bin\supabase.cmd login
$OneVetProjectRef = Read-Host 'Approved Supabase project reference'
.\node_modules\.bin\supabase.cmd link --project-ref $OneVetProjectRef
.\node_modules\.bin\supabase.cmd migration list --remote
.\node_modules\.bin\supabase.cmd db push --remote --dry-run --skip-vault
```

Compare the dry-run list with the table. If a database has the tables and a missing baseline entry, pause and reconcile history with the project owner. Preserve any existing backups and record catalog counts before applying. After approval and a matching dry run, use the same linked project.

```powershell
.\node_modules\.bin\supabase.cmd db push --remote --skip-vault
.\node_modules\.bin\supabase.cmd migration list --remote
```

Check the catalog counts and public listings again. List new Auth and Data API configuration in the deployment checklist. Use the migration runner as the record of what was applied. The local seed is for an empty local project.

## Auth and configuration

Set the Site URL, exact callback origins, email templates, and custom SMTP using the [Auth setup](phase1.md#configure-supabase-auth). The two allowed paths per origin are `/auth/confirm` and `/auth/reset-password`. Keep email confirmation and secure email change enabled. Turn off link tracking for Auth messages. Use the preview project's Auth URL and keys for both services in Preview.

| Variable | Scope | December 5 check |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Backend | Names present in Vercel Preview and Production, and in the existing local backend configuration. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Frontend | Missing from the connected Vercel project and the worktree's local frontend files. The running local directory needs only the backend settings. |
| `SUPABASE_RECOMMENDATION_WRITE_KEY` | Backend secret | Missing in Vercel and local files. Required to generate results. |
| `ONEVET_RESEND_API_KEY`, `ONEVET_EMAIL_FROM` | Backend only | Missing in Vercel and local files. Download and print remain available. |
| `VITE_API_BASE_URL` | Frontend | Use `http://127.0.0.1:8000` locally. Leave unset in Vercel for same-origin routing. |
| `CORS_ALLOWED_ORIGINS` | Backend, optional | Unneeded with Vercel same-origin routing. Use exact HTTPS origins for a separate hosted frontend. |

Copy the matching project's publishable key into both public key variables. Integration variables prefixed with `NEXT_PUBLIC_` are unused by this Vite app. In Supabase **Settings → API Keys**, create a server-only secret key for OneVet or use a supported legacy `service_role` key. Set it under **Settings → Environment Variables** as `SUPABASE_RECOMMENDATION_WRITE_KEY` for the matching backend environment. The credential can bypass RLS even though application code uses it for one RPC. Keep it out of browser variables, Git, test artifacts, and shared logs. Rotate it if exposed. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)

In Resend, verify a sending domain, create a sending-only API key, and use an address on that domain for `ONEVET_EMAIL_FROM`. Store the key as `ONEVET_RESEND_API_KEY`. Recommendation email and Supabase Auth SMTP are separate settings. The app reports queue acceptance. Verify receipt in the dedicated mailbox and inspect the provider's delivery event during rehearsal. [Resend API keys](https://resend.com/docs/dashboard/api-keys/introduction)

Register and verify the first administrator, then promote that specific account UUID in SQL Editor as described in the [administrator setup](phase5.md#give-the-first-administrator-access). Set up the dedicated case manager and optional provider from **Administration → User accounts**.

## Preview, merge and deploy

1. Review and commit the intended feature-worktree changes locally. Rerun the checks in the [README](../README.md#verification). Exclude environment files, tool state, and screenshots. Preview or merge activity begins only after approval.
2. Verify the existing Vercel project's root is the repository root and service settings can be read from `vercel.json`. It currently reports framework `services`. Check the dashboard for any project-wide overrides. Keep the service roots, API-first rewrites, Git connection, domains, and deployment protection.
3. Set Preview variables against the approved test Supabase project, apply the five pending migrations there, and finish Auth and role setup. Then push `feature/final-demo` and open a PR to `main`. Pushing can start a Vercel Preview automatically. [Vercel Services routing](https://vercel.com/docs/services/routing)
4. Verify the Preview URLs for `/`, `/programs`, `/api/health`, `/api/organizations`, `/api/not-a-route` (JSON 404), `/docs`, and private deep links. Check the browser keeps API calls on the Preview origin. Rehearse the synthetic veteran and role accounts using real catalog listings. Open one official provider page without applying.
5. After final approval, apply the reviewed migrations to production, confirm catalog counts and required settings, merge to `main`, and run the same smoke checks. Keep the previous successful deployment available for frontend/backend rollback. Use the database backup and migration history to plan any database recovery with the project owner.
