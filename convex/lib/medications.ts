// Medications and Doses (glossary). Adding, changing, stopping and deleting a
// Medication are kinds of change for applyOrPropose, as for Visits (visits.ts):
// a Child's waits for a Parent. A Dose is marked at once or not at all, and its
// mark is corrected later as those are changed.
// healthAccess.ts says whose a caller may touch and holds the tables.
//
// All that a summary, the Activity or an error says of one is that it is a
// Medication: its name can say what someone has.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { levelFor, requireAccess, requireParent, type Caller } from "./access";
import { reachOf, syncDoseReminder } from "./doseReminders";
import {
  changeMedication,
  deleteMedication,
  insertMedication,
  type Dose,
  type DoseCorrection,
  type Medication,
  MAX_MEDICATIONS,
  NO_SUCH_RECORD,
  openDose,
  openHealthOf,
  openMedication,
  putCorrection,
  putDose,
  readAllMedications,
  readCorrections,
  readCorrectionsOf,
  readDosesAsNeeded,
  readDosesDue,
  readDosesTaken,
  readMedications,
  readReminder,
  readWaiting,
  roomForMedication,
  waitingAbout,
  whoMarked,
} from "./healthAccess";
import { addedFrom, changedAt, CHANGES_FOR, dueIn, endedAt, everyText, isAsNeeded, parseMedication, restarts, sameMedication, startedAt, timingOf, type MedicationFields, type Schedule, type Starts } from "./medicationRules";
import { idOf, openProposal, recordHealthChange } from "./observations";
import { asObject, parseVersion } from "./parse";
import { applyOrPropose, EMPTIED_ARGS, type ProposalKind } from "./proposals";
import { dayOf } from "./repeat";

const DAY = 24 * 60 * 60_000;

// A Dose taken back keeps its row, with who took it back and when: whoever saw
// "Taken" before can see why it is gone.
export const DOSE_STATUSES = { taken: "Taken", missed: "Missed", takenBack: "Taken back" } as const;

const isMarked = ({ status }: Pick<Dose, "status">): boolean => status !== "takenBack";

// What a Dose is by a correction. One taken as needed was taken or not: nothing
// was due that could be missed.
export const CORRECTED_STATUSES = { taken: "Taken", missed: "Missed", notTaken: "Not taken" } as const;
export type CorrectedStatus = keyof typeof CORRECTED_STATUSES;
// How often one Dose is corrected, at most: each one stays in sight.
export const MAX_CORRECTIONS = 10;

// How long before it is due a Dose can be marked. How long after: CHANGES_FOR.
const EARLY = DAY;
// How many days of Doses are given at once, those of these days and those
// before them, and how many taken as needed. Three weeks can be an hour longer.
export const MAX_DOSE_DAYS = 4;
export const MAX_PAST_DAYS = 22;
export const MAX_AS_NEEDED = 20;
// A first day further ahead is a slip, and no Reminder can wait for it.
const MAX_AHEAD = 366;

// What a caller should send. The public functions take a change unchecked
// (health.ts says why), so it is unknown here until it is parsed below.
export type AddMedication = MedicationFields & { memberId: string };
export type AboutMedication = { medicationId: string; version: number };
export type EditMedication = MedicationFields & AboutMedication & { starts: Starts };
// dueAt names the Dose. One taken as needed has none: `last` is the last one
// that the caller saw, and nothing when there was none.
export type MarkDose = { medicationId: string; dueAt?: number; status: "taken" | "missed"; last?: string };
// `at` is when it was marked, as the caller saw it.
export type TakeBackDose = { doseId: string; at: number };
// `at` as above, and `last` the last correction that the caller saw.
export type CorrectDose = { doseId: string; at: number; last?: string; status: CorrectedStatus };

