// Proposals (ADR-0005): a change the caller's Access does not let them make
// directly waits until a Parent approves or declines it. Area functions make
// changes through applyOrPropose, which checks Access and either applies the
// change or records it as a Proposal; decideProposal applies it on approval.
import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { levelFor, requireAccess, requireParent, type Caller } from "./access";
import { ACCESS_LEVEL_NAMES, AREA_NAMES, type Area, type Change } from "./accessRules";
import { recordActivity } from "./activity";
import { EVENT_WISHES, heardBy, isInActivityOfAll } from "./calendarWishes";
import { CHORE_KINDS } from "./chores";
import { DOCUMENT_CHANGES, dropFileOf } from "./documents";
import { EXERCISE_KINDS } from "./exercises";
import { MEDICATION_CHANGES } from "./medications";
import { OBSERVATION_CHANGES } from "./observations";
import { PROGRAM_KINDS } from "./programs";
import { VALUE_CHANGES } from "./reportValues";
import { REWARD_KINDS } from "./rewards";
import { SHARE_CHANGES } from "./shares";
import { VISIT_CHANGES } from "./visits";
import { WORKOUT_KINDS } from "./workouts";

// So a Parent can read through the queue, and a runaway Agent cannot flood it.
export const MAX_WAITING_PER_PROPOSER = 50;

// The Areas whose words stay in them. The summary of such a Proposal names the
// kind of change alone, and does not tell two apart. Its arguments hold the
// rest: a Parent sees that before they approve, and it goes with the answer,
// or once what it is about can no longer be opened (healthAccess.ts and
// calendarCopy.ts): a health value stays in Health (ADR-0012), and a title in
// the Calendar (ADR-0013).
const KEEPS_ITS_WORDS: readonly Area[] = ["health", "calendar"];
export const EMPTIED_ARGS = "{}";
export const TOO_LATE = "What this is about changed or went since; decline it instead";

