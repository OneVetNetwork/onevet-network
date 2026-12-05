# Phase 4 veteran actions

## Review and apply the migration

Review `supabase/migrations/20261205072238_phase4_veteran_actions.sql` with the earlier migrations. Use the [Phase 2 project-linking and approval instructions](phase2.md#review-and-apply-the-migrations), then run these checks from the feature worktree.

```powershell
Get-Content -Raw supabase\migrations\20261205072238_phase4_veteran_actions.sql
.\node_modules\.bin\supabase.cmd migration list --remote
.\node_modules\.bin\supabase.cmd db push --remote --dry-run --skip-vault
```

On the original baseline, expect the reviewed Phase 1 through Phase 4 migrations in order. If Phases 1 through 3 are already recorded, expect Phase 4 alone. The apply command after approval is `.\node_modules\.bin\supabase.cmd db push --remote --skip-vault`. After applying, run `migration list --remote` again to confirm the version.

Phase 4 reuses saved programs, referrals, assessment shares, and recommendations. It adds owner-scoped saved-program writes and status updates, and limits shared access to recommendation results. Existing referral rows without an assessment link remain in the support plan under **Other tracked programs**. Support-plan progress stays private to its owner.

## Configure recommendation email

Verify a sending domain in Resend and create a sending API key for the approved environment. Add these to the backend's ignored `backend/.env` and restart FastAPI.

```dotenv
ONEVET_RESEND_API_KEY=re_your_sending_key
ONEVET_EMAIL_FROM="OneVet Network <updates@your-verified-domain.example>"
```

On Vercel, store the API key as a backend secret. The endpoint sends a request only when a signed-in user clicks **Email to my verified address**. It gets the recipient from the verified Supabase account. The app reports queuing when Resend accepts the request. Resend's email dashboard shows delivery events. When email is unavailable, the user can download or print the same results. [Resend sending API](https://resend.com/docs/api-reference/emails/send-email)

## Verify on an approved test project

1. Register and verify the test veteran account. Configure a second verified profile with the existing `case_manager` or `caregiver` role through an authorized administrative connection.
2. Submit an assessment and generate recommendations. Save a program from the directory, its detail page, or the results. Sign out and in to check persistence, then unsave it.
3. Add a recommendation to the support plan twice and confirm it appears once. Open the official application link and check that progress stays as it was. Update the tracked status manually and refresh the page.
4. Share the results with the case manager or caregiver using the verified email address. Sign in as that recipient and open **Shared with you**. Check that the results are available while the veteran's intake and plan are private. Revoke access and refresh as the recipient.
5. Download the text file and open the print dialog. Check program names, reasons, service areas, links, and contacts. Test email to the approved verified mailbox and check provider delivery. With email credentials absent or rejected, check that the app displays the error and export options.

Recently viewed programs are limited to eight public program IDs stored in the current browser. Saved programs are stored per account in Supabase.

```powershell
.\backend\.venv\Scripts\python.exe -m unittest backend.test_api backend.test_phase2 backend.test_recommendations backend.test_veteran_actions -v
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
```
