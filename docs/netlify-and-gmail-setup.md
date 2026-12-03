# Setup: database upgrade, Netlify, Gmail SMTP, Supabase email, Firebase

Free plans only. Nothing here has been done for you: no account was created or connected, no Netlify site exists yet, and no real email was sent. Figures about Netlify, Google and Supabase date from 3 December 2026; check them again before relying on them.

## 1. Upgrade the database (migration 15)

```bash
npm run db:bundle -- --from 20261206
```

```bash
pbcopy < supabase/upgrade.sql
```

Paste into Supabase → SQL Editor and run once. It only adds: meeting invitations with delivery status, and the one-client-per-project rule. Existing projects that already have several clients are left unchanged; the editor shows a notice with their number. Until it is run, choosing a project's client reports that the database needs updating, and meeting invitation email is not sent.

## 2. Netlify

### Free plan, before you start

| Limit | Value (credit-based free plan) |
|---|---|
| Monthly credits | 300; when used up, all sites pause until the next cycle or an upgrade |
| Production deploy | 15 credits each, so about 20 a month with nothing else. Previews and branch deploys cost none |
| Compute, bandwidth, requests | 10 per GB-hour, 20 per GB, 2 per 10,000 requests |
| Server function time | 60 seconds; scheduled functions 30 seconds |
| Response size | 6 MB, or 20 MB when streamed |
| Function region | Ohio. Choosing another region needs a paid plan |

