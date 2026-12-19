# Requirements

What the first family needs from ForteFamily, agreed on 2026-12-19. The words follow [GLOSSARY.md](../GLOSSARY.md). Personal details of the family stay out of this public repository.

## The family

- Two Parents and two Children (around 10 and 14), each with their own sign-in, all on iPhones, in the US.
- Parents add and invite Members in the app.
- English only.
- It works anywhere, with no VPN, and sends push notifications for Chores, Events and Doses.

## Who sees what

- A Child sees their own items, plus the Shared calendar, lists and Projects.
- Health items start Private to their Owner; everything else starts Shared. An Owner can share an item with the Family or with named Members.

## Areas

- **Calendar**: the Family's Google Calendar stays its calendar. ForteFamily reads and writes it.
- **Tasks**: family Tasks move in from Microsoft To Do and Asana. Projects have sections, subtasks, assignees, due dates, recurring Tasks, a board view and templates.
- **Chores and Rewards**: Chores earn Points once a Parent confirms them; Points buy Rewards, an Allowance among them.
- **Food**: Recipes (imported from a web link or suggested by an Agent), the weekly Meal Plan, the Pantry with barcodes and expiry dates, and one Shopping List. A grocery store's cart comes later.
- **Notes**: family notes, such as Meeting records and Decisions, live here. Members keep their personal notes where they already do.
- **Health**, for every Member: Observations (weight, body fat, blood pressure, pulse and more), Lab Reports and Lab Results, Body Scans, Medications and Doses, Visits, and growth. Trends against the lab's reference range and the Member's own baseline, Alerts on drift, Agent write-ups, links to training, sleep and diet, and a summary for a doctor.
- **Health sources**: Lab Reports and Body Scans as documents, read into Drafts that a Member approves; Apple Watch data every day with no taps (through Health Auto Export); Oura; Withings.
- **Training**: Workouts for the whole Family, Programs, coaching by an Agent, and the Tonal Connection, which must keep working.
- **Meetings**: a weekly Family Meeting for every Member. The Family Agent prepares the agenda, records the Meeting, writes its Decisions and Action Items, and follows up. Conflicts and "how we improve as a family" are Agenda Items. The Meal Plan, the Pantry check and the Shopping List are part of it.

## Agents

- Every Member can talk to their Agent in the app. An Agent sees only what its Member may see.
- Agent jobs include logging Observations, reading Lab Reports and Body Scans, building the Shopping List from the Pantry and the Meal Plan, planning the week, a weekly family summary, turning messages into Events, adding Recipes and running Meetings.
- An Agent may on its own read, summarize, add Shopping List items and Recipes, record Drafts from documents, and send Reminders. Assigning Chores, changing Rewards, adding Events for others and messaging a Child beyond a Reminder wait as Proposals for a Parent.
- Each job runs on a model the deployment chooses, local or in the cloud.

## Data to bring in

- Workout history, including Tonal Workouts, from the family's current planner.
- Past Lab Reports and Body Scans, and weight history.
- Open family Tasks from Microsoft To Do and Asana.

## Constraints

- Open source, with instructions for another family to deploy their own.
- Security is complete wherever it is hosted: strong sign-in, per-Member access, encrypted backups kept away from the deployment.
- Running cost as low as possible.
- Mobile-first: pinned to the iPhone home screen, with no native app.

## Not now

- Budget.
- Separate mental-health tracking.
- A native iPhone app.
- A grocery store's cart.