// The schedule of a Medication that was changed last, which may start later.
const newest = ({ schedules }: Medication): Schedule => schedules[schedules.length - 1];
const remindsOf = async (ctx: QueryCtx | MutationCtx, medication: Medication): Promise<boolean> => (await readReminder(ctx, medication._id)) !== null;
const fieldsOf = async (ctx: QueryCtx | MutationCtx, medication: Medication): Promise<MedicationFields> => ({
  name: medication.name,
  ...timingOf(newest(medication)),
  remind: await remindsOf(ctx, medication),
});

// Opens a Medication that is still taken. A Child asks about each of theirs
// once at a time, as about a Visit.
async function openTaken(ctx: MutationCtx, args: AboutMedication, caller: Caller): Promise<Medication> {
  const { medication } = await openMedication(ctx, caller, args.medicationId, args.version);
  if (medication.stoppedAt !== undefined) throw new ConvexError("That Medication was stopped");
  return medication;
}
async function askedOnce(ctx: MutationCtx, args: AboutMedication, caller: Caller): Promise<void> {
  const { medication, member } = await openMedication(ctx, caller, args.medicationId, args.version);
  if (member.role !== "child" || caller.kind !== "member" || caller.member._id !== member._id) return;
  if ((await waitingAbout(ctx, medication)).length > 0) {
    throw new ConvexError("You already asked a Parent about this Medication. It waits for their answer.");
  }
}

// Refuses what can be told only by the clock, or beside the Medication as it is.
function checkDays({ every, timeZone }: MedicationFields, medication?: Medication): void {
  if (every && every.first > dayOf(Date.now(), timeZone) + MAX_AHEAD) throw new ConvexError("The first day is more than a year ahead");
  // An app that was open before there was such a thing says nothing of it. What
  // it sends would make this one another Medication than the Member saw.
  if (medication && newest(medication).every && every === undefined) {
    throw new ConvexError("This Medication is taken every few days, which this open app does not know yet. Close the app and open it again to change it.");
  }
}

const forWhom = async (ctx: MutationCtx, caller: Caller, medicationId: string) => (await openMedication(ctx, caller, medicationId)).member.name;
const about = (raw: unknown): AboutMedication => {
  const o = asObject(raw);
  return { medicationId: idOf(o.medicationId), version: parseVersion(o.version) };
};

const add: ProposalKind<AddMedication> = {
  area: "health",
  operation: "add",
  parse: (raw) => {
    const o = asObject(raw);
    return { memberId: idOf(o.memberId), ...parseMedication(o) };
  },
  check: async (ctx, args, caller) => {
    await roomForMedication(ctx, caller, args.memberId);
    checkDays(args);
  },
  summarize: async (args, ctx, caller) => `Add a Medication for ${(await openHealthOf(ctx, caller, args.memberId)).name}`,
  apply: async (ctx, { memberId, name, remind = false, ...timing }, proposer) => {
    const { medicationId, member } = await insertMedication(ctx, proposer, memberId, { name, schedules: startedAt([], timing, addedFrom(Date.now())) });
    await syncDoseReminder(ctx, medicationId, remind);
    await recordHealthChange(ctx, proposer, member, "added a Medication");
  },
};

const edit: ProposalKind<EditMedication> = {
  area: "health",
  operation: "edit",
  parse: (raw) => {
    const { starts, ...o } = asObject(raw);
    if (starts !== "now" && starts !== "tomorrow") throw new ConvexError("A change to a Medication starts now or tomorrow");
    return { ...about(o), starts, ...parseMedication(o) };
  },
  check: async (ctx, args, caller) => {
    checkDays(args, await openTaken(ctx, args, caller));
    await askedOnce(ctx, args, caller);
  },
  summarize: async (args, ctx, caller) => `Change a Medication for ${await forWhom(ctx, caller, args.medicationId)}`,
  apply: async (ctx, { medicationId, version, starts, name, remind, ...timing }, proposer) => {
    const medication = await openTaken(ctx, { medicationId, version }, proposer);
    const schedules = changedAt(medication.schedules, timing, starts, Date.now());
    const member = await changeMedication(ctx, proposer, medicationId, version, { name, schedules });
    await syncDoseReminder(ctx, medication._id, remind);
    await recordHealthChange(ctx, proposer, member, "changed a Medication");
  },
};

