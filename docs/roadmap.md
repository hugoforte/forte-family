# Roadmap

Where ForteFamily is going, and in what order. [GLOSSARY.md](../GLOSSARY.md) holds the vocabulary, [docs/adr/](adr/) the decisions and [requirements.md](requirements.md) the needs.

## Step zero: the plan

The vocabulary, the first decisions and this order of work, agreed before any application code. This is the current step.

## Stage one: the first family moves in

Done when the first family has stopped using its current planner (Yuvomi), Microsoft To Do and Asana for family life. Each slice replaces one tool on the day it is ready.

| # | Slice | Replaces | Needs |
|---|---|---|---|
| 1 | Foundation: one deployment, sign-in, Members with the Parent and Child roles, Parents invite Members, an audit log, a nightly encrypted backup kept away from the deployment, a mobile-first shell | Nothing | None |
| 2 | Agent access: per-Member Agent tokens, Access per Area, Proposals and the Parent's queue, an MCP server, the worker that runs AI jobs | The current planner's API tokens | 1 |
| 3 | Chores and Rewards: Chores, Points, a Parent's confirmation, Rewards and Allowance, push notifications and Reminders | Nothing (new) | 2 |
| 4 | Training: Workouts, Exercises, Sets and Programs; the Tonal Connection; Workout history brought in | The current planner's training pages | 2 |
| 5 | Health: Observations (body fat and pulse included); Withings, Oura and Health Auto Export Connections; Lab Reports and Body Scans read into Drafts a Member approves; trends and Alerts; weight and lab history brought in | The current planner's health pages | 2 |
| 6 | Calendar: the Google Calendar Connection, both ways, and one week view with Tasks | The current planner's calendar feeds | 2 |
| 7 | Tasks and Projects: sections, subtasks, assignees, recurring Tasks, a board view, templates; open Tasks brought in from To Do and Asana | To Do and Asana, for family use | 2 |
| 8 | Food: Recipes from a link, the Meal Plan, the Pantry with barcodes and expiry dates, the Shopping List | Nothing (new) | 2 |
| 9 | Meetings: the Family Meeting and the Parents' Meeting, agenda, recording, transcript, Decisions, Action Items, the Meal Plan step | Nothing (new) | 3, 6, 7, 8 |
| 10 | Family notes and talking to an Agent in the app | Nothing (new) | 2 |

The current planner is switched off once slice 9 has run a real Family Meeting.

## Later

- Budget.
- A grocery store's cart for the Shopping List.
- A project domain and a public site with the deploy guide.
- Guests: people outside the Family with a narrow view, such as a babysitter.
