# Connectors

How outside services bring their data in. The words follow [GLOSSARY.md](../../GLOSSARY.md); the rules come from [ADR-0011](../adr/0011-outside-services-plug-in-as-connectors.md).

## How it works

- A Connector reaches one outside service, such as a training app. It lives in its own folder under [`convex/connectors/`](../../convex/connectors/) and implements the interface in [`types.ts`](../../convex/connectors/types.ts). The core, [`convex/connections.ts`](../../convex/connections.ts), never names a service.
- A Member connects a service from **Training**, then **Connections**: they fill in the fields the Connector asks for, such as an email address and a password. The Connector signs in and returns what lets it call the service again, such as a refresh token. That is a Connection.
- The core seals what the Connector keeps with AES-256-GCM under `CONNECTOR_SEALING_KEY`, bound to that Member and that Connector, before it stores it. The Member's password is never stored unless the service takes nothing else, and is never logged.
- Every 5 minutes the core polls each Connection that is due. The Connector returns the Workouts since its last poll, at most 100 at a time, oldest first, with a cursor for the next poll; when the service has more, the Connection is due again at once. Otherwise it is due again after the Connector's own interval. A Connection whose Connector is turned off is left as it is, and polled once it is on again.
- Each Workout comes in once, as the Member's own: the core keeps the service's id for it and skips one that Member already has. It goes through the same Training rules as a Workout logged by hand. A Workout those rules refuse, such as one dated in the future, is kept on the Connection with the reason, however many there are, until the Member tries it again (once a date has come, or the Family has room for its Exercises, and while its Connector is turned on) or dismisses it. One over 64 KB, or with no id from the service, is kept only by name, to dismiss. The Member sees the 20 refused first and whether more wait; the next show as those are brought in or dismissed. A Parent sees the first of a Child's and whether more wait.
- Each of the service's exercises becomes an Exercise: the catalog's when the Connector names one; else the Family's own it added for that exercise before; else the Family's own of the same name and type; else the catalog's one of the same name and type; else a new Exercise of the Family's own, added for the Member without a Proposal, since it only names what they did. A name the Family or the catalog already uses for another type gets the service's name after it, such as "Row (Tonal)", then "Row (Tonal 2)". The Exercises a Connector adds count toward the Family's 500 of its own; a Workout that would need one past that is refused.
- A Workout with more Exercises or Sets than the Training rules allow is refused before any of its Exercises is added.
- A Connection logs Workouts as its Member, so connecting and every poll need that Member to have Act in Training. Without it, the Connection shows why, and the service is not called until Act comes back. A Member who leaves the Family takes their Connections with them.
- When a poll fails, the Connection shows why and waits twice as long each time, up to a day. A secret the service rotated is kept the moment the Connector has it, before the poll goes on, so a failure after it never leaves a spent one. A refusal the Connector words for the Member, such as a password that changed, is shown as it is; any other failure shows "The Connector failed; it will try again later" and is logged in full for whoever runs the deployment.
- Disconnecting deletes the Connection, its sealed sign-in and its refused Workouts. The Workouts it brought in stay. The Member disconnects their own; a Parent sees each Child's Connections under **Children's Connections** and can disconnect them too.
- A Connection is polled only while its Member's consent holds. The consent is a scheduled job, given when the Member connects and again every 20 days while the Connection stands; disconnecting cancels it. A Backup does not hold the job, so a restored Connection is **paused** until its Member taps **Resume** unless the job it names is still waiting on that deployment. Paused are one they had disconnected after the Backup, one restored onto another deployment, one whose job ran after the Backup (the job given since then ends without renewing it), and, once, one connected before ForteFamily kept consent. Only the Member resumes, since only they consent to the service being called with their sign-in.
- Parents see each Connection added or removed, each batch of Workouts brought in, and the Exercises a batch added, in the Activity.

## Turn Connectors on

A deployment uses only the Connectors it names, so a fork turns on what its Family uses.

1. Make the sealing key and give it to the deployment. The script hands the key to `npx convex` on its stdin, so it never shows in a terminal or a command line:

   ```sh
   node scripts/connectors/sealing-key.mjs env set --deployment <production deployment name>
   ```

   Give the previews a key of their own:

   ```sh
   node scripts/connectors/sealing-key.mjs env default set --type preview --deployment <production deployment name>
   ```

   A new key leaves every sealed sign-in unopenable: each Connection then asks its Member to disconnect and connect again. Connecting refuses, before anyone signs in to a service, while the key is missing or not 32 bytes.