const stop: ProposalKind<AboutMedication> = {
  area: "health",
  operation: "edit",
  parse: about,
  check: async (ctx, args, caller) => {
    await openTaken(ctx, args, caller);
    await askedOnce(ctx, args, caller);
  },
  summarize: async (args, ctx, caller) => `Stop a Medication for ${await forWhom(ctx, caller, args.medicationId)}`,
  apply: async (ctx, { medicationId, version }, proposer) => {
    const medication = await openTaken(ctx, { medicationId, version }, proposer);
    const now = Date.now();
    const change = { stoppedAt: now, schedules: endedAt(medication.schedules, now) };
    const member = await changeMedication(ctx, proposer, medicationId, version, change);
    await syncDoseReminder(ctx, medication._id);
    await recordHealthChange(ctx, proposer, member, "stopped a Medication");
  },
};

const remove: ProposalKind<AboutMedication> = {
  area: "health",
  operation: "delete",
  parse: about,
  check: askedOnce,
  summarize: async (args, ctx, caller) => `Delete a Medication for ${await forWhom(ctx, caller, args.medicationId)}`,
  apply: async (ctx, { medicationId, version }, proposer) => {
    const { medication } = await openMedication(ctx, proposer, medicationId, version);
    await syncDoseReminder(ctx, medication._id, false);
    await recordHealthChange(ctx, proposer, await deleteMedication(ctx, proposer, medicationId, version), "deleted a Medication");
  },
};

// The mark of a Dose that can be corrected, as the caller saw it, and what it
// is by now. Within three days the mark is taken back instead, which makes the
// Dose due again; after them nothing is due, and a correction changes no more
// than what is said of this one Dose.
async function openToCorrect(ctx: MutationCtx, caller: Caller, { doseId, at, last, status }: CorrectDose): Promise<{ dose: Dose; is: string }> {
  const dose = await openDose(ctx, caller, doseId);
  const changed = "That Dose changed since; look at it again";
  if (dose.at !== at) throw new ConvexError(changed);
  if (!isMarked(dose)) throw new ConvexError("Nobody marked that Dose, so there is nothing to correct");
  if ((dose.dueAt === undefined) !== (status === "notTaken") && status !== "taken") throw new ConvexError("That Dose cannot be corrected to this");
  if ((dose.dueAt ?? dose.at) >= Date.now() - CHANGES_FOR) throw new ConvexError("The mark of a Dose of the last three days can be taken back instead");
  const corrections = await readCorrectionsOf(ctx, dose);
  const latest = corrections.at(-1);
  const is = latest?.status ?? dose.status;
  // Two who correct it to the same want the same.
  if (is !== status && latest?._id !== last) throw new ConvexError(changed);
  if (is !== status && corrections.length >= MAX_CORRECTIONS) throw new ConvexError(`That Dose was corrected ${MAX_CORRECTIONS} times, so it stays as it is`);
  return { dose, is };
}

const correct: ProposalKind<CorrectDose> = {
  area: "health",
  operation: "edit",
  parse: (raw) => {
    const { doseId, at, last, status } = asObject(raw);
    if (typeof status !== "string" || !Object.hasOwn(CORRECTED_STATUSES, status)) throw new ConvexError("A Dose is corrected to taken, missed or not taken");
    if (typeof at !== "number" || !Number.isFinite(at)) throw new ConvexError("A correction needs the mark that it is about");
    return { doseId: idOf(doseId), at, ...(last !== undefined && last !== null && { last: idOf(last) }), status: status as CorrectedStatus };
  },
  check: async (ctx, args, caller) => {
    const { dose } = await openToCorrect(ctx, caller, args);
    const isTheirOwn = caller.kind === "member" && caller.member._id === dose.memberId && caller.member.role === "child";
    if (isTheirOwn && (await waitingAbout(ctx, dose)).length > 0) throw new ConvexError("You already asked a Parent about this Dose. It waits for their answer.");
  },
  summarize: async ({ doseId }, ctx, caller) => `Correct the mark of a Dose for ${(await openHealthOf(ctx, caller, (await openDose(ctx, caller, doseId)).memberId)).name}`,
  apply: async (ctx, args, proposer) => {
    const { dose, is } = await openToCorrect(ctx, proposer, args);
    if (is === args.status) throw new ConvexError("That Dose changed since; look at it again");
    // Whoever answers for it: a Child only asks, and a Parent who approves
    // is signed in here.
    await putCorrection(ctx, (await requireParent(ctx))._id, dose, args.status);
    await recordHealthChange(ctx, proposer, await openHealthOf(ctx, proposer, dose.memberId), "corrected the mark of a Dose");
  },
};

