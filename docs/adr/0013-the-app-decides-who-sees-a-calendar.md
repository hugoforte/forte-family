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
- **One way out.** `convex/lib/calendarChanges.ts` is the only code that has a calendar changed at its service. A calendar changes only where a Parent let the app do so, by a switch that is off until then and that a restore never turns on. Every write is one that a person asked for, is sent once, and counts toward a limit for the whole Family. It names no guest and has the service write to nobody. It changes only the version of an Event that the person saw, so it is never written over what somebody else did.
- **A write can be taken back for 30 days.** Until then the app keeps the Event before and after each write, which is more than its copy of the calendar. A Parent sees that for the calendars that are shown to them, and nobody else does. When Google marks the Event private, its words go from there too.
- **The names are all there is.** A calendar shown to named Members is shown to nobody else: not to a Parent who is not named, and not to its Owner. A word that the code does not know shows it to nobody.
- **One answer for no.** An Event on a calendar that a Member may not see, one that is gone and one that never was give the same refusal. A list leaves such a calendar out without a word: no name, no color, no count, no time it was read, and no sign that Events were left out. A Member who may see none reads what they would read if no calendar were connected.
- **A private Event is Busy.** Of an Event that Google marks private, and of every Event on a calendar that the app may see only as free or busy, the app keeps the times and nothing else. The rest is dropped before anything is saved. One such Event is never matched with the same one on another calendar, because that would say what it is.
- **No Agent reads an Event**, whatever its Access, and the MCP server has no tool for the Calendar. What an Agent reads leaves the Family for good, so a later decision has to say what may go.
- **A Child does alone what concerns nobody else:** they add an Event for themselves, and change or delete one that they added and that is for them alone. Everything else they ask for waits as a Proposal.
- **No word of an Event leaves the Calendar.** No title, place, note or address of a calendar goes into the Activity, a Proposal's summary, a notification, a log or an error. Convex writes the whole value into its log when an argument, a return value or a document does not match its validator. So a public Calendar function takes an id or a day and declares no `returns`. What a Connector brings is parsed and reduced first (`convex/lib/calendarEvents.ts`), and then passes between internal functions unchecked. When a read fails, the log gets the calendar's id in the app and one word for why, never the service's message.
- **Text stays text.** Notes and places are kept as they were typed, up to a limit, and shown as plain text. Nothing reads them as HTML.
- **When Google stops sharing a calendar with the app**, its Events are shown to nobody from that moment, because the right to see them is gone.
- **A Member who leaves** takes their own calendars out of the app and is named on no other. Nothing changes in Google.

What this cannot do:

- **It guards the app, not Google.** Whoever can open a calendar in Google sees all of it there, whatever a Parent chose here.
- **It hides a calendar, not one Event on it.** Whoever sees a calendar sees each Event on it, but for those that Google marks private. A Busy Event still says that there is something at that time.
- **It takes nothing back that was seen**, and it is as new as the last read: an Event that was marked private in Google shows its title until the app reads the calendar again.
- **Whoever runs the deployment can read the copy**, in the Convex dashboard, and so can whoever holds a key to the Backups. A Backup keeps what was on the calendar that night and what the app wrote in the 30 days before, also what was deleted, marked private or taken out of the app since, until the Backup is deleted.