2. Name the Connectors to turn on, by id, comma-separated:

   ```sh
   npx convex env set CONNECTORS <id>,<id> --deployment <production deployment name>
   ```

   An id that names no Connector is logged with the list of Connectors there are, and left off; the others work. Unset, the Connections page says no Connectors are turned on.

## Tonal

The Tonal Connector (`tonal`, in [`convex/connectors/tonal/`](../../convex/connectors/tonal/)) brings a Member's Tonal workouts in every hour, from their first, up to 10,000 in all.

- It uses Tonal's own private API, the one Tonal's apps call, which Tonal does not document and may change. A change shows on each Connection as a failure, logged for whoever runs the deployment: pages that do not come newest first or do not move on, or a page with no activity that has an id and a start time, fail the poll rather than bring in nothing quietly. A single activity without them is skipped, so one odd record does not stop the Connection for good.
- The Member signs in with their Tonal email and password once. The password goes to Tonal's sign-in and nowhere else; what is kept is the refresh token it gives, sealed. Each poll trades it for a fresh id token, and keeps the new refresh token at once when Tonal rotates it. Signing in with the password on every poll would sign the Member's phone and trainer out of Tonal, which keeps few sessions per account.
- Each exercise Tonal names is an Exercise done on the Tonal (equipment `tonal`), one per Workout however many blocks repeat it. The barbell lifts StrongLifts names, and those with a catalog Exercise's exact name and type, are the catalog's; the rest become the Family's own. Tonal counts pounds per arm; an exercise that pulls both arms at once is brought in at their sum, as the trainer's dial shows it. Tonal Workouts are never tagged with a Program, so they do not move a Program's weights.
- Its cursor holds the start time of the last workout brought in and the ids brought in at that time, so a Tonal Workout the Member deletes in ForteFamily is not brought back.
- A workout keeps the title Tonal gives it, when Tonal answers within the poll's time; otherwise it is named for its kind, such as "Free Lift", and keeps that name.
- It does not yet send Program workouts to the Tonal.

To turn it on, add `tonal` to `CONNECTORS` once `CONNECTOR_SEALING_KEY` is set.

## Calendars