export const MEDICATION_CHANGES = {
  "medication.add": add,
  "medication.edit": edit,
  "medication.stop": stop,
  "medication.delete": remove,
  "dose.correct": correct,
} satisfies Record<string, ProposalKind<any>>;

// --- What the public functions do (health.ts), for any caller. --------------

// An app that was open before there was `every` shows no day for it, only "at
// 8:00 AM", which reads like every day beside the other rows, and a Parent may
// approve a Child's Proposal there. So whoever does not say that they know of it
// reads the days with the amount, which each app shows. Only to be read: what
// that app sends back is refused (checkDays).
function forApp<T extends Pick<MedicationFields, "amount" | "every">>(timing: T, knowsEvery: boolean): T {
  if (knowsEvery || !timing.every) return timing;
  const often = everyText(timing.every.days).toLowerCase();
  return { ...timing, amount: timing.amount === undefined ? often : `${timing.amount}, ${often}` };
}

// What the app gets of a Medication: the schedule it has, the one before it,
// which is still in force when the last one starts later, and every other one of
// the weeks that Doses are counted for, so that none is missing beside them.
const shown = async (ctx: QueryCtx, medication: Medication, knowsEvery: boolean) => ({
  _id: medication._id,
  name: medication.name,
  // A stopped one shows no times, and its amount is what "Add again" starts with.
  schedules: medication.schedules.filter(({ until }, i, all) => i >= all.length - 2 || until! > Date.now() - MAX_PAST_DAYS * DAY).map((schedule) => forApp(schedule, knowsEvery || medication.stoppedAt !== undefined)),
  remind: await remindsOf(ctx, medication),
  stoppedAt: medication.stoppedAt,
  version: medication.version,
});

export async function listMedications(ctx: QueryCtx, caller: Caller, memberId: string, knowsEvery = false) {
  const member = await openHealthOf(ctx, caller, memberId);
  const { taken, stopped } = await readMedications(ctx, caller, memberId, 0);
  const all = async (medications: Medication[]) => await Promise.all(medications.map((medication) => shown(ctx, medication, knowsEvery)));
  return {
    taken: await all(taken),
    stopped: await all(stopped.slice(0, MAX_MEDICATIONS)),
    moreStopped: stopped.length > MAX_MEDICATIONS,
    reach: await reachOf(ctx, member._id),
  };
}

export async function medicationOf(ctx: QueryCtx, caller: Caller, medicationId: string, knowsEvery = false) {
  return await shown(ctx, (await openMedication(ctx, caller, medicationId)).medication, knowsEvery);
}

// A mark as the caller reads it, with the name of whoever made it, read once
// for all of them, and with what a Parent corrected later, the oldest first.
// `asked`: what a Child asked a Parent to correct it to, and `askedIn` in which
// Proposal.
type AskedCorrection = { asked: CorrectedStatus; askedIn: Id<"proposals"> };
function markReader(ctx: QueryCtx, caller: Caller, asked = new Map<string, AskedCorrection>()) {
  const names = new Map<string, ReturnType<typeof whoMarked>>();
  const signed = async <T extends Pick<Dose, "status" | "at" | "byId"> & { _id: string }>({ _id, status, at, byId }: T) => {
    if (!names.has(byId)) names.set(byId, whoMarked(ctx, caller, { byId }));
    return { _id: _id as T["_id"], status, at, by: await names.get(byId)! };
  };
  return async (dose: Dose, corrections: DoseCorrection[] = []) => ({ ...(await signed(dose)), corrections: await Promise.all(corrections.map(signed)), asked: asked.get(dose._id)?.asked, askedIn: asked.get(dose._id)?.askedIn });
}
type MarkReader = ReturnType<typeof markReader>;
type Corrections = Awaited<ReturnType<typeof readCorrections>>;

