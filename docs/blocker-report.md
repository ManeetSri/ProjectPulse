# Final blocker report

> Superseded by the [stabilization report](stabilization-report.md). Brevo has since been replaced by the Gmail API and the hosting target is Netlify; this page records the earlier state.

Date: 3 December 2026. Nothing was deployed, no account was created or connected, and no real email or push message was sent. Migration 14 was applied to the live database by the owner after the first version of this report.

**Update, 3 December 2026, afternoon:** the owner created the Vercel project and merged the app into `main`. At 14:52 IST `https://project-pulse-ten-iota.vercel.app` served only the files in `public/`: `favicon.ico`, `favicon.svg`, `apple-touch-icon.png`, the two icons tried and the service worker returned 200, while `/`, `/login`, `/signup`, `/dashboard`, `/manifest.webmanifest` and `/api/cron/deliver` returned 404. The likely cause is a framework preset of **Other**, fixed in the project when it was imported before `main` held the app. `vercel.json` now sets `"framework": "nextjs"`. Firebase variables are now present in the local settings file and the private key parses; no push message has been sent.

**Second update, 3 December 2026:** the fix and the Vercel settings were deployed. On the live address `/login`, `/signup`, `/forgot-password`, the favicons, a 192 px icon, the manifest and the service worker returned 200; `/` and `/dashboard` redirected to sign-in; the scheduled route and the three signed-in API routes returned 401 without credentials; the unconfigured webhook returned 503. The scripts loaded by the public pages use the same Supabase project as the local settings and contain none of the Supabase secret key, the Firebase service account address, the demo password or a private key. The project held no accounts at that time. Signed-in features, downloads and exports have not been tested on the live site.

## Blockers

| Blocker | Implementation | Verification | Status |
|---|---|---|---|
| Brevo integration | HTTP API client, central service, outbox with retries and duplicate protection, delivery webhook, suppression, scheduled run, setup script. The earlier Resend code is removed | Automated tests with a stubbed network and the real migrations. No call reached Brevo: no key is configured | **BLOCKED** (account and key) |
| Sender verification | Settings are validated; `npm run email:check` reads the sender status from your account | Documentation only (see 5). Nothing verified on an account | **BLOCKED** |
| Email templates | One layout built from the dashboard's colours and mark; 15 application samples and 5 Supabase templates, each with plain text | Rendered in the browser, light and dark; no horizontal overflow at 320, 375 and 760 px for all 20; long names and missing values checked. Real mail clients not tested | **PASS** (rendered review) |
| Supabase SMTP | Exact values and generated templates documented; the script can test the SMTP login | No authentication email sent | **BLOCKED** |
| Firebase push | Registration, refresh, cleanup, worker, server sending, test button | Unit tests only, including the real worker file in a simulated worker scope. In the browser the worker registered at `/`, and the app reports push as not set up | **BLOCKED** (Firebase project) |
| Vercel migration | Netlify configuration removed, Vercel configuration added and now selects Next.js, large download streamed | Local production build; live public pages, assets and signed-out route checks (see the second update). Signed-in features not yet tested live | **PASS** (deployment and public checks) |
| Signup | Template, redirect and clearer messages | Not run | **BLOCKED** (real mailbox) |
| Password reset | Template, session cleanup | Not run | **BLOCKED** (real mailbox) |
| Invitation acceptance | Brevo email, delivery status | Database rules tested automatically; email path not run | **BLOCKED** (real mailbox) |
| Email change | Templates, other sessions ended after confirmation | Not run | **BLOCKED** (real mailbox) |
| Screen reader | Code-level fixes and a checklist | No VoiceOver or NVDA session | **BLOCKED** (manual session) |
| Favicon | The existing green "P" mark as ICO, SVG, 16, 32, 180, 192, 512, maskable and badge images, with a web app manifest | All URLs return 200 on the production build; page head links to them; sizes tested; images inspected. Look at your own tab and bookmark once to confirm | **PASS** |

Related documents: setup guide (since replaced), [mailbox tests](mailbox-tests.md), [screen reader report](screen-reader-report.md).

## 1. Files

