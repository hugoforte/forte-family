// The deployment's timers. Each Connection keeps its own next poll time
// (connections.ts), and each calendar its next read (lib/calendarCopy.ts); this
// only wakes them up. Each Reminder of a Dose has a job of its own; this sets one
// again that has lost it (lib/doseReminders.ts). Tasks have none: the clock's own
// quarters of an hour, which are quarters in every time zone, are when a morning
// begins (lib/taskReminders.ts).
import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("poll Connections", { minutes: 5 }, internal.connections.pollDue, {});
crons.interval("mend Reminders of Doses", { hours: 1 }, internal.doseReminders.mend, {});
crons.cron("look for Tasks that are due", "*/15 * * * *", internal.taskReminders.look, {});

export default crons;
