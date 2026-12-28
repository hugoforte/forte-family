// The deployment's timers. Each Connection keeps its own next poll time
// (connections.ts), and each calendar its next read (lib/calendarCopy.ts); this
// only wakes them up. Each Reminder of a Dose has a job of its own; this sets one
// again that has lost it (lib/doseReminders.ts). Tasks have none: the clock's own
// quarters of an hour, which are quarters in every time zone, are when a morning
// begins (lib/taskReminders.ts). The same look sees whether the Family Meeting is near
// (lib/meetingReminders.ts). Each deleted Note has a job of its own that forgets it; this
// forgets those that lost it (lib/notes.ts).
//
// Not where made-up data is allowed: the calls would be some 350 a day for each
// preview, of the same monthly quota that the Family's app lives on. The made-up
// calendars are read once when they are added, and count as old after three days.
import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { env } from "./_generated/server";

const crons = cronJobs();

if (env.ALLOW_DEMO_SEED !== "true") {
  crons.interval("poll Connections", { minutes: 5 }, internal.connections.pollDue, {});
  crons.interval("mend Reminders of Doses", { hours: 1 }, internal.doseReminders.mend, {});
  crons.cron("look for Tasks that are due", "*/15 * * * *", internal.taskReminders.look, {});
  crons.interval("forget deleted Notes", { hours: 1 }, internal.notes.forgetOld, {});
}

export default crons;
