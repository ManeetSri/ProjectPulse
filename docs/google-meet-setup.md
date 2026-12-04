# Google Meet: setup, test results and limits

4 December 2026. Google Meet is the only provider for new meetings. **Built and tested against a local stand-in for Google. No real Google Calendar event has been created, so no provider test is marked passed.** Audit and design: [google-meet-plan.md](google-meet-plan.md).

## 1. Google Cloud project

Use the Google account that will own every meeting, or a project it can approve.

1. At console.cloud.google.com create a project.
2. **APIs & Services → Library**: enable **Google Calendar API**.
3. **Google Auth Platform → Branding**: app name and support email.
4. **Audience**: user type **External**. Then set publishing status to **In production**. Left in "Testing", Google expires the refresh token after 7 days and meetings stop syncing.
5. **Data access**: add `openid`, `.../auth/userinfo.email` and `https://www.googleapis.com/auth/calendar.events.owned`. This page labels each scope as non-sensitive, sensitive or restricted; note what it says for the calendar scope.
6. **Clients → Create client → Web application**. Authorised redirect URIs, exactly:
   - `http://localhost:3000/api/google/callback`
   - `https://YOUR-SITE.netlify.app/api/google/callback`

## 2. Settings

Server only. Locally in `.env.local`, on Netlify under environment variables.

| Name | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | from the OAuth client |
| `GOOGLE_CLIENT_SECRET` | from the OAuth client (secret) |
| `GOOGLE_TOKEN_KEY` | `openssl rand -base64 32` (secret). Changing it means connecting again |
| `APP_BASE_URL` | the address of the app; the redirect URI is built from it |
| `SUPABASE_SECRET_KEY` | required: tokens and delivery use it |
| `CRON_SECRET` | required for the ten-minute retry run |

Leave `GOOGLE_API_BASE` unset. It exists for tests and accepts only an address on the same computer.

## 3. Database

One new migration, `20261208000020_google_meet.sql`. It only adds: existing meetings keep their links and behaviour. It changes who may schedule (clients can on their projects; Developers and QA can never be granted it) and turns off any workspace override that allowed Developers or QA to.

```bash
npm run db:bundle -- --from 20261208
```

Back up, paste `supabase/upgrade.sql` into Supabase → SQL Editor, run it once, and use the new code with it.

## 4. Connect

Sign in as an account named with `npm run admin:grant` that is a workspace owner or admin. **Settings → Google Meet → Connect Google account**, choose the central account, accept the "unverified app" warning (Advanced → continue) and leave the calendar permission ticked.

## 5. How it behaves

- One central account organises everything. The person who schedules is the ProjectPulse organiser; the event is not in their own Google calendar.
- Admins and managers schedule; clients schedule and manage their own on assigned projects; Developers and QA send a meeting request that a manager approves, declines or answers with another time. Nothing reaches Google before approval.
- A meeting shows **Setting up** and has no Join button until Google's link is stored.
- Recurrence: daily, weekly (several days), monthly (date or first to last weekday), ending on a date or after 2–100 occurrences, as one Google recurring event with one Meet link.
- Changing or cancelling asks whether it is this occurrence or the whole series, and says which meetings are affected.
- Google sends the invitations. ProjectPulse's own calendar email is not sent for these meetings. Unverified or refused addresses are left off Google's event and listed on the meeting; those people still get the in-app notice. Guests cannot see each other's addresses or add others.
- Retries are safe: the event id is derived from the meeting, so a repeated attempt updates the same event. Failures back off, stop after eight attempts, tell the organiser and can be retried. A revoked or expired connection pauses everything and asks for reconnection.

## 6. Test results

| Scenario | Against the local stand-in | Against real Google |
|---|---|---|
| OAuth connection; sealed tokens; refresh; revoked grant | Passed (tests and browser) | **Not tested** |
| One-time creation, unique conference, pending link | Passed | **Not tested** |
| Meet link opens a real call | – | **Not tested** |
| Calendar invitations arrive | Request parameters checked (`sendUpdates=all`) | **Not tested** |
| Attendees, outside guests, unverified left off, answers kept | Passed | **Not tested** |
| Update, cancellation, restore from trash | Passed | **Not tested** |
| Daily, weekly, monthly rules; time zones and clock changes | Passed (database) | **Not tested** |
| Series change; single occurrence cancel and change | Passed (single cancel also in browser) | **Not tested** |
| Request → approval → scheduled meeting | Passed (tests and browser) | – |
| Developer/QA direct scheduling refused; manager and client limits | Passed (tests) | – |
| Duplicate submission, invalid email, outage, lost reply | Passed | **Not tested** |

Suite: 275 of 275 on Node 24.23.0; type-check, lint and `next build` passed. Every page was requested as eight identities with no server errors. Not tested: Netlify build or scheduled run, real mailboxes, mobile layout of the new screens, dark theme, screen readers.

### Real checks to run after connecting

1. Schedule a meeting 10 minutes ahead with one outside guest. Confirm the event in the central account's calendar, the Meet link, and the invitation email.
2. **Join as that guest while nobody is signed in as the central account.** Do this once with a Google account at the invited address and once with a non-Google address. Google requires people without a Google sign-in to be admitted by the organiser or someone in the call, and does not document whether invited users can start without the host. If guests are stuck, decide how meetings will be hosted before relying on this.
3. Change the time, then cancel; check the guest's calendar both times.
4. Create a weekly series; cancel one occurrence; edit the series; cancel the series.
5. Leave it more than an hour and make another change, to exercise token refresh.

## 7. Limits and what remains

- A free Gmail account ends calls of three or more people at **60 minutes**, allows 100 participants and has no co-hosts.
- Changes made directly in Google Calendar, and guests' replies there, are **not** read back into ProjectPulse.
- "This and following occurrences" is not offered. A change to a whole series also moves its past entries in Google Calendar; ProjectPulse keeps its past records.
- Whoever can sign in to the central account sees every workspace's meetings and attendees.
- Data export does not yet include series, outside guests or meeting requests.
- **Google verification:** one account authorising an unverified app is within Google's allowance for apps with fewer than 100 users, after a warning screen. Verification would need a homepage and privacy policy on a domain you own and can prove in Search Console; a `netlify.app` address is unlikely to qualify.
- **Privacy policy:** `/privacy` should say that meeting details and attendee addresses are sent to Google Calendar. The text has not been changed; it is yours to approve.
- On Netlify the ten-minute run uses some of the free monthly credits.