// One kind of change: the Area it belongs to, the operation Access judges it
// as, how to check its arguments, how to say it in words, and how to apply it.
//
// - operation may depend on the arguments and the caller: adding a Chore for
//   a Child is assigning it, adding one for anyone is an add; logging one's
//   own Workout is doOwn, logging someone else's an add.
// - parse returns the arguments as plain JSON values; only what it returns is
//   kept, and it runs again on approval.
// - check, when given, runs against the database once Access has let the
//   caller ask, before the change is applied or proposed, so a change that
//   could never apply is refused rather than proposed; it gets the caller,
//   and throws a ConvexError to refuse.
// - summarize is shown to every Parent and kept in the Activity, so it must
//   say nothing a Parent may not see (another Parent's Private records), no
//   health value and no word of an Event. It gets the caller, as check does.
// - apply gets the proposer as the caller, so it must not call requireAccess
//   again (that would propose once more). On approval it runs later than the
//   Proposal was made, and gets its id: an edit checks that its record has not
//   changed since, and throws a ConvexError if it has, which leaves the
//   Proposal waiting.
export type ProposalKind<Args = never> = {
  area: Area;
  operation: Change | ((args: Args, caller: Caller) => Change);
  parse: (args: unknown) => Args;
  check?: (ctx: MutationCtx, args: Args, caller: Caller) => Promise<void>;
  summarize: (args: Args, ctx: MutationCtx, caller: Caller) => string | Promise<string>;
  apply: (ctx: MutationCtx, args: Args, proposer: Caller, proposalId?: Id<"proposals">) => Promise<void>;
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
  return { ...CHORE_KINDS, ...REWARD_KINDS, ...EXERCISE_KINDS, ...WORKOUT_KINDS, ...PROGRAM_KINDS, ...OBSERVATION_CHANGES, ...VISIT_CHANGES, ...MEDICATION_CHANGES, ...DOCUMENT_CHANGES, ...VALUE_CHANGES, ...SHARE_CHANGES, ...EVENT_WISHES };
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

export async function applyOrPropose(
  ctx: MutationCtx,
  caller: Caller,
  kind: string,
  args: unknown,
  kinds: ProposalKinds = proposalKinds(),
): Promise<{ status: "applied" } | { status: "proposed"; proposalId: Id<"proposals"> }> {
  const k = kindOf(kinds, kind);
  const parsed = k.parse(args);
  const operation = typeof k.operation === "function" ? k.operation(parsed, caller) : k.operation;
  const decision = await requireAccess(ctx, caller, k.area, operation);
  if (k.check) await k.check(ctx, parsed, caller);
  if (decision === "allow") {
    await k.apply(ctx, parsed, caller);
    return { status: "applied" };
  }
  return { status: "proposed", proposalId: await propose(ctx, caller, kind, k, parsed) };
}

// Keeps a change as a Proposal, once Access has said that it is to be one.
// calendarId: the calendar that it is about, in the Calendar.
export async function propose<Args>(ctx: MutationCtx, caller: Caller, kind: string, k: ProposalKind<Args>, parsed: Args, calendarId?: Doc<"proposals">["calendarId"]): Promise<Id<"proposals">> {
  const proposer = proposerFields(caller);
  const waiting = await ctx.db
    .query("proposals")
    .withIndex("by_proposer_status", (q) =>
      q.eq("proposerKind", proposer.proposerKind).eq("proposerId", proposer.proposerId).eq("status", "pending"),
    )
    .take(MAX_WAITING_PER_PROPOSER);
  if (waiting.length >= MAX_WAITING_PER_PROPOSER) {
    throw new ConvexError(
      `${MAX_WAITING_PER_PROPOSER} Proposals of ${proposerLabel(proposer.proposerKind, proposer.proposerName)} already wait for a Parent; wait until a Parent decides them`,
    );
  }
  const summary = await k.summarize(parsed, ctx, caller);
  const proposalId = await ctx.db.insert("proposals", {
    area: k.area,
    kind,
    args: JSON.stringify(parsed),
    summary,
    ...proposer,
    status: "pending",
    calendarId,
  });
  if (await isInActivityOfAll(ctx, { calendarId })) {
    const actorId = caller.kind === "member" ? caller.member._id : undefined;
    const subject = caller.kind === "familyAgent" ? null : caller.member;
    await recordActivity(ctx, "proposal.made", actorId, subject, { proposer: caller.kind, area: k.area, summary });
  }
  return proposalId;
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
    ...(KEEPS_ITS_WORDS.includes(proposal.area) ? { args: EMPTIED_ARGS } : {}),
  });
  if (!(await isInActivityOfAll(ctx, proposal))) return;
  const subject = proposal.proposerId ? await ctx.db.get("members", proposal.proposerId) : null;
  await recordActivity(ctx, approve ? "proposal.approved" : "proposal.declined", parent._id, subject, {
    proposer: proposal.proposerKind,
    area: proposal.area,
    summary: proposal.summary,
  });
}

// A Parent approves (applying the change) or declines a waiting Proposal. A
// change that fails to apply throws, which leaves the Proposal waiting.
//
// recordSeen is the app's word that it showed the record of a Proposal whose
// summary does not tell two apart. An app opened before it could do that stays
// open for days, and offers "Approve" on the summary alone.
export async function decideProposal(
  ctx: MutationCtx,
  proposalId: Id<"proposals">,
  approve: boolean,
  kinds: ProposalKinds = proposalKinds(),
  recordSeen = false,
): Promise<void> {
  const parent = await requireParent(ctx);
  const proposal = await ctx.db.get("proposals", proposalId);
  // One about a calendar that this Parent does not see is none to them.
  if (!proposal || !(await heardBy(ctx, parent))(proposal)) throw new ConvexError("That Proposal is gone");
  if (proposal.status !== "pending") throw new ConvexError("That Proposal was already decided");
  if (approve) {
    if (!Object.hasOwn(kinds, proposal.kind)) {
      throw new ConvexError("This kind of change can no longer be applied; decline it instead");
    }
    if (KEEPS_ITS_WORDS.includes(proposal.area) && proposal.args === EMPTIED_ARGS) {
      throw new ConvexError(TOO_LATE);
    }
    if (KEEPS_ITS_WORDS.includes(proposal.area) && !recordSeen) {
      throw new ConvexError(`Look at the ${proposal.area === "calendar" ? "Event" : "record"} first: close the app, open it again, and choose "See the ${proposal.area === "calendar" ? "Event" : "record"}"`);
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
    await k.apply(ctx, k.parse(JSON.parse(proposal.args)), proposer, proposalId);
  }
  await markDecided(ctx, proposal, approve, parent);
}
