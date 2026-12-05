# Phase 2 directory and needs assessment

## Review and apply the migrations

For a checkout with the recommendations migration, follow the [Phase 3 migration instructions](phase3.md).

Use an isolated Supabase project for account and assessment test writes. Apply to the live project only after the project owner approves. Phase 2 uses the existing `needs_assessments` and `assessment_needs` tables for completed assessments and adds one private draft per account.

From the main repository folder in PowerShell, review the SQL and confirm the intended project reference in the Supabase dashboard.

```powershell
Set-Location .phase1-worktree
Get-Content -Raw supabase\migrations\20261205025945_phase1_veteran_profiles.sql
Get-Content -Raw supabase\migrations\20261205045551_phase2_needs_assessment.sql
npm.cmd ci
.\node_modules\.bin\supabase.cmd login
$OneVetProjectRef = Read-Host 'Enter the approved Supabase project reference'
.\node_modules\.bin\supabase.cmd link --project-ref $OneVetProjectRef
.\node_modules\.bin\supabase.cmd migration list --remote
.\node_modules\.bin\supabase.cmd db push --remote --dry-run --skip-vault
```

The reviewed `one-vet-db` project has only `20261103222229_remote_schema.sql` recorded. A dry run on that baseline should list `20261205025945_phase1_veteran_profiles.sql` followed by `20261205045551_phase2_needs_assessment.sql`. Run the read-only [Phase 1 email conflict checks](phase1.md#review-and-apply-the-profile-migration) before applying. In a project where the reviewed Phase 1 migration is already present, expect the Phase 2 migration alone. If the dry run lists the original schema on a project with existing tables, resolve the migration history before applying. The original schema will appear for a new, empty Supabase test project.

After approval and a clean dry run, apply and confirm the migration history.

```powershell
.\node_modules\.bin\supabase.cmd db push --remote --skip-vault
.\node_modules\.bin\supabase.cmd migration list --remote
```

## Connect the app and configure Auth

1. In Supabase Data API settings, expose `public` and keep `onevet_private` outside the exposed schemas. The existing project already serves its directory through `public`.
2. In the worktree's `backend/.env`, set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. In `frontend/.env`, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the same project URL and publishable key, and set `VITE_API_BASE_URL=http://127.0.0.1:8000`. The [README](../README.md#running-the-project) has the PowerShell start commands. Restart both processes after changing project configuration.
3. In Authentication, enable the Email provider, new sign-ups, email confirmation, and secure email changes. Keep anonymous sign-ins disabled and set the password minimum to eight characters or more. Allow exactly `http://localhost:5173/auth/confirm` and `http://localhost:5173/auth/reset-password` for the local preview. Follow the [Auth template and SMTP instructions](phase1.md#configure-supabase-auth) for the exact email links and mail settings.
4. For an empty test project, load approved directory test data so assistance categories and city choices are available.

## Directory behavior

Both `GET /api/programs` and `GET /api/organizations` accept `q`, `category`, `state`, `city`, `area_type`, `organization_type`, `delivery_mode`, `eligibility_documented`, and `sort`. Select a state before filtering by city. Nationwide programs match a location, statewide programs match their listed state, and local programs match their listed state and any selected city. A coverage-type filter applies to the same service-area record. Listings without an area remain available under **Unknown coverage** and are excluded from location searches.

`eligibility_documented=true` shows listings with both a recorded verification date and an eligibility criterion linked to a source. Providers decide whether applicants qualify. Relevance prioritizes matches in names before broader listing text. Alphabetical order uses the displayed program or organization name.

## Assessment behavior and rehearsal

1. Open `http://localhost:5173`, register a test account, open the verification message, and click **Confirm email address**. Open the portal, enter profile details and program preferences, then save and refresh to confirm they persist.
2. Open **Needs assessment**, select two needs, and check the prefilled state and preferences. Select a city if relevant, correct an answer from review, and wait for **Progress saved to your account** before refreshing.
3. Sign out and use the browser Back button to confirm the private information has cleared. Sign in as a second verified test user and confirm the first user's profile and draft are inaccessible. Sign back in to the original account and confirm its draft resumes.
4. Submit the resumed draft and refresh the page. Confirm the receipt appears and the portal remains accessible. If the submit response is interrupted, retry from the review screen and confirm the same submission is shown.

The account owns the saved draft. Sign-out clears browser account state and assessment requests. On same-account sign-in, the app reloads the draft from Supabase. All private database access requires an active verified session and row ownership. During a connection failure, unsynced answers stay in the open tab and the app provides a retry. Reloading before a save completes can lose those unsynced changes. The larger-text setting is the only preference this feature stores in the browser. [Supabase session behavior](https://supabase.com/docs/guides/auth/sessions)

The database writes the completed assessment and its category links in a single transaction. The saved revision must still match at submission. Retrying with the same completed draft key returns the original receipt. The submitted record keeps the chosen location and preferences as a snapshot for that assessment.

To run the backend verification from the worktree root:

```powershell
.\backend\.venv\Scripts\python.exe -m unittest backend.test_api backend.test_phase2 -v
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
```
