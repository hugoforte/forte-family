// Proposals (ADR-0005): a change the caller's Access does not let them make
// directly waits until a Parent approves or declines it. Area functions make
// changes through applyOrPropose, which checks Access and either applies the
// change or records it as a Proposal; decideProposal applies it on approval.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { levelFor, requireAccess, requireParent, type Caller } from "./access";
import { ACCESS_LEVEL_NAMES, AREA_NAMES, type Area, type Change } from "./accessRules";
import { recordActivity } from "./activity";
import { CHORE_KINDS } from "./chores";
import { DOCUMENT_CHANGES, dropFileOf } from "./documents";
import { EXERCISE_KINDS } from "./exercises";
import { MEAL_KINDS } from "./meals";
import { MEDICATION_CHANGES } from "./medications";
import { AGENDA_KINDS } from "./meetings";
import { NOTE_KINDS } from "./notes";
import { OBSERVATION_CHANGES } from "./observations";
import { PROGRAM_KINDS } from "./programs";
import { PROJECT_KINDS } from "./projects";
import { TEMPLATE_KINDS } from "./projectTemplates";
import { RECIPE_KINDS } from "./recipes";
import { VALUE_CHANGES } from "./reportValues";
import { REWARD_KINDS } from "./rewards";
import { SHARE_CHANGES } from "./shares";
import { FOOD_KINDS } from "./shopping";
import { TASK_KINDS } from "./tasks";
import { VISIT_CHANGES } from "./visits";
import { WORKOUT_KINDS } from "./workouts";

// So a Parent can read through the queue, and a runaway Agent cannot flood it.
export const MAX_WAITING_PER_PROPOSER = 50;
// Of the kinds that make room (ProposalKind), which wait apart from those.
export const MAX_MAKING_ROOM = 30;
export const MAX_WAITING_IN_ALL = MAX_WAITING_PER_PROPOSER + MAX_MAKING_ROOM;

// What a Health Proposal's arguments become once it is decided, or once the
// record it is about changed or went (healthAccess.ts): they may hold a health
// value, which stays in Health only (ADR-0012). Those of a Proposal in Meetings go
// too, once it is decided: they say who wrote an Agenda Item (ADR-0019). And those of a
// Proposal in Notes: they hold a whole Note (ADR-0025).
export const EMPTIED_ARGS = "{}";
const EMPTIED_AREAS: readonly Area[] = ["health", "meetings", "notes"];

// One kind of change: the Area it belongs to, the operation Access judges it
// as, how to check its arguments, how to say it in words, and how to apply it.
//
// - operation may depend on the arguments and the caller: adding a Chore for
//   a Child is assigning it, adding one for anyone is an add; logging one's
//   own Workout is doOwn, logging someone else's an add. It may also depend on
//   the record, as in Tasks: then it opens that through its Area's door, which
//   refuses who may not see it before Access is asked about the change.
// - parse returns the arguments as plain JSON values; only what it returns is
//   kept, and it runs again on approval.
// - check, when given, runs against the database once Access has let the
//   caller ask, before the change is applied or proposed, so a change that
//   could never apply is refused rather than proposed; it gets the caller,
//   and throws a ConvexError to refuse.
// - summarize is shown to every Parent and kept in the Activity, so it must
//   say nothing a Parent may not see (another Parent's Private records), and
//   no health value. It gets the caller, as check does.
// - apply gets the proposer as the caller, so it must not call requireAccess
//   again (that would propose once more). On approval it runs later than the
//   Proposal was made: an edit checks that its record has not changed since,
//   and throws a ConvexError if it has, which leaves the Proposal waiting. It
//   gets the Proposal that it applies, if it is one. What it gives back is one plain
//   sentence for the Parent who says yes: how it came out, where the summary does not
//   say so. None about Health or what a Parent may not see.
// - noted hears of each line in the Activity about a Proposal of its kind: that it was
//   made, and what a Parent decided.
// - makesRoom, for a kind whose proposer must not learn from a refusal what a Parent did:
//   one more is never refused because of how many wait, and takes the place of the oldest.
//   These count apart, so no other kind is refused because of them either.
export type ProposalKind<Args = never> = {
  area: Area;
  operation: Change | ((args: Args, caller: Caller, ctx: MutationCtx) => Change | Promise<Change>);
  parse: (args: unknown) => Args;
  check?: (ctx: MutationCtx, args: Args, caller: Caller) => Promise<void>;
  summarize: (args: Args, ctx: MutationCtx, caller: Caller) => string | Promise<string>;
  apply: (ctx: MutationCtx, args: Args, proposer: Caller, proposalId?: Id<"proposals">) => Promise<string | void>;
  noted?: (ctx: MutationCtx, proposal: Pick<Doc<"proposals">, "_id" | "args">, activityId: Id<"activity">) => Promise<void>;
  makesRoom?: true;
};

