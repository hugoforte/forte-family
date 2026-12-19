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
A Member who runs the Family: invites Members, sets Access and approves Proposals.
_Avoid_: Adult, admin, guardian, owner

**Child**:
A Member who is not a Parent. What one Child may do differs from another only by Access, never by role.
_Avoid_: Kid, minor, dependent

**Owner**:
The Member an item belongs to, who decides who else sees it.
_Avoid_: Creator, author

**Private**:
Seen by its Owner only. Health items start Private.
_Avoid_: Hidden, personal

**Shared**:
Seen by every Member, or, when Shared with named Members, by those Members only. Items outside Health start Shared.
_Avoid_: Public, visible

**Connection**:
A Member's link to an outside service that sends or takes data, such as Google Calendar, Tonal, Oura, Withings or Health Auto Export.
_Avoid_: Integration, device, sync, account link

## Agents and access

**Agent**:
An AI assistant that acts for one Member and sees only what that Member may see.
_Avoid_: Bot, assistant, AI

**Family Agent**:
The Agent that acts for the whole Family, for example running Meetings; it sees only what every Member shares and never a Member's private data.
_Avoid_: House agent, shared agent

**Area**:
One part of the Family's life that Access is set for, such as Calendar, Tasks, Food, Health or Training.
_Avoid_: Module, feature, scope

**Access**:
The level an Agent or Member has in one Area: Off, See, Suggest or Act.
_Avoid_: Permission, right, role, scope

**Proposal**:
A change an Agent or Child asked for that waits until a Parent approves or declines it. Either Parent may decide it.
_Avoid_: Suggestion, request, pending change

## Calendar

**Event**:
Something on the Family's Google Calendar. A Task's due date is not an Event.
_Avoid_: Appointment, booking

**Reminder**:
A nudge to a Member at a set time, such as a Dose or a Chore that is due.
_Avoid_: Notification, ping, nudge

## Tasks and rewards

**Task**:
Something a Member is meant to do, with an optional due date and assignee.
_Avoid_: To-do, job, item

**Chore**:
A Task that earns Points when a Parent confirms it was done.
_Avoid_: Duty, job

**Action Item**:
A Task that a Meeting created; it is a Task, not a separate kind of thing.
_Avoid_: Follow-up, takeaway

**Project**:
A group of Tasks toward one outcome, such as painting the deck or planning a trip.
_Avoid_: List, board, epic

**Points**:
What a Child earns from Chores and spends on Rewards.
_Avoid_: Credits, stars, coins

**Reward**:
Something a Member can buy with Points, such as screen time, a treat or money.
_Avoid_: Prize, perk

**Allowance**:
A Reward paid in money.
_Avoid_: Pocket money, salary

## Health

**Observation**:
One health value for one Member at one time: a weight, a blood pressure, a lab value or a figure from a Body Scan.
_Avoid_: Measurement, reading, vital, data point

**Lab Report**:
The document a lab issues for one blood test, holding several Lab Results.
_Avoid_: Blood work, test results

**Lab Result**:
An Observation that comes from a Lab Report, with the lab's reference range.
_Avoid_: Biomarker, lab value

**Body Scan**:
A body composition scan, such as a DEXA scan, and the document it produced.
_Avoid_: DEXA, scan report

**Draft**:
An Observation read from a document that no Member has approved yet; it does not count in trends or Alerts.
_Avoid_: Unverified, pending, parsed value

**Alert**:
A flag that a Member's Observations have drifted from their reference range or their own baseline.
_Avoid_: Warning, alarm, Reminder

**Medication**:
A medicine or supplement a Member takes, on a Schedule.
_Avoid_: Med, drug, prescription

**Schedule**:
When a Medication is meant to be taken.
_Avoid_: Regimen, plan

**Dose**:
One taking of a Medication, recorded as taken or missed.
_Avoid_: Intake, pill

**Visit**:
A doctor's or dentist's appointment for a Member and what came of it.
_Avoid_: Appointment, consultation

## Training

**Workout**:
One training session by one Member, on a Tonal or anywhere else.
_Avoid_: Activity, session, routine

**Exercise**:
One movement in a Workout, such as a squat.
_Avoid_: Movement, lift

**Set**:
One run of an Exercise: its repetitions and weight.
_Avoid_: Round

**Program**:
A plan of Workouts over weeks, such as StrongLifts 5×5.
_Avoid_: Routine, plan, schedule

## Food

**Meal Plan**:
The Meals the Family means to eat in one week, settled in the Family Meeting.
_Avoid_: Menu, food plan

**Recipe**:
How to cook one dish.
_Avoid_: Dish, cookbook entry

**Meal**:
One slot of the Meal Plan (breakfast, lunch or dinner on one day) and what is eaten in it: a Recipe, leftovers or eating out.
_Avoid_: Course, food entry

**Pantry**:
Everything the Family has in stock at home, as Stock Items.
_Avoid_: Inventory, fridge, larder

**Stock Item**:
One food or household item in the Pantry, with an amount and, where it has one, an expiry date.
_Avoid_: Product, ingredient, inventory item

**Shopping List**:
The one list of what the Family needs to buy.
_Avoid_: Grocery list, cart

## Meetings

**Meeting**:
A time the Family, or the Parents, sit down together, with an agenda, a record and outcomes. It is either a Family Meeting or a Parents' Meeting.
_Avoid_: Session, check-in, sync

**Family Meeting**:
The weekly Meeting of every Member.
_Avoid_: Family council, weekly

**Parents' Meeting**:
A Meeting of the Parents only.
_Avoid_: Adults' meeting

**Agenda Item**:
One thing a Meeting means to discuss, including a conflict or "how we improve as a family".
_Avoid_: Topic, point, issue

**Decision**:
Something a Meeting agreed, recorded with the Meeting.
_Avoid_: Resolution, outcome, ruling
