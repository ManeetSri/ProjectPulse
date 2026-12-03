# Gmail SMTP report

Date: 3 December 2026. Automated and end-to-end checks ran against a mail server and a database stand-in on this computer. Later the same day the owner configured an App Password and reported that `npm run email:check` passed and that the test message from `npm run email:send`, with its calendar invitation, arrived. No email triggered from inside the application has been tested against Gmail yet.

## Files

**Created:** `src/lib/email/smtp.ts`, `src/lib/rate-limit.ts`, `tests/helpers/smtp.ts`, this report.

**Updated:** `src/lib/email/{config,service,ics,meeting-invites,compose,queue,templates}.ts`; routes `api/invitations/email`, `api/meetings/invitations`, `api/notifications/dispatch`, `api/auth/email-hook`; `components/features/members.tsx`; privacy page; `scripts/email-setup.ts`; `.env.example`; `package.json` and lock file; `tests/{email,deployment}.test.ts`; `README.md`; `docs/{netlify-and-gmail-setup,security,mailbox-tests,stabilization-report}.md`.

**Removed:** `src/lib/email/gmail.ts`, `src/lib/email/mime.ts`.

## Legacy integrations removed

| Integration | State |
|---|---|
| Gmail API with OAuth (token refresh, consent script `email:auth`, `GOOGLE_*`, `GMAIL_SENDER_EMAIL`, `EMAIL_PROVIDER`, `EMAIL_FROM_NAME`) | Removed in this change |
| Brevo and Resend | Removed earlier; no code or package remains |
| Packages | Added `nodemailer` and `@types/nodemailer`. The Gmail API version used no package, so none was removed |
| Vercel | Email code has no Vercel-specific setting. `vercel.json` (daily run) is kept until Netlify is verified |

## Email triggers

All go through one service (`service.ts` → `smtp.ts`).

| Trigger | Path |
|---|---|
| Workspace invitation, including the projects it grants | invitation route |
| Added to a project; invitation accepted; welcome; removal from a workspace | notification outbox |
| Task assigned or updated; bug reported, assigned, resolved | notification outbox |
| Meeting reminder | notification outbox |
| Meeting invitation, update, cancellation, removal, with `.ics` | meeting invitation list |
| Sign-up confirmation, password reset, email change, security notices | Supabase Send Email hook |

Templates, notification records, the outbox and meeting invitation statuses are unchanged. No database change was needed.

## Behaviour

- One pooled connection is reused while messages keep coming, and replaced after 20 idle seconds. The library's own re-sending after a dropped connection is **off**, because it could duplicate mail.
- Retried: connection failures before hand-over, and temporary refusals. Not retried: refused sign-in, refused recipient, permanent refusals. Daily limit: left for a later run.
- A message that may have gone out is recorded as failed and waits for a person to decide.
- Meeting email now also lists participants' names, the organiser's address, and the location or link.
- Invitation email now requires `SUPABASE_SECRET_KEY`, so that it can be recorded and limited. Without it, share the link.
- Limits: 10 invitation requests per person per minute, 30 invitations per workspace per hour, 5 per address per day, one retry per invitation per minute; 20 meeting email requests per person per minute, 2 retries per meeting per minute; 30 delivery requests per person per minute. Per-person and per-meeting counts are held per server instance.

## Environment variables

| Variable | Secret | Notes |
|---|---|---|
| `SMTP_HOST` | no | `smtp.gmail.com` (default) |
| `SMTP_PORT` | no | `587` (default) |
| `SMTP_SECURE` | no | `false` |
| `SMTP_USER` | yes | sending account |
| `SMTP_PASS` | **yes** | 16-letter App Password |
| `SMTP_FROM` | no | `ProjectPulse <address>` |
| `EMAIL_ENABLED` | no | `false` switches sending off |
| `SUPABASE_SECRET_KEY`, `APP_BASE_URL`, `CRON_SECRET`, `SUPABASE_SEND_EMAIL_HOOK_SECRET` | as before | needed for sending, links, the daily run and sign-in email |

## Tests

| Required test | Result |
|---|---|
| 1. Connection verification | Passed on the local server, and against Gmail (run and reported by the owner) |
| 2. Test email to an authorized recipient | Passed against Gmail: the owner reported that the message and its calendar invitation arrived |
| 3. Workspace invitation | Passed end to end locally |
| 4. Project invitation | Passed: invitation naming its projects (end to end); "added to a project" message (unit test) |
| 5. Meeting invitation | Passed end to end locally, including details and calendar parts |
| 6. Meeting update and cancellation | Passed end to end locally; the database rules that queue them pass separately |
| 7. SMTP authentication failure | Passed: one attempt, recorded, no server details shown |
| 8. Missing environment variables | Passed: no connection is opened |
| 9. Duplicate prevention | Passed: repeated requests, claimed-once rows, and a dropped connection sending exactly once |
| 10. Unauthorised triggers | Passed: signed out, cross-site, no access, made-up recipient, unsigned hook, missing cron secret |

| Check | Result |
|---|---|
| Type check, lint | Passed |
| Test suite | 188 of 188, also after a clean install on Node 24 |
| Production build | Passed |
| End-to-end endpoint script (built app, stand-in database, local mail server) | 26 of 26. It is a one-off script, not part of `npm test` |
| Server log and browser bundle | No password, recipient address, invitation token or SMTP setting found |
| Local Netlify build | Passed; the mail code ships in the server function |

Not tested: invitations, meeting email and sign-in email triggered from the application through Gmail; other mail clients and calendars; outbound SMTP from a deployed Netlify function.

## Remaining steps

1. ~~Create the App Password, run `email:check` and `email:send`.~~ Done.
2. Send an invitation and a meeting invitation from the application to a mailbox you control.
3. Add the variables in Netlify and deploy.
4. Enable the Send Email hook, or enter the same SMTP settings in Supabase ([section 4](netlify-and-gmail-setup.md#4-sign-up-password-reset-and-email-change)).
5. Run [mailbox-tests.md](mailbox-tests.md) with mailboxes you control.
