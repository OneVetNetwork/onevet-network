# Phase 3 recommendations and veteran portal

## How the ranking works

The Python engine reads the needs and preferences saved with a submitted assessment. For older assessments created before preference snapshots were available, it uses the owner’s current profile preferences. Only published programs with at least one selected category are candidates.

1. **Apply preferences.** Nonprofit-only requires an organization recorded as a nonprofit. Local-only requires a listed local area in the preferred state and, when selected, the same city. Without local-only, nationwide and compatible statewide listings can match. A listed area outside the requested geography excludes the program. Missing coverage stays eligible as a category-only match when local-only is off.
2. **Calculate relevance.** Category points are `floor(70 × matched needs ÷ selected needs)`. Geographic points are 30 for a listed exact city or matching statewide area, 25 for nationwide coverage or a listed local area when the city is unspecified, 15 when coverage is listed and the user has no location preference, and 0 for unknown coverage. The maximum score is 100.
3. **Sort and explain.** Results sort by score from highest to lowest, then case-insensitive program name and program ID. Each reason names the matched categories and describes the coverage from the directory. Eligibility rules, contacts, and verification dates come from the listing. Providers determine eligibility and acceptance.

The full results page groups matches under every selected need. A program can help with multiple needs and appear in more than one group. A need without a match stays visible with a directory link. Saved programs and referrals have read-only views for existing records.

## Review and apply the migration

For a checkout with saved programs and support-plan actions, follow the [Phase 4 migration instructions](phase4.md).

Review `supabase/migrations/20261205063203_phase3_recommendations.sql` with the Phase 1 and Phase 2 migrations. The [Phase 2 guide](phase2.md#review-and-apply-the-migrations) covers project linking, the email preflight, and approval. From the feature worktree, check exactly which migrations are pending.

```powershell
Get-Content -Raw supabase\migrations\20261205063203_phase3_recommendations.sql
.\node_modules\.bin\supabase.cmd migration list --remote
.\node_modules\.bin\supabase.cmd db push --remote --dry-run --skip-vault
```

On the baseline project, expect the profile, assessment, and recommendation migrations in that order. If the first two reviewed migrations are already recorded, expect Phase 3 alone. After approval and a clean dry run, the apply command is `.\node_modules\.bin\supabase.cmd db push --remote --skip-vault`.

Set `SUPABASE_RECOMMENDATION_WRITE_KEY` in `backend/.env` to a Supabase project `sb_secret_` key. A legacy `service_role` key also works. Keep it out of the frontend and `VITE_*` variables. Signup and ordinary API reads still use the existing publishable key. Restart the backend after setting the new key. [Supabase API key guidance](https://supabase.com/docs/guides/getting-started/api-keys)

The browser sends the assessment ID and user access token. FastAPI reads the assessment under that session, verifies ownership, computes the score and reasons, then calls the server-only SQL function. The function locks the assessment and replaces the rows in one transaction. An active share allows reading results without changing them. Re-generating for one assessment refreshes its results. Editing answers creates a new assessment so prior history remains available.

## Test the flow on an approved Supabase project

1. Configure the same project in both apps using the [Phase 2 setup](phase2.md#connect-the-app-and-configure-auth). Register and verify a test account, sign in, and save its veteran profile.
2. Select at least three needs in **Needs assessment**, review your location and preferences, and submit. Open **Get recommendations** and generate the results. Check each need group and follow a program link to confirm the listing and its official application or contact information.
3. Refresh recommendations and confirm the same programs and scores for an unchanged catalog. Edit the assessment, submit the revised answers, and confirm the old and new assessments appear in the portal history.
4. In an approved test database with a share already recorded for a second test account, confirm the recipient can read the shared results. Confirm access ends after revocation. The portal also displays the signed-in account’s saved-program and referral records.

```powershell
.\backend\.venv\Scripts\python.exe -m unittest backend.test_api backend.test_phase2 backend.test_recommendations -v
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
```
