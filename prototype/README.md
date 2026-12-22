# ForteFamily prototype

A clickable mock-up of the whole app, for trying ideas on a phone before they are built. It covers what is built today, with the app's own flows and words, and the planned slices (5 Health, 6 Calendar, 7 Tasks and projects, 8 Food, 9 Family meetings, 10 Family notes and agent chat), rough but clickable, each marked "planned".

- Published at https://hugoforte.github.io/forte-family/ by `.github/workflows/prototype-pages.yml` on a push to `main` that changes this folder. `index.html` lists every screen; `app.html` is the app.
- Plain HTML, one stylesheet and a little JavaScript: no build step, no backend. Nothing in the app imports it, and the app's typecheck, build and tests never read it. A change made only here builds no Vercel deployment ([ci-and-deploy.md](../docs/guides/ci-and-deploy.md)).
- Every name, email address, value and document is made up (the Marlowe Family). Never put real data here: the site is public. Every page says "Prototype, made-up data" and asks search engines not to index it.

## Use it

- Open `app.html` on a phone and add it to the home screen. The banner's **as Dana ▾** switches who you are (two Parents, three Children, one of them with no sign-in yet), **Screens** goes to the list, **Reset** puts the made-up data back.
- What you do is kept in this browser only (`localStorage`, key `ff-prototype-v1`).
- Each screen ends with a "Prototype notes" box: what it fakes, and what it guesses where the app or the roadmap does not say.
- Feedback: the violet, dashed "+ Feedback" pill on each card or section, and the "Page feedback" box at the end of each screen, take a note with quick tags (too long, unclear, wrong order, like it). Feedback stays in this browser under its own key (`ff-prototype-feedback-v1`, which Reset leaves alone) and is never sent; "Copy all feedback" (or Share, on a phone) gives plain text in the format the work page mockup uses too, and "Clear feedback" deletes it. `js/feedback.js`; `scripts/ci/prototype-feedback.test.mjs` proves it makes no network call.
- Locally: serve the folder with any static server, for example `python -m http.server` in `prototype/`, then open `http://localhost:8000/`.

## How it is built

- `css/app.css`: the design system (teal brand, stone neutrals, as in the app).
- `js/data.js`: the made-up Family and every slice's data, saved to `localStorage`. Raise its `VERSION` when the data's shape changes, so a phone holding the old shape starts again from the seed instead of breaking.
- `js/ui.js`: shared helpers and components, and the Access rules (a Member's Agent acts at the lower of its own Access and the Member's).
- `js/app.js`: the hash router (`app.html#/chores`), the shell, the banner and the event handling (`data-action`, `data-submit`, `data-change`, `data-filter`).
- `js/screens-built.js`, `js/screens-planned.js`: one entry per screen in `FF.routes`.
- `js/screens-index.js`: the screen list on `index.html`. Add a new screen there too.
