# Phase 5 administration and authorized roles

## Review and apply

Review [the Phase 5 migration](../supabase/migrations/20261205074244_phase5_roles_and_administration.sql). Use the [Phase 2 linking and Auth instructions](phase2.md#review-and-apply-the-migrations) to connect the CLI to the approved test project. Expose the `public` schema in the Data API and keep `onevet_private` outside the exposed schemas. Phase 5 uses the existing public Supabase key and the signed-in user's token for its database calls.

From the feature worktree, review the pending migrations and do a dry run.

```powershell
npm.cmd ci
Get-Content -Raw supabase\migrations\20261205074244_phase5_roles_and_administration.sql
.\node_modules\.bin\supabase.cmd migration list --remote
.\node_modules\.bin\supabase.cmd db push --remote --dry-run --skip-vault
```

On the original baseline, expect the reviewed Phase 1 through Phase 5 migrations in order. If Phases 1 through 4 have already been applied, expect Phase 5 alone. After project-owner approval, apply and confirm the history.

```powershell
.\node_modules\.bin\supabase.cmd db push --remote --skip-vault
.\node_modules\.bin\supabase.cmd migration list --remote
```

## Give the first administrator access

1. Register the designated account and complete email verification. Copy the account UUID from **Authentication → Users** in the approved test project.
2. In the SQL Editor as the database owner, replace the placeholder below with that UUID. Confirm that exactly one account was returned.

```sql
update public.user_profiles as profile
set account_role = 'admin', organization_id = null
from auth.users as account
where profile.id = account.id
  and account.id = '<verified-account-uuid>'::uuid
  and account.email_confirmed_at is not null
  and profile.account_status = 'active'
returning profile.id, profile.account_role;
```

3. Sign in and open **My portal → Administration**. Use **User accounts** to assign case managers, caregivers, and organization providers. Select an organization for each provider. Administrator promotion and management are reserved for the database owner. Suspension blocks private OneVet activity. Public directory browsing stays available.

## Verify on the test project

1. As the administrator, create an organization and program. Set categories, coverage, and documented eligibility. Publish the draft, check it in the public directory, then unpublish and archive it. The program ID and references are retained.
2. As a veteran, file a predefined report from a program page. Resolve it in **Administration → Program reports**. The review queue omits the reporter's identity. Administrative audit events record an action and time.
3. Share generated recommendations with a case manager and a caregiver. Check **Shared with me** as each recipient. Give the case manager view access to support-plan progress, then enable updates, then revoke access. Check that only referrals attached to that assessment are visible. Caregivers can practice the assessment and assist while the veteran reviews and submits in their own account.
4. Sign in as an organization provider. Check the assigned organization and update a listing or add a draft. An administrator controls publication. As the veteran, open a support-plan item and choose **Share progress with this organization**. Check that the provider sees the program and current internal status. Revoke access and refresh. No application or notification is sent to an outside organization.
5. Compare two or three directory listings. Missing geographic coverage and eligibility information remain labeled.
6. In **My profile**, confirm deletion using the test veteran. Check that the profile details, intake, drafts, recommendations, saved programs, support plan, program reports, and shares were removed. The Auth account and the minimum account record for verified email, role, status, and any organization membership remain.

Role boundaries can also be tested without a Supabase project. The test applies the real SQL migrations to an in-memory PostgreSQL database with fixture Auth sessions and tests RPC privileges, ownership, consent revocation, provider scope, archives, and deletion.

```powershell
npm.cmd run test:roles
.\backend\.venv\Scripts\python.exe -m unittest backend.test_api backend.test_phase2 backend.test_recommendations backend.test_veteran_actions backend.test_administration -v
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
```
