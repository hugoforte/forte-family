// Observations (glossary): adding, changing and deleting one are kinds of
// change for applyOrPropose. healthAccess.ts says whose a caller may touch and
// holds the table. A Child adds and changes their own; their delete waits for
// a Parent, who must see what they saw (ADR-0010).
//
// Nothing here puts a value or a time into a summary, the Activity or an
// error. A Child's change leaves a line in the Activity with its kind; a
// Parent's own leaves none, since both Parents read the Activity.
import type { PaginationOptions } from "convex/server";
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { Caller } from "./access";
import type { Change } from "./accessRules";
import { recordChangeIn } from "./activity";
import {
  changeObservation,
  deleteObservation,
  insertObservation,
  NO_SUCH_RECORD,
  openHealthOf,
  openObservation,
  readNewest,
  readObservations,
  readSince,
  waitingAbout,
} from "./healthAccess";
import { BASELINE_DAYS } from "./healthRules";
import { EARLIEST, OBSERVATION_KINDS, oneOf, parseObservation, type ObservationFields } from "./observationRules";
import { asObject, parseVersion } from "./parse";
import { applyOrPropose, EMPTIED_ARGS, type ProposalKind } from "./proposals";

export const OBSERVATIONS_PAGE = 50;

// What a caller should send. The public functions take a change unchecked
// (health.ts says why), so it is unknown here until the kinds below parse it.
export type ListObservations = { memberId: string; kind?: string; paginationOpts: PaginationOptions };
export type AddObservation = { memberId: string; kind: string; at: number; value: number; second?: number };
export type RemoveObservation = { observationId: string; version: number };
export type EditObservation = RemoveObservation & { at: number; value: number; second?: number };

type AddArgs = ObservationFields & { memberId: string; kind: string };
// Which values fit depends on the record's kind, so check and apply parse
// these against the record.
type EditArgs = RemoveObservation & Record<"at" | "value" | "second", unknown>;

// What is no id at all names no record, like any other that is not there.
export function idOf(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 64) throw new ConvexError(NO_SUCH_RECORD);
  return raw;
}

// Whether someone else made the change is settled here, by who they are: two
// Members may have one name.
export async function recordHealthChange(ctx: MutationCtx, by: Caller, member: Doc<"members">, what: string): Promise<void> {
  if (member.role !== "child") return;
  const own = by.kind !== "familyAgent" && by.member._id === member._id;
  await recordChangeIn(ctx, "health", "health.changed", by, member._id, own ? what : `${what} for ${member.name}`);
}

const add: ProposalKind<AddArgs> = {
  area: "health",
  operation: (args, caller): Change => (caller.kind !== "familyAgent" && caller.member._id === args.memberId ? "doOwn" : "add"),
  parse: (raw) => {
    const o = asObject(raw);
    const fields = parseObservation(o.kind, o);
    return { memberId: idOf(o.memberId), kind: o.kind as string, ...fields };
  },
  check: async (ctx, args, caller) => {
    await openHealthOf(ctx, caller, args.memberId);
  },
  summarize: async (args, ctx, caller) => `Add ${oneOf(args.kind)} for ${(await openHealthOf(ctx, caller, args.memberId)).name}`,
  apply: async (ctx, { memberId, ...fields }, proposer) => {
    const member = await insertObservation(ctx, proposer, memberId, fields);
    await recordHealthChange(ctx, proposer, member, `added ${oneOf(fields.kind)}`);
  },
};

const edit: ProposalKind<EditArgs> = {
  area: "health",
  // A Child gets no further than their own, and a Parent may change a Child's.
  operation: "doOwn",
  parse: (raw) => {
    const o = asObject(raw);
    return { observationId: idOf(o.observationId), version: parseVersion(o.version), at: o.at, value: o.value, second: o.second };
  },
  check: async (ctx, args, caller) => {
    const { observation } = await openObservation(ctx, caller, args.observationId, args.version);
    parseObservation(observation.kind, args);
  },
  summarize: async (args, ctx, caller) => {
    const { observation, member } = await openObservation(ctx, caller, args.observationId);
    return `Change ${oneOf(observation.kind)} for ${member.name}`;
  },
  apply: async (ctx, args, proposer) => {
    const { observation, member } = await openObservation(ctx, proposer, args.observationId, args.version);
    await changeObservation(ctx, proposer, args.observationId, args.version, parseObservation(observation.kind, args));
    await recordHealthChange(ctx, proposer, member, `changed ${oneOf(observation.kind)}`);
  },
};

const remove: ProposalKind<RemoveObservation> = {
  area: "health",
  operation: "delete",
  parse: (raw) => {
    const o = asObject(raw);
    return { observationId: idOf(o.observationId), version: parseVersion(o.version) };
  },
  check: async (ctx, args, caller) => {
    const { observation, member } = await openObservation(ctx, caller, args.observationId, args.version);
    // A Child's delete always waits for a Parent. A second one could only ever
    // be declined: the first, approved, takes the record.
    if (member.role !== "child" || caller.kind !== "member" || caller.member._id !== member._id) return;
    if ((await waitingAbout(ctx, observation)).some((proposal) => proposal.kind === "observation.delete")) {
      throw new ConvexError("You already asked a Parent to delete this. It waits for their answer.");
    }
  },
  summarize: async (args, ctx, caller) => {
    const { observation, member } = await openObservation(ctx, caller, args.observationId);
    return `Delete ${oneOf(observation.kind)} for ${member.name}`;
  },
  apply: async (ctx, args, proposer) => {
    const { observation, member } = await deleteObservation(ctx, proposer, args.observationId, args.version);
    await recordHealthChange(ctx, proposer, member, `deleted ${oneOf(observation.kind)}`);
  },
};

