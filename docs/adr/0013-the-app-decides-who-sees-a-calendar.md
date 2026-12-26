---
status: accepted
---

# The app decides who sees a calendar

Google Calendar stays the calendar ([ADR-0007](0007-google-calendar-stays-the-calendar.md)): the Family's Events live there, and ForteFamily keeps a copy of the coming year that can be thrown away and read again. The app reads each calendar once, for the whole Family, so Google cannot tell it which Member may see what. The app decides that itself. A Parent shows each calendar to everyone, to the Parents or to the Members they name, and a new one starts at the Parents.

This replaces two consequences of ADR-0007, and keeps its decision:

- **"Events follow Google's sharing."** They follow what a Parent chose in the app. A Visit still becomes an Event only when its Owner chooses.
- **"Each family registers its own Google OAuth app and publishes it."** How the app gets into Google is a matter of the Google Connector alone, and nothing outside its folder knows it. Whichever way it is, the app asks for the smallest right that does the job, and no Member needs to sign in to Google to see the Family's week.

## Consequences

- **Two questions, one door.** Access to the Calendar is half the question; the other half is whether this Member may see this calendar. `convex/lib/calendarAccess.ts` asks both, and is the only code that gives out an Event. `convex/lib/calendarCopy.ts` is the only code that writes the copy.
- **One way out.** `convex/lib/calendarChanges.ts` is the only code that has a calendar changed at its service. A calendar changes only where a Parent let the app do so, by a switch that is off until then and that a restore never turns on. Every write is one that a person asked for, is sent once, and counts toward a limit for the whole Family, of which Children take up half at most with what they do alone. It names no guest and has the service write to nobody. It changes only the version of an Event that the person saw, so it is never written over what somebody else did.
- **A write can be taken back for 30 days.** Until then the app keeps the Event before and after each write, which is more than its copy of the calendar. A Parent sees that for the calendars that are shown to them, and nobody else does. When Google marks the Event private, its words go from there too.
- **The names are all there is.** A calendar shown to named Members is shown to nobody else: not to a Parent who is not named, and not to its Owner. A word that the code does not know shows it to nobody.
- **One answer for no.** An Event on a calendar that a Member may not see, one that is gone and one that never was give the same refusal. A list leaves such a calendar out without a word: no name, no color, no count, no time it was read, and no sign that Events were left out. A Member who may see none reads what they would read if no calendar were connected.
- **A private Event is Busy.** Of an Event that Google marks private, and of every Event on a calendar that the app may see only as free or busy, the app keeps the times and nothing else. The rest is dropped before anything is saved. One such Event is never matched with the same one on another calendar, because that would say what it is.
- **No Agent reads an Event**, whatever its Access, and the MCP server has no tool for the Calendar. What an Agent reads leaves the Family for good, so a later decision has to say what may go.
- **A Child does alone what concerns nobody else:** they add an Event for themselves, and change or delete one that they added and that is for them alone. Everything else they ask for waits as a Proposal. The app decides which of the two it is, from what it keeps: an Event is theirs while it is in the version that they left it in. Once a Parent or somebody in Google has changed it, the Child asks. The form says before the tap which of the two a tap does, and the backend makes no Proposal of a tap that did not ask for one.
- **A Proposal is about the Event that the Child saw.** `convex/lib/calendarWishes.ts` is the only code that makes one. Its summary, which the Activity keeps, says what kind it is and for whom. A Parent sees the Event as it is now beside what the Child wants before they can approve, and an Event that changed since is not touched by a yes. What was typed waits in the Proposal's arguments, which are emptied with the answer, and as soon as the Event is gone or private. A yes makes one write like any other, by the Child. When that fails, the Child and that Parent are told.
- **A Proposal follows its calendar.** A Parent who does not see the calendar hears nothing of it: it is in no list and no count, and an answer to it is refused like one to a Proposal that never was. The Activity names it only when every Parent sees the calendar. This narrows "either Parent approves or declines it" in [ADR-0005](0005-agents-act-through-access-and-proposals.md).
- **No word of an Event leaves the Calendar.** No title, place, note or address of a calendar goes into the Activity, a Proposal's summary, a notification, a log or an error. Convex writes the whole value into its log when an argument, a return value or a document does not match its validator. So a public Calendar function takes an id or a day and declares no `returns`. What a Connector brings is parsed and reduced first (`convex/lib/calendarEvents.ts`), and then passes between internal functions unchecked. When a read fails, the log gets the calendar's id in the app and one word for why, never the service's message.
- **A Reminder says when, and not what.** "Something on the Calendar at 4:30 PM" is all of it, because a locked phone shows it to whoever stands there. The one exception to the rule above is the title, in the Reminders of a Member who turned that on for themselves: it goes encrypted to their own devices, and to no job, log or error on the way. Whether the Member may still open the Event, and whether it is still at that time, is asked right before each try to send it. An Event that is Busy has no Reminder.
- **Text stays text.** Notes and places are kept as they were typed, up to a limit, and shown as plain text. Nothing reads them as HTML.
- **When Google stops sharing a calendar with the app**, its Events are shown to nobody from that moment, because the right to see them is gone.
- **A Member who leaves** takes their own calendars out of the app and is named on no other. Nothing changes in Google.

What this cannot do:

- **It guards the app, not Google.** Whoever can open a calendar in Google sees all of it there, whatever a Parent chose here.
- **It hides a calendar, not one Event on it.** Whoever sees a calendar sees each Event on it, but for those that Google marks private. A Busy Event still says that there is something at that time.
- **It takes nothing back that was seen**, and it is as new as the last read: an Event that was marked private in Google shows its title until the app reads the calendar again. A Reminder that is on a phone stays there when the calendar is hidden later.
- **Whoever runs the deployment can read the copy**, in the Convex dashboard, and so can whoever holds a key to the Backups. A Backup keeps what was on the calendar that night and what the app wrote in the 30 days before, also what was deleted, marked private or taken out of the app since, and what a Child had typed in a Proposal that waited, until the Backup is deleted.
