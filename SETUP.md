# ProjectPulse setup and release

## Where things stand (10 December 2026)

| Item | State |
|---|---|
| Live site | On Netlify, built from `main`. The newer interface (role Home pages and boards) is not on `main` yet |
| Database | Updates 01–30 applied (checked 8 December). No later update exists |
| Email (Gmail) | Invitations and sign-up mail accepted. Arrival in the inbox, not spam, not confirmed |
| Zoom | Connected; real meetings created. Joining as an outside guest not verified |
| Push (Firebase) | Configured locally; never tried on a device |
| AI (Gemini) | No key set, so AI is off |
| Password reset | Not checked on the live site |

## Set up from scratch

### 1. Database

1. Create a Supabase project (a region near your Netlify functions is fastest).
2. Build the SQL for an empty project, then run `supabase/all.sql` once in Supabase → SQL Editor:

```bash
npm run db:bundle
```

For a later update, back up first (see [Backup](#backup)), build only the new files with `npm run db:bundle -- --from <date>`, and run `supabase/upgrade.sql` once.

### 2. Netlify

1. app.netlify.com → **Add new project → Import** → the GitHub repository, branch `main`. Keep the detected settings. Add no plugin or redirects.
2. **Environment variables → Import from a .env file.** This copies your values and creates a new `CRON_SECRET`:

```bash
(grep -E '^(NEXT_PUBLIC_SUPABASE_|SUPABASE_SECRET_KEY=|NEXT_PUBLIC_FIREBASE_|FIREBASE_|SMTP_|EMAIL_ENABLED=|ZOOM_(ACCOUNT_ID|CLIENT_ID|CLIENT_SECRET)=|GEMINI_API_KEY=|AI_(ENABLED|PROVIDER|MODEL|MAX_))' .env.local; printf '\nCRON_SECRET=%s\n' "$(openssl rand -hex 32)") | pbcopy
```

3. Deploy. Add `APP_BASE_URL` and `NEXT_PUBLIC_SITE_URL` with the `https://….netlify.app` address and deploy again.
4. Mark passwords and keys as secret. Do **not** mark `SMTP_USER` or `SMTP_FROM`: the same address is your public contact, and Netlify would fail the build.

### 3. Supabase sign-in and email

1. **Authentication → URL Configuration:** Site URL = the site address; Redirect URLs = `https://YOUR-SITE.netlify.app/**` and `http://localhost:3000/**`.
2. Send sign-up and reset email with **Supabase SMTP**: first switch off any Send Email hook (Authentication → Hooks). Then Authentication → Emails → SMTP Settings: host `smtp.gmail.com`, port `587`, your Gmail address as user and sender, sender name `ProjectPulse`, the App Password. Paste the templates below.

   The Send Email hook is not recommended here: Supabase waits only 5 seconds, and sign-up once failed with "Failed to reach hook within maximum time" although the request had reached the app.

| Template in Supabase | Subject | File in `supabase/templates/` |
|---|---|---|
| Confirm sign up | Confirm your email address for ProjectPulse | `confirmation.html` |
| Reset password | Reset your ProjectPulse password | `recovery.html` |
| Change email address | Confirm your new ProjectPulse sign-in address | `email_change.html` |
| Security: Password changed | Your ProjectPulse password was changed | `password_changed.html` |
| Security: Email address changed | Your ProjectPulse sign-in address changed | `email_changed.html` |

3. Keep **Confirm email** on. Switch on the two security notices.

### 4. First administrator

Sign up on the deployed site, confirm the email, then:

```bash
npm run admin:grant -- you@example.org
```

Sign in and create your workspace and first project.

## Optional features

### Zoom meetings

One Zoom account hosts every meeting. It needs a **Server-to-Server OAuth** app; if your account does not offer that type, meetings cannot be connected.

1. Sign in at [marketplace.zoom.us](https://marketplace.zoom.us) with the hosting account → **Develop → Build App → Server-to-Server OAuth App**.
2. Fill in the app and developer contact details. Add these scopes: `meeting:write:meeting:admin`, `meeting:update:meeting:admin`, `meeting:delete:meeting:admin`, `user:read:user:admin`. **Activate** the app.
3. In Netlify, set `ZOOM_ACCOUNT_ID`, `ZOOM_CLIENT_ID` and `ZOOM_CLIENT_SECRET` from the app's **App Credentials** page (mark the last two secret). Redeploy.
4. As the named administrator: **Settings → Zoom → Connect Zoom**.
5. Test with an outside guest address you own: create a meeting, check both invitation emails and their calendar files, join as the guest without the host present, change it, cancel it, and try a weekly series.

A free account ends meetings at **40 minutes** and 100 people; anyone with the link and its passcode can join (there is no waiting room); invitations come from ProjectPulse's Gmail, so email must work.

### AI

1. Read Google's [Gemini API terms](https://ai.google.dev/gemini-api/terms). On the free tier Google may use and review what is sent; users in the EEA, UK and Switzerland need the paid tier.
2. Create a key in Google AI Studio (a project without billing stays free). Set `GEMINI_API_KEY`. Redeploy.
3. **Settings → AI assistant:** accept, switch on, **Test connection**, try one request and apply it.

### Push notifications

Set the Firebase variables, redeploy, then **Settings → My notifications → Enable push → Send test**.

### Database jobs

`supabase/optional/reminders_cron.sql` creates reminders on a schedule. `supabase/optional/retention_cron.sql` purges old trash for workspaces that switch it on. Run each once in the SQL Editor if you want it.

## Environment variables

[`.env.example`](.env.example) explains each one. Never give a secret a `NEXT_PUBLIC_` name. On Netlify, `NEXT_PUBLIC_` values are built into the site, so redeploy after changing one.

| Variables | Needed | For | Secret |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Required | Everything | No |
| `SUPABASE_SECRET_KEY` | Required | Email, push, invitations, cleanup, AI, scheduled jobs | Yes |
| `APP_BASE_URL`, `NEXT_PUBLIC_SITE_URL` | Required when deployed | Links in email | No |
| `CRON_SECRET` | Required when deployed | The two scheduled functions | Yes |
| `EMAIL_ENABLED`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `SMTP_REPLY_TO` (optional) | For email | Email | No |
| `SMTP_USER`, `SMTP_PASS` | For email | Email | Password |
| `ZOOM_ACCOUNT_ID`, `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET` | For meetings | Zoom links | Yes |
| `NEXT_PUBLIC_FIREBASE_*` (7 values) | For push | Browser push | No |
| `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | For push | Sending push | Yes |
| `GEMINI_API_KEY`, and optional `AI_ENABLED`, `AI_PROVIDER`, `AI_MODEL`, `AI_MAX_REQUESTS_PER_USER`, `AI_MAX_REQUESTS_PER_WORKSPACE` | For AI | AI drafts | Key only |
| `SUPABASE_SEND_EMAIL_HOOK_SECRET` | Only with the hook | Not recommended (see above) | Yes |
| `ZOOM_API_BASE`, `AI_API_BASE` | Tests only | Stand-in services on your computer. Do not set when deployed | No |

While you work locally, set `EMAIL_ENABLED=false` unless you are testing email: mail sent from your computer links to `localhost`.

## Releasing a change

Netlify deploys `main`. **Merging to `main` is the release.**

1. `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` all pass.
2. **Previews are not isolated.** A Netlify deploy preview uses your live database, real email and real Zoom unless you give previews their own values (Netlify → Environment variables → values per deploy context). To isolate them, give the **Deploy Previews** context `EMAIL_ENABLED=false`, no `ZOOM_*` or `FIREBASE_*` values, and ideally a separate Supabase project. Until then, do not use a preview to send invitations, schedule meetings or change records. Scheduled functions run on published deploys only.
3. If the release includes a database update, or holds anything you cannot lose, [back up](#backup) first.
4. Merge, and watch the deploy finish.
5. Check on the live site:
   - Sign in as each role. A Client sees no internal work; a Developer sees only assigned projects.
   - Sign out and reset a password.
   - Upload and download a file.
   - Netlify → Functions → **Run now** on both scheduled functions, and read their logs.
   - Send one test email and look for it in the inbox:

```bash
npm run email:send -- you@example.org --url https://your-site.netlify.app
```

   - Schedule one Zoom meeting and join it as an outside guest.
   - Enable push on a real device and send the test.
6. Watch Netlify function logs and credit use for a day.

**Rollback:** in Netlify, publish the previous deploy. A database update has no automatic undo: restore your export.

## Backup

The Supabase free plan keeps no backups. Export with the Supabase CLI (it needs Docker running, and your database connection string from Supabase → **Connect**). Set it as `DB_URL` in your terminal, create the folder with `mkdir -p .backups`, then run:

```bash
npx supabase db dump --db-url "$DB_URL" --role-only -f .backups/roles.sql
```

```bash
npx supabase db dump --db-url "$DB_URL" -f .backups/schema.sql
```

```bash
npx supabase db dump --db-url "$DB_URL" --data-only --use-copy -f .backups/data.sql
```

- Open `data.sql` and check what it holds before relying on it: Supabase's managed tables (sign-in accounts, file records) may be left out. See [Backup and restore using the CLI](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).
- Uploaded **files are not in any database dump**. Download them separately (Supabase → Storage, or the app's data export, up to 50 MB).
- The dumps hold personal data. `.backups/` is ignored by git; keep copies somewhere private.

## Free-tier limits

Looked up on 10 December 2026. They change; check each dashboard.

| Service | Limit | What happens |
|---|---|---|
| Netlify | 300 credits a month, a hard limit. A production deploy costs 15; compute 10 per GB-hour; bandwidth 20 per GB; 2 per 10,000 requests | Sites pause until the next cycle |
| Supabase | 500 MB database, 1 GB files, 5 GB egress, 50,000 monthly users, 2 projects, no backups | Pauses after a week idle |
| Gmail SMTP | About 500 messages a day (not confirmed on a Google page for personal accounts) | Sending is refused for up to a day |
| Gemini | Varies by model; shown in Google AI Studio | Requests refused until reset |
| Zoom | Free meetings end at 40 minutes, 100 people | Meeting ends |
| Firebase Cloud Messaging | No charge | — |

The meeting job runs every 10 minutes, about 4,300 times a month. At a second or two each that is roughly 30 to 70 credits (an estimate, not a measurement): check **Usage** after the first week. Running it every 30 minutes (`netlify/functions/meeting-sync.mts`) would cut that to a third, at the price of slower retries.

None of this promises zero cost or uptime.

## Before public launch

- Schedule regular database exports.
- Review the privacy policy and terms (`/privacy`, `/terms`; operator details in `src/lib/legal.ts`).
- Check whether the GitHub repository should be public.
- `vercel.json` remains from an earlier host. Once you are sure no Vercel project is still connected to the repository, delete the file (and its test in `tests/deployment.test.ts`).
- Your database is in Tokyo and free Netlify functions run in Ohio. While there is little data, moving to a US-region Supabase project would make the app faster.
- Try it on real phones and browsers, with keyboard only, and with a screen reader.