// The Doses of one Medication that were due from one instant on and before
// another, with what was marked for each.
async function dosesDue(ctx: QueryCtx, medication: Medication, from: number, until: number, marked: MarkReader, corrections?: Corrections) {
  const { _id: medicationId, name, schedules } = medication;
  const doses = new Map((await readDosesDue(ctx, medication, from, until)).map((dose) => [dose.dueAt!, dose]));
  const due = dueIn(schedules, from, until);
  const times = new Set(due.map((d) => d.dueAt));
  // One that was marked, and that a later change took from the schedule. Its
  // mark taken back, nothing is left of it: it is not due.
  const others = [...doses.values()].filter((dose) => isMarked(dose) && !times.has(dose.dueAt!)).map((dose) => ({ dueAt: dose.dueAt!, amount: dose.amount, timeZone: newest(medication).timeZone }));
  return await Promise.all(
    [...due, ...others].map(async (d) => {
      const dose = doses.get(d.dueAt);
      return { medicationId, name, ...d, amount: dose && isMarked(dose) ? dose.amount : d.amount, dose: dose && (await marked(dose, corrections?.get(dose._id))) };
    }),
  );
}
const bySoonest = (a: { dueAt: number; name: string }, b: { dueAt: number; name: string }) => a.dueAt - b.dueAt || a.name.localeCompare(b.name);
// Whether the caller marks a Dose, or a Parent does it for them, and whether
// they may correct an old mark, or ask for it.
async function mayChange(ctx: QueryCtx, caller: Caller): Promise<{ mayMark: boolean; mayCorrect: boolean }> {
  const level = await levelFor(ctx, caller, "health");
  return { mayMark: level === "act", mayCorrect: level === "act" || level === "suggest" };
}

// One Member's Doses from one instant on and before another: each one that is
// due then, with what was marked for it, and what they take as needed, with
// the last ones. The backend works out what is due, so two devices never
// disagree about it.
export async function dosesOf(ctx: QueryCtx, caller: Caller, { memberId, from, until }: { memberId: string; from: number; until: number }) {
  if (!(until - from <= MAX_DOSE_DAYS * DAY)) throw new ConvexError(`Doses are given for at most ${MAX_DOSE_DAYS} days`);
  // Also one stopped the day before: a Dose of these days may have been marked
  // early.
  const { taken, stopped } = await readMedications(ctx, caller, memberId, from - EARLY);
  const marked = markReader(ctx, caller);
  const all = await Promise.all(
    [...taken, ...stopped].map(async (medication) => {
      const { _id: medicationId, name, schedules } = medication;
      const scheduled = await dosesDue(ctx, medication, from, until, marked);
      const asNeeded = schedules.filter((s) => isAsNeeded(s) && s.from < until && (s.until === undefined || s.until > from));
      if (asNeeded.length === 0) return { scheduled, asNeeded: [] };
      const { found, takenBack: back } = await readDosesAsNeeded(ctx, medication, from, MAX_AS_NEEDED);
      // The last one can be of long ago, and corrected since.
      const last = await Promise.all(found.map(async (dose) => await marked(dose, dose.at < Date.now() - CHANGES_FOR ? await readCorrectionsOf(ctx, dose) : [])));
      // Of use to whoever saw that mark, until the next one is made.
      const takenBack = back && back.at >= Math.max(from, found[0]?.at ?? 0) ? await marked(back) : undefined;
      return { scheduled, asNeeded: asNeeded.map((s) => ({ medicationId, name, amount: s.amount, from: s.from, until: s.until, last, takenBack })) };
    }),
  );
  return {
    scheduled: all.flatMap((m) => m.scheduled).sort(bySoonest),
    asNeeded: all.flatMap((m) => m.asNeeded).sort((a, b) => a.name.localeCompare(b.name)),
    mayMark: (await mayChange(ctx, caller)).mayMark,
  };
}

