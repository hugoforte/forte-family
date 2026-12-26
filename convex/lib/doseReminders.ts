// Reminders (glossary) of Doses. One goes to the Member who takes the
// Medication, on their own devices, and to nobody else. It says that there is a
// Reminder and no more: a lock screen and a push service may see it (ADR-0012).
//
// Each Medication whose Reminders are on has one row, with the time of its next
// Dose and the job that runs then. The job looks at what is true at that moment
// (marked, stopped, Access), sets the next one, and hands the rest to
// pushNode.send, which looks once more before each try.
import { internal } from "../_generated/api";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { levelFor, type Caller } from "./access";
import {
  dropReminder,
  healthPeople,
  moveReminder,
  putReminder,
  readAllReminders,
  readDosesDue,
  readMedications,
  readReminder,
  readRemindersUntil,
  reminded,
  type DoseReminder,
  type Medication,
} from "./healthAccess";
import { dueIn } from "./medicationRules";
import { hasDevice, waitingJob } from "./notify";
import { vapid, type PushMessage } from "./pushConfig";

type MedicationId = Medication["_id"];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// How long after a Dose was due its Reminder may still arrive. Later than that
// the page says better than a sound what was not marked.
export const REMINDS_FOR = 60 * MINUTE;

// How far ahead the next Dose can be: a schedule that starts with the next day,
// for the one day of the week that was the day before.
const AHEAD = 9 * DAY;

// The whole of what leaves the app. The address is the same for everyone: the
// page there asks who is signed in.
const DOSE_DUE: PushMessage = { title: "ForteFamily", body: "You have a Reminder. Open the app to see it.", url: "/reminder" };

const nextDose = ({ schedules }: Medication, from: number): number | undefined => dueIn(schedules, from, from + AHEAD)[0]?.dueAt;

// Sets the Reminder of a Medication to its next Dose, or takes it away when
// none is ahead. Call after any change to a Medication. With `isOn`, turns
// Reminders on or off; without, they stay as they are.
export async function syncDoseReminder(ctx: MutationCtx, medicationId: MedicationId, isOn?: boolean): Promise<void> {
  const reminder = await readReminder(ctx, medicationId);
  const job = reminder && (await waitingJob(ctx, reminder));
  if (!(isOn ?? reminder !== null)) {
    if (job) await ctx.scheduler.cancel(job);
    if (reminder) await dropReminder(ctx, reminder);
    return;
  }
  const medication = await reminded(ctx, medicationId);
  if (!medication) return;
  const now = Date.now();
  // Its time has come and its job is about to run: that one looks for itself.
  if (job && reminder?.at !== undefined && reminder.at <= now) return;
  // Nobody can open the Health of a removed Member, so nothing is ahead of them.
  const at = (await ctx.db.get("members", medication.memberId)) ? nextDose(medication, now + 1) : undefined;
  if (reminder && reminder.at === at && (job || at === undefined)) return;
  if (job) await ctx.scheduler.cancel(job);
  await putReminder(ctx, medication, reminder, await scheduled(ctx, medicationId, at));
}

const scheduled = async (ctx: MutationCtx, medicationId: MedicationId, at: number | undefined) =>
  at === undefined ? { at: undefined, jobId: undefined } : { at, jobId: await ctx.scheduler.runAt(at, internal.doseReminders.remind, { medicationId, at }) };

// Sets every Reminder again that is not set as it should be: after a restore,
// whose Backup has the rows but not their scheduled jobs, or a job that failed.
export async function resyncDoseReminders(ctx: MutationCtx): Promise<void> {
  for (const { medicationId } of await readAllReminders(ctx)) await syncDoseReminder(ctx, medicationId);
}

// The same, by itself (crons.ts): each job sets the next one, so a Medication
// that lost one would have no Reminder ever again, and nobody would see it.
// Not where made-up data is allowed: a restore drill puts the Family's data
// there for a while, and none of it may send a push or change meanwhile.
export async function mendDoseReminders(ctx: MutationCtx): Promise<void> {
  if (env.ALLOW_DEMO_SEED !== "true") await resyncDoseReminders(ctx);
}

