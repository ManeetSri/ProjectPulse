# Setup: database upgrade, Brevo, Supabase email, Firebase, Vercel

Free plans only. No custom domain is needed or assumed. Do the sections in order. Nothing here has been done for you: no account was created or connected, nothing was deployed, and no real email was sent.

## 1. Upgrade the database (migration 14)

`supabase/upgrade.sql` has been generated. Paste it into Supabase → SQL Editor and run it once.

```bash
pbcopy < supabase/upgrade.sql
```

If you need to generate it again:

```bash
npm run db:bundle -- --from 20261205
```

It only adds: an email outbox, suppression and event tables, an email column on notification preferences, a delivery status on invitations, and triggers that queue mail. Until it is run, invitations still work and the email preference column stays hidden, but no notification email is queued.

## 2. Brevo

### Can you send without your own domain?

What Brevo's documentation says, as of 3 December 2026:

- A sender address must be added and verified in Brevo.
- A free mailbox domain such as `gmail.com` **cannot be authenticated**. Brevo's help centre says it replaces such a domain in the From line with its own (`…@…brevosend.com`), and describes this as temporary help with deliverability.
- Brevo recommends authenticating your own domain for reliable delivery.

So a verified Gmail address is expected to work as a sender, with a rewritten From address and a higher chance of landing in spam. **Whether your account may send transactional mail is not proven until a test message arrives.** The help-centre pages refused automated reading, so confirm the points above in your dashboard. If Brevo refuses to send for your account without a domain, live email stays blocked; do not work around it.

### Steps

1. Create a free account at <https://app.brevo.com>. Free plan: about 300 emails a day (confirm on Brevo's pricing page).
2. **Senders, domains & dedicated IPs → Senders → Add a sender.** Use a mailbox you control. Enter the code Brevo emails to it.
3. **SMTP & API → API keys → Generate a new API key.** It starts with `xkeysib-`. This is `BREVO_API_KEY`.
4. **SMTP & API → SMTP.** Copy the **Login** shown there (`BREVO_SMTP_LOGIN`) and generate an **SMTP key** (`xsmtpsib-…`, `BREVO_SMTP_KEY`). The two kinds of key are not interchangeable.
5. If Brevo says transactional email is not activated, ask Brevo support to activate it.
6. **Security → Authorised IPs.** If blocking of unknown IP addresses is switched on, sending from Vercel and from Supabase will be refused, because their addresses change. Changing this lowers a protection on your Brevo account, so decide deliberately; keep the keys secret and rotate them if exposed.
7. If your account offers link tracking settings for transactional mail, turn tracking off: rewritten confirmation links are a common cause of broken sign-up links.
8. Put the values in `.env.local`, set `EMAIL_ENABLED=true`, then check them:

```bash
npm run email:check
```

9. Send one real test to a mailbox you can read, and confirm it arrives:

```bash
npm run email:send -- you@example.org
```

### Delivery events (after deployment)

Set `BREVO_WEBHOOK_TOKEN` (24 or more random characters) in both `.env.local` and Vercel, and `APP_BASE_URL` in `.env.local` to the public address. This shows what would be created:

```bash
npm run email:webhook
```

Add `-- --confirm` to create it in your Brevo account. Brevo does not sign webhook requests, so the endpoint accepts only requests carrying your token. Send a test message afterwards and check that the invitation list shows **Delivered**; if it stays on **Accepted**, look at the Vercel log for `/api/webhooks/brevo`.

## 3. Supabase Auth

Supabase keeps owning sign-up, confirmation, password reset and email change. Brevo only delivers those messages.

### Custom SMTP (Authentication → Emails → SMTP Settings)

| Field | Value |
|---|---|
| Enable custom SMTP | On |
| Sender email | The verified Brevo sender (same as `EMAIL_FROM`) |
| Sender name | `ProjectPulse` |
| Host | `smtp-relay.brevo.com` |
| Port | `587` (STARTTLS), or `465` (SSL/TLS) |
| Username | The **Login** on Brevo's SMTP tab (`BREVO_SMTP_LOGIN`) |
| Password | The **SMTP key** (`BREVO_SMTP_KEY`), never the API key |
| Minimum interval per user | `60` seconds (default) |

Supabase then allows 30 auth emails an hour by default (Authentication → Rate Limits). Without custom SMTP, Supabase's own sender delivers only to members of your Supabase organisation, about 2 an hour, so real-mailbox tests will fail.

### Templates (Authentication → Emails → Templates)

Paste the subject and file for each row listed in [`supabase/templates/README.md`](../supabase/templates/README.md), and switch on the two security notices (**Password changed**, **Email address changed**). Regenerate the files after changing the design:

```bash
npm run email:templates
```

Keep **Confirm email** and **Secure email change** on. Leave **Secure password change** (re-authentication) off: the app has no screen for that code.

### URL configuration (Authentication → URL Configuration)

| Setting | Value |
|---|---|
| Site URL | `https://YOUR-APP.vercel.app` |
| Redirect URLs | `http://localhost:3000/**` |
| | `https://YOUR-APP.vercel.app/**` |
| | `https://*-YOUR-TEAM-SLUG.vercel.app/**` (preview deployments, optional) |

