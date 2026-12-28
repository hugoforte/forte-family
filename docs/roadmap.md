# Roadmap

Where ForteFamily is going, and in what order. [GLOSSARY.md](../GLOSSARY.md) holds the vocabulary, [docs/adr/](adr/) the decisions and [requirements.md](requirements.md) the needs.

## Step zero: the plan

The vocabulary, the first decisions and this order of work, agreed before any application code. Done.

## Stage one: the first Family moves in

Done when the first Family has stopped using its current planner, Microsoft To Do and Asana for family life. Each slice replaces one tool on the day it is ready.

| # | Slice | Replaces | Needs |
|---|---|---|---|
| 1 | Foundation: one deployment, sign-in, Parents and Children, Parents invite Members, the Activity, a nightly encrypted backup kept away from the deployment, a mobile-first shell; every branch deploys to its own preview that the end-to-end tests run against | Nothing | None |
| 2 | Agent access: Agents sign in as their Member (outside AI clients over OAuth), Access per Area with its fixed Proposal rules, the Parents' queue of Proposals, an MCP server, the worker that runs AI work | The current planner's API tokens | 1 |
| 3 | Chores and Rewards: Chores, Points, a Parent's confirmation, Rewards and Allowance, push notifications and Reminders | Nothing (new) | 2 |
| 4 | Training: Workouts, Exercises, Sets and Programs; the Connector interface and a first training Connector; Workout history brought in | The current planner's training pages | 2 |
| 5 | Health: Observations (body fat and pulse included), Baselines, trends and Alerts; Medications, Schedules, Doses and their Reminders; Visits; growth; Withings, Oura and Health Auto Export Connectors; Lab Reports and Body Scans read into Drafts; Agent write-ups and a doctor's summary; weight, lab and Body Scan history brought in | The current planner's health pages | 3, 4 |
| 6 | Calendar: the Google Calendar Connector, both ways, and one week view with Tasks | The current planner's calendar feeds | 4 |
| 7 | Tasks and Projects: sections, subtasks, assignees, repeating Tasks, a board view, templates; open Tasks brought in from To Do and Asana | To Do and Asana, for family use | 2 |
| 8 | Food: Recipes from a link, the Meal Plan, the Pantry with barcodes and expiry dates, the Shopping List | Nothing (new) | 2 |
| 9 | Meetings: the Family Meeting and the Parents' Meeting, agenda, recording, Transcript, Decisions, Action Items, the Meal Plan step | Nothing (new) | 3, 6, 7, 8 |
| 10 | Notes, and talking to an Agent in the app | Nothing (new) | 2 |

Slices 1 to 4 are done. So are the four themes each Member picks from, on every screen of those slices: a new screen is built from the parts in `src/design/parts.css` and has all four looks from its first day. Slice 5, Health, has begun: the Health page keeps the Observations that a Member types, and shows their trends, Baselines and Alerts, it keeps Visits to a doctor or a dentist with what came of them, it lists Medications, with today's Doses to mark as taken, a Reminder at the time of each, and the Doses of the past, where a Parent can correct a wrong mark, it keeps Lab Reports and Body Scans as files, with the values that a Member types in from them, it prints a doctor's summary of what the Member chooses, and it lets a Member share one record or one kind of value with another Member, to read only, until they stop. Slice 6, the Calendar, has begun: the app has the week and the page of an Event, and keeps a copy of each calendar with who may see it. Google Calendar itself is not connected yet, so only previews and dev show the Calendar, with made-up Events. Slice 7, Tasks and Projects, has begun: each Member has a list of their own Tasks and one of everyone's, adds one in a line with who sees it, ticks it with Undo, and has a page for each with its notes and subtasks. Projects keep the Tasks of one plan together by section, each seen by whoever sees the Project. A Task can repeat: a tick makes the next one. Each Member settles which Reminders of Tasks they get. A Parent brings in a pasted list and can take it back. A Project is a list or a board, where each section keeps the order that it is given. It can be saved as a template, and a new one can start from that. A Parent can make a Child's Task a Chore, with Points. No Task came in from To Do or Asana, and no Agent sees any. Slice 8, Food, has begun with the Shopping List: everyone with Access to Food adds to the one list and ticks what they got, with Undo, and a page that is open goes on without a connection. The list is in the order of the Family's Aisles, offers what is bought often, and takes a pasted list. It has Recipes that a Member types, pastes or has filled in from a web link, finds by name or Ingredient, cooks with, and puts on the Shopping List. It has the Meal Plan: two weeks of Meals, a page that plans one dinner after the other, moves from day to day, everyone's Wishes, and tonight's dinner on Home. What the Meals of a week need goes on the Shopping List at once, added up, but for what is at home. An Agent puts Items on the list, plans a Meal, and finds, reads and adds a Recipe, once a Parent let it. Slice 8 has no Pantry yet.

Slice 9, Meetings, has begun with the agenda: everyone writes what they want to talk about at the Family Meeting, for everyone or for the Parents first, and a Parent sets its day. The Family goes through it together, on one phone or on several, writes Minutes and Decisions, makes a Task of a line, and looks back at past Meetings. The next one begins with how those Tasks stand, and each has the week ahead: the Tasks, what waits under Chores and Rewards, the Meals with a way to plan the days that have none, and the Shopping List. Whoever wants it gets one Reminder about an hour before. The Parents hold a Meeting of their own in the same way, without a Reminder. The Agent of a Member can put something on the agenda, for everyone to read, and learns nothing of what is there. It has no recording yet and nothing for the Family Agent.

Slice 10 has begun with the Notes: a Member writes one, chooses who sees it, finds it by its words, changes it and deletes it with Undo. No Agent opens any yet. The page "Your Agent" says what a Member's Agent may do now, what to say to it, how a Parent connects an AI assistant and how it stops. Nobody talks to an Agent in the app itself yet.

Slice 5 needs slice 3 for Reminders, and slices 5 and 6 need slice 4 for the Connector interface. The current planner is switched off once slices 4 and 5 have replaced its pages and slice 9 has run a real Family Meeting.

## Riskiest pieces

- **Reading Lab Reports and Body Scans.** No published study measures how accurately language models read them, so every value stays a Draft until a person approves it next to the page.

## Later

- Budget.
- Food preferences and allergies.
- A grocery store's cart for the Shopping List.
- A project domain and a public site with the deploy guide.
- Guests: people outside the Family with a narrow view, such as a babysitter.