**Created**
- `supabase/migrations/20261205000014_email_delivery.sql`, `supabase/templates/`
- `src/lib/email/` (config, brevo, layout, templates, compose, queue, dispatch, service, webhook)
- `src/lib/{app-url,deliveries,delivery-flush,push-plan,push-registration,row-stream,startup-check}.ts`, `src/instrumentation.ts`
- `src/app/api/{notifications/dispatch,webhooks/brevo,cron/deliver,push/test}/route.ts`, `src/app/manifest.ts`, `src/components/push-bridge.tsx`
- `public/favicon.ico`, `public/favicon.svg`, `public/apple-touch-icon.png`, `public/icons/`
- `scripts/{email-preview,email-samples,email-templates,email-setup}.ts`, `scripts/icons.mjs`
- `tests/{email,email-db,push,deployment}.test.ts`, `vercel.json`
- `docs/{vercel-and-email-setup,mailbox-tests,screen-reader-report,blocker-report}.md`

**Modified:** `.env.example`, `.gitignore`, `README.md`, `package.json`, `next.config.ts`, `public/firebase-messaging-sw.js`, `src/proxy.ts`; the invitation email, audit export and auth callback routes; root layout, invitation page, settings page, two loading views; auth forms, account, settings, members, bugs, task and bug dialogs, form, feedback, UI, shell and notification components; `src/lib/{constants,push,push-server}.ts`; `tests/features.test.ts`; `docs/{security,completion-report}.md`.

**Removed:** `netlify.toml`, `src/lib/email-server.ts`, `src/lib/invitation-email.ts`, `src/lib/push-flush.ts`, `src/app/api/push/dispatch/route.ts`.

## Behaviour changes to know about

- Being added to a project by someone else now creates a notification ("Added to a project"), which can also be emailed and pushed.
- Changing your password or confirming a new email address signs out your other devices and removes their push registrations.
- Notification email is on by default for assignments, bug resolution, meetings, new members and project assignment; off for task updates and new bug reports. Each person can change this.

## 2. Netlify and Resend

| Item | Decision |
|---|---|
| `netlify.toml` | Removed. Vercel detects the build and output; Node moved to `engines` (`22.x`); the service worker cache header moved to `next.config.ts` |
| `.netlify/` ignore entry | Replaced with `.vercel/` |
| README deployment section | Rewritten |
| Netlify mentions in `completion-report.md` and `ui-redesign.md` | Kept: they record earlier work |
| Resend client, variables and invitation template | Removed; no Resend package was ever installed |

## 3. Environment variables