A Connector for a calendar service is of another kind: it brings in the Family's calendars, which belong to no Member's Connection. No such service can be connected yet: `pretend-calendar` makes up its Events, and [Google Calendar](#google-calendar) has no way in. Who sees a calendar is decided in the app ([ADR-0013](../adr/0013-the-app-decides-who-sees-a-calendar.md)).

- The app keeps a copy of each calendar from 35 days back to 400 days ahead, at most 2,000 Events. A calendar with more has a shorter copy: the earliest days, whole. Nothing ever goes from the copy to the service, so it can be thrown away and read again.
- The 5-minute run that polls Connections also starts a read of each calendar that is due. A read asks what changed since the last one, and once a week for everything, so a change that was missed does not stay. It writes nothing before every page has come, and keeps the token for the next read last, so one that breaks off is done again. It ends after 5 minutes, whatever the service does.
- A read of changes becomes a read of everything when the changes may not tell all: when more than one occurrence of a series changed, when an occurrence came or something went that the copy does not know, when more changed than the copy can hold, or when the service shows the app more or less than before.
- An older answer never replaces a newer one, except where it shows less. A calendar with more than 20 Events that suddenly has none is emptied only when two reads in a row say so.
- When the service is down, the copy stays and the next read waits twice as long each time, up to a day. When it does not let the app in, the app tries once a day. When it no longer shares the calendar, its Events are shown to nobody from that moment, and the copy goes after 7 days.
- What every read writes (when it was, its token, its failures) is in a table of its own, `calendarReads`. An open week reads the calendar and its Events, not that table, so a read that brings nothing new does not send the week again. `calendar.copies` tells the page how old each copy is.
- A copy counts as old after three missed reads, and after an hour at the earliest. The week says so. A day says "Nothing" only when every calendar was read for all of that day, no copy is old, and the app has its connection.
- The Calendar is on Home, in More and in the laptop's rail once the Member has Access and a calendar is shown to them. Before that, the address says that no calendar is connected yet.
- `pretend-calendar` is on wherever `ALLOW_DEMO_SEED` is `true` (previews and dev), and nowhere else: naming it in `CONNECTORS` does nothing but a line in the log.

What the app writes to a calendar goes through [`convex/lib/calendarChanges.ts`](../../convex/lib/calendarChanges.ts) alone:

- Each calendar has a switch, "may change this calendar", which is off until a Parent turns it on. For now only a pretend calendar can be turned on, so the app writes to no real one. The switch holds by a scheduled job that a Backup does not hold: [what a restore does to it](backup-and-restore.md#restore).
- One tap makes one row in `eventChanges`, with what the person asked, and one job, which sends it once. The job asks again whether that person may still have it written. A row is `waiting`, `sent`, `failed` with one word for why, or `notKnown` when nobody knows whether the service did it.
- A write is an `add`, a `change`, a `delete` or a `restore`. A change has only the fields that the person changed. A change and a delete are for the version of the Event that the person saw: when somebody else was first, nothing is written, and the copy gets the Event as it is now.
- One occurrence of a series is changed or deleted alone. A whole series the app adds, and takes back as long as nobody changed it. It changes none: that is for the calendar itself.
- [`convex/lib/calendarRepeats.ts`](../../convex/lib/calendarRepeats.ts) says how an Event may repeat: every day, week, month or year, always with an end, and at most 100 times. Months and years without its day are left out, and the form says so. A series is one write and one row in `eventChanges`, under one id. Its Events on the days that the copy holds are in the copy at once, and later ones come as those days move on. One is refused when the clocks skip its time on one of its days, because the services' pages do not say what comes of that.
- The app changes nothing of an invitation, an Event with guests, a Busy one, one that the service made or one that is locked there. An Event with more text than the copy keeps can only be deleted, because the app has no whole text to show.
- The app chooses the id of a new Event, and a mark for each other write, before it sends anything. So a person can send one that is `notKnown` again, and it is done once and not twice. Only one try is on its way at a time. When another try gets a no, the write stays `notKnown`, because the first one may have arrived.
- What was written is in the copy at once, and a read of what changed follows. A read that was under way starts again, because it may not know the Event yet.
- The whole Family together may have the app write 20 times in an hour and 50 times in a day, and each try counts. The one that reaches a limit tells the Parents, with a notification and a line in the Activity, which names whoever asked only when every Parent sees that calendar. After it the app refuses until there is room again. What Children do without a Parent's yes takes up half of each limit at most, so that a Parent can still write, approve and take back.
- A row holds the Event before the write and after it, for 30 days. [`convex/lib/calendarHistory.ts`](../../convex/lib/calendarHistory.ts) shows the rows to a Parent, of the calendars that this Parent sees and no others. When the service calls the Event private later, its words go from its rows with the next read. Of a calendar that the service shows the app only the times of, no row shows any words.
- In those 30 days a Parent can take a write back: an Event that was added is deleted, a changed one gets the changed fields as they were, and a deleted one comes back. That is a write of its own, under the same limits. It is refused when the Event has another version than the write left, so nobody's later change is lost. When the app finds out late that a write arrived, that version is known only while the Event is still what the write left.
- To take back a series deletes every Event of it, the past ones too, and nothing in the app brings it back. The app does so only when its copy has each of them as it was added and the service says that nobody changed or deleted one alone. Otherwise nothing is deleted, and the Parent is told to do it in the calendar itself.
- [`convex/lib/calendarWishes.ts`](../../convex/lib/calendarWishes.ts) decides whether what a Child asks for is written at once or waits for a Parent. A Child's own Event is one that is for them alone and has `addedBy` with the version that it has now. The write that added it sets that, and so does each change of theirs, but no other write and no read. Of a series that a Child adds, each Event that is in the copy at once is their own; one that repeats more than 30 times waits for a Parent, also when it is for them alone. An approved Proposal makes one row like any other, with the Child as who asked and the `proposalId`. One Child has one Proposal about an Event at a time. When the write fails, or nobody knows, the Child and the Parent who approved get a notification, and the Child can send one that is `notKnown` again. A Child gets one too for a write that they did alone, because they may have left the form and only Parents have the list of what the app wrote.
- "Add an Event" is under the week, only for whoever may add to a calendar. What is typed stays, in the memory of the app alone, until the Event is on the calendar, a Parent is asked for it, or whoever typed it leaves it: also when it fails, and on another page meanwhile. A Child's form says before the tap whether a Parent has to say yes, and its button is then "Ask a Parent". The backend refuses to make a Proposal of what an app did not ask for as one. What a Child asked for, and what came of it, is on `/calendar/asked`.
- Times go as those of the clocks in a named time zone, never as a number of hours from UTC alone. A time that the clocks skip is refused. Of the two times in the hour that comes twice the app takes the first.

A Member can have a Reminder before an Event, 10 or 30 minutes or 1 or 2 hours ahead. It is off until they turn it on under **More**, **Notifications**, each for themselves and for all of their devices. [`convex/lib/eventReminders.ts`](../../convex/lib/eventReminders.ts) decides:

- It says "Something on the Calendar at 4:30 PM" and no more. A Member can have the title shown instead, and the page says who can then read it. The device writes the time by its own clock (`public/sw.js`), so it is right wherever the Member is and after a change of the clocks.
- No Event has a job of its own. One look every 5 minutes, on the clock, finds the Events that start within the next 2 hours. One that starts at another minute than 0, 5, 10 and so on is told up to 5 minutes earlier than chosen, never later.
- It goes for an Event that the Member may open and that is for them or for nobody by name, which is the whole Family. That is asked again right before each try to send it. An Event that lasts all day, one that is Busy, and one on a calendar whose Connector is off here have none.
- There is one for each Event and start, also with the Event on two calendars or a row that was read anew: a row in `eventReminders` says that the Member was told, by a mark that names nothing. An Event that moved gets another, and one that moved back gets one more if the Member was told of the start in between. One that the app hears of late is told with the next look, unless it has begun. A push service that gives no answer within 10 seconds gets it again, as for a Dose: should the first one have arrived, the second takes its place on the device.
- The app hears of a change at the service within some 20 minutes, and tells it within 5 more. Until then the old time can go out. Once the last read failed or the copy is old, the Reminder says that the time may have changed.
- It costs 8,640 function calls in 30 days, whether anyone has it on or not, and 3 for each Reminder. For a Family with 450 Reminders a month that is 1% of the 1,000,000 calls of Convex's free plan, and by estimate 50 MB of the 1 GB that it may read and write.
- The app has no quiet hours: a Reminder of an early Event comes early, and the phone's own quiet hours hold it back. Nothing here reads or changes the reminders that the service itself sends.

To write a Connector for a calendar service, export a `CalendarConnector` ([`types.ts`](../../convex/connectors/types.ts)) from a folder of its own and add it to `CALENDAR_CONNECTORS`:

- `read(calendar, from, page)` returns one page, for a time from `startAt` to before `endAt` or since a `token`. An Event that repeats comes as its occurrences, each with its own id.
- An Event that lasts all day has a first and a last day by their numbers, and the last one is a day of the Event. A service that gives the day after it needs one taken off.
- Give `right` when the service says what the app may see. The core reads everything again when that changes, so titles do not stay in the copy of a calendar that now shows only its times.
- Give the guests' addresses as marks (`guestMark`), never as they are. The core finds the Members among them by the same mark, and an address of anyone else goes no further than the Connector.
- Throw a `CalendarRefusal` when the service refuses, with its kind and no word of the service's. Throw `tokenEnded` also when the service reports a change that cannot be told Event by Event. A whole series that was deleted may be given as gone, by its own id.
- Throw an error of your own words for an answer that cannot be read, and for a page with an Event that has no id or no time. A page that leaves one out in silence makes a day say "Nothing" that is not empty.
- Give each request a time limit and a largest size, and stop the request when either is over: Convex goes on to take in an answer that nobody reads. Ask again within the read when the trouble may be over in a moment, because the week says at once that a read failed.
- Leave `writes` out for a service that the app only reads. Each of its functions writes one Event or one series, invites nobody, and has the service write to nobody. Throw a `WriteRefusal` with its kind, and `notKnown` whenever it may be done after all.
  - `add(calendar, event)` puts one Event on the calendar under the id it comes with and gives it back as the service has it. Asked again with that id, it gives the Event that is there and makes no second one.
  - `change`, `remove` and `restore` take the Event as the app knew it, with its version, and a mark. Write the mark where people do not see it, so that a later question finds out whether this write arrived. They give the Event as it is now, and `isDone: false` when somebody else was first.
  - `addSeries` puts a whole series on the calendar in one write, and gives its version and its Events as the service has them, each with the series' id. When another try finds it there and it repeats in another way by then, it gives no version, because the series is not the app's any more. `removeSeries` deletes all of it, only for that version and only when nobody changed or deleted one of its Events alone. Where the service cannot say so, it gives `isDone: false` and deletes nothing.
- Convex takes only letters, digits, underscores and periods in a path, so the folder's name has no hyphen.

### Google Calendar

The Connector for Google Calendar (`google-calendar`, in [`convex/connectors/googleCalendar/`](../../convex/connectors/googleCalendar/)) can ask for a calendar's Events and read the answer, add, change, delete and bring back one Event, and add and delete a whole series. It has no way in yet: it takes a function that gives an access token, and only tests give it one. So it is not in `CALENDAR_CONNECTORS`, and naming it in `CONNECTORS` does nothing but a line in the log.

- To read, it sends a GET to [Events: list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list). To add an Event, it sends a POST to [Events: insert](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert), and a GET for that one Event when Google says that it is there already. To change one, it sends a PATCH to [Events: patch](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch) with the changed fields alone, and to delete one a DELETE to [Events: delete](https://developers.google.com/workspace/calendar/api/v3/reference/events/delete), both with the version in `If-Match`. It never sends a PUT, which would put a whole Event in the place of another. It asks for the fields it uses and no others. A test fails when anything else would leave the app.
- One answer has 30 seconds and 8 MiB. When Google is down, was asked too often or says that the calendar is not there or not shared, the Connector asks for the same page again after 1 second and after 4 more, or after as long as Google says, up to 10 seconds. After that the read has failed.
- What Google's answers mean:

  | Google | The Connector says | The app |
  |---|---|---|
  | 401, after one try with a new token; 403 about the app itself, such as an API that is not turned on | `signInRefused` | Keeps the copy and tries once a day |
  | 403 for any other reason, 404, a deleted calendar, the role `none` | `notShared` | Hides the calendar in the same read, and tries once a day |
  | 403 with a rate limit, 408, 429, 5xx, no answer, an answer that breaks off | `unavailable` | Keeps the copy and waits longer each time |
  | 410 or 400 to a sync token, a series that is not given as its occurrences | `tokenEnded` | Reads everything in the same read |
  | Anything else: a redirect, no JSON, no page of Events, an Event without an id or a time that can be read | A fault | Keeps the copy and waits longer each time |

- An Event is Busy unless Google says that it is not private, also when the app may see its title. A role that the Connector does not know shows times only. Birthdays are private at Google, so they are Busy too. Where somebody works that day (a working location) is left out.
- Its link is kept only when it goes to Google Calendar.
- An Event that it adds has a title, a place, a note and its times, and nothing else that a person at Google could see: no guests, no video call, no attachment and no reminder. A series has a rule beside that. It says `sendUpdates=none`, because Google writes to guests otherwise. Whom the Event is for goes into a private extended property, `forteFamilyFor`, as the Members' ids in the app.
- An answer to an add that is lost (408, 5xx, none, or one that breaks off) leaves it open whether Google has the Event. The Connector sends the same request again, twice at most. Google then says 409 when it has one with that id, and the Connector asks for that one. What comes of the other answers:

  | Google | The Connector says | The person is told |
  |---|---|---|
  | 401, after one try with a new token; 403 and 404 | `notAllowed` | The calendar does not take Events from the app |
  | 403 with a rate limit, 429, each time | `unavailable` | Nothing was added; try later |
  | Any other no: 400, 413, a redirect | `notTaken` | The calendar did not take this Event as it is |
  | 409, and the Event with that id was deleted | `gone` | It was added, and somebody deleted it since |
  | No answer each time, or a no after an answer that was lost | `notKnown` | Nobody knows; try again, which makes no second one |

- A change goes out with a mark of this write in a private extended property, `forteFamilyChange`. When Google answers 412, says that the Event is gone, or its answer is lost, the Connector asks for that Event once more. With the mark there, or with the Event gone after a delete, the write is done. With the version as it was, the write did not arrive, and the person is told that nothing was done. With another version, somebody else was first.
- One occurrence is deleted by the status `cancelled`, as Google's page on [recurring events](https://developers.google.com/workspace/calendar/api/guides/recurringevents) says. That page sends the whole Event with a PUT; the Connector sends the status and its mark alone with a PATCH. Google does not say what a DELETE does to one.
- An Event that was deleted comes back by a PATCH with the status `confirmed`, for the version that Google gives of it at that moment. Google keeps a deleted Event for some time and does not promise how long. When it is gone for good, or somebody made a series of it before it was deleted again, the person is told that it is gone. Google writes a mail to the account that deletes an Event for the first time, and says that this cannot be turned off. It says so of its own app, of a whole Event and of one occurrence, and says nothing of the API.
- A series goes to Google as its first Event with one `RRULE` in `recurrence`, such as `RRULE:FREQ=WEEKLY;UNTIL=20270331T035959Z`. `UNTIL` is a day for one that lasts all day, and a time in UTC for any other: the last second of the last day by the clocks of its time zone ([RFC 5545](https://www.rfc-editor.org/rfc/rfc5545), 3.3.10). There is no `COUNT`, because Google does not say whether a month without a 31st counts. The name of the time zone goes along, also for one that lasts all day. The Connector then asks for the series' Events with [Events: instances](https://developers.google.com/workspace/calendar/api/v3/reference/events/instances).
- Before it deletes a series, it asks for the series and then for everything that shares its `iCalUID`, deleted ones too and with `singleEvents=false`. Google gives the series alone when nobody changed or deleted one of its Events, and the DELETE goes out only then, with the version in `If-Match`. Google does not say whether a change to one Event gives the series another version. So the Connector asks for the changed ones again before each try of the DELETE, because the pause before another try takes seconds. A change to one of them in the moment between that answer and the DELETE may still be lost. Google keeps a series that was deleted in the trash of its own app for 30 days.
- No word of Google's, and no address or token, goes into an error or a log.

Its tests run against a made-up Google, [`test.google.ts`](../../convex/connectors/googleCalendar/test.google.ts), with the page of Google's that each rule comes from. What those pages leave open is a setting there, and the copy has to come out right with each: whether a sync token keeps to the days of the first read, how Google tells of a series that was deleted, which of the two times it takes in the hour that comes twice, how much it gives of a deleted Event, whether it answers 410 or 412 to a change of one, and whether a change to one Event of a series gives the series another version.

## Write a Connector

1. Add a folder under `convex/connectors/` with a module that exports a `Connector`:
   - `id`, `name` and `area` (`"training"`).
   - `signIn`: the fields the Member fills in. A field with `secret: true` shows as a password field.
   - `arrives`: how often to poll, in minutes, at least 15; a Connector that asks for less is logged and left off.
   - `connect(fields)`: signs in and returns the account to show, the secret to keep and, if it has one, the first cursor.
   - `poll(secret, cursor, limit, keep)`: returns at most `limit` Workouts, oldest first, each with the service's own id for that Member, and the cursor just after the last one; `more: true` when the service has more. When the service rotates the secret, it calls `keep(newSecret)` at once, before anything else that can fail. A poll ends within the 10 minutes an action may run; one stopped there shows no error.
2. Throw `ConnectorRefusal` with words a Member can act on when the service refuses, such as a wrong password. Any other error is treated as a fault.
3. Give each exercise in a Workout as the service names it: its id there, its name, its type (how a Set of it is recorded) and its equipment. Add `catalogId` where it is an Exercise of the bundled catalog, [`convex/lib/exerciseLibrary/exercises.json`](../../convex/lib/exerciseLibrary/exercises.json), under another name, so its history joins the catalog's.
4. Add it to `ALL_CONNECTORS` in [`convex/connectors/index.ts`](../../convex/connectors/index.ts).
5. Test it against recorded responses, never the live service, and drive the core with it as [`connections.test.ts`](../../convex/connections.test.ts) drives its fake Connector.
