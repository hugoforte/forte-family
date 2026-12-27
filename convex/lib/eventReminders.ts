// Reminders (glossary) before an Event, off until a Member turns them on for
// themselves. One goes to that Member's own devices, for an Event that they may open
// and that is for them or for the whole Family (startingFor in calendarAccess.ts).
//
// No Event has a job of its own. Every few minutes one look at the Events that start
// soon (crons.ts) finds those that are due, keeps that the Member was told, and hands
// the rest to pushNode.send. Before each try that one asks toTell, which looks at what
// is true at that moment and only then puts the words together: a job's arguments stay
// in the database and can reach a log, so they hold the id of a row and no more.
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { MAX_MEMBERS } from "../members";
import type { Caller } from "./access";
import { requireViewer, startingFor, type StartingEvent } from "./calendarAccess";
import { REMIND_MINUTES } from "./calendarRules";
import { hasDevice } from "./notify";
import { vapid, type PushMessage } from "./pushConfig";

const MINUTE = 60_000;

// The time between two looks, on the clock (crons.ts). Most Events start on one of
// these minutes; for another, the Reminder comes with the look before its time.
export const LOOKS_EVERY = 5 * MINUTE;
// The Reminders that one look gives a Member. The rest of a crowd comes with the next.
export const TOLD_AT_ONCE = 10;
const FORGOTTEN_AT_ONCE = 100;

// --- What a Member chose. ---------------------------------------------------

const settingsOf = async (ctx: QueryCtx | MutationCtx, memberId: Id<"members">): Promise<Doc<"calendarSettings"> | null> =>
  await ctx.db
    .query("calendarSettings")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

// The caller's own choice, and whether a Reminder could arrive. It says nothing of any
// calendar.
export async function readReminder(ctx: QueryCtx, asking: Caller) {
  const { memberId } = await requireViewer(ctx, asking);
  const settings = await settingsOf(ctx, memberId as Id<"members">);
  return {
    isSetUp: vapid() !== null,
    hasDevice: await hasDevice(ctx, memberId as Id<"members">),
    minutes: settings?.remindMinutes ?? null,
    titles: settings?.titlesOnLockScreen ?? false,
  };
}

// `minutes`: how long before an Event, or null to turn it off, which forgets the rest.
export async function chooseReminder(ctx: MutationCtx, asking: Caller, { minutes, titles }: { minutes?: number | null; titles?: boolean }): Promise<null> {
  const memberId = (await requireViewer(ctx, asking)).memberId as Id<"members">;
  const settings = await settingsOf(ctx, memberId);
  if (minutes === null) {
    if (settings) await ctx.db.delete("calendarSettings", settings._id);
    return null;
  }
  if (minutes !== undefined && !(REMIND_MINUTES as readonly number[]).includes(minutes)) throw new ConvexError("That is not a time that the app offers");
  const remindMinutes = minutes ?? settings?.remindMinutes;
  if (remindMinutes === undefined) throw new ConvexError("Turn the Reminder on first");
  const chosen = { memberId, remindMinutes, titlesOnLockScreen: titles ?? settings?.titlesOnLockScreen ?? false };
  if (settings) await ctx.db.replace("calendarSettings", settings._id, chosen);
  else await ctx.db.insert("calendarSettings", chosen);
  return null;
}

// A Member who leaves the Family takes along what they chose and were told.
export async function dropEventRemindersOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const settings = await settingsOf(ctx, memberId);
  if (settings) await ctx.db.delete("calendarSettings", settings._id);
  await forgetTold(ctx, memberId, Infinity);
}

// --- What starts soon. ------------------------------------------------------

const toldOf = (ctx: MutationCtx, memberId: Id<"members">) => ctx.db.query("eventReminders").withIndex("by_member_start", (q) => q.eq("memberId", memberId));

async function forgetTold(ctx: MutationCtx, memberId: Id<"members">, until: number): Promise<void> {
  const past = await ctx.db
    .query("eventReminders")
    .withIndex("by_member_start", (q) => q.eq("memberId", memberId).lte("startAt", until))
    .take(FORGOTTEN_AT_ONCE);
  for (const row of past) await ctx.db.delete("eventReminders", row._id);
}

// One Event with one start.
const startOf = ({ mark, startAt }: { mark: string; startAt: number }) => `${mark} ${startAt}`;

