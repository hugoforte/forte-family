// Sharing in Health (glossary, "Shared"): a Member shares one kind of
// Observation, or one Visit, Medication or Health Document, with other Members,
// and stops again. healthAccess.ts says who may, what goes along and what a
// share opens, and holds the table.
//
// A Child asks for it, and a Parent sees what would open to whom before a yes.
// To stop needs no yes, whoever the Owner is.
//
// All that a summary or the Activity says is that a part of a Child's Health was
// shared: neither which one nor with whom. Of a Parent's they say nothing.
import type { PaginationOptions } from "convex/server";
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { requireParent, type Caller } from "./access";
import {
  asksToShare,
  CANNOT_SHARE_WITH,
  deleteShare,
  NO_SUCH_RECORD,
  openAsk,
  openHealthOf,
  openShare,
  openToShare,
  putShares,
  readShared,
  readSharedWith,
  readShares,
  readWaiting,
  type Seen,
  type ShareState,
} from "./healthAccess";
import { idOf, openProposal, recordHealthChange } from "./observations";
import { asObject } from "./parse";
import { applyOrPropose, EMPTIED_ARGS, type ProposalKind } from "./proposals";
import { isSharedWhat, parseShare, type AddShare } from "./shareRules";

export const SHARED_PAGE = 50;
export type StopShare = { shareId: string };

const KIND = "share.add";

const add: ProposalKind<AddShare> = {
  area: "health",
  operation: "add",
  parse: parseShare,
  check: async (ctx, args, caller) => {
    const { owner, people } = await openToShare(ctx, caller, args);
    requireAll(people, args.withIds);
    if (owner.role === "child" && (await askedFor(ctx, caller, args)) !== undefined) {
      throw new ConvexError("You already asked a Parent about sharing this. It waits for their answer.");
    }
  },
  summarize: async (args, ctx, caller) => `Share a part of ${(await openToShare(ctx, caller, args)).owner.name}'s Health`,
  apply: async (ctx, args, proposer) => {
    // Whoever answers for it: a Child only asks, and the Parent who approves is
    // signed in here.
    const owner = await putShares(ctx, proposer, args, (await requireParent(ctx))._id);
    await recordHealthChange(ctx, proposer, owner, "shared a part of Health");
  },
};

export const SHARE_CHANGES = { [KIND]: add } satisfies Record<string, ProposalKind<any>>;

// What a Child asked to share of the same, while it waits.
async function askedFor(ctx: QueryCtx | MutationCtx, caller: Caller, { memberId, what, of }: Pick<AddShare, "memberId" | "what" | "of">) {
  const asks = (await readWaiting(ctx, caller, memberId)).filter(asksToShare).map(({ _id, args }) => ({ proposalId: _id, ...parseShare(JSON.parse(args)) }));
  return asks.find((ask) => ask.what === what && ask.of === of);
}

type People = Awaited<ReturnType<typeof openToShare>>["people"];
const shownPeople = (people: People) => people.map(({ member, share }) => ({ _id: member._id, name: member.name, isChild: member.role === "child", isSharedWith: share !== null }));
function requireAll(people: People, withIds: string[]): void {
  if (!withIds.every((id) => people.some(({ member }) => member._id === id))) throw new ConvexError(CANNOT_SHARE_WITH);
}

// --- What the public functions do (health.ts), for any caller. --------------

// What one Member shares, and what a Child asked to share, for the Owner and a
// Child's Parents: the record as the others see it, with whom, since when, and
// who said yes.
export type SharedOne = { of: string; seen: Seen; with: { shareId: string; name: string; since: number; by?: string; state: ShareState }[] };
export async function sharesOf(ctx: QueryCtx, caller: Caller, memberId: string): Promise<{ shares: SharedOne[]; asked: { proposalId: Id<"proposals">; seen: Seen; with: string[] }[] }> {
  const shares: SharedOne[] = [];
  for (const { share, other, by, state, part } of await readShares(ctx, caller, memberId)) {
    let one = shares.find(({ of, seen }) => of === share.of && seen.what === share.what);
    if (!one) shares.push((one = { of: share.of, seen: part.seen, with: [] }));
    // The Owner's own yes goes without saying.
    one.with.push({ shareId: share._id, name: other.name, since: share._creationTime, by: share.byId === share.ownerId ? undefined : (by?.name ?? "A removed Member"), state });
  }
  const waiting = (await readWaiting(ctx, caller, memberId)).filter(asksToShare);
  // As the record is now: whoever says yes is asked to look at it anyway.
  return { shares, asked: await Promise.all(waiting.map(async ({ _id, args }) => ({ proposalId: _id, ...(await openAsk(ctx, caller, { ...parseShare(JSON.parse(args)), version: undefined })) }))) };
}

