# ForteFamily

ForteFamily is an open source, agent-first system for one Family: its calendar, Tasks and Projects, Chores and Rewards, Meals and Pantry, health and training, and its weekly Family Meetings. Each Family runs its own deployment, and each Member's Agent works with the same data and the same rules as the people do.

**Status: slices 1 to 4 done, and four themes.** Members sign in, Parents add Members (which sets up their sign-in), remove them and reset a Member's sign-in, Parents see the Family's Activity, and the Family's data is backed up every night, encrypted, away from the deployment. Parents set the Access of each Child, each Member's Agent and the Family Agent in every Area, and approve or decline the Proposals waiting for them. Outside AI clients sign in as a Member and act as that Member's Agent through the Family's MCP server, and AI Work waits for a Worker the Family runs. Children earn Points for Chores a Parent confirms and spend them on Rewards, with push notifications and Reminders. Members log their Workouts, with Exercises from a bundled catalog or the Family's own, and follow StrongLifts 5×5, which plans each workout's weights from the last. Connectors bring Workouts in from outside training services, the first from Tonal; a deployment turns on the ones it uses. A Member's history in the planner ForteFamily replaces comes in once, from a file its export command writes. Each Member picks a theme (Sticker Chart, Rooms, Family Binder or Fridge Door), and light or dark for each device; a Parent picks the Family's. Everything else in the [roadmap](docs/roadmap.md) comes slice by slice.

## What it is for

- One place for everything a Family tracks, so people and Agents can see trends and suggest what to do next.
- A weekly Family Meeting the Family Agent prepares and records: the agenda, Decisions, Action Items, and the week's Meal Plan, Pantry check and Shopping List.
- Chores that earn Points, Rewards a Parent approves, and Projects for bigger family plans.
- Health for every Member: Observations, Lab Reports, Body Scans, Medications and Visits, with trends against reference ranges and each Member's Baseline.
- Training, with Workouts recorded here or brought in from outside services.
- Connectors: each outside service plugs in through one interface, so adding one needs no change to the core.
- Agents that act only within the Access a Parent gives them. At Suggest, and for a fixed set of changes such as deleting or assigning a Chore, an Agent's change waits as a Proposal for a Parent.

## Read next

- [GLOSSARY.md](GLOSSARY.md): the words ForteFamily uses, and the ones it avoids.
- [docs/requirements.md](docs/requirements.md): what a Family needs from it.
- [docs/roadmap.md](docs/roadmap.md): the slices, in order.
- [docs/adr/](docs/adr/): the decisions.
- [docs/guides/ci-and-deploy.md](docs/guides/ci-and-deploy.md): how it deploys and is tested, and how another family deploys its own.
- [docs/guides/backup-and-restore.md](docs/guides/backup-and-restore.md): the nightly encrypted backup, the restore and the restore drill.
- [docs/guides/outside-ai-clients.md](docs/guides/outside-ai-clients.md): how an outside AI client signs in as a Member's Agent, and how to set it up.
- [docs/guides/worker.md](docs/guides/worker.md): the Worker that runs AI Work on a machine the Family controls, and how to set it up.
- [docs/guides/connectors.md](docs/guides/connectors.md): how outside services bring Workouts and calendars in through Connectors, how to turn them on, and how to write one.
- [docs/guides/training-import.md](docs/guides/training-import.md): the one-time import of a Member's training history from the planner ForteFamily replaces.
- [prototype/](prototype/README.md): a clickable static mock-up of the whole app, built and planned, with a made-up Family, in four themes each Member picks from, published at https://hugoforte.github.io/forte-family/.
- [AGENTS.md](AGENTS.md): how to work in this repository.

## License

ForteFamily is licensed under the [GNU Affero General Public License v3.0](LICENSE).
