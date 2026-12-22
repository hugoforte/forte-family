# ForteFamily prototype

A clickable mock-up of the whole app, for trying ideas on a phone before they are built. It covers what is built today, with the app's own flows and words, and the planned slices (5 Health, 6 Calendar, 7 Tasks and projects, 8 Food, 9 Family meetings, 10 Family notes and agent chat), rough but clickable, each marked "planned".

- Published at https://hugoforte.github.io/forte-family/ by `.github/workflows/prototype-pages.yml` on a push to `main` that changes this folder. `index.html` is the start page, one card per design; `screens.html` lists every screen; `app.html` is the app in the Current design.
- The same app in four more designs (A Sticker Chart, B Rooms, C Family Binder, D Fridge Door) sits in `designs/a` to `designs/d`, each with its own CSS, icons and screen list (`designs/<x>/index.html`). See [Designs](#designs).
- Plain HTML, CSS and a little JavaScript: no build step, no backend. Nothing in the app imports it, and the app's typecheck, build and tests never read it. A change made only here builds no Vercel deployment ([ci-and-deploy.md](../docs/guides/ci-and-deploy.md)).
- Every name, email address, value and document is made up (the Marlowe Family). Never put real data here: the site is public. Every page says "Prototype, made-up data" and asks search engines not to index it.

## Use it

- Open `app.html` on a phone and add it to the home screen. The banner's **as Dana ▾** switches who you are (two Parents, three Children, one of them with no sign-in yet), **Screens** goes to the list, **Reset** puts the made-up data back.
- What you do is kept in this browser only (`localStorage`, key `ff-prototype-v1`).
- Each screen ends with a "Prototype notes" box: what it fakes, and what it guesses where the app or the roadmap does not say.
- Feedback: the violet, dashed "+ Feedback" pill on each card or section, and the "Page feedback" box at the end of each screen, take a note with quick tags (too long, unclear, wrong order, like it). Feedback stays in this browser under the design's own key (Reset leaves it alone) and is never sent; "Copy all feedback" (or Share, on a phone) gives plain text in the format the work page mockup uses too, headed "Feedback on ForteFamily prototype, design <name>", and "Clear feedback" deletes that design's feedback. `js/feedback.js`; `scripts/ci/prototype-feedback.test.mjs` proves each design keeps its own and that it makes no network call.
- Locally: serve the folder with any static server, for example `python -m http.server` in `prototype/`, then open `http://localhost:8000/`.

## How it is built

- `css/app.css`: the design system (teal brand, stone neutrals, as in the app).
- `js/data.js`: the made-up Family and every slice's data, saved to `localStorage`. Raise its `VERSION` when the data's shape changes, so a phone holding the old shape starts again from the seed instead of breaking.
- `js/ui.js`: shared helpers and components, and the Access rules (a Member's Agent acts at the lower of its own Access and the Member's).
- `js/app.js`: the hash router (`app.html#/chores`), the shell, the banner and the event handling (`data-action`, `data-submit`, `data-change`, `data-filter`).
- `js/screens-built.js`, `js/screens-planned.js`: one entry per screen in `FF.routes`.
- `js/screens-index.js`: the screen list on `screens.html`. Add a new screen there too.
- `js/design.js`: `FF.DESIGN`, the name of the design a page shows ("Current" here).

## Designs

Every design is a whole copy of the app: `app.html`, `index.html` (its screen list) and `js/` with the same screens, words and flows, but its own markup, CSS and icons. `designs/previews/` holds a 390×844 Home screenshot of each, for the start page.

- One origin holds all of them, so `localStorage` is shared. The app's state (`ff-prototype-v1`) is shared on purpose: switching design keeps the viewer and what was done, and Reset resets all. Every copy of `js/data.js` and `js/screens-index.js` must stay the same as the one here (`scripts/ci/prototype-designs.test.mjs` checks).
- Feedback is kept per design: `ff-prototype-feedback-v1` for Current (the key it had before there were designs), `ff-prototype-feedback-v1-design-<x>` for the others. A design's light or dark choice is kept under `ff-design-<x>-theme`; Current has no dark theme.
- The tools are one file each, loaded by every design: `js/feedback.js` with `css/feedback.css`, and `js/design-switcher.js` with `css/design-switcher.css`. The switcher is the gray strip above the app: it opens the same screen (the same hash route) in another design, and "Designs" goes back to the start page. Both tools style themselves with `html body …` rules, apart from the design's look.
- Each design's `manifest.webmanifest` has the whole site (`../../`) as its scope, so on a phone where the design was added to the home screen, the switcher's links stay in that app and keep its storage. Each installs under its own name ("Family proto A" and so on).
- A change to the screens' words or flows has to be made in every design's `js/` too.