Listed with explanations in [`.env.example`](../.env.example), and by environment in the [setup guide](netlify-and-gmail-setup.md#environment-variables).

- Required: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- Server: `SUPABASE_SECRET_KEY`, `APP_BASE_URL`, `NEXT_PUBLIC_SITE_URL`, `CRON_SECRET`
- Email: `EMAIL_ENABLED`, `EMAIL_PROVIDER`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `BREVO_API_KEY`, `BREVO_SMTP_LOGIN`, `BREVO_SMTP_KEY`, `BREVO_WEBHOOK_TOKEN`
- Push: `NEXT_PUBLIC_FIREBASE_{API_KEY,AUTH_DOMAIN,PROJECT_ID,STORAGE_BUCKET,MESSAGING_SENDER_ID,APP_ID,VAPID_KEY}`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
- Seeding only: `DEMO_PASSWORD`

## 4. Brevo dashboard

[Setup guide, section 2](netlify-and-gmail-setup.md#2-brevo): add and verify a sender, create an API key, create an SMTP key, confirm transactional sending is activated, review authorised IPs, then run `npm run email:check` and `npm run email:send -- <address>`.

## 5. Can the sender work without a custom domain?

**Not confirmed for your account.** Brevo's help centre (read through search results, because it refused direct automated reading) says free mailbox domains such as Gmail cannot be authenticated and that Brevo replaces them in the From line with a `brevosend.com` address, describing this as temporary. Its developer documentation says the sender must be registered and verified, lists errors for accounts still under validation and for senders needing domain authentication, and recommends domain authentication for reliable delivery. So a verified Gmail sender is expected to send with a rewritten From address and weaker inbox placement. Only a delivered test message settles it. A `vercel.app` address cannot be a sender, and the configuration check rejects it.

## 6. Supabase SMTP values

Host `smtp-relay.brevo.com`; port `587` (STARTTLS) or `465` (SSL/TLS); username: the Login on Brevo's SMTP tab; password: an SMTP key (not the API key); sender: the verified address; sender name `ProjectPulse`. Templates and URL settings are in the [setup guide, section 3](netlify-and-gmail-setup.md#3-supabase-auth).

## 7. Firebase

A free project with a web app, a Web Push key pair and a service account: [setup guide, section 4](netlify-and-gmail-setup.md#4-firebase-web-push). No service account file is stored in the repository.

| Push scenario | Evidence so far | Real device |
|---|---|---|
| Permission granted, registration, token stored | Code | BLOCKED |
| Permission denied, unsupported or insecure browser | Code: each has its own message | BLOCKED |
| Token refresh and account switch | Unit test of the decision | BLOCKED |
| Sign-out cleanup | Code | BLOCKED |
| Background notification, single copy | Worker test | BLOCKED |
| Foreground message inside the app | Worker test | BLOCKED |
| Click opens the right page, only on this site | Worker test | BLOCKED |
| Dead token removed | Unit test | BLOCKED |
| Server send failure retried | Code: rows are released | BLOCKED |
| Only current members, by preference | Unit test | BLOCKED |

## 8. Vercel

[Setup guide, section 5](netlify-and-gmail-setup.md#5-vercel). The free Hobby plan is limited by Vercel's terms to personal or non-commercial use; check that before using it for a commercial product.

## 9. Tests run

| Check | Result |
|---|---|
| TypeScript (`npm run typecheck`) | Passed |
| Test suite (`npm test`) | 152 of 152 passed, including Brevo client, templates, queue, webhook, email database rules, push, deployment configuration, icons and streaming |
| Production build (`npm run build`) | Passed |
| Lint | **Not run: no linter is configured.** Adding ESLint means downloading packages, which needs your approval |
| Client bundle secrets | Built with unique marker values for the server secrets: none appeared in the 46 client files. The real Supabase secret and demo password are absent |
| Local production server | Icons, manifest and worker 200; worker sent with `no-cache`; webhook 503 unconfigured; cron, invitation email, delivery and push test routes 401 signed out |
| Browser, signed in as demo Owner, database without migration 14 | Settings hide the email column; invitation says email is not configured and revoke is announced; dialog contains live regions and a named project group; audit export streams CSV and JSON |
| Browser, after migration 14 | The four new tables and columns are reachable; settings show the Email column with its defaults and the "not configured" notice; changing a preference persists after reload (changed back) |
| Keyboard | Focus starts in the invite dialog's email field and returns to "Invite member" after closing. Other flows were checked in the previous pass |
| Screen reader | Not run |

## 10. What you need to do

1. ~~Run `supabase/upgrade.sql` (migration 14).~~ Done.
2. Set up Brevo and prove delivery with `npm run email:send`.
3. Set Supabase custom SMTP, templates, security notices and redirect URLs.
4. Create the Firebase project and add its variables.
5. Decide about the Vercel Hobby terms. Create an owner account and test the signed-in features, downloads and exports on the live site.
6. Create the Brevo webhook (`npm run email:webhook -- --confirm`).
7. Run [mailbox-tests.md](mailbox-tests.md) with your mailboxes.
8. Run the [screen reader checklist](screen-reader-report.md#manual-checklist).

## 11. Remaining problems and limits

- Delivery, push, the signed-in live checks and the screen reader pass are all open.
- Firebase has deprecated the web registration-token API the app uses, with no removal date. Moving to Installation IDs needs `firebase-admin` 14.1 or later.
- Brevo only rejects a repeated send for about 30 minutes. The outbox's unique key is the main protection; a send accepted but never recorded could repeat after that window.
- Notification email needs `SUPABASE_SECRET_KEY`. It goes out when someone uses the app, or at the daily scheduled run.
- Failed invitation emails are not retried automatically, because the link is not stored; use **Try again** or create a new link.
- Brevo does not document which header carries a webhook bearer token, so the app also sends and accepts its own header. Confirm with one real event.
- A tracking option for transactional links could not be confirmed in Brevo's documentation.
- Local Node is 20, which `supabase-js` reports as deprecated; deployment is set to 22.

## 12. Evidence for each PASS

- **Email templates:** `npm run email:preview` reproduces the 20 samples; `tests/email.test.ts` checks branding, plain text, escaping, unsafe links, missing values, long names, word spacing, size under 100 KB and intact Supabase variables. The browser review found one defect (spaces lost around bold names), fixed and covered by a test.
- **Favicon:** `tests/deployment.test.ts` checks each referenced file and its pixel size and the ICO's three images; the local production server returned 200 for every icon and the manifest.
