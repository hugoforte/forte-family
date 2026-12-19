# Working in ForteFamily

This file is the single source of truth for how people and coding agents work in this repository.

## Read first

- [GLOSSARY.md](GLOSSARY.md) holds the vocabulary of the Family's world. Use its terms in UI text, docs, commits and domain code (type, table and function names), and never a word it lists under _Avoid_ for that concept. A new domain concept gets its term in the glossary before it gets code. The rule covers domain concepts only: generic programming words and the names other services' APIs use (a sign-in provider's `user`, a push service's notification) stay as they are at that boundary.
- [docs/adr/](docs/adr/) holds the decisions. Do not undo one without a new ADR that supersedes it.
- [docs/roadmap.md](docs/roadmap.md) holds the order of work. Build one slice at a time.

## Rules

- **Mobile first.** Design and test every screen at iPhone width first ([ADR-0004](docs/adr/0004-mobile-first-web-app-no-native-app.md)).
- **Access in the backend.** Every backend function that reads or writes Family data checks the caller's Access for its Area and the fixed list of changes that are always Proposals; no client is trusted to hide what a Member may not see ([ADR-0005](docs/adr/0005-agents-act-through-access-and-proposals.md)).
- **Health files are never public links.** Lab Reports and Body Scans are served only through a function that checks the caller.
- **No AI calls from the backend.** AI work is queued for the worker ([ADR-0006](docs/adr/0006-ai-runs-on-a-worker-the-family-controls.md)).
- **No family's personal data in this repository.** Not in code, fixtures, tests, docs or screenshots. Use made-up Members.
- **Tests come with the change.** A behavior change ships with the test that proves it.

## ADRs

- Write an ADR only for a decision that is hard to reverse, surprising without context and the result of a real trade-off. Number it after the highest in `docs/adr/`.
- An ADR states the decision and its consequences: what to build and what follows from it. It does not record history or the options weighed.
- Each ADR has `status:` frontmatter: `proposed`, `accepted`, `deprecated` or `superseded by ADR-NNNN`. When a new ADR replaces one, set the old one's status to point at it.

## Writing

- Comment on the code as it is, and only what the code cannot say itself.
- Update the docs a behavior change affects in the same change.
- American English. No em dashes in prose; use a colon, a comma or a new sentence.
- In Markdown, write each paragraph on one line, with no hard wraps.