// Before the tap: what the others would see, and who they can be.
export async function toShareOf(ctx: QueryCtx, caller: Caller, { memberId, what, of }: { memberId: string; what: string; of: string }) {
  await openHealthOf(ctx, caller, memberId);
  if (!isSharedWhat(what)) throw new ConvexError(NO_SUCH_RECORD);
  const { part, people } = await openToShare(ctx, caller, { memberId, what, of });
  return { seen: part.seen, version: part.version, people: shownPeople(people), isAsked: (await askedFor(ctx, caller, { memberId, what, of })) !== undefined };
}

// What a waiting Proposal to share is about: what would open, and to whom. Null
// once it is decided, or its record changed or went.
export async function proposedShareOf(ctx: QueryCtx, caller: Caller, proposalId: string): Promise<{ seen: Seen; with: string[]; documentId?: string } | null> {
  const proposal = await openProposal(ctx, caller, proposalId);
  if (proposal.kind !== KIND) throw new ConvexError(NO_SUCH_RECORD);
  if (proposal.args === EMPTIED_ARGS) return null;
  const args = parseShare(JSON.parse(proposal.args));
  // A Parent opens the file as the Child's, which it is.
  return { ...(await openAsk(ctx, caller, args)), ...(args.what === "document" && { documentId: args.of }) };
}

export async function addShare(ctx: MutationCtx, caller: Caller, raw: unknown) {
  const args = parseShare(raw);
  const { people } = await openToShare(ctx, caller, args);
  requireAll(people, args.withIds);
  // Two taps, or two devices, make one share.
  if (people.every(({ member, share }) => share !== null || !args.withIds.includes(member._id))) return { status: "unchanged" as const };
  return await applyOrPropose(ctx, caller, KIND, args);
}

// At once, for a Child too: it takes something back, and gives nothing.
export async function stopShare(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "stopped" }> {
  await recordHealthChange(ctx, caller, await deleteShare(ctx, caller, idOf(asObject(raw).shareId)), "stopped sharing a part of Health");
  return { status: "stopped" };
}

// --- For the Member something is shared with. --------------------------------

const shownShare = ({ share, owner, part }: Awaited<ReturnType<typeof openShare>>) => ({ shareId: share._id, owner: owner.name, since: share._creationTime, from: share.from, seen: part.seen });

export async function sharedWith(ctx: QueryCtx, caller: Caller) {
  return (await readSharedWith(ctx, caller)).map(shownShare);
}

export async function sharedOf(ctx: QueryCtx, caller: Caller, shareId: string) {
  return shownShare(await openShare(ctx, caller, shareId));
}

export async function sharedObservationsOf(ctx: QueryCtx, caller: Caller, { shareId, paginationOpts }: { shareId: string; paginationOpts: PaginationOptions }) {
  const result = await readShared(ctx, caller, shareId, { ...paginationOpts, numItems: Math.min(paginationOpts.numItems, SHARED_PAGE) });
  return { ...result, page: result.page.map(({ _id, at, value, second }) => ({ _id, at, value, second })) };
}

// Where the file is, for the one function that reads it for the caller
// (health.sharedFile). It never leaves the backend.
export async function sharedFileOf(ctx: QueryCtx, caller: Caller, shareId: string): Promise<{ storageId: Id<"_storage">; contentType: string }> {
  const { file } = (await openShare(ctx, caller, shareId)).part;
  if (!file) throw new ConvexError(NO_SUCH_RECORD);
  return file;
}
