# Phase 1 Auth and profile setup

## Review and apply the profile migration

For a checkout that includes the assessment migration, use the [Phase 2 migration instructions](phase2.md).

Use an isolated Supabase project for rehearsal tests that create accounts. Apply to the live project only after the project owner approves. The migration adds grants, policies and profile triggers, provisions missing profiles for verified Auth users, and synchronizes their profile email. It preserves IDs, account roles and profile preferences.

From the feature worktree in PowerShell, review the SQL and confirm the target project reference in the Supabase dashboard.

```powershell
Get-Content supabase\migrations\20261205025945_phase1_veteran_profiles.sql
npm.cmd ci
.\node_modules\.bin\supabase.cmd login
$OneVetProjectRef = Read-Host 'Enter the approved Supabase project reference'
.\node_modules\.bin\supabase.cmd link --project-ref $OneVetProjectRef
.\node_modules\.bin\supabase.cmd migration list --remote
.\node_modules\.bin\supabase.cmd db push --remote --dry-run --skip-vault
```

On the existing project, a Phase 1-only checkout should list only `20261205025945_phase1_veteran_profiles.sql`. If the dry run lists the original schema on a project with existing tables, reconcile the project's migration history with the team before proceeding. On a new, empty test project, the original schema migration is expected. Use these read-only checks in the intended project's SQL Editor before applying. Resolve any returned conflicts before retrying the migration.

```sql
select auth_user.id as auth_user_id, profile.id as profile_id
from auth.users as auth_user
join public.user_profiles as profile on lower(profile.email) = lower(auth_user.email)
where nullif(auth_user.email, '') is not null and auth_user.id <> profile.id;

select count(*) as duplicate_verified_email_groups
from (
  select lower(email)
  from auth.users
  where email_confirmed_at is not null and nullif(email, '') is not null
  group by lower(email)
  having count(*) > 1
) as conflicts;
```

After approval and a clean dry run for the intended project, apply and verify.

```powershell
.\node_modules\.bin\supabase.cmd db push --remote --skip-vault
.\node_modules\.bin\supabase.cmd migration list --remote
```

## Configure Supabase Auth

1. In the dashboard, enable the Email provider, sign-ups, email confirmation and secure email change. Keep anonymous sign-ins disabled. Set the password minimum to at least 8 characters.
2. Set the Site URL to the app's canonical origin. For a test project used only for local development, use `http://localhost:5173`. Under **Authentication → URL Configuration**, allow these exact callback URLs for local development and add the same two paths on each approved hosted origin.

   ```text
   http://localhost:5173/auth/confirm
   http://localhost:5173/auth/reset-password
   ```

   Use `localhost` consistently, or also add both `127.0.0.1` URLs if you run Vite that way. The app passes the callback URL from its current origin.
3. In **Authentication → Email Templates**, save the matching link in each template. Users open the link and confirm in OneVet before the application redeems the token.

   **Confirm signup**

   ```html
   <p><a href="{{ .RedirectTo }}#token_hash={{ .TokenHash }}&amp;type=signup">Verify your OneVet email</a></p>
   ```

   **Reset password**

   ```html
   <p><a href="{{ .RedirectTo }}#token_hash={{ .TokenHash }}&amp;type=recovery">Reset your OneVet password</a></p>
   ```

   **Change email address**

   ```html
   <p><a href="{{ .RedirectTo }}#token_hash={{ .TokenHash }}&amp;type=email_change">Confirm your OneVet email change</a></p>
   ```

4. Configure custom SMTP to deliver registration, recovery and email-change messages to external addresses. Turn off email link tracking. Supabase's built-in sender is limited to project team addresses and is rate limited. [SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp)

See [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) and [email templates](https://supabase.com/docs/guides/auth/auth-email-templates).

## How account and profile access works

Supabase Auth manages passwords, email links and browser sessions. Once an address is verified, a database trigger provisions the profile using the Auth user ID and the existing `veteran` default. Confirmed email changes synchronize into `user_profiles`.

React calls `GET /api/profile` and `PATCH /api/profile` with the user's access token. FastAPI checks the token with Supabase Auth, takes the user ID from that response and sends the original token to the Data API. Row-level security limits access to the owner and requires a current verified Auth session. Column grants limit updates to names and preferences. The authentication flow owns email updates and account roles stay outside browser writes.

After configuring an isolated project, verify registration from the inbox, create a profile, refresh the portal, edit the profile, change the email, reset the password and sign out. Repeat with a second account to confirm each account sees only its own profile.