The database is in Tokyo (`ap-northeast-1`), so every database step from Ohio costs a long round trip. The app now needs far fewer of them per page (see the [report](stabilization-report.md#performance)).

### Steps

1. <https://app.netlify.com> → **Add new project → Import an existing project** → GitHub → `ManeetSri/ProjectPulse`, branch `main`. Keep the detected Next.js settings; `netlify.toml` sets the build command, and `.nvmrc` selects Node 24. Do not add the Next.js plugin by hand and do not add redirects.
2. Before the first deploy, add the variables: **Project configuration → Environment variables → Add a variable → Import from a .env file**. This copies the values you already have, without `DEMO_PASSWORD`:

```bash
(grep -E '^(NEXT_PUBLIC_SUPABASE_|SUPABASE_SECRET_KEY=|NEXT_PUBLIC_FIREBASE_|FIREBASE_|SMTP_|EMAIL_ENABLED=)' .env.local; printf '\nCRON_SECRET=%s\n' "$(openssl rand -hex 32)") | pbcopy
```

3. Deploy. Then add `APP_BASE_URL` and `NEXT_PUBLIC_SITE_URL` with the resulting `https://….netlify.app` address, and redeploy.
4. If the function log reports an older Node version, set `AWS_LAMBDA_JS_RUNTIME` to `nodejs24.x` in the same screen.

### Environment variables

| Variable | Kind | Needed for |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | public, built in | everything |
| `SUPABASE_SECRET_KEY` | **secret** | email, push, invitations, file cleanup |
| `APP_BASE_URL`, `NEXT_PUBLIC_SITE_URL` | public | links in email |
| `CRON_SECRET` | **secret** | the daily run |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `EMAIL_ENABLED` | setting | email |
| `SMTP_USER`, `SMTP_PASS` | **secret** | email |
| `SUPABASE_SEND_EMAIL_HOOK_SECRET` | **secret** | sign-up, reset and email-change messages |
| `NEXT_PUBLIC_FIREBASE_*` (web app config and VAPID key) | public, built in | push |
| `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | **secret** | sending push |

Add these in the Netlify interface so the server functions receive them; values in `netlify.toml` do not reach functions. Never give a secret a `NEXT_PUBLIC_` name. `DEMO_PASSWORD` stays on your computer. Public values are built into the app, so redeploy after changing them.

### After the first deploy

Add the Netlify address in Supabase → Authentication → URL Configuration: **Site URL** `https://YOUR-SITE.netlify.app`, **Redirect URLs** `https://YOUR-SITE.netlify.app/**` and `http://localhost:3000/**`. Keep the Vercel entries until you retire Vercel.

Then check, by typing each address and by refreshing: sign in and out, `/dashboard` while signed out, a task opened from a link, a file upload and download, a data export, the audit log download, `/manifest.webmanifest` and `/firebase-messaging-sw.js`. Push permission is per address, so people enable it again on the new one.

### Rollback

Vercel stays configured (`vercel.json`). It also deploys from `main`, so a push updates both; to go back, point Supabase's Site URL at the Vercel address again. Delete the Vercel project only after Netlify has been verified.

## 3. Gmail SMTP

Mail is sent with Nodemailer through `smtp.gmail.com`, signed in with a Google **App Password**.

### Create the App Password

1. Use the Google account that will send, and switch on **2-Step Verification** (Google Account → Security). Google requires it for app passwords.
2. Open <https://myaccount.google.com/apppasswords>, create one named ProjectPulse, and copy the 16 letters.

Google's help page says app passwords "aren't recommended and are unnecessary in most cases". The option is missing if 2-Step Verification uses only security keys, for work or school accounts that disallow it, and with Advanced Protection. Changing the account password revokes every app password.

### Settings

Put these in `.env.local` (and later in Netlify):

| Variable | Value |
|---|---|
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `587` |
| `SMTP_SECURE` | `false` (the connection is upgraded with STARTTLS, and never used without it) |
| `SMTP_USER` | the sending address |
| `SMTP_PASS` | the App Password, never the account password |
| `SMTP_FROM` | `ProjectPulse <the sending address>` |
| `EMAIL_ENABLED` | `true` |

`SUPABASE_SECRET_KEY` is also needed: every email is recorded before it is sent.

### Check and test

This connects and signs in without sending anything:

```bash
npm run email:check
```

This sends one real message with a calendar file. Use an address of your own:

```bash
npm run email:send -- you@example.org
```

### Limits and behaviour

- A personal Gmail account sends to about 500 recipients a day; Google Workspace allows more. Check Google's current limits.
- "Accepted" means the mail server took the message. Bounces arrive in the sender's inbox; the app does not read mail, so it cannot show delivery or bounces.
- Temporary refusals are retried. If the connection is lost after a message was handed over, it is recorded as failed and **not** repeated by itself; check the Sent folder before pressing Retry.
- Invitations are limited to 30 per workspace per hour and 5 per address per day; repeated requests to the email endpoints are slowed.

### If you set up the earlier Gmail API version

Remove `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_REDIRECT_URI`, `GMAIL_SENDER_EMAIL`, `EMAIL_PROVIDER` and `EMAIL_FROM_NAME` from `.env.local` and Netlify; nothing reads them. In Google Cloud you can delete the OAuth client.

## 4. Sign-up, password reset and email change

Supabase Auth keeps owning these flows. Its **Send Email hook** hands each message to the app, which sends it over the same SMTP settings.

1. Deploy with the SMTP variables first. The hook needs a public address, so it cannot reach `localhost`.
2. Supabase → **Authentication → Hooks → Add hook → Send Email** → HTTPS → `https://YOUR-SITE.netlify.app/api/auth/email-hook` → generate a secret.
3. Put that secret in Netlify as `SUPABASE_SEND_EMAIL_HOOK_SECRET`, redeploy, then enable the hook.
4. Authentication → Emails → switch on the **Password changed** and **Email address changed** security notices. Keep **Confirm email** and **Secure email change** on, and **Secure password change** off.
5. Create a test account with an address you can read.

The hook applies to the whole Supabase project, including local development, and Supabase waits only five seconds. If the site is down, paused or slow to start, sign-up and reset email fail.

**Alternative without the hook:** under Authentication → Emails → SMTP Settings, enter the same host, port 587, user and App Password, and paste the templates from `supabase/templates/`. Supabase then sends these messages itself; the app's logs do not show them.

## 5. Firebase (web push)

Create a free project with a web app, a Web Push key pair and a service account. Copy the web values into the `NEXT_PUBLIC_FIREBASE_*` variables, and `client_email` and `private_key` (keeping the `\n` sequences) into `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY`. Delete the downloaded file; never commit it. Then open **Settings → My notifications → Enable push → Send test**.

## 6. Test data

```bash
npm run data:report
```

Lists what qualifies as test data: demo-flagged workspaces, demo accounts, workspaces you name with `--workspace <id>`, and stored files whose workspace no longer exists. Nothing changes. It prints a code; deletion needs that exact code:

```bash
npm run data:reset -- --confirm CODE
```

Everything about to be removed is first written to `.backups/` (not committed). Audit records are append-only and are always kept.