// At the time of a Dose: one push for all of the Member's Doses that are due by
// now, whichever Medication's job came first. Each of those Reminders moves on
// to the Dose after, so a job that runs again, or was set for a time that has
// changed since, finds nothing to do.
export async function remindOfDoses(ctx: MutationCtx, medicationId: MedicationId, at: number): Promise<void> {
  const reminder = await readReminder(ctx, medicationId);
  if (!reminder || reminder.at !== at) return;
  const now = Date.now();
  const until = Math.max(now + 1, at + MINUTE);
  const { memberId } = reminder;
  const due = await readRemindersUntil(ctx, memberId, until);
  const isMember = (await ctx.db.get("members", memberId)) !== null;
  for (const one of due) await moveOn(ctx, one, isMember ? until : undefined);
  const doses = { from: Math.max(Math.min(...due.map((one) => one.at!)), now - REMINDS_FOR), until };
  if (!vapid() || (await worthUntil(ctx, memberId, doses)) === null) return;
  await ctx.scheduler.runAfter(0, internal.pushNode.send, { memberIds: [memberId], message: DOSE_DUE, doses });
}

// Without `from`, nothing is ahead: the Member was removed.
async function moveOn(ctx: MutationCtx, reminder: DoseReminder, from: number | undefined): Promise<void> {
  const job = await waitingJob(ctx, reminder);
  if (job) await ctx.scheduler.cancel(job);
  const medication = await reminded(ctx, reminder.medicationId);
  await moveReminder(ctx, reminder, await scheduled(ctx, reminder.medicationId, medication && from !== undefined ? nextDose(medication, from) : undefined));
}

// Until when a push about a Member's Doses from one instant on and before
// another is worth sending: an hour after the last one that is still to be
// taken. Null when there is none: each is marked, or its Medication changed,
// stopped or went, or the Member did, or may no longer open their Health.
export async function worthUntil(ctx: QueryCtx | MutationCtx, memberId: Id<"members">, { from, until }: { from: number; until: number }): Promise<number | null> {
  const member = await ctx.db.get("members", memberId);
  if (!member) return null;
  const caller: Caller = { kind: "member", member };
  if ((await levelFor(ctx, caller, "health")) === "off") return null;
  let last: number | null = null;
  for (const medication of (await readMedications(ctx, caller, memberId, Infinity)).taken) {
    const due = dueIn(medication.schedules, from, until);
    if (due.length === 0 || !(await readReminder(ctx, medication._id))) continue;
    const marked = (await readDosesDue(ctx, medication, from, until)).filter((dose) => dose.status !== "takenBack").map((dose) => dose.dueAt);
    for (const { dueAt } of due) if (!marked.includes(dueAt)) last = Math.max(last ?? 0, dueAt + REMINDS_FOR);
  }
  return last;
}

// Whether the caller themselves gets Reminders of Doses, for the page that a
// Reminder opens: on a shared tablet that may be someone else than it was for.
export async function hasDoseReminders(ctx: QueryCtx, caller: Caller): Promise<boolean> {
  const [me] = await healthPeople(ctx, caller);
  if (!me) return false;
  for (const { _id } of (await readMedications(ctx, caller, me._id, Infinity)).taken) if (await readReminder(ctx, _id)) return true;
  return false;
}

// What a Member's Reminders need to arrive, for whoever may open their
// Medications: push set up for the Family, a device of theirs with
// notifications on, and their own Access to Health.
export async function reachOf(ctx: QueryCtx, memberId: Id<"members">): Promise<{ isSetUp: boolean; hasDevice: boolean; mayOpen: boolean }> {
  const member = await ctx.db.get("members", memberId);
  return {
    isSetUp: vapid() !== null,
    hasDevice: await hasDevice(ctx, memberId),
    mayOpen: member !== null && (await levelFor(ctx, { kind: "member", member }, "health")) !== "off",
  };
}
