# Working in ForteFamily

This file is the single source of truth for how people and coding agents work in this repository.

## Read first

- [GLOSSARY.md](GLOSSARY.md) holds the vocabulary of the Family's world. Use its terms in UI text, docs, commits and domain code (type, table and function names), and never a word it lists under _Avoid_ for that concept. A new domain concept gets its term in the glossary before it gets code. The rule covers domain concepts only: generic programming words and the names other services' APIs use (a sign-in provider's `user`, a push service's notification) stay as they are at that boundary.
- [docs/adr/](docs/adr/) holds the decisions. Do not undo one without a new ADR that supersedes it.
- [docs/roadmap.md](docs/roadmap.md) holds the order of work. Build one slice at a time.

## Rules

- **Mobile first.** Design and test every screen at iPhone width first ([ADR-0004](docs/adr/0004-mobile-first-web-app-no-native-app.md)).
- **The look is in one place.** Color, border, radius, shadow and type come from the classes and tokens in `src/design/parts.css`, and each theme in `src/design/themes/` restyles them. A screen adds only layout, with Tailwind utilities; `src/design/look.test.ts` checks it. `themes.test.ts` checks a theme: its contrast, its fonts, and that widths and columns stay in `parts.css`. A theme can be picked once it is in `convex/lib/themes.ts`, in `src/design/themes.ts` with its pictures, and in the script in `index.html`.
- **Access in the backend.** Every backend function that reads or writes Family data checks the caller's Access for its Area and the fixed list of changes that are always Proposals; no client is trusted to hide what a Member may not see ([ADR-0005](docs/adr/0005-agents-act-through-access-and-proposals.md)).
- **Health is checked by record.** Only `convex/lib/healthAccess.ts` reads or writes a Health table, and a public Health function gives Convex no value to validate, because Convex logs what it refuses ([ADR-0012](docs/adr/0012-health-is-checked-by-record.md)). A new function goes into the table in `convex/health.test.ts`.
- **The Calendar is checked by calendar.** Only `convex/lib/calendarAccess.ts` gives out an Event, only `convex/lib/calendarCopy.ts` writes one, and Convex gets no title, place or address to validate ([ADR-0013](docs/adr/0013-the-app-decides-who-sees-a-calendar.md)). A new function goes into the table in `convex/calendar.test.ts`.
- **Tasks are checked by record.** Only `convex/lib/taskAccess.ts` gives out a Task or a Project, only `convex/lib/tasks.ts` and `convex/lib/projects.ts` write them, and Convex gets no title, name or note to validate ([ADR-0014](docs/adr/0014-a-task-is-checked-by-record.md)). A Task in a Project says nothing of who sees it: the Project does. A new function goes into the table in `convex/tasks.test.ts` or `convex/projects.test.ts`.
- **The Shopping List has one door.** Only `convex/lib/shopping.ts` reads or writes its tables, a thing has one row whoever adds it, and Convex gets no name of an Item to validate ([ADR-0015](docs/adr/0015-the-shopping-list-has-one-row-for-each-thing.md)). A new function goes into the table in `convex/shopping.test.ts`. Recipes have a door of their own, `convex/lib/recipes.ts`, with the same rules and the table in `convex/recipes.test.ts`; a Recipe is kept as typed, and its lines and amounts are read when it is shown ([ADR-0016](docs/adr/0016-a-recipe-is-the-text-that-somebody-typed.md)). The Meal Plan and the Wishes have theirs, `convex/lib/meals.ts`, with the table in `convex/meals.test.ts`; a breakfast, lunch or dinner has one Meal, and no change puts another one over it without a word ([ADR-0018](docs/adr/0018-a-meal-is-a-day-and-a-slot.md)). What Meals need is added up in `src/lib/amounts.ts`, never to less than is needed ([ADR-0020](docs/adr/0020-what-the-meals-need-is-never-made-less.md)). An Agent's tools (`convex/mcpFood.ts`) go through the same doors, take no link, mark what they answer as data, and count each call; a new tool goes into the table in `convex/mcpFood.test.ts` ([ADR-0022](docs/adr/0022-an-agent-puts-things-on-the-list-and-reads-words-as-data.md)). Nothing in Food says that something is safe to eat, or free from something.
- **Who wrote an Agenda Item stays with the server.** Only `convex/lib/meetings.ts` reads or writes its tables. Nobody is sent who wrote one for everyone, and to a Child one for the Parents first is not there, unless they wrote it. No ID, no time and no order goes out that would tell, and no Agent opens any ([ADR-0019](docs/adr/0019-who-wrote-an-agenda-item-stays-with-the-server.md)). An Agent has one tool there, `convex/mcpMeetings.ts`, which writes: whatever it answers or refuses comes from what the same Agent sent, and `convex/mcpMeetings.test.ts` holds each tool of the server to that in a Family with Meetings and in one without ([ADR-0024](docs/adr/0024-an-agent-writes-on-the-agenda-and-learns-nothing-from-it.md)). A new function goes into the table in `convex/meetings.test.ts`, which looks at the whole answer for each kind of caller. **A Meeting shows a Parent what it shows a Child**, because the phone lies on the table: `convex/lib/familyMeeting.ts` never asks for an Agenda Item that is not for everyone, and a new function of it goes into the table in `convex/familyMeeting.test.ts`. What another Area has for the Meeting is a function of that Area that asks for everyone, with no name, and never a filter on the page: `convex/lib/meetingParts.ts` calls it, and `convex/meetingParts.test.ts` lays the answer to a Parent beside that to a Child ([ADR-0021](docs/adr/0021-a-meeting-shows-what-every-member-may-see.md)). **A Parents' Meeting is not there for a Child**, who gets the words for one that never was: each function of a Meeting takes its kind last and is about the Family Meeting without one, and every new public function of the backend, whatever it is about, goes into `convex/parentsMeetingHidden.test.ts`, which fails until it is there ([ADR-0023](docs/adr/0023-a-parents-meeting-is-not-there-for-a-child.md)).
- **A Note has one door, and its title stays on its page.** Only `convex/lib/notes.ts` reads or writes its tables. No title and no word of a Note goes into an address, the Activity, a Proposal's summary, a notice or a log, and nothing outside of "Not for everyone" says whether there is something in it. A new function goes into the table in `convex/notes.test.ts` ([ADR-0025](docs/adr/0025-a-note-is-no-place-for-a-secret.md)).
- **An Agent's tools have one door.** Only `convex/mcpDoor.ts` runs a tool: it is a line in the list of its Area with the function that does it, and all of them share one daily budget ([ADR-0022](docs/adr/0022-an-agent-puts-things-on-the-list-and-reads-words-as-data.md)). `convex/mcpDoor.test.ts` fails for a tool that goes around it. Each tool has a sentence that a person can say, in `convex/lib/agentTalk.ts`: the page "Your Agent" shows those that work for this Member now, and `convex/yourAgent.test.ts` names a tool without one, and runs the tool of each at every level.
- **A page of the open web has one way in.** Only `convex/lib/readPage.ts` asks a server that a link names, and only when a Member presses "Read it", never for an Agent. It checks each address itself, and the link goes to no log ([ADR-0017](docs/adr/0017-a-page-of-the-open-web-has-one-way-in.md)). A new danger gets its test in `convex/lib/readPage.test.ts`, with a made-up server that does the harm. No test reads a real site but the one that shows on each preview that Convex's cloud reads a page.
- **Health files are never public links.** Lab Reports and Body Scans are served only through a function that checks the caller.
- **No AI calls from the backend.** AI work is queued for the worker ([ADR-0006](docs/adr/0006-ai-runs-on-a-worker-the-family-controls.md)).
- **No family's personal data in this repository.** Not in code, fixtures, tests, docs or screenshots. Use made-up Members.
- **Tests come with the change.** A behavior change ships with the test that proves it.
- **A new stage brings its signed-in browser test.** It is in the same pull request (`e2e/`), and the pull request says what that test covers and what is checked on the live app, where no test signs in. It runs on the backend in the job, and gets the tag `@preview` only for what no other place can show: a preview's calls count against the quota that the Family's app lives on. A new page also goes into the lists in `e2e/phones.spec.ts`. A test that needs values of the last days from the seed gets the tag `@fresh-seed` with its reason, since the twin's data is older.
- **After a merge, wait for the twin.** Whoever merges waits for the run of `twin.yml` on that commit before they say that it is live: the signed-in tests, on data that older versions wrote ([ci-and-deploy.md](docs/guides/ci-and-deploy.md), "After a merge: the twin"). When it is red, mend it or take the change back.

