---
status: accepted
---

# A Meal is a day and a slot, and nobody's is written over

A Family plans its dinners at the table, two people at a time, and changes its mind on Wednesday. The Meal Plan has its own table with one Meal for each breakfast, lunch and dinner of a day, and a day is the number of a date, with no time and no time zone. Whoever wants a slot that has a Meal says what becomes of the one that is there.

## Consequences

- **The later of two people hears it.** A new Meal goes into an empty slot only. A change, a move and a delete say which version of the Meal they are for. Onto a day that has a Meal, a move makes the two change places, so nothing is lost by it. Whoever plans or chooses what is planned there already changes nothing of it, but counts on it: the Meal gets its next version, so the Undo of whoever planned it leaves it there.
- **What today is, the device says**, as for Tasks and the Calendar's week. The app knows no time zone of the Family. Friday's dinner is Friday's wherever a Member is, but on a journey their phone can already show the next day. The backend takes a day that is today somewhere on earth. Once that is over, nobody changes what there was to eat or who ate, also not by a Proposal from before.
- **The page shows two weeks from a Monday.** A Family plans on Sunday, for the days that come, and moves what it did not cook from Sunday to Monday. Neither should need another page.
- **A Meal says which Recipe it is by its ID, and shows the name that the Recipe has now.** Words that are the name of a Recipe become that Recipe. A Recipe that is deleted leaves its name as words.
- **A Wish has no tie to a Meal.** It is fulfilled when its food is on the plan, whoever put it there and from whatever page, and the Meal then says whose Wish it was. When that Meal leaves the plan before its day is over, the Wish is there again, also for a Member who has as many as they may by then. In words or for the Recipe of that name, it is one Wish.
- **A Parent plans, a Child wishes.** A Child's own part is their Wishes. What else a Child does with the plan waits as a Proposal, and so does each change that an Agent makes to a Meal that is there: with Act, it fills empty slots only ([ADR-0005](0005-agents-act-through-access-and-proposals.md)). Its tool for the plan first says what is there ([ADR-0022](0022-an-agent-puts-things-on-the-list-and-reads-words-as-data.md)).
- **"Who eats" and "for how many" are two facts.** Nobody chosen means everyone, also whoever joins the Family later. A number is for how many it is cooked, guests too.
- **Meals are not in Google Calendar** ([ADR-0007](0007-google-calendar-stays-the-calendar.md)), and not in the Calendar's week.
- **The plan remembers 400 days.** Each new Meal takes some older ones away, with no scheduled job.
- **A Member who leaves** takes their Wishes along. Their name goes from the Meals.
- **No name of a Meal goes into a log, an error, an address or the title of a page**, as for an Item ([ADR-0015](0015-the-shopping-list-has-one-row-for-each-thing.md)).
- **The app says nothing of its own about what is eaten:** not whether it is healthy, and not whom it suits.