// One Member's Doses of a few weeks before these days, of every Medication they
// have on the list, a stopped one too: each that was due, marked or not, and
// each that was taken as needed. `olderUntil`: where those before them end, and
// nothing when there are none. A year without a Medication is passed over with
// it. Each week costs the same to read, however many years are kept.
export async function pastDosesOf(ctx: QueryCtx, caller: Caller, { memberId, from, until }: { memberId: string; from: number; until: number }) {
  if (!(until - from <= MAX_PAST_DAYS * DAY)) throw new ConvexError(`Past Doses are given for at most ${MAX_PAST_DAYS} days`);
  const medications = await readAllMedications(ctx, caller, memberId);
  const marked = markReader(ctx, caller, await askedCorrections(ctx, caller, memberId));
  // No Dose of it is earlier. Only its last schedules are kept, so the first of
  // them can be later than the Medication.
  const since = ({ _creationTime, schedules }: Medication) => Math.min(_creationTime, schedules[0]?.from ?? _creationTime);
  // A Dose of the day after a stop may have been marked early.
  const ends = ({ stoppedAt }: Medication) => (stoppedAt === undefined ? Infinity : stoppedAt + EARLY);
  const ofThen = medications.filter((medication) => since(medication) < until && ends(medication) > from);
  const older = medications.filter((medication) => since(medication) < from).map((medication) => Math.min(from, ends(medication)));
  const all = await Promise.all(
    ofThen.map(async (medication) => {
      const corrections = await readCorrections(ctx, medication._id, from, until);
      return {
        scheduled: await dosesDue(ctx, medication, from, until, marked, corrections),
        asNeeded: await Promise.all(
          (await readDosesTaken(ctx, medication, from, until)).map(async (dose) => ({ medicationId: medication._id, name: medication.name, amount: dose.amount, dose: await marked(dose, corrections.get(dose._id)) })),
        ),
      };
    }),
  );
  return {
    scheduled: all.flatMap((m) => m.scheduled).sort(bySoonest),
    asNeeded: all.flatMap((m) => m.asNeeded).sort((a, b) => a.dose.at - b.dose.at),
    olderUntil: older.length > 0 ? Math.max(...older) : undefined,
    ...(await mayChange(ctx, caller)),
  };
}

// What a Child asked for that waits for a Parent, as askedVisits gives it.
export type MedicationAsk = { proposalId: Id<"proposals">; ask: "add" | "change" | "stop" | "delete"; medicationId?: string; then?: MedicationFields; starts?: Starts };
export async function askedMedications(ctx: QueryCtx, caller: Caller, memberId: string, knowsEvery = false): Promise<MedicationAsk[]> {
  return (await readWaiting(ctx, caller, memberId)).flatMap(({ _id: proposalId, kind, args }): MedicationAsk[] => {
    const raw: unknown = JSON.parse(args);
    if (kind === "medication.add") {
      const { memberId: _, ...then } = add.parse(raw);
      return [{ proposalId, ask: "add", then: forApp(then, knowsEvery) }];
    }
    if (kind === "medication.edit") {
      const { medicationId, version: _, starts, ...then } = edit.parse(raw);
      return [{ proposalId, ask: "change", medicationId, then: forApp(then, knowsEvery), starts }];
    }
    if (kind === "medication.stop") return [{ proposalId, ask: "stop", medicationId: about(raw).medicationId }];
    return kind === "medication.delete" ? [{ proposalId, ask: "delete", medicationId: about(raw).medicationId }] : [];
  });
}