Confirmation and reset links must be opened in the same browser that requested them. Some mail scanners open links and use them up; if people report "invalid or expired" on first click, see Supabase's email template guide on link prefetching.

## 4. Firebase (web push)

1. <https://console.firebase.google.com> → create a project (Spark, free) → add a **Web app**.
2. Copy `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId` into the matching `NEXT_PUBLIC_FIREBASE_*` variables. These are public by design.
3. **Project settings → Cloud Messaging → Web Push certificates → Generate key pair** → `NEXT_PUBLIC_FIREBASE_VAPID_KEY`. If Cloud Messaging API (V1) shows as disabled there, enable it.
4. **Project settings → Service accounts → Generate new private key.** From the JSON, copy `client_email` → `FIREBASE_CLIENT_EMAIL` and `private_key` (with its `\n` sequences) → `FIREBASE_PRIVATE_KEY`. Delete the file afterwards; never commit it.
5. `SUPABASE_SECRET_KEY` must also be set.
6. Rebuild (public values are built in), open **Settings → My notifications**, press **Enable push**, then **Send test**.

On iPhone and iPad, push works only after adding ProjectPulse to the Home Screen.

## 5. Vercel

### Before you start

Vercel's terms limit the free **Hobby** plan to personal or non-commercial use. If ProjectPulse will be used commercially, including as a work tool for a paying business, check [Vercel's terms](https://vercel.com/legal/terms) first; that use needs a paid plan or another host.

### Steps

1. The repository is on GitHub, and the app is merged into `main`.
2. <https://vercel.com/new> → import the repository. Keep the root directory at its default and leave the build command and output directory without overrides. `vercel.json` selects the **Next.js** framework, so a project first imported with the **Other** preset (for example while `main` was still empty) builds correctly too. Node 22 comes from `package.json`.
3. Add the variables below **before** the first deployment, then deploy.
4. Put the resulting `https://….vercel.app` address into `APP_BASE_URL` and `NEXT_PUBLIC_SITE_URL` (Production), into Supabase's URL configuration, and redeploy.
5. Choose a function region near your Supabase project (Project → Settings → Functions).

`vercel.json` contains one daily scheduled call to `/api/cron/deliver` (meeting reminders and email retries). The free plan allows daily schedules only, at some point within the hour; 02:00 UTC is configured. Vercel sends `CRON_SECRET` with it. Delivery also happens whenever someone uses the app. For reminders closer to the meeting, `supabase/optional/reminders_cron.sql` can create them in the database more often.

Preview deployments are protected by Vercel sign-in by default, so invitation links and webhooks pointing at a preview will not work for outsiders. The production domain is public.

### Environment variables

Never copy development secrets into production without deciding to. "Secret" values must not start with `NEXT_PUBLIC_`.

| Variable | Secret | Local | Preview | Production |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | no | yes | yes | yes |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | no | yes | yes | yes |
| `SUPABASE_SECRET_KEY` | **yes** | yes | optional | yes |
| `APP_BASE_URL` | no | `http://localhost:3000` | leave empty | the production address |
| `NEXT_PUBLIC_SITE_URL` | no | `http://localhost:3000` | leave empty | the production address |
| `EMAIL_ENABLED` | no | `false` unless testing | `false` | `true` |
| `EMAIL_PROVIDER` | no | `brevo` | – | `brevo` |
| `EMAIL_FROM` | no | verified sender | – | verified sender |
| `EMAIL_FROM_NAME` | no | `ProjectPulse` | – | `ProjectPulse` |
| `BREVO_API_KEY` | **yes** | when testing | – | yes |
| `BREVO_SMTP_LOGIN`, `BREVO_SMTP_KEY` | **yes** | for `email:check` | – | not needed (typed into Supabase) |
| `BREVO_WEBHOOK_TOKEN` | **yes** | for `email:webhook` | – | yes |
| `CRON_SECRET` | **yes** | – | – | yes |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `…_AUTH_DOMAIN`, `…_PROJECT_ID`, `…_STORAGE_BUCKET`, `…_MESSAGING_SENDER_ID`, `…_APP_ID`, `…_VAPID_KEY` | no | for push | optional | for push |
| `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | **yes** | for push | optional | for push |
| `DEMO_PASSWORD` | **yes** | for seeding | never | never |

With a Preview environment pointing at the same Supabase project as production, preview users act on real data. Use a second Supabase project for previews if that matters.

### If pages return 404 but icons load

Vercel is serving `public/` as a static site instead of building Next.js. Check that the deployed commit contains `"framework": "nextjs"` in `vercel.json`, and that Settings → Build and Deployment has no **Output Directory** override. Then redeploy.

### After deploying, check

Sign in and out; open a file download; run a data export (the route allows 60 seconds); download the audit log; confirm `/favicon.ico`, `/manifest.webmanifest` and `/firebase-messaging-sw.js` load; in Vercel → Logs look for lines starting `[config]`, which name any missing setting.

## 6. DNS

None. No custom domain is required for hosting. Domain authentication for email is not possible without a domain.
