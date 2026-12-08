# ProjectPulse setup

State on 8 December 2026. **Deployed and in use; some live checks remain.**

## Status

| Item | State |
|---|---|
| Supabase project | ✅ Created |
| Test data | ✅ Removed: no accounts, workspaces or files. Leftover queue rows cleared; 344 audit rows kept |
| Database updates 01–27 | ✅ Applied (functions for 25–27 present, checked 8 December) |
| Database update 28 (client access levels) | ❌ Not applied |
| Gmail SMTP | ✅ Settings in `.env.local`; invitations accepted by Gmail from the live site. Inbox (not spam) not yet confirmed |
| Firebase (push) | ⚠️ Settings in `.env.local`; never tried on a device |
| Code | ✅ Merged into `main` up to 7 December (pull request 8) |
| Netlify | ✅ Deployed; sends invitation and welcome email (accepted by Gmail) |
| Supabase sign-up email | ✅ Sign-up and confirmation work (Supabase SMTP, hook off). Password reset not yet checked |
| First administrator | ✅ Created, with one workspace and three projects; one project manager joined by invitation |
| Zoom meetings | ✅ Connected; meetings created with real Zoom links and invitations sent (checked 8 December). Joining as an outside guest not yet verified |
| AI (Gemini) | ❌ Not configured; never tried with real Gemini |

## What is left, in order

### 1. Database: update 28 is waiting

Updates 01–27 are applied. Update 28 lets a client be given the whole workspace. Run it before deploying the code that uses it; the current site keeps working with it, and it changes nobody's access. Build and copy it, then paste into Supabase → SQL Editor and press **Run** once:

```bash
npm run db:bundle -- --from 20261214 && pbcopy < supabase/upgrade.sql
```

For this or any later update, back up first (the free plan has no backups; `npx supabase db dump` needs your database password), build only the new files with `npm run db:bundle -- --from <date>`, and run `supabase/upgrade.sql` once in Supabase → SQL Editor.

### 2. Cleanup: done

### 3. Code: done

`main` holds the released code. The repository is public; make it private if that is not intended.

### 4. Netlify

1. app.netlify.com → **Add new project → Import** → the GitHub repository, branch `main`. Keep the detected settings. Add no plugin or redirects.
2. **Environment variables → Import from a .env file.** This copies your values and creates a new `CRON_SECRET`:

```bash
(grep -E '^(NEXT_PUBLIC_SUPABASE_|SUPABASE_SECRET_KEY=|NEXT_PUBLIC_FIREBASE_|FIREBASE_|SMTP_|EMAIL_ENABLED=)' .env.local; printf '\nCRON_SECRET=%s\n' "$(openssl rand -hex 32)") | pbcopy
```

3. Deploy. Add `APP_BASE_URL` and `NEXT_PUBLIC_SITE_URL` with the `https://….netlify.app` address and deploy again.
4. Mark passwords and keys as secret. Do **not** mark `SMTP_USER` or `SMTP_FROM`: the same address is your public contact, and Netlify would fail the build.

### 5. Supabase sign-in and email

1. **Authentication → URL Configuration:** Site URL = the site address; Redirect URLs = `https://YOUR-SITE.netlify.app/**` and `http://localhost:3000/**`.
2. Send sign-up and reset email with **Supabase SMTP**: first switch off any Send Email hook (Authentication → Hooks). Then Authentication → Emails → SMTP Settings: host `smtp.gmail.com`, port `587`, your Gmail address as user and sender, sender name `ProjectPulse`, the App Password. Paste the templates below.

   The Send Email hook is not recommended here: Supabase waits only 5 seconds, and on 4 December sign-up failed with "Failed to reach hook within maximum time" although the request had reached the app.

| Template in Supabase | Subject | File in `supabase/templates/` |
|---|---|---|
| Confirm sign up | Confirm your email address for ProjectPulse | `confirmation.html` |
| Reset password | Reset your ProjectPulse password | `recovery.html` |
| Change email address | Confirm your new ProjectPulse sign-in address | `email_change.html` |
| Security: Password changed | Your ProjectPulse password was changed | `password_changed.html` |
| Security: Email address changed | Your ProjectPulse sign-in address changed | `email_changed.html` |

3. Keep **Confirm email** on. Switch on the two security notices.

### 6. First administrator

Sign up on the deployed site, confirm the email, then:

```bash
npm run admin:grant -- you@example.org
```

Sign in and create your workspace and first project.

### 7. Check on the live site

- [x] Sign up, confirm and sign in.
- [ ] Sign out and reset password.
- [ ] Create a project; upload and download a file.
- [ ] Invite a second address for each role; a Client must not see internal work, a Developer only assigned projects.
- [ ] Client: send a request, a sprint request with a file, and a bug.
- [ ] Netlify → Functions → **Run now** on both scheduled functions.
- [ ] Send a test email and see whether it lands in the inbox:

```bash
npm run email:send -- you@example.org --url https://your-site.netlify.app
```

Add `--dry-run` to only check the message. If it lands in Spam: open it, ⋮ → **Show original**, note SPF, DKIM, DMARC and Gmail's warning text, and mark it "not spam". Sending from a new free Gmail address cannot guarantee the inbox.

## Optional features

### Zoom meetings

One Zoom account hosts every meeting. It needs a **Server-to-Server OAuth** app; if your account does not offer that type, meetings cannot be connected.

Connected on this site; steps 1–5 are for setting it up again. Step 6 is still to do.

1. Deploy the application with database update 25 applied.
2. Sign in at [marketplace.zoom.us](https://marketplace.zoom.us) with the hosting account → **Develop → Build App → Server-to-Server OAuth App**.
3. Fill in the app and developer contact details. Add these scopes: `meeting:write:meeting:admin`, `meeting:update:meeting:admin`, `meeting:delete:meeting:admin`, `user:read:user:admin`. **Activate** the app.
4. In Netlify, set `ZOOM_ACCOUNT_ID`, `ZOOM_CLIENT_ID` and `ZOOM_CLIENT_SECRET` from the app's **App Credentials** page (mark the last two secret). Delete any `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_TOKEN_KEY`. Redeploy.
5. As the named administrator: **Settings → Zoom → Connect Zoom**.
6. Test with an outside guest address you own: create a meeting, check both invitation emails and their calendar files, join as the guest without the host present, change it, cancel it, and try a weekly series.

Good to know: a free account ends meetings at **40 minutes** and 100 people; anyone with the link and its passcode can join (there is no waiting room); invitations come from ProjectPulse's Gmail, so email must work.

### AI

1. Read Google's [Gemini API terms](https://ai.google.dev/gemini-api/terms). On the free tier Google may use and review what is sent; users in the EEA, UK and Switzerland need the paid tier.
2. Create a key in Google AI Studio (a project without billing stays free). Set `GEMINI_API_KEY`. Redeploy.
3. **Settings → AI assistant:** accept, switch on, **Test connection**, try one request and apply it.

### Push notifications

Open the deployed site, **Settings → My notifications → Enable push → Send test**.

### Database jobs

`supabase/optional/reminders_cron.sql` creates reminders on a schedule. `supabase/optional/retention_cron.sql` purges old trash for workspaces that switch it on.

## Environment variables

[`.env.example`](.env.example) explains each one. Never give a secret a `NEXT_PUBLIC_` name.

| Variables | Needed for | Secret | Set locally |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Everything | No | ✅ |
| `SUPABASE_SECRET_KEY` | Email, push, invitations, cleanup, AI | Yes | ✅ |
| `APP_BASE_URL`, `NEXT_PUBLIC_SITE_URL` | Links in email | No | ⚠️ only localhost |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `EMAIL_ENABLED`, `SMTP_REPLY_TO` (optional) | Email | No | ✅ |
| `SMTP_USER`, `SMTP_PASS` | Email | Password | ✅ |
| `SUPABASE_SEND_EMAIL_HOOK_SECRET` | Email hook | Yes | ✅ |
| `CRON_SECRET` | Scheduled jobs | Yes | ❌ (Netlify) |
| `NEXT_PUBLIC_FIREBASE_*` (API key, project, sender, app ID, VAPID) | Push | No | ✅ |
| `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Sending push | Key | ✅ |
| `ZOOM_ACCOUNT_ID`, `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET` | Zoom meetings | Last two | ❌ |
| `GEMINI_API_KEY` (and optional `AI_*`) | AI | Key | ❌ |

While you work locally, set `EMAIL_ENABLED=false` unless you are testing email: mail sent from your computer links to `localhost`. A `DEMO_PASSWORD` line in `.env.local` is no longer used and can be deleted.

## Before public launch

- Schedule regular database exports.
- Review the privacy policy and terms (`/privacy`, `/terms`; operator details in `src/lib/legal.ts`).
- Your database is in Tokyo and free Netlify functions run in Ohio. While it is empty, moving to a US-region Supabase project would make the app faster.
- Try it on real phones and browsers, with keyboard only, and with a screen reader.
- Watch free limits: Supabase pauses after a week idle; Netlify pauses sites when monthly credits run out.
- Delete `vercel.json` once Netlify works.

## Rollback

In Netlify, publish the previous deploy. The database has no down migration: restore your export, or, while it holds no real data, create a new Supabase project and run `npm run db:bundle` (all updates) there.
