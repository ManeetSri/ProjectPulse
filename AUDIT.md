# ProjectPulse audit, 10 December 2026

**Status for Cloudflare Free: NOT READY.** The app builds and runs in Cloudflare's runtime, but each page needs more processing time than the Free plan allows. Nothing was deployed, and no application code was changed.

Figures marked *measured* come from running the tools on this Mac against local stand-in services. Anything else says so.

## 1. The blocker: processing time

Cloudflare Free allows **10 ms of CPU per request**. Waiting for the database does not count; building the page does.

| Request (measured in `workerd`) | CPU |
|---|---|
| Full page, signed in (Home, tasks, project, task, meetings, settings) | **13–21 ms** |
| Moving between pages inside the app | **8–13 ms** |
| Sign-in page | 8–10 ms |
| API route refusing a request at once | 4 ms |
| Delivery run sending 3 emails | about 40 ms |

Method: operating-system CPU counters on the app's `workerd` process, 40 requests per page after 5 warm-ups, minified build. The delivery run is a single run and includes wrangler's relay. Cloudflare's servers differ from this Mac; I would not expect them to be faster per core, but only a deployment can show it.

Exceeding the limit returns error 1102. Cloudflare allows occasional overruns, not consistent ones, and these would be consistent. This also applies to the scheduled jobs (10 ms each).

### Ways forward

| | Option | Cost | Work | Catch |
|---|---|---|---|---|
| A | Stay on Netlify | $0 | None | Server stays in Ohio, database in Tokyo |
| B | Cloudflare **Paid** | $5/month | Small (section 2) | Breaks the $0 target |
| C | Cloudflare Free after a rewrite: pages become plain files, the browser reads Supabase directly | $0 | Large: the 36 server-built pages | Slower first paint, and email and scheduled jobs still exceed 10 ms and would need another home. Unproven |
| D | Vercel free, Tokyo | $0 | Small | Free plan is for non-commercial use only |

**Recommendation:** do the redesign now on Netlify (it does not depend on hosting). Move to Cloudflare only with option B. I do not recommend C: it is the largest and least certain route, and it goes against the "keep server components" rule in your brief.

## 2. Cloudflare compatibility

**Build (measured):** `@opennextjs/cloudflare` 1.20.20 with `wrangler` 4.172.1 builds Next.js 16.5. Support for `proxy.ts` (our sign-in check) is marked **experimental**. All signed-in pages tried returned 200 and signed-out visitors were redirected.