// Who made a Proposal, in words: "Sam", "Sam's Agent" or "The Family Agent".
export function proposerLabel(kind: Doc<"proposals">["proposerKind"], name: string | undefined): string {
  if (kind === "familyAgent") return "The Family Agent";
  const who = name ?? "A removed Member";
  return kind === "agent" ? `${who}'s Agent` : who;
}

// Every kind of change by key. Each Area's slice adds its own kinds here.
// Each kind has its own argument type, which only its parse knows, hence any.
// Built when asked, not when this module loads: the Area modules import
// modules that import this one, so at load time their kinds may not exist yet.
export type ProposalKinds = Record<string, ProposalKind<any>>;
export function proposalKinds(): ProposalKinds {
  return { ...CHORE_KINDS, ...REWARD_KINDS, ...EXERCISE_KINDS, ...WORKOUT_KINDS, ...PROGRAM_KINDS, ...OBSERVATION_CHANGES, ...VISIT_CHANGES, ...MEDICATION_CHANGES, ...DOCUMENT_CHANGES, ...VALUE_CHANGES, ...SHARE_CHANGES, ...TASK_KINDS, ...PROJECT_KINDS, ...TEMPLATE_KINDS, ...FOOD_KINDS, ...RECIPE_KINDS, ...MEAL_KINDS, ...AGENDA_KINDS, ...NOTE_KINDS };
}

function kindOf(kinds: ProposalKinds, kind: string) {
  const found = Object.hasOwn(kinds, kind) ? kinds[kind] : undefined;
  if (!found) throw new Error(`No kind of change ${kind}`);
  return found;
}

function proposerFields(caller: Caller): Pick<Doc<"proposals">, "proposerKind" | "proposerId" | "proposerName"> {
  if (caller.kind === "familyAgent") return { proposerKind: "familyAgent" };
  return { proposerKind: caller.kind, proposerId: caller.member._id, proposerName: caller.member.name };
}

// The caller a Proposal was made by, as it is now. Null when that Member has
// left the Family.
async function proposerOf(ctx: MutationCtx, proposal: Doc<"proposals">): Promise<Caller | null> {
  if (proposal.proposerKind === "familyAgent") return { kind: "familyAgent" };
  const member = proposal.proposerId ? await ctx.db.get("members", proposal.proposerId) : null;
  return member ? { kind: proposal.proposerKind, member } : null;
}

// What the caller asked for and no Parent decided yet, the oldest first.
export async function waitingOf(ctx: QueryCtx, caller: Caller): Promise<Doc<"proposals">[]> {
  const { proposerKind, proposerId } = proposerFields(caller);
  return await ctx.db
    .query("proposals")
    .withIndex("by_proposer_status", (q) => q.eq("proposerKind", proposerKind).eq("proposerId", proposerId).eq("status", "pending"))
    .take(MAX_WAITING_IN_ALL);
}

// Whether that is just this change, because its answer got lost on the way perhaps.
export async function isAskedAlready(ctx: QueryCtx, caller: Caller, kind: string, args: unknown): Promise<boolean> {
  const asked = JSON.stringify(kindOf(proposalKinds(), kind).parse(args));
  return (await waitingOf(ctx, caller)).some((one) => one.kind === kind && one.args === asked);
}

