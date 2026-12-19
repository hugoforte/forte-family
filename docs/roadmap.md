# Roadmap

Where ForteFamily is going, and in what order. [GLOSSARY.md](../GLOSSARY.md) holds the vocabulary, [docs/adr/](adr/) the decisions and [requirements.md](requirements.md) the needs.

## Step zero: the plan

The vocabulary, the first decisions and this order of work, agreed before any application code. This is the current step.

## Stage one: the first Family moves in

Done when the first Family has stopped using its current planner (Yuvomi), Microsoft To Do and Asana for family life. Each slice replaces one tool on the day it is ready.

| # | Slice | Replaces | Needs |
|---|---|---|---|
| 1 | Foundation: one deployment, sign-in, Parents and Children, Parents invite Members, an audit log, a nightly encrypted backup kept away from the deployment, a mobile-first shell | Nothing | None |
| 2 | Agent access: Agents sign in as their Member (outside AI clients over OAuth), Access per Area with its fixed Proposal rules, the Parents' queue of Proposals, an MCP server, the worker that runs AI work | The current planner's API tokens | 1 |
| 3 | Chores and Rewards: Chores, Points, a Parent's confirmation, Rewards and Allowance, push notifications and Reminders | Nothing (new) | 2 |
| 4 | Training: Workouts, Exercises, Sets and Programs; the Tonal Connection; Workout history brought in | The current planner's training pages | 2 |
| 5 | Health: Observations (body fat and pulse included), Baselines, trends and Alerts; Medications, Schedules, Doses and their Reminders; Visits; growth; Withings, Oura and Health Auto Export Connections; Lab Reports and Body Scans read into Drafts; Agent write-ups and a doctor's summary; weight, lab and Body Scan history brought in | The current planner's health pages | 3 |
| 6 | Calendar: the Google Calendar Connection, both ways, and one week view with Tasks | The current planner's calendar feeds | 2 |
| 7 | Tasks and Projects: sections, subtasks, assignees, recurring Tasks, a board view, templates; open Tasks brought in from To Do and Asana | To Do and Asana, for family use | 2 |
| 8 | Food: Recipes from a link, the Meal Plan, the Pantry with barcodes and expiry dates, the Shopping List | Nothing (new) | 2 |
| 9 | Meetings: the Family Meeting and the Parents' Meeting, agenda, recording, Transcript, Decisions, Action Items, the Meal Plan step | Nothing (new) | 3, 6, 7, 8 |
| 10 | Notes, and talking to an Agent in the app | Nothing (new) | 2 |

Slice 5 needs slice 3 for Reminders. The current planner is switched off once slices 4 and 5 have replaced its pages and slice 9 has run a real Family Meeting.

## Riskiest pieces

- **The Tonal Connection.** Tonal has no public API. The current planner's module signs in with the Member's Tonal password, and Tonal locks the account after repeated sign-ins, so that module allows at most three an hour. Slice 4 starts by deciding how ForteFamily signs in to Tonal and how the password is stored.
- **Reading Lab Reports and Body Scans.** No published study measures how accurately language models read them, so every value stays a Draft until a person approves it next to the page.

## Later

- Budget.
- Food preferences and allergies.
- A grocery store's cart for the Shopping List.
- A project domain and a public site with the deploy guide.
- Guests: people outside the Family with a narrow view, such as a babysitter.
