# Setup: database upgrade, Netlify, Gmail, Supabase email, Firebase

Free plans only. Nothing here has been done for you: no account was created or connected, no Netlify site exists yet, and no real email was sent. Figures about Netlify, Google and Supabase were read from their documentation on 3 December 2026; check them again before relying on them.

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
(grep -E '^(NEXT_PUBLIC_SUPABASE_|SUPABASE_SECRET_KEY=|NEXT_PUBLIC_FIREBASE_|FIREBASE_)' .env.local; printf '\nCRON_SECRET=%s\nEMAIL_ENABLED=false\n' "$(openssl rand -hex 32)") | pbcopy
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
| `EMAIL_ENABLED`, `EMAIL_PROVIDER=gmail`, `GMAIL_SENDER_EMAIL`, `EMAIL_FROM_NAME` | setting | email |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | **secret** | email |
| `SUPABASE_SEND_EMAIL_HOOK_SECRET` | **secret** | sign-up, reset and email-change messages |
| `NEXT_PUBLIC_FIREBASE_*` (web app config and VAPID key) | public, built in | push |
| `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | **secret** | sending push |

Never give a secret a `NEXT_PUBLIC_` name. `DEMO_PASSWORD` and `GOOGLE_REDIRECT_URI` stay on your computer. Public values are built into the app, so redeploy after changing them.

### After the first deploy

Add the Netlify address in Supabase → Authentication → URL Configuration: **Site URL** `https://YOUR-SITE.netlify.app`, **Redirect URLs** `https://YOUR-SITE.netlify.app/**` and `http://localhost:3000/**`. Keep the Vercel entries until you retire Vercel.

Then check, by typing each address and by refreshing: sign in and out, `/dashboard` while signed out, a task opened from a link, a file upload and download, a data export, the audit log download, `/manifest.webmanifest` and `/firebase-messaging-sw.js`. Push permission is per address, so people enable it again on the new one.

### Rollback

Vercel stays configured (`vercel.json`). It also deploys from `main`, so a push updates both; to go back, point Supabase's Site URL at the Vercel address again. Delete the Vercel project only after Netlify has been verified.

## 3. Gmail

### Google Cloud, once

1. <https://console.cloud.google.com> → create a project → **APIs & Services → Library** → enable **Gmail API**.
2. **Google Auth Platform**: fill in branding; audience **External**. The app serves public pages at `/privacy` and `/terms` for the privacy policy and terms of service links; fill in `src/lib/legal.ts` first.
3. Set the publishing status to **In production**. While it is **Testing**, Google expires the refresh token after 7 days and email stops.
4. **Clients → Create client → Desktop app.** Put the ID and secret in `.env.local` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and set `GMAIL_SENDER_EMAIL` to the account that will send.

### Authorise and test

```bash
npm run email:auth
```

Open the address it prints, sign in as the sender and allow sending. The refresh token is written to `.env.local` and never displayed. Google shows an "unverified app" warning: sensitive scopes such as `gmail.send` need verification for public use, and verification requires a domain you own. Google's help centre says personal use, or fewer than 100 users, does not require it; only your sender account authorises this app. If Google refuses your account, email stays blocked; do not work around it.

```bash
npm run email:check
```

```bash
npm run email:send -- you@example.org
```

Confirm the message and its calendar file arrive (check spam). Then copy the four Google values and `EMAIL_ENABLED=true` into Netlify.

### Limits and behaviour

- A personal Gmail account sends to about 500 recipients a day; Google Workspace about 2,000 messages. The API allows roughly 60 messages a minute.
- "Accepted" means Gmail took the message. Bounces arrive in the sender's inbox; the app does not read mail, so it cannot show delivery or bounces.
- Gmail has no duplicate protection. If a send ends without an answer, the app records it as failed and does **not** repeat it by itself; check the Sent folder before pressing Retry.
- The refresh token stops working if you revoke access, change the account's password, or leave it unused for six months. Run `npm run email:auth` again.

## 4. Sign-up, password reset and email change

Supabase Auth keeps owning these flows. Its **Send Email hook** hands each message to the app, which sends it through Gmail.

1. Deploy with the Gmail variables first. The hook needs a public address, so it cannot reach `localhost`.
2. Supabase → **Authentication → Hooks → Add hook → Send Email** → HTTPS → `https://YOUR-SITE.netlify.app/api/auth/email-hook` → generate a secret.
3. Put that secret in Netlify as `SUPABASE_SEND_EMAIL_HOOK_SECRET`, redeploy, then enable the hook.
4. Authentication → Emails → switch on the **Password changed** and **Email address changed** security notices. Keep **Confirm email** and **Secure email change** on, and **Secure password change** off.
5. Create a test account with an address you can read.

The hook applies to the whole Supabase project, including local development, and Supabase waits only five seconds. If the site is down or paused, sign-up and reset email fail; disabling the hook returns to Supabase's built-in sender, which delivers only to members of your Supabase organisation.

`supabase/templates/` holds the same designs for pasting into the dashboard, for use with custom SMTP instead of the hook.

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
