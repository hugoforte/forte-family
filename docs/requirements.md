# Requirements

What a Family needs from ForteFamily. The words follow [GLOSSARY.md](../GLOSSARY.md).

## The Family

- Parents and Children, each with their own sign-in, on their phones, iPhone first.
- Parents add and invite Members in the app.
- English only.
- It works anywhere, with no VPN, and sends push notifications for Chores, Tasks, Events and Doses.

## Who sees what

- A Member sees an Area only with Access to it, and within it the records they own or that are Shared with them.
- Until a Parent changes it, a Child has Act in every Area, and every Agent, the Family Agent included, has Off. A Parent always has Act, which no one can change. An Agent never gets more than its Member. The fixed list of changes that always wait as a Proposal holds for Agents. In Chores and Rewards, a Child (and their Agent) marks their own Chores done and spends their own Points; every other change a Child makes there (adding, editing, assigning or deleting a Chore or a Reward) waits as a Proposal, so no Child sets their own Points. Only a Parent confirms a Chore. In Training, a Child logs, changes and deletes their own Workouts, and their Agent logs and changes them; an Agent's delete waits as a Proposal, as does a Child's logging, changing or deleting anyone else's Workout and adding an Exercise for the Family. The Exercises a Connection adds for a Member's own Workouts come in without a Proposal, since they only name what the Member did; the history import adds Exercises only for a Parent, since its file names whatever its maker wrote. A Parent changes anyone's Workouts. Starting, changing and stopping a Program follow the same rule: a Child does their own, and anyone else's waits as a Proposal. An Agent reads a Program and logs its Workouts, but does not start, change or stop one. In Tasks, a Child adds Tasks for themselves or for Anyone, changes or deletes those that nobody else was given, and ticks what is given to them or to Anyone; the rest waits as a Proposal. A Child also makes Projects, and changes and finishes their own; to delete one, or to change who sees it, once it holds a Task of someone else, waits as a Proposal. No Agent opens a Task or a Project yet. In Food, a Child adds to the Shopping List and ticks any Item on it, pastes a list, and changes or takes off those that they added. They add Recipes, change and delete their own, and put the Ingredients of any Recipe on the list. The rest, and the order of the Aisles, waits as a Proposal. No Agent ticks an Item, pastes a list or puts Ingredients on it, whatever its Access, and a change of a Recipe by an Agent always waits as a Proposal.
- Parents see and manage their Children's records, Health included.
- A Connection calls an outside service with its Member's sign-in only while that Member consents. A Parent sees and can disconnect a Child's Connections; only the Member connects one, or resumes one a restore paused.
- Health records start Private to their Owner; other records start Shared. An Owner can share a record with the Family or with named Members, and stop again. In Health that is one kind of Observation or one record at a time, to read only, and a Child's sharing waits for a Parent.
- A Parents' Meeting and everything in it is Shared with the Parents only. A Member's conversations with their Agent are Private.

## Areas

