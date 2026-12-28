# ForteFamily

ForteFamily is one family's shared system for its plans, chores, food, health, training and meetings, used by the family's Members and by their Agents.

## People

**Family**:
The group of people one ForteFamily deployment serves. A person belongs to exactly one Family.
_Avoid_: Household, home, tenant

**Member**:
A person in the Family, with their own sign-in.
_Avoid_: User, account, profile

**Parent**:
A Member who runs the Family: invites Members, sets Access and decides Proposals. Parents see and manage their Children's records, Health included.
_Avoid_: Adult, admin, guardian

**Child**:
A Member who is not a Parent. One Child differs from another only by Access.
_Avoid_: Kid, minor, dependent

**Owner**:
The Member a record belongs to, who decides who else sees it.
_Avoid_: Creator, author

**Private**:
Seen by its Owner only, and by the Parents when the Owner is a Child. Health records start Private.
_Avoid_: Hidden, personal

**Shared**:
Seen by every Member who has Access to its Area, or, when Shared with named Members or with the Parents, by those only. Records outside Health start Shared. In Health a Member shares one kind of Observation, or one Visit, Medication or Health Document at a time, with the Members they name; "the Family" is then everyone in it that day.
_Avoid_: Public, visible

**Connection**:
A Member's link to an outside service through its Connector, such as their Oura or Withings account. The Family's calendars belong to the Family, not to a Member, and are no Connection. It is polled only while its Member consents; a restore leaves it **paused** until they resume it. A Workout it brought that the Training rules refused waits on it, **not brought in**, until the Member tries it again or dismisses it.
_Avoid_: Device, account link

**Connector**:
The plugin that links ForteFamily to one outside service and sends or takes its data. Every Connector implements the same interface, so a new service needs no change to the core.
_Avoid_: Integration, adapter

**Theme**:
A complete look of the app, such as Sticker Chart or Rooms, light and dark. Each Member picks their own, or sees the Family's, which a Parent picks.
_Avoid_: Skin, style, mode

**Activity**:
The record of who changed what in the Family, such as adding or removing a Member, newest first. Only Parents see it.
_Avoid_: Audit log, history, feed

**Backup**:
An encrypted copy of all the Family's data, taken every night and kept away from the deployment, from which the Family can be restored. Parents are warned when the newest is more than 36 hours old.
_Avoid_: dump

## Agents and access

**Agent**:
An AI that acts for one Member and sees only what that Member may see. It runs in ForteFamily, or it is an outside AI client the Member signed in with their own sign-in.
_Avoid_: Bot, assistant. Only the page "Your Agent" says "AI assistant", for an outside AI client such as Claude, because many people know that word and not "client".

**Family Agent**:
The Agent that acts for the Family as a whole, for example preparing and recording the Family Meeting. It sees only what is Shared with every Member, its Access is set by the Parents, and its Proposals go to the Parents.
_Avoid_: House agent, shared agent

**Area**:
One part of the Family's life that Access is set for: Calendar, Tasks, Chores and Rewards, Food, Health, Training, Meetings or Notes.
_Avoid_: Module, feature, scope

**Access**:
What an Agent or Member may do in one Area: Off (nothing), See (read only), Suggest (read, and every change waits as a Proposal) or Act (read and make changes). Deleting, assigning a Chore, giving a Task to someone else, changing a Reward, adding an Event for someone else and messaging a Child beyond a Reminder always wait as a Proposal when an Agent does them. In Chores and Rewards, a Child and their Agent may only mark the Child's own Chores done and spend the Child's own Points; every other change they make there waits as a Proposal. In Health, Access is checked together with whose record it is: a Member opens their own and a Parent a Child's, a Child adds and changes their own Observations, except those from a Health Document, and marks their own Doses while every other change they make waits as a Proposal, and no Agent opens any. In the Calendar, Access is checked together with whom a calendar is shown to: a Child adds Events for themselves alone and changes or deletes those, while every other change they make waits as a Proposal, and no Agent sees any Event. In Tasks, Access is checked together with whom a Task is shown to: a Child adds Tasks for themselves or Anyone, changes or deletes those that nobody else was given, and ticks what is given to them or Anyone, while every other change they make waits as a Proposal, and no Agent sees any Task. In Food, a Child adds and ticks Items, adds Recipes, changes and takes off or deletes those they added, and wishes for Meals, while every other change they make waits as a Proposal, and an Agent's change of a Meal that is planned or of a Recipe always waits. In Notes, a Child writes Notes and changes or deletes their own, and no Agent opens any.
_Avoid_: Permission, right, scope

