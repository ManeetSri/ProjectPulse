# Google Meet as the only meeting provider: audit and plan

4 December 2026. What was built and tested is in [google-meet-setup.md](google-meet-setup.md).

## What exists today

| Area | Today | Gap |
|---|---|---|
| Storage | `meetings`, `meeting_participants`, `meeting_notes`, `action_items`, `meeting_invitations` | No provider, sync state, recurrence, series or external guests |
| Link | A person pastes any `https` link | No Google integration |
| Scheduling | `save_meeting` needs `meeting.create` (admins, managers) | Clients cannot schedule; an admin can grant Developers and QA `meeting.create` from the Roles screen |
| Editing | The table can also be updated directly (cancel does this) | Anything that must reach Google has to start in the database, not in a screen |
| Invitations | Our own `.ics` email over Gmail SMTP | Would duplicate Google's invitations |
| Requests | None (clients have a general request with type "Meeting") | Developer and QA meeting requests |
| Views | Upcoming, Past, All, Action items; calendar with month, week, day, agenda | Today, Requests, Recurring, Cancelled; richer cards |
| Background work | One scheduled run a day | Too slow to retry or to finish a pending Meet link |

## Facts from Google's documentation that shape the design

- A conference is requested with `conferenceDataVersion=1` and `createRequest`; its status is `pending`, `success` or `failure`.
- The caller may choose the event id (letters a–v and digits); inserting it twice returns `409 duplicate`. This is what makes retries safe.
- Scope `calendar.events.owned` covers events on calendars the account owns.
- **A consent screen left in "Testing" issues refresh tokens that expire after 7 days.** It must be published ("In production"). One account authorising an unverified app is within Google's limited-audience allowance; it clicks through a warning.
- **A free Gmail account ends meetings of three or more people at 60 minutes**, allows 100 participants, and cannot add co-hosts.
- **Guests who are not signed in to a Google account must be let in by the organiser or someone already in the call.** Nobody will normally be signed in as the central account. Google does not document whether invited Google users can start a meeting without the host. This has to be tried with a real account.
- Whether these scopes are classed "sensitive" is shown in the Cloud Console; the pages read did not state it. A `netlify.app` address is unlikely to pass Google verification, which needs a domain you own.

## Design

1. **One connection for the installation.** Because it serves every workspace, only an account the operator has named (`npm run admin:grant`) that is also a workspace owner or admin may connect, reconnect or disconnect it. Tokens are encrypted and readable by the server only.
2. **The database decides, the server delivers.** Creating, changing or cancelling a meeting marks it for synchronisation in the same transaction. A server worker performs the Google call with the event id derived from the meeting, then records the result. Retries cannot create a second event.
3. **A meeting is "scheduled" only once its Meet link is stored.** Until then it shows "Setting up" and no Join button.
4. **Recurring meetings** become one Google recurring event (an RRULE) and one ProjectPulse meeting per occurrence, so notes, actions and permissions work per occurrence. A series needs an end date or a count, at most 100 occurrences.
5. **Google sends the invitations.** Our `.ics` email is not sent for Google meetings. Addresses that may not be emailed are left off the Google event and told in the app. Guests cannot see each other's addresses.
6. **Permissions.** Admins and managers schedule; clients schedule and manage their own on assigned projects; Developers and QA request, and cannot be granted direct scheduling.
7. **Existing meetings are kept** with their pasted links and behave as before. New meetings use Google Meet only. While Google is not connected, new meetings cannot be scheduled and the screen says why.

## Stages

1. Database migration (additive).
2. Google connection, token storage and Calendar client.
3. Synchronisation, retries and recurrence.
4. Meeting requests and permissions.
5. Scheduling form and meeting screens.
6. Tests against a local stand-in for Google, browser checks, documentation.

No destructive database change is planned. Tests against a real Google account wait for your Google Cloud client and sign-in.
