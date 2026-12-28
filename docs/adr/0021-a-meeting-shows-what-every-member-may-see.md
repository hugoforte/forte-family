---
status: accepted
---

# A Meeting shows what every Member may see

The Family sits at a table, and one phone lies there for all to look at. It is often the phone of a Parent, and that Parent may see what is for the Parents first. If the page of the Meeting showed them that, or only a number of it, everybody at the table would see it. So the page shows each Member the same, and what is for the Parents first is not on it for anybody.

This is not left to the page. The server answers a Parent as it answers a Child, and never asks for an Agenda Item that is not for everyone. The only name that it sends is that of whoever leads.

## Consequences

- **One door.** Only `convex/lib/familyMeeting.ts` reads or writes `meetings`, `meetingItems` and `meetingLines`, but for the newest Meeting, which the agenda asks for (`convex/lib/meetingUnderWay.ts`). The rules are in `convex/lib/familyMeetingRules.ts`. `convex/lib/meetingAccess.test.ts` has the list of the files that name these tables, and each public function is in one table in `convex/familyMeeting.test.ts`, which looks at the whole answer for each kind of caller.
- **An Agenda Item moves into the Meeting once the Meeting has dealt with it**: when whoever leads goes on from it as talked about, or when the first line is written under it. From then on it is in the table `meetingItems`, and not on the agenda. What the Meeting did not come to stays where it was. So a Meeting that nobody ends loses nothing and holds nothing back.
- **No line of the Minutes and no Decision has a name**, also not for whoever wrote it. The page says that beside the field. The server keeps who wrote a line, so that this Member can change it while the Meeting is under way. The Parents can too, and after the Meeting the Parents alone. To lead gives no say over what others wrote: any Member at Act takes the lead with one press. The answer has the version of a line only for somebody who may change it, and the page shows those lines only after "Change a line".
- **Each line is a row of its own**, with a key that the phone makes by chance. Two who write at once do not touch the same row, and a line that is sent twice is there once. Until it is sent it is in the memory of the page, not in the storage of the browser, as with every other form of the app.
- **Whoever leads moves the Meeting, and every other phone follows.** Any Member at Act can take over, without a question to the one before, because a phone may be empty or out of the room. Each move says from which step it goes, so two presses go one step.
- **One Family Meeting at a time.** Two who start at the same moment are in the same one. One in which nothing happened for 6 hours is over, and the app needs no timer for it: each answer compares the time of the last change. "Start" within half an hour of the end goes on with the same Meeting. One with nothing in it leaves nothing behind.
- **"Keep no words of this" deletes** the words of an Agenda Item, its Minutes, who wrote it and what waits about it as a Proposal. Nothing brings them back, so only a Parent does it, during the Meeting or later. A Decision under it stays, because the Family wants to remember it. The record then has "Something we talked about". The Backups of up to 30 nights still hold the words, and the app says that before.
- **Past Meetings are for every Member with Access to Meetings**, also one who joined later. Only a Parent changes, deletes or adds to them. A Parent can delete a whole Meeting and put what it was about back on the agenda: a Child may have started it for fun. The Activity has a line for that, and for nothing else of a Meeting.
- **An Action Item is an ordinary Task**, and only the table `meetingTasks` knows of which line it came. It goes through the door of Tasks (`addForMeeting` in `convex/lib/taskAccess.ts`), so each rule and each notice there holds, and what a Child agrees for somebody else waits for a Parent. Everyone sees it. It belongs to whoever pressed, who need not be who wrote the line, and it says nothing of the line or the Meeting. The same line made one on two phones is one Task.
- **No answer of a Meeting says whose a Task is and that it is not done.** The Meeting in which it was agreed shows for whom each one is, and not how it stands. The next Meeting begins with how each one stands, without a name and without a number: first what is done, then what is still open, which it does not call late. Whoever wants to know more opens the Task, where Tasks shows both. A child who sits at the table should not hear a list of what they did not do.
- **A Task that not everybody sees any more is not in a Meeting either**: one that is Private now, that is in a Project which is not for everyone, that is deleted, or that was for a Member who left. The Meeting does not say that there was one.
- **"Keep no words of this" leaves a Task, with the words in it**, and so do the deletion of a line and of the whole Meeting. The Family agreed to do it, and it may be under way. Each question says so before, with the titles where words are to be kept nowhere, so that somebody can delete the Task too. The Activity has the title of a Task, as of every other.
- **When a Member is removed**, what they said in a Meeting stays, without a trace of them.
- **Only whoever leads sees how long it takes**, in minutes, and nothing on the page asks anybody to hurry.
- **A notice waits.** One that says that something is waiting in Meetings comes 2 hours after it was written, if the Family sits at the table: it would come up on the phone that all look at.
- **No Agent, whatever its Access.** The Family Agent gets its part later, by a decision of its own.

What this cannot do: whoever sits at the table sees who types. The order of the lines is that in which they came. And a Parent who opens another page on that phone shows what that page has: the page of the agenda has its part for the Parents closed, and nothing keeps them from opening it.