export const OBSERVATION_CHANGES = {
  "observation.add": add,
  "observation.edit": edit,
  "observation.delete": remove,
} satisfies Record<string, ProposalKind<any>>;

// --- What the public functions do (health.ts), for any caller. --------------

// What the app gets of an Observation.
const shown = ({ _id, kind, at, value, second, version }: Awaited<ReturnType<typeof readNewest>>[number]) => ({ _id, kind, at, value, second, version });

export async function listObservations(ctx: QueryCtx, caller: Caller, { memberId, kind, paginationOpts }: ListObservations) {
  const numItems = Math.min(paginationOpts.numItems, OBSERVATIONS_PAGE);
  const result = await readObservations(ctx, caller, memberId, kind, { ...paginationOpts, numItems });
  return { ...result, page: result.page.map(shown) };
}

// The newest of each kind that a Member types in.
export async function latestObservations(ctx: QueryCtx, caller: Caller, memberId: string) {
  return (await readNewest(ctx, caller, memberId, Object.keys(OBSERVATION_KINDS))).map(shown);
}

// How many points a trend has at most, and each kind of the latest days. A day
// has 4 in the second, enough for its value (healthRules.ts), and all kinds
// together stay within what Convex reads for one query.
export const TREND_POINTS = 1000;
export const RECENT_POINTS = 4 * BASELINE_DAYS;

async function pointsSince(ctx: QueryCtx, caller: Caller, memberId: string, kind: string, since: number, limit: number) {
  // Never before the first time an Observation can have.
  const { found, every } = await readSince(ctx, caller, memberId, kind, since >= EARLIEST ? since : EARLIEST, limit);
  return { points: found.map(({ _id, at, value, second }) => ({ _id, at, value, second })), every };
}

// One kind since a time, oldest first.
export async function trendOf(ctx: QueryCtx, caller: Caller, { memberId, kind, since }: { memberId: string; kind: string; since: number }) {
  return await pointsSince(ctx, caller, memberId, kind, since, TREND_POINTS);
}

// Every kind that has any since a time. The app draws the small charts from
// it, and works out the Baselines and the Alerts, on each page alike.
export async function recentObservations(ctx: QueryCtx, caller: Caller, { memberId, since }: { memberId: string; since: number }) {
  const kinds = await Promise.all(
    Object.keys(OBSERVATION_KINDS).map(async (kind) => ({ kind, points: (await pointsSince(ctx, caller, memberId, kind, since, RECENT_POINTS)).points })),
  );
  return kinds.filter(({ points }) => points.length > 0);
}

// A Health Proposal, for whoever may open the Health it is about.
export async function openProposal(ctx: QueryCtx, caller: Caller, proposalId: string): Promise<Doc<"proposals">> {
  const id = ctx.db.normalizeId("proposals", proposalId);
  const proposal = id ? await ctx.db.get("proposals", id) : null;
  // Only the Member themselves ever proposes a change to their own Health.
  await openHealthOf(ctx, caller, proposal?.proposerId ?? "");
  if (proposal?.area !== "health") throw new ConvexError(NO_SUCH_RECORD);
  return proposal;
}

// What a waiting Proposal about an Observation is about, for whoever decides
// it: the record as it is now, and what was typed for it. Null once nothing is
// left to show: it is decided, or its record changed or went.
export async function proposedChange(
  ctx: QueryCtx,
  caller: Caller,
  proposalId: string,
): Promise<{ kind: string; now?: ObservationFields; then?: ObservationFields } | null> {
  const proposal = await openProposal(ctx, caller, proposalId);
  // An app opened before there were Visits, Medications or Health Documents asks
  // here for each Proposal it does not know. An answer it cannot show would let a Parent
  // approve it unseen.
  if (!Object.hasOwn(OBSERVATION_CHANGES, proposal.kind)) {
    const what = { visit: "a Visit", medication: "a Medication", dose: "a Dose", share: "sharing" }[proposal.kind.split(".")[0]] ?? "a Health Document";
    throw new ConvexError(`This is about ${what}. Close the app and open it again to see it.`);
  }
  if (proposal.args === EMPTIED_ARGS) return null;
  const args: unknown = JSON.parse(proposal.args);
  if (proposal.kind === "observation.add") {
    const { memberId, kind, ...typed } = add.parse(args);
    await openHealthOf(ctx, caller, memberId);
    return { kind, then: typed };
  }
  const { observationId, version } = remove.parse(args);
  const { observation } = await openObservation(ctx, caller, observationId, version);
  const { kind, at, value, second } = observation;
  return {
    kind,
    now: { at, value, second },
    ...(proposal.kind === "observation.edit" ? { then: parseObservation(kind, edit.parse(args)) } : {}),
  };
}

export async function addObservation(ctx: MutationCtx, caller: Caller, args: unknown) {
  return await applyOrPropose(ctx, caller, "observation.add", args);
}

// A save that changes nothing makes no Proposal and no Activity.
export async function editObservation(ctx: MutationCtx, caller: Caller, args: unknown) {
  const parsed = edit.parse(args);
  const { observation } = await openObservation(ctx, caller, parsed.observationId, parsed.version);
  const { at, value, second } = parseObservation(observation.kind, parsed);
  if (observation.at === at && observation.value === value && observation.second === second) return { status: "unchanged" as const };
  return await applyOrPropose(ctx, caller, "observation.edit", args);
}

export async function removeObservation(ctx: MutationCtx, caller: Caller, args: unknown) {
  return await applyOrPropose(ctx, caller, "observation.delete", args);
}
