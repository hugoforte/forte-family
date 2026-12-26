// Visits (glossary): adding, changing and deleting one are kinds of change for
// applyOrPropose, as for Observations (observations.ts), and a Parent sees what
// a Child asks for. healthAccess.ts says whose a caller may touch and holds the
// table.
//
// All that a summary, the Activity or an error says of one is that it is a
// Visit: who it is with can say as much of someone's health as the note does.
import type { PaginationOptions } from "convex/server";
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import { changeVisit, deleteVisit, insertVisit, NO_SUCH_RECORD, openHealthOf, openVisit, readVisits, readVisitsSince, readWaiting, waitingAbout } from "./healthAccess";
import { idOf, openProposal, recordHealthChange } from "./observations";
import { asObject, parseVersion } from "./parse";
import { applyOrPropose, EMPTIED_ARGS, type ProposalKind } from "./proposals";
import { parseVisit, sameVisit, type VisitFields } from "./visitRules";

export const VISITS_PAGE = 50;
export const MAX_VISITS_SINCE = 100;

// What a caller should send. The public functions take a change unchecked
// (health.ts says why), so it is unknown here until the kinds below parse it.
export type ListVisits = { memberId: string; before: number; paginationOpts: PaginationOptions };
export type AddVisit = VisitFields & { memberId: string };
export type RemoveVisit = { visitId: string; version: number };
export type EditVisit = VisitFields & RemoveVisit;

// A Child asks about each of their Visits once at a time. With two asks, the
// first one approved would end the other, and what was typed for it.
async function askedOnce(ctx: MutationCtx, args: RemoveVisit, caller: Caller): Promise<void> {
  const { visit, member } = await openVisit(ctx, caller, args.visitId, args.version);
  if (member.role !== "child" || caller.kind !== "member" || caller.member._id !== member._id) return;
  if ((await waitingAbout(ctx, visit)).length > 0) {
    throw new ConvexError("You already asked a Parent about this Visit. It waits for their answer.");
  }
}

const forWhom = async (ctx: MutationCtx, caller: Caller, visitId: string) => (await openVisit(ctx, caller, visitId)).member.name;

// None of these is doOwn, the only change that a Child makes alone in Health
// (CHILD_MAY_ONLY), so each of theirs waits as a Proposal.
const add: ProposalKind<AddVisit> = {
  area: "health",
  operation: "add",
  parse: (raw) => {
    const o = asObject(raw);
    return { memberId: idOf(o.memberId), ...parseVisit(o) };
  },
  check: async (ctx, args, caller) => {
    await openHealthOf(ctx, caller, args.memberId);
  },
  summarize: async (args, ctx, caller) => `Add a Visit for ${(await openHealthOf(ctx, caller, args.memberId)).name}`,
  apply: async (ctx, { memberId, ...fields }, proposer) => {
    await recordHealthChange(ctx, proposer, await insertVisit(ctx, proposer, memberId, fields), "added a Visit");
  },
};

const edit: ProposalKind<EditVisit> = {
  area: "health",
  operation: "edit",
  parse: (raw) => {
    const o = asObject(raw);
    return { visitId: idOf(o.visitId), version: parseVersion(o.version), ...parseVisit(o) };
  },
  check: askedOnce,
  summarize: async (args, ctx, caller) => `Change a Visit for ${await forWhom(ctx, caller, args.visitId)}`,
  apply: async (ctx, { visitId, version, ...fields }, proposer) => {
    await recordHealthChange(ctx, proposer, await changeVisit(ctx, proposer, visitId, version, fields), "changed a Visit");
  },
};

const remove: ProposalKind<RemoveVisit> = {
  area: "health",
  operation: "delete",
  parse: (raw) => {
    const o = asObject(raw);
    return { visitId: idOf(o.visitId), version: parseVersion(o.version) };
  },
  check: askedOnce,
  summarize: async (args, ctx, caller) => `Delete a Visit for ${await forWhom(ctx, caller, args.visitId)}`,
  apply: async (ctx, { visitId, version }, proposer) => {
    await recordHealthChange(ctx, proposer, await deleteVisit(ctx, proposer, visitId, version), "deleted a Visit");
  },
};

