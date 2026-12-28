---
status: accepted
---

# The Shopping List has one row for each thing

A list that several people write, and read in different shops at the same time, fails in two ways: the same thing is bought twice, or a thing that somebody needs is not bought. So a thing has one row, found by its words, for as long as the Family buys it. It is to buy, Got, or away. When it is needed again, the same row comes back.

Nobody asks a list of shopping who may see what. Everyone with Access to Food sees the one list.

## Consequences

- **The words are what makes two Items the same**, without a look at capitals or at how many spaces there are. "Milk" and "milk" are one thing; "Milk" and "Oat milk" are two. Two people who add the same thing in the same second make one row, because Convex runs the later change again.
- **What is on the list already stays there, in its place.** An Item without an amount gets the one that is typed when somebody adds it again, if they may change it: nothing is lost by that. An Item that has an amount keeps it, because the app does not guess whether two amounts are to be added up. Whoever adds it reads which of the two happened, and so does a Parent whose yes puts it there: what stood on the list may be newer than what was asked for. That Parent also reads that "Lemon (1)" and "lemons (2)" are both there, which stay two Items.
- **In doubt an Item stays on the list.** Each time an Item is put on, changed or taken off, its version goes up, and a tick says which version it is for. A tick from a phone without a connection that comes after somebody changed the Item, or put it on again, gets nothing: the Item is still to buy, and the page says so. To buy a thing twice is the smaller fault.
- **A tick is no version, and never a Proposal.** It says that somebody has the thing in hand, which is no question for a Parent who reads it later. A Member ticks at Act, a Child too, and no Agent does. When two people tick at once, only the first is offered an Undo: the answer names the tick by its time to whoever set it, and an Undo takes back that one only.
- **A Child does alone what is their own part:** they add, they tick any Item, and they change or take off what they added. The rest waits as a Proposal, and the app offers it to nobody whose change would wait.
- **The Activity has a line for what was taken off, and for each change by an Agent**, because an Item that is gone says nothing itself. It has none for an Item that a Member adds, changes or ticks: the list says who.
- **What was never bought is deleted when it is taken off**, unless somebody gave it an Aisle. What was bought before stays as a row off the list, with how often it was bought. The list takes 200 Items to buy and the table 1,000 rows, of which the oldest ones off the list go first.
- **The app knows an Aisle by a whole name or not at all.** A short list of plain words says where "milk" is. What is not in it is under Other, from where one press moves it, and the row keeps that for the next time. No AI and no outside service is asked, and nothing is guessed from a part of a name. Another Aisle alone is no new version: it is the same thing to buy, so a tick that comes late counts.
- **The Aisles have one order for the Family**, which a Parent sets. A Child's try waits as a Proposal. A change says which Aisle goes before which other one, so two people who do it at the same time both get what they asked for.
- **A row changes its place only when the reader's own page is at rest.** That is when it opens or is looked at again, and at the moment that their own ticks, new Items or form are over, or that what somebody else got leaves, when rows move anyway. Until then a new Item stands at the end, and nobody else moves a row under a thumb.
- **What is bought often is counted from the rows, with no record of who bought what when.** It is what was bought three times or more, was on the list in the last 90 days and is not on it now. Whoever may change an Item can leave it out for good, and finds it under "Left out" to have it offered again. In the row itself only the one who just left it out has a way back: where somebody else did so before, it says "Left out".
- **A pasted list comes in at once or not at all.** What is on the list already stays there, so a list that is sent twice makes no second line, and gets an amount as it does from the field to add with. Whoever brought it in can take it back until they close the app, but for what somebody got, changed or took off since, or asked for too. That is not kept anywhere.
- **Whoever asks for an Item that is on the list counts on it.** They read that it is there and do nothing more, so whoever takes their list back leaves it there. Whoever takes it off from a form that was open since before, or asked a Parent to, is told so, and it stays. That holds whatever way it is asked for: the field, a list, a Recipe, a Meal, a sentence to an Agent or the yes of a Parent. Asking is no new version, because it is the same thing to buy: a tick that is on its way from the shop counts. The row says it by when it was put on the list, which moves by a thousandth of a millisecond. Whoever may only suggest changes nothing by it, and an Agent that says again what it put there itself does not either, because a call may come twice.
- **A Member who leaves** takes nothing off the list. Their name goes from it.
- **No name of an Item goes into a log or an error.** A public function takes ids and plain words, a change takes its arguments unchecked and the code parses them, and none declares `returns`, as in Tasks ([ADR-0014](0014-a-task-is-checked-by-record.md)).
- **Food never says that something is safe to eat, or free from something.** An Item is what somebody typed, and the app knows no more than that.

What this cannot do: with no connection the page goes on only while it is open. It keeps what is not sent yet in its memory, says so, and asks before it is closed. It does not open without a connection.