- **Calendar**: the Family's Google Calendar stays its calendar. ForteFamily reads and writes it. A Parent chooses which calendars the app shows and to whom: everyone, the Parents or named Members ([ADR-0013](adr/0013-the-app-decides-who-sees-a-calendar.md)). A Visit becomes an Event only when its Owner chooses.
- **Tasks**: family Tasks move in from Microsoft To Do and Asana. Each is shown to its Owner only, to the Parents or to everyone ([ADR-0014](adr/0014-a-task-is-checked-by-record.md)). A Project is shown in the same three ways, and each Task in it is seen by whoever sees the Project. Projects have sections, subtasks, assignees, due dates, repeating Tasks, a board view and templates. A Task repeats every day, weekday, week, month, 3 months or year, counted from its due day or from the day it is done; only the next one is open, and one can be skipped. Each Member settles their own Reminders of Tasks: in the morning how many are due that day, and how many are late (late ones alone send none), at the time of a Task that has one, and when someone gives them a Task. Only the last is on from the start, and none shows a title unless the Member asks for that. A Parent pastes a list, one Task a line, sees what comes of it before it comes in, and can take back what nobody did anything with since. A Project is shown as a list or as a board, as each Member picks on each device. On the board a Task moves by button, by keyboard, or by dragging it with a mouse, and each section keeps the order that it is given, for everyone. A Project is saved as a template, with its sections, its open Tasks and, if wanted, the done ones as open ones, one that repeats once, and without who does them, their days, their repeats and what is ticked. A new Project can start from it. A template is shown in the same three ways, at first to nobody who does not see the Project. A Parent makes a Task that a Child has a Chore, with Points: the Task is done then, and is not opened again while the Chore is still to be done or confirmed.
- **Chores and Rewards**: Chores earn Points once a Parent confirms them; Children spend Points on Rewards, an Allowance among them.
- **Food**: Recipes (typed or pasted, imported from a web link, or suggested by an Agent), the weekly Meal Plan, the Pantry with barcodes and expiry dates, and one Shopping List ([ADR-0015](adr/0015-the-shopping-list-has-one-row-for-each-thing.md)). The list is in the order of the Family's Aisles, which a Parent sets, and a new Item goes to the Aisle that a list of words knows or that somebody gave it before. A Member puts back on it what the Family buys often, by one press each, and pastes a list, one Item a line. A Recipe is kept as somebody typed it ([ADR-0016](adr/0016-a-recipe-is-the-text-that-somebody-typed.md)), found by its name or an Ingredient, and shown in big text to cook with. From a link, the app reads the page and fills in the form, and the Member checks it before it is kept; at most 20 pages a day for each Member, and none for an Agent ([ADR-0017](adr/0017-a-page-of-the-open-web-has-one-way-in.md)). A Member ticks which of its Ingredients are at home and puts the rest on the list. The Meal Plan has one Meal for each breakfast, lunch and dinner of a day ([ADR-0018](adr/0018-a-meal-is-a-day-and-a-slot.md)): a Recipe, leftovers, eating out or a few words, for everyone or for those who eat. A Member plans one dinner after the other with one press each, moves a Meal to another day, and wishes for one, which whoever plans sees first. One press shows what the Meals of the next days need, scaled for who eats and added up ([ADR-0020](adr/0020-what-the-meals-need-is-never-made-less.md)); a Member ticks what is at home and puts the rest on the list. An Agent puts all that one sentence names on the list, plans a Meal where none is, and finds, reads and adds Recipes ([ADR-0022](adr/0022-an-agent-puts-things-on-the-list-and-reads-words-as-data.md)); when it added 10 Items or more with no gap of more than 10 minutes, a person takes those off in one go, for one day and while 10 of them or more are still on the list. A grocery store's cart comes later.
- **Health**, for every Member: Observations (weight, body fat, blood pressure, pulse and more), Lab Reports and Lab Results, Body Scans, Medications, Schedules and Doses, Visits, and growth. Trends against the lab's reference range and the Member's Baseline, Alerts on drift, Agent write-ups, links to training, sleep and diet, and a summary for a doctor.
- **Health sources**: Lab Reports and Body Scans as documents, read into Drafts that the Owner or a Parent approves; Apple Watch data every day through Health Auto Export (a paid Premium feature on each iPhone, which sends on a best-effort schedule and only after the phone has been unlocked); Oura; Withings.
- **Training**: Workouts for the whole Family, Programs, coaching by an Agent, and Workouts brought in from outside training services through Connectors.
- **Meetings**: a weekly Family Meeting for every Member. The Family Agent prepares the agenda, records the Meeting, writes its Transcript, Decisions and Action Items, and follows up. Conflicts and "how we improve as a family" are Agenda Items. Every Member writes on the agenda, for everyone and then without a name, or for the Parents first ([ADR-0019](adr/0019-who-wrote-an-agenda-item-stays-with-the-server.md)); a Child changes and takes off their own, a Parent can take one out to talk about it first, and only a Parent sets the day. Each Member settles whether they want a Reminder about an hour before, which says when the Meeting is and nothing of the agenda. In the Meeting one Member leads and the phones of the others follow, everybody writes Minutes and Decisions without a name, and no phone shows that something is for the Parents first. A line becomes a Task of somebody by some day, and the next Meeting begins with how those since last week stand, without a name. The rest of the app fills one place of the agenda by itself, the week ahead: the Tasks of the next 7 days and those still open, that something waits under Chores and Rewards, what we eat on those days, and the Shopping List, the same for everyone and without a name. A day without a dinner is planned from there on its page in the Meal Plan, where a Child asks and a Parent plans. A Parent chooses which of these it shows ([ADR-0021](adr/0021-a-meeting-shows-what-every-member-may-see.md)). The Parents hold a Meeting of their own about what is for the Parents first, and no Child is told that there is one ([ADR-0023](adr/0023-a-parents-meeting-is-not-there-for-a-child.md)). The Meal Plan, the Pantry check and the Shopping List are part of it. A Meeting's record stays with the Meeting.
- **Notes**: Members keep family Notes here. Members keep their personal notes where they already do.

## Agents

- Every Member can talk to their Agent in the app, and can sign in an outside AI client as themselves. An Agent sees only what its Member may see.
- Agent work includes recording Observations, reading Lab Reports and Body Scans into Drafts, building the Shopping List from the Pantry and the Meal Plan, planning the week, a weekly family summary, turning messages into Events, adding Recipes and running Meetings.
- With Act, an Agent may read, summarize, add to the Shopping List, add Recipes, plan a Meal where none is, record Drafts and send Reminders. Deleting, assigning a Chore, giving a Task to someone else, changing a Reward, adding an Event for someone else and messaging a Child beyond a Reminder always wait as a Proposal for a Parent.
- An Agent's change can be undone: when it edits a Workout or a Chore, the record as it was before the Agent's first edit is kept, and a Parent puts it back from the Activity until the record changes otherwise or the Workout goes into its Program's baseline.
- Each kind of AI work runs on a model the deployment chooses, local or in the cloud.

## Data to bring in

- Workout history from the Family's current planner.
- Past Lab Reports and Body Scans, and weight history.
- Open family Tasks from Microsoft To Do and Asana.

## Constraints

- Open source, with instructions for another family to deploy their own.
- Security is complete wherever it is hosted: strong sign-in, per-Member access, encrypted backups kept away from the deployment.
- Running cost as low as possible.
- Every outside service plugs in as a Connector, so adding one needs no change to the core.
- Mobile-first: pinned to the iPhone home screen, with no native app.

## Not now

- Budget.
- Separate mental-health tracking.
- Food preferences and allergies.
- A native iPhone app.
- A grocery store's cart.