export async function applyOrPropose(
  ctx: MutationCtx,
  caller: Caller,
  kind: string,
  args: unknown,
  kinds: ProposalKinds = proposalKinds(),
): Promise<{ status: "applied" } | { status: "proposed"; proposalId: Id<"proposals"> }> {
  const k = kindOf(kinds, kind);
  const parsed = k.parse(args);
  const operation = typeof k.operation === "function" ? await k.operation(parsed, caller, ctx) : k.operation;
  const decision = await requireAccess(ctx, caller, k.area, operation);
  if (k.check) await k.check(ctx, parsed, caller);
  if (decision === "allow") {
    await k.apply(ctx, parsed, caller);
    return { status: "applied" };
  }
  const proposer = proposerFields(caller);
  const alike = (await waitingOf(ctx, caller)).filter((one) => kinds[one.kind]?.makesRoom === k.makesRoom);
  if (k.makesRoom) {
    for (const { _id } of alike.slice(0, Math.max(0, alike.length + 1 - MAX_MAKING_ROOM))) await ctx.db.delete("proposals", _id);
  } else if (alike.length >= MAX_WAITING_PER_PROPOSER) {
    throw new ConvexError(
      `${MAX_WAITING_PER_PROPOSER} Proposals of ${proposerLabel(proposer.proposerKind, proposer.proposerName)} already wait for a Parent; wait until a Parent decides them`,
    );
  }
  const summary = await k.summarize(parsed, ctx, caller);
  const stored = JSON.stringify(parsed);
  const proposalId = await ctx.db.insert("proposals", {
    area: k.area,
    kind,
    args: stored,
    summary,
    ...proposer,
    status: "pending",
  });
  const actorId = caller.kind === "member" ? caller.member._id : undefined;
  const subject = caller.kind === "familyAgent" ? null : caller.member;
  const activityId = await recordActivity(ctx, "proposal.made", actorId, subject, { proposer: caller.kind, area: k.area, summary });
  await k.noted?.(ctx, { _id: proposalId, args: stored }, activityId);
  return { status: "proposed", proposalId };
}

// Marks a Proposal decided by a Parent, and records it in the Activity.
export async function markDecided(
  ctx: MutationCtx,
  proposal: Doc<"proposals">,
  approve: boolean,
  parent: Doc<"members">,
): Promise<void> {
  // The file that a Child asked to add is stored already, and goes with a no.
  if (!approve) await dropFileOf(ctx, proposal);
  await ctx.db.patch("proposals", proposal._id, {
    status: approve ? "approved" : "declined",
    decidedById: parent._id,
    decidedByName: parent.name,
    decidedAt: Date.now(),
    ...(EMPTIED_AREAS.includes(proposal.area) ? { args: EMPTIED_ARGS } : {}),
  });
  const subject = proposal.proposerId ? await ctx.db.get("members", proposal.proposerId) : null;
  const activityId = await recordActivity(ctx, approve ? "proposal.approved" : "proposal.declined", parent._id, subject, {
    proposer: proposal.proposerKind,
    area: proposal.area,
    summary: proposal.summary,
  });
  await proposalKinds()[proposal.kind]?.noted?.(ctx, proposal, activityId);
}

// A Parent approves (applying the change) or declines a waiting Proposal. A
// change that fails to apply throws, which leaves the Proposal waiting. The answer is
// what apply says of it, if anything.
//
// recordSeen is the app's word that it showed the record of a Health Proposal,
// whose summary does not tell two apart. An app opened before it could do that
// stays open for days, and offers "Approve" on the summary alone.
export async function decideProposal(
  ctx: MutationCtx,
  proposalId: Id<"proposals">,
  approve: boolean,
  kinds: ProposalKinds = proposalKinds(),
  recordSeen = false,
): Promise<string | null> {
  const parent = await requireParent(ctx);
  const proposal = await ctx.db.get("proposals", proposalId);
  if (!proposal) throw new ConvexError("That Proposal is gone");
  if (proposal.status !== "pending") throw new ConvexError("That Proposal was already decided");
  let said: string | void = undefined;
  if (approve) {
    if (!Object.hasOwn(kinds, proposal.kind)) {
      throw new ConvexError("This kind of change can no longer be applied; decline it instead");
    }
    if (proposal.area === "health" && proposal.args === EMPTIED_ARGS) {
      throw new ConvexError("What this is about changed or went since; decline it instead");
    }
    if (proposal.area === "health" && !recordSeen) {
      throw new ConvexError('Look at the record first: close the app, open it again, and choose "See the record"');
    }
    const proposer = await proposerOf(ctx, proposal);
    if (!proposer) throw new ConvexError("Whoever asked for this has left the Family; decline it instead");
    // A Parent who lowered someone's Access since does not want their old
    // Proposals applied by one tap.
    const level = await levelFor(ctx, proposer, proposal.area);
    if (level === "off" || level === "see") {
      const who = proposerLabel(proposal.proposerKind, proposal.proposerName);
      throw new ConvexError(`${who} now has ${ACCESS_LEVEL_NAMES[level]} in ${AREA_NAMES[proposal.area]}; decline it instead`);
    }
    const k = kinds[proposal.kind];
    said = await k.apply(ctx, k.parse(JSON.parse(proposal.args)), proposer, proposalId);
  }
  await markDecided(ctx, proposal, approve, parent);
  return said ?? null;
}