**Proposal**:
A change an Agent or Child asked for that waits until a Parent approves or declines it. In Health and in Meetings a Child can take back what they asked for while it waits, and in Meetings also what their Agent asked for. A Parent decides what their own Agent asked for, as any other. Either Parent may decide it, but one about a Parent's own Private Health record is seen and decided by that Parent alone.
_Avoid_: Suggestion, request, pending change

**Earlier Version**:
A Workout or Chore as it was before an Agent edited it, kept so a Parent can **put it back** from the Activity until the record changes otherwise (a Member's edit, a delete, a Chore marked done, sent back or given to another) or the Workout goes into its Program's baseline. An Agent's later edits keep the one from before its first.
_Avoid_: Undo, revert, history, backup

**AI Work**:
One piece of work for a model, such as reading a Lab Report or writing a Transcript. The deployment queues it for the Worker, acting for one Member's Agent or for the Family Agent, with only what that Agent may see.
_Avoid_: Job, task, prompt

**Worker**:
The program on a machine the Family controls that runs AI Work: it takes each piece from the deployment, runs it on the model chosen for its kind and writes the result back. It only dials out, and its key can do nothing else.
_Avoid_: Runner, daemon, bot

## Calendar

**Calendar**:
One of the Family's calendars on Google Calendar that the app shows, such as the Family's own or the school's. A Parent chooses whom it is **shown to**: everyone, the Parents or the Members they name, and nobody else sees that it is there. A new one starts at the Parents. It may belong to one Member, whose Events those are. Written small, a calendar, where it could be taken for the Area.
_Avoid_: Feed, schedule, agenda

**Event**:
Something on one of the Family's calendars, seen by the Members that calendar is shown to. It lives on Google Calendar; the app has a **copy** that it can throw away and read again. It is for the Members it names, or for the whole Family when it names none. A Task's due date is not an Event.
_Avoid_: Appointment, booking

**Busy**:
An Event of which the app knows only the times, because Google marks it private or shows the app no more of that calendar.
_Avoid_: Blocked, private event, unavailable

**Reminder**:
A message at a set time to the Member it concerns, such as a Dose to take or a Chore that is due; a Chore open to any Child reminds every Child. Of their Tasks, each Member settles which they get: in the morning how many are due that day and how many are late, at the time of one that has a time, and when someone gives them one. Each settles too whether they get the one before the Family Meeting.
_Avoid_: Ping, nudge

## Tasks and rewards

**Task**:
Something a Member is meant to do, with an optional due date and assignee. One with no assignee is for **Anyone**. It is shown to its Owner only (Private), to the Parents, or to everyone; in a Project, to whoever sees the Project.
_Avoid_: To-do, job

**Repeating Task**:
A Task that comes again. One of its series is open at a time: when it is done or skipped, the **next one** gets its day by the **repeat**, such as every week. To **skip** one is to leave it out this time, and it does not count as done.
_Avoid_: Recurring Task, occurrence, instance

**Pasted list**:
Text that a Parent brings in as Tasks, one from each line. To **take it back** deletes the Tasks that came of it and that nobody did anything with since.
_Avoid_: Upload, sync

**Subtask**:
One part of a Task, with a title and a tick only.
_Avoid_: Checklist item, step

**Chore**:
A Task that earns Points when a Parent confirms it was done.
_Avoid_: Duty

**Action Item**:
A Task that a Meeting created, out of one of its lines; it is a Task, not a separate kind of thing. The next Meeting begins with how those since last week stand, without a name.
_Avoid_: Follow-up, takeaway

**Project**:
A group of Tasks toward one goal, such as painting the deck or planning a trip. Whoever sees it sees every Task in it, and nobody else does. A **finished** one keeps its Tasks and is off the lists.
_Avoid_: Epic

**Section**:
A named part of a Project, in order. A Task in a Project is in one, or in none. In each the Tasks stand by due day, until someone gives them an **order** of their own.
_Avoid_: Column, status

**Board**:
A view of a Project with its Sections side by side. To **move** a Task there gives it another place in its Section, or puts it in another one.
_Avoid_: Kanban, lane

**Project Template**:
The Sections and Tasks that a new Project can start with, saved from a Project. A copy: a change of it changes no Project, and a change of a Project changes no template.
_Avoid_: Blueprint, preset

**Points**:
What a Child earns from Chores and spends on Rewards.
_Avoid_: Credits, stars, coins

**Reward**:
Something a Child can buy with Points, such as screen time, a treat or money.
_Avoid_: Prize, perk

**Allowance**:
A Reward paid in money.
_Avoid_: Pocket money, salary

**Purchase**:
A Child's buying of one Reward with Points. The Points are spent at once; the Purchase waits until a Parent gives the Reward, or refunds the Points.
_Avoid_: Redemption, order, claim

## Health

**Observation**:
One health value for one Member at one time: a weight, a blood pressure, a Lab Result or a figure from a Body Scan.
_Avoid_: Measurement, reading, vital, data point

**Baseline**:
A Member's own usual range for one kind of Observation, worked out from their past Observations.
_Avoid_: Norm, average

**Health Document**:
A file kept in a Member's Health: a Lab Report or the document of a Body Scan.
_Avoid_: Attachment, upload, medical file

**Lab Report**:
The document a lab issues for one blood test, holding several Lab Results.
_Avoid_: Blood work, test results

**Lab Result**:
An Observation that comes from a Lab Report, with the lab's reference range.
_Avoid_: Biomarker, lab value

**Body Scan**:
A body composition scan, for example by DEXA, and the document it produced.
_Avoid_: Scan report

**Draft**:
An Observation read from a document that neither its Owner nor a Parent has approved yet; it does not count in trends or Alerts.
_Avoid_: Unverified, parsed value

**Alert**:
A flag that a Member's Observations have drifted from the reference range or their Baseline.
_Avoid_: Warning, alarm

**Write-up**:
A few sentences by an Agent on how a Member's Observations moved, marked as written by AI.
_Avoid_: Report, analysis, insight

**Medication**:
A medicine or supplement a Member takes, on a Schedule.
_Avoid_: Med, drug, prescription

**Schedule**:
When a Medication is meant to be taken: at times of the day, on every day, on days of the week or every few days, or as needed.
_Avoid_: Regimen

**Dose**:
One taking of a Medication, recorded as taken or missed.
_Avoid_: Intake, pill

**Correction**:
What a Parent says beside the mark of a Dose that was wrong; the mark stays in sight.
_Avoid_: Edit, overwrite, fix

**Visit**:
A Member's time with a doctor or dentist, and what came of it.
_Avoid_: Appointment, consultation

**Doctor's Summary**:
One Member's Health on paper for a Visit, chosen for that one print and stored nowhere.
_Avoid_: Report, export, record

## Training

**Workout**:
One bout of training by one Member, recorded in ForteFamily, brought in through a Connector, or brought in once from the planner ForteFamily replaces.
_Avoid_: Activity, routine

**Exercise**:
One movement in a Workout, such as a squat.
_Avoid_: Movement, lift

**Catalog**:
The Exercises bundled with ForteFamily, which every Family has; a Family adds Exercises of its own beside them.
_Avoid_: Exercise library

**Set**:
One run of an Exercise: what it records, such as repetitions and weight, a time or a distance, and how hard it felt.
_Avoid_: Round

**Program**:
Workouts laid out over weeks, such as StrongLifts 5×5.
_Avoid_: Routine, training plan

**Enrollment**:
A Member following a Program, with the weights each of its Exercises starts from.
_Avoid_: Subscription, plan

## Food

**Meal Plan**:
The Meals the Family means to eat in one week, settled in the Family Meeting.
_Avoid_: Menu, food plan

**Recipe**:
How to cook one dish: its Ingredients and its steps, with a link to the page that it is from, when there is one.
_Avoid_: Cookbook entry

**Ingredient**:
One line of what a Recipe needs, with its amount. It becomes an Item when a Member puts it on the Shopping List, one Item for all Meals that need the same thing.
_Avoid_: Component, Stock Item

**Meal**:
One slot of the Meal Plan (breakfast, lunch or dinner on one day) and what is eaten in it: a Recipe, leftovers, eating out, or what somebody wrote.
_Avoid_: Course, food entry

**Wish**:
A Meal that a Member asks for, without a day. It is fulfilled once it is on the Meal Plan.
_Avoid_: Request, suggestion

**Pantry**:
Everything the Family has in stock at home, as Stock Items.
_Avoid_: Inventory, fridge, larder

**Stock Item**:
One food or home supply in the Pantry, with an amount and, where it has one, an expiry date.
_Avoid_: Product, ingredient, inventory item

**Shopping List**:
The one list of what the Family needs to buy.
_Avoid_: Grocery list, cart

**Item**:
One thing on the Shopping List, with how much of it when somebody says so. The same thing is on the list once, whoever adds it.
_Avoid_: Entry, product, article

**Got**:
What an Item is once a Member has it in hand. It leaves the Shopping List when a Member says that they are done shopping, or by itself after a day.
_Avoid_: Bought, checked off, done

**Aisle**:
The part of a shop where an Item is found. The Family puts the Aisles in the order in which it walks past them, and the Shopping List follows that order. What is in no Aisle is under Other, at the end.
_Avoid_: Category, department, section

## Meetings and notes

**Meeting**:
A time the Family, or the Parents, sit down together, with an agenda, a Transcript, Decisions and Action Items. It is either a Family Meeting or a Parents' Meeting.
_Avoid_: Check-in, sync

**Family Meeting**:
The weekly Meeting of every Member. A Parent sets its day of the week and its time, by the clock of the Family, and can leave a week out. Any Member with Access to Meetings writes on its agenda. In Meetings, Access is checked together with who wrote an Agenda Item and who sees it, a Child changes only their own, and no Agent opens any: the Agent of a Member puts something there and learns nothing from it. While it is under way one Member **leads**: whoever started it, until somebody else takes over. That Member says what comes next and ends it, and has no say over what others wrote. Every Member sees the same of it, and nobody that something is for the Parents first. A past Meeting stays for every Member with Access, and only a Parent changes or deletes it.
_Avoid_: Family council, chair, host

**Parents' Meeting**:
A Meeting of the Parents only, about what is for the Parents first. It goes as a Family Meeting does, and everything in it is seen by every Parent, also by who becomes one later. A Child is not told that there is one. What a Child wrote for the Parents stays on the agenda as it was while the Parents talk about it, and what the Parents mean to do is a Task that only they see. A Parent's Agent will prepare and record it; until then no Agent opens it.
_Avoid_: Adults' meeting

**Agenda Item**:
One thing a Meeting means to discuss, including "how we improve as a family". A Member writes it in one line, and says who sees it. One **for everyone** has no name for anybody. What a Member's Agent puts there is always for everyone, and says that an Agent did it and not whose. One for **the Parents first** is seen by the Parents, with who wrote it, and by that Member, and nobody else sees that it is there. It is open until it was **talked about**. A Parent can **take it out** to talk about it first: then only the Parents and whoever wrote it see it, and the Parents see no name.
_Avoid_: Topic, point, issue, conflict, complaint

**Standing Item**:
Something that a Family Meeting shows each time without anybody writing it, from another Area: the Tasks of the next 7 days, the Tasks still open from before, that something waits under Chores and Rewards, what we eat on those days with some of the Wishes, and the Shopping List. They are together in one place, **the week ahead**, after the Agenda Items. Everyone sees the same of them, without a name, but for what is Off under their Access. A Parent turns each one on or off for the Family. A Parents' Meeting has none.
_Avoid_: Widget, report, overdue list

**Transcript**:
What was said in a Meeting, written out from its recording.
_Avoid_: Minutes, recording

**Minutes**:
The lines that Members write during a Meeting, each under what it is about, with no name for anybody. When the Family **keeps no words** of an Agenda Item, its text and its Minutes are deleted, and what was decided about it stays.
_Avoid_: Transcript, notes, protocol

**Decision**:
Something a Meeting agreed, recorded with the Meeting. A Member writes it as a line, as with the Minutes, and with no name either.
_Avoid_: Resolution, ruling

**Note**:
A title and plain text that a Member keeps in ForteFamily because somebody will look it up again. It is shown to everyone, to the Parents, or to its Owner only; a Parent reads those of a Child too. What is to be done is a Task, what a doctor said belongs in Health, and a password in a password manager.
_Avoid_: Memo, doc, page