// What a waiting Proposal about a Medication is about, as proposedVisit says
// it. `from`: since when it is as it is now. `starts` is there where approving
// it changes when or how much.
type ProposedMedication = { now?: MedicationFields; from?: number; then?: MedicationFields; starts?: Starts };
export async function proposedMedication(ctx: QueryCtx, caller: Caller, proposalId: string, knowsEvery = false): Promise<ProposedMedication | null> {
  const proposal = await openProposal(ctx, caller, proposalId);
  if (!Object.hasOwn(MEDICATION_CHANGES, proposal.kind)) throw new ConvexError(NO_SUCH_RECORD);
  if (proposal.args === EMPTIED_ARGS) return null;
  const raw: unknown = JSON.parse(proposal.args);
  if (proposal.kind === "medication.add") {
    const { memberId, ...then } = add.parse(raw);
    await openHealthOf(ctx, caller, memberId);
    return { then: forApp(then, knowsEvery) };
  }
  const { medicationId, version } = about(raw);
  const { medication } = await openMedication(ctx, caller, medicationId, version);
  const now = { now: forApp(await fieldsOf(ctx, medication), knowsEvery), from: newest(medication).from };
  if (proposal.kind !== "medication.edit") return now;
  const { medicationId: _, version: __, starts, ...sent } = edit.parse(raw);
  const then = forApp(sent, knowsEvery);
  return restarts(medication.schedules, sent, starts, Date.now()) ? { ...now, then, starts } : { ...now, then };
}

// What one Member asked a Parent to correct, by Dose.
async function askedCorrections(ctx: QueryCtx, caller: Caller, memberId: string): Promise<Map<string, AskedCorrection>> {
  const asks = (await readWaiting(ctx, caller, memberId)).filter(({ kind }) => kind === "dose.correct");
  return new Map(
    asks.map(({ _id: askedIn, args }) => {
      const { doseId, status: asked } = correct.parse(JSON.parse(args));
      return [doseId, { asked, askedIn }];
    }),
  );
}

// What a waiting Proposal about the mark of a Dose is about: the Dose as it is
// marked, and what it would be. Null as proposedMedication.
export async function proposedDose(ctx: QueryCtx, caller: Caller, proposalId: string) {
  const proposal = await openProposal(ctx, caller, proposalId);
  if (proposal.kind !== "dose.correct") throw new ConvexError(NO_SUCH_RECORD);
  if (proposal.args === EMPTIED_ARGS) return null;
  const { doseId, status } = correct.parse(JSON.parse(proposal.args));
  const dose = await openDose(ctx, caller, doseId);
  const { medication } = await openMedication(ctx, caller, dose.medicationId);
  const { name } = medication;
  return { name, amount: dose.amount, dueAt: dose.dueAt, timeZone: newest(medication).timeZone, dose: await markReader(ctx, caller)(dose, await readCorrectionsOf(ctx, dose)), then: status };
}

// Corrects the mark of a Dose that can no longer be taken back. A Child asks a
// Parent for it. The first mark stays.
export async function correctDose(ctx: MutationCtx, caller: Caller, args: unknown) {
  const parsed = correct.parse(args);
  await requireAccess(ctx, caller, "health", "edit");
  const { is } = await openToCorrect(ctx, caller, parsed);
  if (is === parsed.status) return { status: "unchanged" as const };
  return await applyOrPropose(ctx, caller, "dose.correct", args);
}

export async function addMedication(ctx: MutationCtx, caller: Caller, args: unknown) {
  return await applyOrPropose(ctx, caller, "medication.add", args);
}

// A save that changes nothing makes no Proposal and no Activity.
export async function editMedication(ctx: MutationCtx, caller: Caller, args: unknown) {
  const { medicationId, version, starts, name, ...timing } = edit.parse(args);
  const { medication } = await openMedication(ctx, caller, medicationId, version);
  if (sameMedication(await fieldsOf(ctx, medication), { name, ...timing }) && !restarts(medication.schedules, timing, starts, Date.now())) return { status: "unchanged" as const };
  return await applyOrPropose(ctx, caller, "medication.edit", args);
}

