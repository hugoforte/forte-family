# ForteFamily prototype

A clickable mock-up of the whole app, for trying ideas on a phone before they are built. It covers what is built today, with the app's own flows and words, and the planned slices (5 Health, 6 Calendar, 7 Tasks and projects, 8 Food, 9 Family meetings, 10 Family notes and agent chat), rough but clickable, each marked "planned".

- Published at https://hugoforte.github.io/forte-family/ by `.github/workflows/prototype-pages.yml` on a push to `main` that changes this folder. `index.html` is the start page and lists every screen; `app.html` is the app.
- One app in four themes (Sticker Chart, Rooms, Family Binder, Fridge Door). Each Member picks their own; see [Themes](#themes).
- Plain HTML, CSS and a little JavaScript: no build step, no backend. Nothing in the app imports it, and the app's typecheck and build never read it; `npm test` checks it with `scripts/ci/prototype-*.test.mjs`. A change made only here builds no Vercel deployment ([ci-and-deploy.md](../docs/guides/ci-and-deploy.md)).
- Every name, email address, value and document is made up (the Marlowe Family). Never put real data here: the site is public. Every page says "Prototype, made-up data" and asks search engines not to index it. No page loads anything from another site.

## Use it

- Open `app.html` on a phone and add it to the home screen. The banner's **as Dana ▾** switches who you are (two Parents, three Children, one of them with no sign-in yet), **Screens** goes to the list, **Reset** puts the made-up data back, and the sun or moon switches light and dark.
- What you do is kept in this browser only (`localStorage`, key `ff-prototype-v1`).
- Each screen ends with a "Prototype notes" box: what it fakes, and what it guesses where the app or the roadmap does not say.
- Feedback: the violet, dashed "+ Feedback" pill on each card or section, and the "Page feedback" box at the end of each screen, take a note with quick tags (too long, unclear, wrong order, like it). Feedback stays in this browser under one key, `ff-prototype-feedback-v2` (Reset leaves it alone), and is never sent. Each item keeps the theme it was written in. "Copy all feedback" (or Share, on a phone) gives plain text in the format the work page mockup uses too, headed "Feedback on ForteFamily prototype", with the theme on each item: `- Members [too long] [theme: Rooms]: …`. "Clear feedback" deletes it all. `js/feedback.js`; `scripts/ci/prototype-feedback.test.mjs` proves the format, the theme per item and that it makes no network call.
- Feedback left before the themes, when each design kept its own (`ff-prototype-feedback-v1` for the first design, "Current", and `ff-prototype-feedback-v1-design-<a to d>`), moves into the one key the first time feedback is read, with that design's theme. An old key is deleted only once all of it is saved in the one key, and shows from there until then; one that cannot be read stays as it is.
- Locally: serve the folder with any static server, for example `python -m http.server` in `prototype/`, then open `http://localhost:8000/`.

## Themes

- **Your theme**: More, then Theme (`#/theme`). Each Member picks one of the four, with a picture and a line about each. A Member who has not picked has the Family's theme. View as shows each Member in their own.
- **The Family's theme**: a Parent sets it on Family, then The Family's theme (`#/family/theme`). It is for every Member who has not picked, for the signed-out screens and for the screen list.
- Kept in this browser under `ff-prototype-themes-v1`, as `{ "family": "<theme id>", "members": { "<member id>": "<theme id>" } }`. Reset leaves it alone. With nothing saved, the Family's theme is Sticker Chart.
- Light or dark is kept per theme, under `ff-design-<a to d>-theme` (the letters of the four designs the themes came from), and follows the phone until the sun or moon is pressed.
- The old design addresses still work: `designs/<a to d>/app.html#/<screen>` opens `app.html` on the same screen with that theme as the viewer's own (`?theme=<letter>`) if they have not picked one, and `designs/<a to d>/index.html` and `screens.html` open the screen list.

## How it is built

- `js/themes.js`: the four themes (`FF.themes.list`), who has which, light or dark, and the stylesheet swap. Loaded in `<head>` of `app.html` (`data-page="app"`, the viewer's theme) and `index.html` (`data-page="list"`, the Family's), where it writes the theme's stylesheet before the first paint. `app.js` calls `FF.themes.sync(viewerId)` on every render, with `null` on a signed-out screen.
- `themes/<id>/`: one folder per theme: `css/<id>.css` (the whole look, light and dark), its fonts and their licenses, `icon.svg` (the sign-in logo and Fridge Door's family mark), and `preview.png`, a 390×844 Home screenshot shown on the Theme screens.
- One set of screens serves all four. Where the themes color by Area they read different marks, so the markup carries all of them: Sticker Chart reads `tone-<area>` classes, Rooms `data-room`, Family Binder the shell's `data-area`, Fridge Door `zone z-<area>` classes and `<html data-zone>`. A mark a theme does not know does nothing in it. The few blocks one theme draws differently (the family name's mark, Fridge Door's Home greeting, notices band and tile icons, Sticker Chart's Points star) check `FF.themes.current().id`.
- `js/data.js`: the made-up Family and every slice's data, saved to `localStorage`. Raise its `VERSION` when the data's shape changes, so a phone holding the old shape starts again from the seed instead of breaking.
- `js/ui.js`: shared helpers and components, and the Access rules (a Member's Agent acts at the lower of its own Access and the Member's).
- `js/app.js`: the hash router (`app.html#/chores`), the shell, the banner and the event handling (`data-action`, `data-submit`, `data-change`, `data-filter`).
- `js/screens-built.js`, `js/screens-planned.js`: one entry per screen in `FF.routes`.
- `js/screens-index.js`: the screen list on `index.html`. Add a new screen there too. A slice number marks a planned screen, `null` one the app has, and a word (`"idea"`) an idea on no slice yet.
- The prototype's own tools style themselves with `html body …` rules, apart from the theme: `js/feedback.js` with `css/feedback.css`, and the Theme screens' pictures in `css/theme-picker.css`.
- Every theme's text meets WCAG AA contrast in light and dark. A new screen uses the existing components (`.card`, `.list`, `.row`, `.btn` and so on), so all four themes style it; check it in each.
- `scripts/ci/prototype-site.test.mjs` checks the files and links, `scripts/ci/prototype-theme.test.mjs` the themes.
