// The deployment's timers. Each Connection keeps its own next poll time
// (connections.ts); this only wakes them up.
import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("poll Connections", { minutes: 5 }, internal.connections.pollDue, {});

export default crons;