**Size (measured):** 12.0 MB, 2.5 MB compressed; 111 static files, 3.6 MB. The current limit page allows 64 MiB uncompressed (OpenNext's page still quotes 3 MiB compressed; we are under both).

| Dependency | Verdict |
|---|---|
| next, react, @supabase/ssr and supabase-js, zod, react-hook-form, clsx, lucide-react, fflate | Work |
| recharts, @dnd-kit, lottie-react, firebase (browser only) | Browser code, unaffected |
| nodemailer | Works **after changes** |
| firebase-admin (push from the server) | **Does not work as used**: it sends over `node:http2`, which Workers do not implement |
| node:crypto, Buffer | Work with `nodejs_compat` |

### Gmail email: it can stay

- In one request, 37 messages reached the stand-in mail server.
- **Fault found:** the app keeps one mail connection open between requests. Workers forbid that: the next send failed, was recorded as "unconfirmed" and **would not be retried**.
- From `workerd`, real Gmail connected and secured on 465 and on 587 (no sign-in, nothing sent). The library only managed this when the runtime opened the connection for it; local name lookup did not work on this network.
- Your settings use 587. Prefer **465**: on 587 the runtime warns that one certificate option is unsupported.
- Fix: one connection per request, opened by host name, port 465. No change of provider. Needs confirming on a preview deployment.

### Other changes a move would need

- Replace `firebase-admin` with direct calls to Firebase's web API (no new package). This also clears most of the moderate warnings in section 4.
- Netlify's two scheduled functions become Cloudflare Cron Triggers (Free allows 5).
- Add the security headers to static files (they are missing there on Workers).
- Run the Worker near the database (`placement.region = aws:ap-northeast-1`). A Worker may only have **6 requests open at once**, so Home's ~23 queries would otherwise go out in four waves.
- Free allows **50 outside requests per page**. Home uses about 23; a client with many projects could approach 40, and long lists add more.
- Keys go in Worker secrets; `NEXT_PUBLIC_` values must be present at build time.

## 3. Product and performance

- Next.js 16 App Router: 36 server-built pages, 22 API and auth handlers, 8 static pages. 30 database updates, 63 tables.
- Baseline (measured): type check clean, lint clean, 441 of 441 tests pass.
- Browser code per page, compressed: sign-in 309 KB, Home 322 KB, tasks 317 KB, meetings 365 KB, settings 370 KB. The largest parts are React and Supabase.
- Pages now wait for one round of database queries (two for some). No live-update (realtime) subscriptions.
- 19 list queries read every row, 500 at a time. Fine today; add paging before a project holds thousands of items.

## 4. Security

| Check | Result |
|---|---|
| Row security | On for all 63 tables; 12 internal ones are closed to users entirely |
| Privileged database functions | All have a fixed search path |
| Signed-out access | One function (`get_invitation`); no table grants |
| Secrets in git history | None of the 5 server secrets |
| Secrets in browser files | None; one error message names a variable (`SUPABASE_SECRET_KEY`) |
| Tenant isolation and roles | Covered by the passing tests |
| Known package problems | 0 critical, 4 high, 8 moderate. The high ones come through Firebase's database module, which the app does not import; updates exist |

Database tidy-up (needs your approval, as it changes the database): 76 foreign keys have no index. Most record who did something and do not matter.

Not tested: the live site, a screen reader, push on a real device, real Gemini.

## 5. Design and usability

Automated accessibility check (axe, WCAG 2.2 AA) on Home (light and dark), tasks, a project, a task, settings and a client's phone Home. It finds only part of what a person would.

- Dark mode: the notification count fails contrast (2.5:1).
- Project overview: the figures row has invalid list markup.
- Two pages have duplicate navigation labels.
- Phone: 11 of 31 controls on a client's Home are under 40 px; some text is 10 px.

Why it looks plain (what I see on the screens):

1. **No real font.** The styles ask for Inter but never load it, so each device shows its own system font.
2. **Tiny, flat type.** 13 px text and 11 px labels throughout; headings differ mostly by weight.
3. **Everything is the same box.** White card, hairline border, no depth or grouping, so nothing leads the eye. Wide screens leave large gaps.
4. **Colour only on buttons.** The dark theme's green is washed out.
5. **Stacked controls.** Project pages show two rows of tabs; phone tab rows are cut off with a scrollbar; the "menu has moved" notice takes a large strip of a phone screen.
6. **Home does not say what is blocked.** The data has no "blocked" state; adding one is a database change.

## 6. Where your brief differs from the app

- **Meetings:** the brief says Google Meet. The app uses Zoom, as you decided on 4 December.
- **Project menu:** the brief lists 10 items. You approved 5 groups to keep it simple for non-technical people.
- **AI:** drafts with review before saving already exist, but are switched off on your site because no Gemini key is set.

## 7. Plan

Each step ships on its own, with tests, screenshots at phone and computer width, and your approval before the next.

1. **Design foundation:** font, type and spacing scale, surfaces, buttons, forms, tables, tabs, light and dark, keeping the brand green.
2. **Shell and navigation.**
3. **Home**, for each role.
4. **Projects, tasks, board, sprints.**
5. **Bugs, QA, meetings, reports, settings.**
6. **Client journey, forms, empty, loading and error states.**
7. **Accessibility and phone pass.**
8. **Hosting move**, if you choose B or D: mail, push, scheduled jobs, headers, configuration, preview deployment, rollback.

## Sources

- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) (updated 25 November 2026)
- [Workers TCP sockets](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/)
- [Workers placement](https://developers.cloudflare.com/workers/configuration/placement/)
- [Workers Builds limits](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/): 3,000 build minutes a month free
- [OpenNext for Cloudflare](https://opennext.js.org/cloudflare)
