---
status: accepted
---

# Who wrote an Agenda Item stays with the server

Everyone in the Family writes what they want to talk about at the Family Meeting. Some of it is for everyone, and some of it a Child wants to say to the Parents first. A Child who fears that a sister or a brother reads who wrote it, or that there is something for the Parents, writes nothing. So the app keeps who wrote an Agenda Item, because it needs that, and sends it to nobody who should not know. What a page leaves out is not enough: anyone can look at what the server sends to it.

An Agenda Item for everyone is sent without a name, to the Parents too. One for the Parents first is sent to the Parents, with the name of whoever wrote it, and to that Member. For everybody else it is not there: nothing that they can ask changes when one is added, changed or deleted.

## Consequences

- **One door.** Only `convex/lib/meetings.ts` reads or writes `agendaItems`, `agendaTakenOff` and `meetingSettings`, and `convex/lib/meetingRules.ts` says who sees what and who does what. `convex/lib/meetingAccess.test.ts` has the list of the files that name these tables.
- **Each public function is in one table** in `convex/meetings.test.ts`, which calls it as each kind of caller and looks at the whole answer: for the words, the ID and the name of whoever wrote it, and for what else the answer holds. A new function goes into that table.
- **The server says of an Agenda Item only what this person needs**: a key, the words, whether it is theirs, and what they may do with it. The key is made by chance and the lists are in its order, because the ID of a row and its age tell when it was added. Its version goes only to somebody who may do something with it.
- **A Child's question never reads a hidden row.** It goes by an index to what is for everyone and to what that Child wrote. So a page of theirs does not even load anew when something is added for the Parents.
- **The part for the Parents looks the same for everyone** until it is opened: the same words, and no number.
- **A Parent takes an Agenda Item of somebody else out of the Meeting, to talk about it first, and does not delete it.** Whoever wrote it reads that, and the Parents still see no name: they ask in the room. Whoever wrote it can take it off, after a question and for good: put back, it would be a new one for the Parents, with a name. A Parent can delete what is for the Parents, after a question.
- **Whoever wrote what a Parent deleted reads that it was taken off**, because a child who hears nothing may not write again. It is one line without a word of the Agenda Item, behind the button that looks alike for everyone, and it goes when they press "I have read it" or after two weeks. The table `agendaTakenOff` has at most one row of each Member for it. Nobody else gets it, also not the Parents.
- **What is for the Parents first is the agenda of the Parents' Meeting** ([ADR-0023](0023-a-parents-meeting-is-not-there-for-a-child.md)). Whoever wrote one is not told that the Parents talked about it: it stays as it was.
- **What waits as a Proposal says no word of it.** The summary, which the Activity keeps, says "Put something on the agenda of the Family Meeting" and not for whom. The words are in the Proposal until a Parent decides it, who asks to read them. Then they are deleted from it. At Suggest a Parent does see who it is from, and the app says so before.
- **A notice names nobody**: "Something is waiting in Meetings." It goes to the Parents alone, because a phone shows it while it is locked.
- **The Reminder of the Meeting says when it is, and nothing of the agenda.** Its words are the same whether there is something on the agenda or not, and `convex/lib/meetingReminders.ts` reads the day and whether a Meeting is under way or was held that day, never an Agenda Item. It asks nobody to talk: "If you would like to talk about something, you can put it on the agenda." Each Member turns it on for themselves, a Child too, and nobody else sees whether they did. It comes once for a day: a second one, after the time changed or when nobody came, would feel like pressure. Of one that is lost and one that comes twice, the first is the smaller fault here, so it is not sent again to a push service that may have it, and none is kept past the beginning of the Meeting.
- **The Activity says little.** It has a line when a Parent takes something out, lets it back or deletes it, and when somebody takes back what they asked for. That somebody at Act wrote something is in no line. What somebody at Suggest asked for has the line that every Proposal has, with their name and the summary.
- **No Agent, whatever its Access.** What an Agent reads leaves the Family. The Family Agent gets its part later, by a decision of its own.
- **When a Member is removed**, what they wrote for the Parents first is deleted, and everything else that they wrote stays without a trace of them, also what a Parent took out.

What this cannot do: a family is small. Somebody may guess who wrote it from the words, from who had the phone, or because it was not there a minute before. The page says that beside the button. Somebody who sees the notice on a Parent's phone knows that something is for the Parents, and the page says that too. Whoever has the database, or a Backup of it, can read all of it. And a Backup that is restored has the choices of its night: what was for everyone then is for everyone again.