export async function stopMedication(ctx: MutationCtx, caller: Caller, args: unknown) {
  return await applyOrPropose(ctx, caller, "medication.stop", args);
}

export async function removeMedication(ctx: MutationCtx, caller: Caller, args: unknown) {
  return await applyOrPropose(ctx, caller, "medication.delete", args);
}

// A mark that waited for a Parent would leave everyone else looking at a Dose
// that seems not to be taken. So whoever may only ask for changes marks none.
async function requireMarking(ctx: MutationCtx, caller: Caller, open: () => Promise<unknown>): Promise<Id<"members">> {
  const decision = await requireAccess(ctx, caller, "health", "doOwn");
  await open();
  if (decision === "propose" || caller.kind !== "member") throw new ConvexError("Your changes to Health wait for a Parent, so a Parent marks your Doses");
  return caller.member._id;
}

// Marks a Dose as taken or missed. One that is marked stays as it is, and the
// answer says so: two taps, two devices or a request sent again make one Dose.
export async function markDose(ctx: MutationCtx, caller: Caller, args: unknown): Promise<{ status: "marked" | "already" }> {
  const o = asObject(args);
  const medicationId = idOf(o.medicationId);
  const { status, dueAt, last } = o;
  if (status !== "taken" && status !== "missed") throw new ConvexError("A Dose is marked as taken or as missed");
  if (dueAt !== undefined && !Number.isInteger(dueAt)) throw new ConvexError("A Dose needs the time that it was due");
  const by = await requireMarking(ctx, caller, () => openMedication(ctx, caller, medicationId));
  const { medication } = await openMedication(ctx, caller, medicationId);
  const now = Date.now();
  if (dueAt === undefined) {
    const schedule = medication.schedules.find((s) => isAsNeeded(s) && s.from <= now && (s.until === undefined || s.until > now));
    if (status !== "taken" || !schedule) {
      throw new ConvexError("That Medication is not taken as needed now; look at it again");
    }
    // Nothing names this Dose, so what the caller saw does: with another one
    // marked since, theirs may be the same.
    const [before] = (await readDosesAsNeeded(ctx, medication, now, 1)).found;
    if (before?._id !== (last ?? undefined)) return { status: "already" };
    await putDose(ctx, by, medication, undefined, { status, amount: schedule.amount });
    return { status: "marked" };
  }
  const at = dueAt as number;
  const [dose] = await readDosesDue(ctx, medication, at, at + 1);
  if (dose && isMarked(dose)) return { status: "already" };
  const [due] = dueIn(medication.schedules, at, at + 1);
  if (!due) throw new ConvexError("That Dose is no longer due; look at the list again");
  if (at < now - CHANGES_FOR || at > now + EARLY) throw new ConvexError("Only the Doses of these days can be marked");
  await putDose(ctx, by, medication, dose, { dueAt: at, status, amount: due.amount });
  // The Reminder asks for itself whether its Dose is marked. This finds one
  // whose job is gone, were it not set again after a restore.
  await syncDoseReminder(ctx, medication._id);
  return { status: "marked" };
}

// Takes a mark back: the Dose is due again, and says who took it back. Not
// that of a Dose of days ago, which could not be marked again.
export async function takeBackDose(ctx: MutationCtx, caller: Caller, args: unknown): Promise<{ status: "takenBack" }> {
  const o = asObject(args);
  const doseId = idOf(o.doseId);
  const by = await requireMarking(ctx, caller, () => openDose(ctx, caller, doseId));
  const dose = await openDose(ctx, caller, doseId);
  if (isMarked(dose)) {
    // Marked again since the caller looked: that is another mark.
    if (dose.at !== o.at) throw new ConvexError("That Dose changed since; look at it again");
    if ((dose.dueAt ?? dose.at) < Date.now() - CHANGES_FOR) throw new ConvexError("A Dose of more than three days ago stays as it is");
    const { medication } = await openMedication(ctx, caller, dose.medicationId);
    await putDose(ctx, by, medication, dose, { status: "takenBack" });
  }
  return { status: "takenBack" };
}
