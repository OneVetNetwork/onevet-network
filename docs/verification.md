# CS370 verification checklist

Reviewed December 5, 2026 using the team SRS §6 and Lab 7 UC-01 through UC-18. **Live read** means a read of the connected Supabase catalog or the existing provider site. **Isolated** means browser fixtures, FastAPI tests with fixture responses, or the real migrations executed in an embedded PostgreSQL database with fixture Auth sessions. **Rehearse** requires approved credentials and a migrated test project.

| Lab 7 and SRS | Result | Evidence or remaining check |
| --- | --- | --- |
| UC-01 Log In | Isolated pass. Rehearse live. | Register, email-token confirmation, invalid credentials, sign-in, profile creation, and sign-out in the browser. Send and receive a real verification message in the approved test project and rehearse password recovery. |
| UC-02 Search Programs / SF-SRCH | Live read and isolated pass. | Home, keyword/category/geographic filters, no results, invalid IDs, organization and program details, and comparison. Eligibility filtering identifies listings with documented sources. The public detail view displays delivery and eligibility information. |
| UC-03 Needs Assessment / SF-INT-1–3 | Isolated pass. Rehearse live. | Multiple categories, profile defaults, missing-selection validation, retry after a failed draft request, reload, and submission. Drafts and submitted category rows are stored separately from the profile. |
| UC-04 Generate Recommendations / SF-REC-1–3 | Isolated pass. Rehearse live. | Real published catalog records ranked by the production Python code. Tests cover strict preferences, unknown coverage, no matches, stable ordering, and atomic replacement. Verify the write key and PostgREST RPC in Preview. |
| UC-05 View Recommendations / SF-REC-4 | Isolated pass. | Results grouped across selected needs, reason and relevance score, real program links, history, and an empty-state directory link. |
| UC-06 Submit Applications | Partial by design. | Official application or contact links open the provider site. Internal plan status updates are explicit. Application transmission through OneVet is outside the implemented workflow. |
| UC-07 Verify Eligibility | Unfinished as specified in Lab 7. | The app displays documented rules and sources. Providers make eligibility decisions. |
| UC-08 Assist with Assessment / SF-INT | Isolated pass for assisted practice. | The caregiver can practice the flow and help during the veteran's own signed-in session. Authenticated remote editing on another user's behalf is outside this workflow. |
| UC-09 View Shared Recommendations / SF-RES-3 and SF-INT-4 | Isolated pass. Rehearse live. | An explicit recipient sees the shared recommendation results. The SRS shared-results scope is implemented. Private intake access is withheld. Revocation and unauthorized access are checked in PostgreSQL and the browser. |
| UC-10 Monitor Referrals | Isolated pass. Rehearse live. | Test owner tracking and explicit view or edit grant to an assigned case manager. Database checks cover revocation, unrelated assessments and referrals, and a caregiver being refused delegated access. |
| UC-11 Review Applications | Partial by design. | Providers can view explicitly shared internal support-plan progress. Reviewing an external submitted application is outside the implemented workflow. |
| UC-12 Maintain Program Information / SF-SRCH-4 | Isolated pass for basic program maintenance. | Provider edits scoped to assigned organization. Administrators control publication and advanced catalog details. |
| UC-13 Manage Users | Isolated pass. Rehearse live. | Database rejects self-promotion and admin operations by ordinary accounts. Admin assigns supported roles, memberships, and status. The first admin is designated by the project owner. |
| UC-14 Manage Organizations | Isolated pass. Rehearse live. | Add/edit organization and edit, publish, unpublish, or archive a program. Transaction rollback and referenced archived rows verified. |
| UC-15 Manage Database | Partial. | Scoped data management, report moderation, audit events, and repeatable migration tests. Supabase project administration and backup/recovery use operator tools. |
| UC-16 Save Results / SF-RES-2 | Isolated pass. | Results history persists. Save and unsave programs, reopen saved items, and track referrals. |
| UC-17 Export Results / SF-RES-4 | Isolated pass. | Downloaded text includes program, reason, service area, and link. Print view can be saved as PDF in the browser. |
| UC-18 Email Results / SF-RES-1 | Isolated pass. Rehearse delivery. | No-config and provider rejection return errors. The service submits only to the signed-in verified address. A real Resend send and receipt require approved mail settings. |

## Failure and release checks

| Check | Result |
| --- | --- |
| Unauthorized API, another account's profile/intake/results, forged role metadata, stale admin session | Passed in FastAPI and/or PostgreSQL checks. |
| Missing assessment selections, empty directory, empty ranking, missing or out-of-range program ID | Passed in browser and/or backend tests. |
| Supabase HTTP error and timeout, interrupted draft write, unconfigured recommendation email | Passed with controlled faults. No hosted outage was induced. |
| Privacy reset and cross-role boundaries | Passed in PostgreSQL; verified deletion cascades and preserved sign-in identity. |
| Complete migration order | Passed in embedded PostgreSQL. Seeded baseline organization, program, category, coverage and eligibility rows were compared before and after the five migrations. Hosted project still has only the baseline. |
| Responsive visual review | 62 captures at 390 px and 1440 px across public, auth, portal, assessment, shared, comparison, admin and provider screens. Checked page overflow, form labels, visible keyboard focus, and enlarged-text directory. |
| Published program links | 229 distinct program website and application URLs checked. 174 returned success. 52 returned HTTP 403, one returned 500 and one produced a connection error. Program 89's resource URL returned 404 in the direct check. Recheck those destinations in a regular browser before classifying or editing them. The recommended demo links for CalVet and Workshops for Warriors opened separately. [Program 89 resource URL](https://1veteran.org/integrativeresources/) |
| Frontend secrets | Source and build checks. A synthetic elevated key is rejected before bundling without echoing it. Vercel variable names only were inspected. |
| Local checks | 51 FastAPI/ranking tests, PostgreSQL role/catalog checks, frontend lint and production build passed. |
| Hosted Preview | Pending approval and configuration. No migration or hosted write was attempted in this QA pass. The external integration and exact configuration gates are in the [release guide](release.md). |
| Local Docker demonstration | Configuration and instructions prepared. Full Docker startup and local mail delivery require rehearsal on a machine with Docker. |

SRS §6.3 also sets a five-minute average intake target, a 95th-percentile search target of two seconds, 200 concurrent users, and 99% business-hours uptime. Rehearse the intake with representative users and measure these targets in the approved environment. The isolated tests do not establish throughput or uptime. Draft answers synced to the database survive reload. Unsynced answers remain in the open tab and can be retried. Confirm hosted TLS and at-rest encryption settings during release review.