## Commands

- `npm run dev`: the app on http://localhost:5173 and the Convex dev deployment, both watching.
- `npm run check`: typecheck the backend, the app, the tests and the backup scripts, then build. CI runs it.
- `npm test`: unit tests (Vitest; the backend through `convex-test`). For some of them, `npm test -- <path>`.
- `npm run limited -- <command>`: runs a command under a memory limit and a time limit, and stops all its processes at a limit (`scripts/limits/limited.mjs`). `npm test` and `npm run test:e2e` use it. A local Convex backend for a test on a PC that others use runs only through it, for example `npm run limited -- --minutes=20 npx convex dev`: no limit of Node or Vitest reaches a backend's memory. In PowerShell, write `'--'` with its quotes, here and for every script: npm does not get a bare one.
- `npm run test:e2e:local -- --project=<name>`: end-to-end tests as CI runs them, with a Convex backend and the built app on this machine and under limits (`scripts/e2e/local.mjs`). One run at a time.
- `npm run test:e2e -- --project=<name>`: end-to-end tests against `PLAYWRIGHT_BASE_URL`; see [docs/guides/ci-and-deploy.md](docs/guides/ci-and-deploy.md) for the projects and how they sign in.
- Every branch gets its own preview deployment with seeded made-up Members; verify a change there, not in production.

## ADRs

- Write an ADR only for a decision that is hard to reverse, surprising without context and the result of a real trade-off. Number it after the highest in `docs/adr/`.
- An ADR states the decision and its consequences: what to build and what follows from it. It does not record history or the options weighed.
- Each ADR has `status:` frontmatter: `proposed`, `accepted`, `deprecated` or `superseded by ADR-NNNN`. When a new ADR replaces one, set the old one's status to point at it.

## Writing

- Comment on the code as it is, and only what the code cannot say itself.
- Update the docs a behavior change affects in the same change.
- American English. No em dashes in prose; use a colon, a comma or a new sentence.
- In Markdown, write each paragraph on one line, with no hard wraps.

<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

<!-- prettier-ignore -->
If your user has no Convex account, `npx convex dev` runs a backend on this
machine only. To put the app online without an account, follow
`node_modules/convex/docs/auth.md`.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->