// One look. It takes the moment that it was set for, so that one that runs late finds
// what it would have found in time. An Event that the app hears of after its Reminder
// was due is told with the next look, for as long as it has not begun.
export async function remindOfEvents(ctx: MutationCtx): Promise<void> {
  if (!vapid()) return;
  const wanted = await ctx.db.query("calendarSettings").take(MAX_MEMBERS);
  if (wanted.length === 0) return;
  const now = Date.now();
  const nextLook = Math.floor(now / LOOKS_EVERY) * LOOKS_EVERY + LOOKS_EVERY;
  // An Event that starts before this is due for the Member.
  const dueBefore = new Map(wanted.map(({ memberId, remindMinutes }) => [memberId, nextLook + remindMinutes * MINUTE]));
  const members = (await Promise.all([...dueBefore.keys()].map(async (id) => await ctx.db.get("members", id)))).filter((m) => m !== null);
  for (const { member, events } of await startingFor(ctx, members, { after: now, until: Math.max(...dueBefore.values()) - 1 })) {
    const due = events.filter((e) => e.startAt < dueBefore.get(member._id)!);
    if (due.length === 0) continue;
    const rows = await toldOf(ctx, member._id).collect();
    const told = new Set(rows.map(startOf));
    const toBeTold = due.filter((e) => !told.has(startOf(e))).slice(0, TOLD_AT_ONCE);
    if (toBeTold.length === 0 || !(await hasDevice(ctx, member._id))) continue;
    await forgetTold(ctx, member._id, now);
    // Whoever hears of another start of an Event goes by that one. The one before, if the
    // Event has it no more, is told again should it come back.
    const [stands, moved] = [new Set(events.map(startOf)), new Set(toBeTold.map((e) => e.mark))];
    for (const row of rows) if (row.startAt > now && moved.has(row.mark) && !stands.has(startOf(row))) await ctx.db.delete("eventReminders", row._id);
    for (const { mark, startAt } of toBeTold) {
      const eventReminderId = await ctx.db.insert("eventReminders", { memberId: member._id, startAt, mark });
      await ctx.scheduler.runAfter(0, internal.pushNode.send, { memberIds: [member._id], eventReminderId });
    }
  }
}

// --- What is told. ----------------------------------------------------------

// `timed` has the start as a moment, and {time} where it goes: only the device knows
// by which clock its Member lives, and public/sw.js writes it. One that is older than
// this shows `body`, which leaves the time out. A push with the `tag` of another takes
// its place on the device.
export type EventPush = PushMessage & { timed: { body: string; at: number }; tag: string };

const MAY_HAVE_CHANGED = " It may have changed: the app could not read the calendar lately.";

function pushOf(reminderId: Id<"eventReminders">, { eventId, startAt, title, isOld }: StartingEvent, showsTitle: boolean): EventPush {
  const shown = showsTitle ? title : undefined;
  const when = shown === undefined ? "Something on the Calendar at {time}" : "At {time}";
  const old = isOld ? MAY_HAVE_CHANGED : "";
  return {
    title: shown ?? "ForteFamily",
    body: `${shown === undefined ? "Something on the Calendar soon." : "Soon."} Open the app to see when.${old}`,
    url: `/calendar/event/${eventId}`,
    timed: { body: old ? `${when}.${old}` : when, at: startAt },
    tag: reminderId,
  };
}

// The push for a Reminder as things are now, and until when it is worth sending: the
// start of the Event, which the sender compares with the clock. Null when there is
// nothing to tell any more: the Event moved, went or became private, its calendar is
// hidden from this Member, or they turned Reminders off, have no Access or left the
// Family.
export async function eventToTell(ctx: QueryCtx, reminderId: Id<"eventReminders">): Promise<{ message: EventPush; until: number } | null> {
  const reminder = await ctx.db.get("eventReminders", reminderId);
  if (!reminder) return null;
  const { memberId, startAt, mark } = reminder;
  const [member, settings] = [await ctx.db.get("members", memberId), await settingsOf(ctx, memberId)];
  if (!member || !settings) return null;
  const [found] = await startingFor(ctx, [member], { after: startAt - 1, until: startAt });
  const event = found?.events.find((e) => e.mark === mark);
  return event ? { message: pushOf(reminderId, event, settings.titlesOnLockScreen), until: startAt } : null;
}
