# Real-mailbox test plan

**Status: BLOCKED.** Not run. It needs the Gmail App Password, the Supabase Send Email hook on a deployed address, and mailboxes that you provide. Do not replace any step with a mocked link.

## Preparation

- Sections 1–4 of [netlify-and-gmail-setup.md](netlify-and-gmail-setup.md) done; `npm run email:send` delivered a message.
- Two mailboxes you control and have never used here, **A** and **B**, plus a third address **C** for the email change. Real providers, not disposable ones.
- A workspace created only for this test, for example "QA mailbox". No production data.
- Run it on the address in `APP_BASE_URL`. Open every link in the same browser that started the action, using a separate browser profile per person.

Record date, address used (masked), result and a screenshot for each step. Never paste a link containing a token into a report.

## 1. Sign up (mailbox A)

| # | Step | Expected | Result |
|---|---|---|---|
| 1.1 | Create account with A | "Check your email" appears | |
| 1.2 | Try to sign in before confirming | Refused | |
| 1.3 | Open the confirmation message | ProjectPulse design; sender as configured; note whether it was in spam | |
| 1.4 | Click **Confirm email address** | Lands signed in | |
| 1.5 | Click the same link again | "Invalid, expired, or opened in a different browser" | |
| 1.6 | Sign out, sign in | Works | |
| 1.7 | Check A for the welcome message (after opening a workspace) | One welcome message | |

## 2. Password reset (A)

| # | Step | Expected | Result |
|---|---|---|---|
| 2.1 | Request a reset for A | Neutral confirmation message | |
| 2.2 | Request a reset for an address with no account | Same message; nothing arrives | |
| 2.3 | Open the link, set a new password | Returned to sign-in | |
| 2.4 | Sign in with the old password | Refused | |
| 2.5 | Sign in with the new password | Works | |
| 2.6 | Reuse the link from 2.3 | Refused | |
| 2.7 | Request a link, wait past the expiry set in Supabase, open it | Refused | |
| 2.8 | Check A for "Your password was changed" | Arrives once | |
| 2.9 | A second browser signed in as A before 2.3 | Signed out | |

## 3. Invitation acceptance (A invites B)

| # | Step | Expected | Result |
|---|---|---|---|
| 3.1 | In the QA workspace invite B as Developer with one project | Dialog says the email service accepted it | |
| 3.2 | Open B's message | Workspace, inviter, role, project and expiry are correct | |
| 3.3 | Invitation list | **Accepted** (the mail server took it; delivery is confirmed by reading B's mailbox) | |
| 3.4 | Before accepting, open the workspace address as B | Refused | |
| 3.5 | Open the link, create B's account, confirm it, accept | B joins as Developer and sees only that project | |
| 3.6 | Open the same link again | "Already been used" | |
| 3.7 | A checks for "joined the workspace" | Arrives once | |
| 3.8 | Invite another address, revoke, open its link | "Was revoked" | |
| 3.9 | Invite, "Create a new link", open the first link | "Was revoked"; the new one works | |
| 3.10 | Signed in as A, open B's open invitation | Told to sign in with the invited address | |
| 3.11 | Invite an existing user who is signed out | Signs in and accepts | |
| 3.12 | Remove B; check B's mail | "Your access has ended"; workspace no longer opens | |

## 4. Email change (A → C)

| # | Step | Expected | Result |
|---|---|---|---|
| 4.1 | Settings → Password & security → change to C | "Confirmation email requested" and a pending notice | |
| 4.2 | Messages at C and at A | Both arrive if Secure email change is on | |
| 4.3 | Confirm only one | Address unchanged | |
| 4.4 | Confirm the other | Address is now C | |
| 4.5 | Sign out; sign in with A | Refused | |
| 4.6 | Sign in with C | Same account, same workspaces and role | |
| 4.7 | Members list and profile | Show C | |
| 4.8 | A second browser signed in before 4.4 | Signed out | |
| 4.9 | Check A for "email address was changed" | Arrives | |

If a confirmation opened on another device shows "invalid or opened in a different browser", note it: Supabase may still have recorded that confirmation.

## 5. Meeting invitations (A schedules, B attends)

| # | Step | Expected | Result |
|---|---|---|---|
| 5.1 | Schedule a meeting with B | Meeting appears at once; message says the invitation email was accepted | |
| 5.2 | Open B's message | Title, agenda, time in B's zone, length, project, organiser, join link; calendar file | |
| 5.3 | Add it to a calendar | Correct time and title | |
| 5.4 | Change the time | One "updated" message; the calendar entry moves, with no duplicate | |
| 5.5 | Save again without changes | No new message | |
| 5.6 | Cancel the meeting | One cancellation; the calendar entry is removed or struck | |
| 5.7 | Schedule with email switched off in the settings | Meeting saved; message says no email was sent | |

## 6. Delivery failures

| # | Step | Expected | Result |
|---|---|---|---|
| 6.1 | Invite a non-existent mailbox at a real provider | List shows **Accepted**; a bounce arrives in the sender's inbox | |
| 6.2 | Delete the App Password in the Google account, then invite | List shows that the sign-in was refused | |
