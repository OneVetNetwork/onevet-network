# Five-minute CS370 demo

## Rehearse before presenting

Create a dedicated veteran account in the approved test project using a team-controlled mailbox. Verify the email and use fictional profile details such as Casey Demo and California. Keep the mailbox and password out of slides and recordings. Create a separate verified case-manager account and assign its role in Administration. Use the administrator's account only for the role demonstration.

Use **Housing + Employment**, **California**, **no city preference**, with **Local programs only** and **Nonprofit programs only** unchecked. The live catalog has 29 published Housing listings and 20 Employment listings with recorded statewide California, California local, or nationwide coverage. CalVet Home Loans is program `2`. CNC Machining Training is program `80`, and Veterans to Naval Careers is program `86`. These are demo examples of listed relevance. The provider determines eligibility. [CalVet service](https://www.ca.gov/departments/163/services/64/) · [Workshops for Warriors application](https://wfw.org/apply-now/apply-now-to-workshops-for-warriors/)

Verify the demo accounts before the presentation. Keep a generated assessment available in history and start a fresh assessment for the walkthrough. Test the official link in advance. Use a download or print preview on stage so the demo can proceed without waiting on email.

| Time | Show |
| --- | --- |
| 0:00–0:45 | Open Home. Search for housing, then combine Housing and California. Open a program and its organization. Point out its published coverage and official link. |
| 0:45–1:35 | Sign in as Casey. Show the profile's California preference. Choose Housing and Employment, review, and submit. |
| 1:35–2:40 | Generate recommendations. Show both need groups, a reason for match, and the score. Explain the 70 category points and 30 geography points. Open the official provider page briefly and return to OneVet. |
| 2:40–3:35 | Save a program and add it to the support plan. Set its status to Contacted. Download the recommendation file or use Print or save as PDF. |
| 3:35–4:30 | Share with the pre-verified case manager. Briefly switch to their session, open Shared with me, and show the explicitly authorized progress. Return to Casey and revoke sharing. |
| 4:30–5:00 | Show the protected Administration entry from the admin session, then close by signing Casey out. Explain the React → FastAPI → Supabase boundary and who determines eligibility. |

## Local fallback

If Vercel is unavailable and the approved test Supabase project is running, use the two local servers in the [README](../README.md#running-the-project). Set both services to that test project's URL and public key. Keep the write key on FastAPI. Allow the two exact localhost Auth callbacks along with the Preview callbacks. Pretest this path with Casey before presentation day.

For a fallback independent of Vercel and hosted Supabase, prepare the local Supabase stack with Docker already running and images cached. From the worktree root:

```powershell
npm.cmd ci
.\node_modules\.bin\supabase.cmd start
Invoke-RestMethod http://127.0.0.1:54321/auth/v1/health
```

On a fresh stack the default seed loads five verified-source listings. Copy the local URL and publishable key into the local app configurations. Put the local secret key in `SUPABASE_RECOMMENDATION_WRITE_KEY` in the backend's ignored environment file. Run the README's two servers on ports 8000 and 5173. Use `http://localhost:5173` for the browser and `http://127.0.0.1:54321` for local Supabase. Use the local mail inbox at `http://127.0.0.1:54324` to open Casey's registration email. The local templates use the same app confirmation page. Leave Resend unset for an offline rehearsal and demonstrate the local file download.

With the bundled seed, use **Housing + Health Care**, **California**, and leave both strict preferences unchecked. CalVet Home Loans and VA Health Care provide the two groups. Preparing another test mailbox for a case manager is optional for the short backup run. Open provider links during a connected rehearsal. When the venue is offline, show the stored official URL and continue with the local portal.

The Docker fallback requires a rehearsal on the presentation machine. The final QA workstation could run the application and embedded PostgreSQL tests, while the Docker executable was unavailable there.
