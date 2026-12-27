---
status: accepted
---

# The Shopping List has one row for each thing

A list that several people write, and read in different shops at the same time, fails in two ways: the same thing is bought twice, or a thing that somebody needs is not bought. So a thing has one row, found by its words, for as long as the Family buys it. It is to buy, Got, or away. When it is needed again, the same row comes back.

Nobody asks a list of shopping who may see what. Everyone with Access to Food sees the one list.

## Consequences

- **The words are what makes two Items the same**, without a look at capitals or at how many spaces there are. "Milk" and "milk" are one thing; "Milk" and "Oat milk" are two. Two people who add the same thing in the same second make one row, because Convex runs the later change again.
- **What is on the list already stays there, in its place.** An Item without an amount gets the one that is typed when somebody adds it again, if they may change it: nothing is lost by that. An Item that has an amount keeps it, because the app does not guess whether two amounts are to be added up. Whoever adds it reads which of the two happened.
- **In doubt an Item stays on the list.** Each time an Item is put on, changed or taken off, its version goes up, and a tick says which version it is for. A tick from a phone without a connection that comes after somebody changed the Item, or put it on again, gets nothing: the Item is still to buy, and the page says so. To buy a thing twice is the smaller fault.
- **A tick is no version, and never a Proposal.** It says that somebody has the thing in hand, which is no question for a Parent who reads it later. A Member ticks at Act, a Child too, and no Agent does.
- **A Child does alone what is their own part:** they add, they tick any Item, and they change or take off what they added. The rest waits as a Proposal, and the app offers it to nobody whose change would wait.
- **The Activity has a line for what was taken off, and for each change by an Agent**, because an Item that is gone says nothing itself. It has none for an Item that a Member adds, changes or ticks: the list says who.
- **What was never bought is deleted when it is taken off.** What was bought before stays as a row off the list, with how often it was bought. The list takes 200 Items to buy and the table 1,000 rows, of which the oldest ones off the list go first.
- **A Member who leaves** takes nothing off the list. Their name goes from it.
- **No name of an Item goes into a log or an error.** A public function takes ids and plain words, a change takes its arguments unchecked and the code parses them, and none declares `returns`, as in Tasks ([ADR-0014](0014-a-task-is-checked-by-record.md)).
- **Food never says that something is safe to eat, or free from something.** An Item is what somebody typed, and the app knows no more than that.

What this cannot do: with no connection the page goes on only while it is open. It keeps what is not sent yet in its memory, says so, and asks before it is closed. It does not open without a connection.
