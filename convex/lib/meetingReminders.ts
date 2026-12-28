// The Reminder (glossary) of the Family Meeting: one, about an hour before it. Each
// Member settles it for themselves, a Child too, and it is off until they turn it on.
//
// The look at each quarter of an hour that Tasks have (taskReminders.ts) sees whether a
// Meeting is near, and starts a job only then. That job writes down for which day it told a
// Member in the same mutation that hands the notice to pushNode.send, so one that runs
// twice, or two at once, tells nobody twice. pushNode.send asks once more before each try
// what is still true (toSend), and a push service keeps no notice past the beginning of
// the Meeting.
//
// Once for a day, also when the time of the Meeting changes later on that day. Nothing here
// reads the agenda: the notice is the same whatever is on it, for a lock screen shows it.
import { internal } from "../_generated/api";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { levelFor, type Caller } from "./access";
import { nextMeeting } from "./meetingRules";
import { readMeetingDays, viewerWith } from "./meetings";
import { newestMeeting } from "./meetingUnderWay";
import { isEmpty } from "./familyMeeting";
import { isUnderWay } from "./familyMeetingRules";
import { hasDevice } from "./notify";
import { sendsByItself, type MeetingNotice, type PushMessage } from "./pushConfig";
import { dayOf } from "./repeat";

type Row = Doc<"meetingReminders">;
type MemberId = Id<"members">;

export const REMINDS_BEFORE = 60 * 60_000;

const rowOf = async (ctx: QueryCtx, memberId: MemberId): Promise<Row | null> =>
  await ctx.db
    .query("meetingReminders")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

const allRows = async (ctx: QueryCtx): Promise<Row[]> => await ctx.db.query("meetingReminders").collect();

// --- What a Member settles for themselves. -------------------------------------------

export type MeetingReminder = { isOn: boolean; hasDevice: boolean; hasDay: boolean };

// The caller's own, whether any device of theirs can show it, and whether there is a day.
export async function readMeetingReminder(ctx: QueryCtx, caller: Caller): Promise<MeetingReminder> {
  const { memberId } = await viewerWith(ctx, caller, "read");
  return { isOn: (await rowOf(ctx, memberId))?.isOn === true, hasDevice: await hasDevice(ctx, memberId), hasDay: (await readMeetingDays(ctx)) !== null };
}

// The row stays when it is turned off: it says that they were told, were it turned on again.
export async function changeMeetingReminder(ctx: MutationCtx, caller: Caller, isOn: boolean): Promise<MeetingReminder> {
  const { memberId } = await viewerWith(ctx, caller, "read");
  const row = await rowOf(ctx, memberId);
  if (row) await ctx.db.patch("meetingReminders", row._id, { isOn });
  else if (isOn) await ctx.db.insert("meetingReminders", { memberId, isOn });
  return await readMeetingReminder(ctx, caller);
}

export async function forgetMeetingReminderOf(ctx: MutationCtx, memberId: MemberId): Promise<void> {
  const row = await rowOf(ctx, memberId);
  if (row) await ctx.db.delete("meetingReminders", row._id);
}

// --- When it is told. ------------------------------------------------------------------

type Next = { day: number; at: number; timeZone: string };

// The next Meeting, as long as it is still to come: not once its time is there, not when it
// is under way, and not when the Family held one on that day already. One that somebody only
// started, and nobody ended, was not held. Beyond `within` it is not asked for more than the
// day: each look of the week comes by here.
async function stillToCome(ctx: QueryCtx, within = Infinity): Promise<Next | null> {
  const now = Date.now();
  const days = await readMeetingDays(ctx);
  const next = days && nextMeeting(days, now).next;
  if (!next || next.at <= now || next.at - now > within) return null;
  const newest = await newestMeeting(ctx);
  if (newest && isUnderWay(newest, now)) return null;
  if (newest && dayOf(newest.startedAt, days.timeZone) === next.day && (newest.endedAt !== undefined || !(await isEmpty(ctx, newest._id)))) return null;
  return { ...next, timeZone: days.timeZone };
}

// At each quarter of an hour (taskReminders.ts). A job of its own tells the Members, so that
// neither Tasks nor the Meeting holds up the other.
export async function lookForMeeting(ctx: MutationCtx): Promise<void> {
  if (!sendsByItself()) return;
  if (await stillToCome(ctx, REMINDS_BEFORE)) await ctx.scheduler.runAfter(0, internal.meetingReminders.tell, {});
}

async function mayHear(ctx: QueryCtx, memberId: MemberId): Promise<boolean> {
  const member = await ctx.db.get("members", memberId);
  return member !== null && (await levelFor(ctx, { kind: "member", member }, "meetings")) !== "off";
}

export async function tellOfMeeting(ctx: MutationCtx): Promise<void> {
  const next = await stillToCome(ctx, REMINDS_BEFORE);
  if (!next || !sendsByItself()) return;
  const { day } = next;
  for (const { _id, memberId, isOn, toldDay } of await allRows(ctx)) {
    // Whoever turns on a device before the Meeting begins is told then.
    if (!isOn || toldDay === day || !(await hasDevice(ctx, memberId)) || !(await mayHear(ctx, memberId))) continue;
    await ctx.db.patch("meetingReminders", _id, { toldDay: day });
    await ctx.scheduler.runAfter(0, internal.pushNode.send, { memberIds: [memberId], meeting: { day } });
  }
}

// --- Before each try to send it. ---------------------------------------------------------

// It says the time by the Family's clock, on which it was set. It asks nothing, for nobody
// has to talk, and does not say how long there is: it can come a minute before the Meeting.
export const noticeOf = ({ day, at, timeZone }: Next): PushMessage => ({
  title: `Family Meeting at ${new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone })}`,
  body: "If you would like to talk about something, you can put it on the agenda.",
  url: "/meetings/today",
  // Two of one day are one on the device.
  tag: `meeting-${day}`,
});

// What the notice says now, and until when it is worth to arrive; null when there is no
// Meeting ahead on that day any more, or the Member turned it off.
export async function toSend(ctx: QueryCtx, memberId: MemberId, { day }: MeetingNotice): Promise<{ message: PushMessage; until: number } | null> {
  if (!(await rowOf(ctx, memberId))?.isOn || !(await mayHear(ctx, memberId))) return null;
  const next = await stillToCome(ctx);
  return next?.day === day ? { message: noticeOf(next), until: next.at } : null;
}

// --- After a restore. ----------------------------------------------------------------------

// A Backup says of a time ago whom the app told. Whoever could have been told of the Meeting
// that is near now is not told a second time.
export async function beginMeetingRemindersAgain(ctx: MutationCtx): Promise<void> {
  const next = await stillToCome(ctx, REMINDS_BEFORE);
  if (!next) return;
  for (const { _id } of await allRows(ctx)) await ctx.db.patch("meetingReminders", _id, { toldDay: next.day });
}
