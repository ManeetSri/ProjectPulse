# ProjectPulse setup

State on 4 December 2026. **Nothing is deployed yet.**

## Status

| Item | State |
|---|---|
| Supabase project | ✅ Created |
| Test data | ✅ Removed: no accounts, workspaces or files. 358 leftover log and queue rows remain |
| Database updates 01–24 | ✅ Applied; live tables, functions and permissions match the migrations (checked 4 December) |
| Gmail SMTP | ✅ Settings in `.env.local`; sign-in and encryption verified. No send tested since the latest changes |
| Firebase (push) | ⚠️ Settings in `.env.local`; never tried on a device |
| Code | ⚠️ Latest changes not committed; `main` is behind; nothing pushed |
| Netlify | ❌ Not set up |
| Supabase sign-in addresses and email | ❌ Not set for a deployed site |
| First administrator | ❌ Not created |
| Google Meet | ❌ Not configured; never tried with real Google |
| AI (Gemini) | ❌ Not configured; never tried with real Gemini |

## What is left, in order

### 1. Database: done

Updates 01–24 are applied. For a future update, back up first (the free plan has no backups; `npx supabase db dump` needs your database password), build only the new files with `npm run db:bundle -- --from <date>`, and run `supabase/upgrade.sql` once in Supabase → SQL Editor.

### 2. Optional cleanup, before anyone signs up

Removes 14 leftover queue rows. The 344 audit rows of deleted test workspaces stay unless you uncomment Part B in the file. It refuses to run once an account exists.

```bash
pbcopy < supabase/optional/pre-release-cleanup.sql
```

### 3. Code

Commit the changes, push `projectpulse-initial-build`, and merge it into `main` on GitHub. The repository is public; make it private if that is not intended.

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
2. Choose **one** way to send sign-up and reset email:
   - **Send Email hook:** Authentication → Hooks → Send Email → `https://YOUR-SITE.netlify.app/api/auth/email-hook`, generate a secret, set it as `SUPABASE_SEND_EMAIL_HOOK_SECRET` in Netlify, redeploy. Check no hook still points at the old Vercel address, or sign-up fails.
   - **Supabase SMTP:** Authentication → Emails → SMTP Settings (`smtp.gmail.com`, 587, your address, App Password), then paste the templates below again.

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

- [ ] Sign up, sign in, sign out, reset password.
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

### Google Meet

1. console.cloud.google.com: new project, enable **Google Calendar API**.
2. Google Auth Platform: external audience, publishing status **In production** (in "Testing" the connection expires after 7 days). Scopes: `openid`, `userinfo.email`, `calendar.events.owned`.
3. Create a **Web application** OAuth client with redirect URIs `https://YOUR-SITE.netlify.app/api/google/callback` and `http://localhost:3000/api/google/callback`.
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_TOKEN_KEY` (`openssl rand -base64 32`). Redeploy.
5. As the named administrator: **Settings → Google Meet → Connect**.
6. Test: create a meeting with an outside guest, join as the guest without the central account present, change it, cancel it, and try a weekly series. A free account ends group calls at 60 minutes.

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
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_KEY` | Google Meet | Last two | ❌ |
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