export const VISIT_CHANGES = { "visit.add": add, "visit.edit": edit, "visit.delete": remove } satisfies Record<string, ProposalKind<any>>;

// --- What the public functions do (health.ts), for any caller. --------------

const fieldsOf = ({ kind, with: who, at, note }: VisitFields): VisitFields => ({ kind, with: who, at, note });
// What the app gets of a Visit.
const shown = (visit: Awaited<ReturnType<typeof readVisitsSince>>[number]) => ({ _id: visit._id, ...fieldsOf(visit), version: visit.version });

export async function listVisits(ctx: QueryCtx, caller: Caller, { memberId, before, paginationOpts }: ListVisits) {
  const numItems = Math.min(paginationOpts.numItems, VISITS_PAGE);
  const result = await readVisits(ctx, caller, memberId, before, { ...paginationOpts, numItems });
  return { ...result, page: result.page.map(shown) };
}

export async function visitsSince(ctx: QueryCtx, caller: Caller, { memberId, since }: { memberId: string; since: number }) {
  const found = await readVisitsSince(ctx, caller, memberId, since, MAX_VISITS_SINCE + 1);
  return { visits: found.slice(0, MAX_VISITS_SINCE).map(shown), more: found.length > MAX_VISITS_SINCE };
}

export async function visitOf(ctx: QueryCtx, caller: Caller, visitId: string) {
  return shown((await openVisit(ctx, caller, visitId)).visit);
}

// What a Child asked for that waits for a Parent, oldest first: the Visit it
// is about, and what was typed for it. The page of Visits shows it, so that
// nobody asks or types a second time.
export type Ask = { proposalId: Id<"proposals">; ask: "add" | "change" | "delete"; visitId?: string; then?: VisitFields };
export async function askedVisits(ctx: QueryCtx, caller: Caller, memberId: string): Promise<Ask[]> {
  return (await readWaiting(ctx, caller, memberId)).flatMap(({ _id: proposalId, kind, args }): Ask[] => {
    const raw: unknown = JSON.parse(args);
    if (kind === "visit.add") return [{ proposalId, ask: "add", then: fieldsOf(add.parse(raw)) }];
    if (kind === "visit.edit") {
      const parsed = edit.parse(raw);
      return [{ proposalId, ask: "change", visitId: parsed.visitId, then: fieldsOf(parsed) }];
    }
    return kind === "visit.delete" ? [{ proposalId, ask: "delete", visitId: remove.parse(raw).visitId }] : [];
  });
}

// What a waiting Proposal about a Visit is about, as proposedChange says it of
// one about an Observation.
export async function proposedVisit(ctx: QueryCtx, caller: Caller, proposalId: string): Promise<{ now?: VisitFields; then?: VisitFields } | null> {
  const proposal = await openProposal(ctx, caller, proposalId);
  if (!Object.hasOwn(VISIT_CHANGES, proposal.kind)) throw new ConvexError(NO_SUCH_RECORD);
  if (proposal.args === EMPTIED_ARGS) return null;
  const raw: unknown = JSON.parse(proposal.args);
  if (proposal.kind === "visit.add") {
    const { memberId, ...typed } = add.parse(raw);
    await openHealthOf(ctx, caller, memberId);
    return { then: typed };
  }
  const { visitId, version } = remove.parse(raw);
  const now = fieldsOf((await openVisit(ctx, caller, visitId, version)).visit);
  return proposal.kind === "visit.edit" ? { now, then: fieldsOf(edit.parse(raw)) } : { now };
}

export async function addVisit(ctx: MutationCtx, caller: Caller, args: unknown) {
  return await applyOrPropose(ctx, caller, "visit.add", args);
}

// A save that changes nothing makes no Proposal and no Activity.
export async function editVisit(ctx: MutationCtx, caller: Caller, args: unknown) {
  const parsed = edit.parse(args);
  const { visit } = await openVisit(ctx, caller, parsed.visitId, parsed.version);
  if (sameVisit(visit, parsed)) return { status: "unchanged" as const };
  return await applyOrPropose(ctx, caller, "visit.edit", args);
}

export async function removeVisit(ctx: MutationCtx, caller: Caller, args: unknown) {
  return await applyOrPropose(ctx, caller, "visit.delete", args);
}
