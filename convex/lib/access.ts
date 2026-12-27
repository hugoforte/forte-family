import { ConvexError } from "convex/values";
import type { QueryCtx, MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import {
  AREA_NAMES,
  decide,
  effectiveLevel,
  type AccessLevel,
  type Area,
  type CallerKind,
  type Decision,
  type Operation,
} from "./accessRules";

async function memberBySignIn(ctx: QueryCtx | MutationCtx, workosUserId: string): Promise<Doc<"members"> | null> {
  return await ctx.db
    .query("members")
    .withIndex("by_workos_user", (q) => q.eq("workosUserId", workosUserId))
    .unique();
}

// The Member this sign-in is linked to, or null when it is linked to none.
export async function getCurrentMember(ctx: QueryCtx | MutationCtx): Promise<Doc<"members"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await memberBySignIn(ctx, identity.subject);
}

export async function requireMember(ctx: QueryCtx | MutationCtx): Promise<Doc<"members">> {
  const member = await getCurrentMember(ctx);
  if (!member) throw new Error("Not signed in, or not a Member of this Family");
  return member;
}

export async function requireParent(ctx: QueryCtx | MutationCtx): Promise<Doc<"members">> {
  const member = await requireMember(ctx);
  if (member.role !== "parent") throw new Error("Only a Parent can do this");
  return member;
}

// Who is asking: a Member in the app, a Member's Agent, or the Family Agent.
// Every function that reads or writes an Area's records checks the caller's
// Access with requireAccess.
export type Caller =
  | { kind: "member"; member: Doc<"members"> }
  | { kind: "agent"; member: Doc<"members"> }
  | { kind: "familyAgent" };

// The caller of a public function: always the signed-in Member, since
// auth.config.ts accepts only the app's session tokens. An outside AI
// client's token is checked by the MCP endpoint alone, which passes its
// Member to internal functions (agentFor).
export async function getCaller(ctx: QueryCtx | MutationCtx): Promise<Caller> {
  return { kind: "member", member: await requireMember(ctx) };
}

// The Agent of the Member a verified MCP token was issued to, or null when
// that sign-in is no Member of this Family.
export async function agentFor(
  ctx: QueryCtx | MutationCtx,
  workosUserId: string,
): Promise<{ kind: "agent"; member: Doc<"members"> } | null> {
  const member = await memberBySignIn(ctx, workosUserId);
  return member ? { kind: "agent", member } : null;
}

// Until a Parent sets them: a Child acts in every Area, and no Agent does
// anything.
const DEFAULT_LEVEL = { member: "act", agent: "off", familyAgent: "off" } as const satisfies Record<
  CallerKind,
  AccessLevel
>;

export async function storedLevel(
  ctx: QueryCtx | MutationCtx,
  subjectKind: CallerKind,
  memberId: Id<"members"> | undefined,
  area: Area,
): Promise<AccessLevel> {
  const row = await ctx.db
    .query("access")
    .withIndex("by_subject", (q) => q.eq("subjectKind", subjectKind).eq("memberId", memberId).eq("area", area))
    .unique();
  return row?.level ?? DEFAULT_LEVEL[subjectKind];
}

// The Areas where a Parent could choose a level for an Agent long before Agents had a
// tool there. A level from that time lets no Agent in: it counts once a Parent sets it
// again, to the same one too.
const SET_BEFORE_TOOLS: readonly Area[] = ["food"];
const letIn = async (ctx: QueryCtx | MutationCtx, memberId: Id<"members">, area: Area) =>
  await ctx.db
    .query("agentAreas")
    .withIndex("by_member_area", (q) => q.eq("memberId", memberId).eq("area", area))
    .first();
export const doesCount = async (ctx: QueryCtx | MutationCtx, memberId: Id<"members">, area: Area): Promise<boolean> => !SET_BEFORE_TOOLS.includes(area) || (await letIn(ctx, memberId, area)) !== null;
export async function letCount(ctx: MutationCtx, memberId: Id<"members">, area: Area): Promise<void> {
  if (!(await doesCount(ctx, memberId, area))) await ctx.db.insert("agentAreas", { memberId, area });
}

// The Access a caller has in an Area. A Parent always has Act; an Agent never
// has more than its Member.
export async function levelFor(ctx: QueryCtx | MutationCtx, caller: Caller, area: Area): Promise<AccessLevel> {
  if (caller.kind === "familyAgent") return await storedLevel(ctx, "familyAgent", undefined, area);
  const memberLevel =
    caller.member.role === "parent" ? "act" : await storedLevel(ctx, "member", caller.member._id, area);
  if (caller.kind === "member") return memberLevel;
  const own = await storedLevel(ctx, "agent", caller.member._id, area);
  if (own === "off" || !(await doesCount(ctx, caller.member._id, area))) return "off";
  return effectiveLevel(own, memberLevel);
}

// Throws when the caller's Access in the Area does not allow the operation;
// otherwise says whether to make the change or a Proposal for it.
export async function requireAccess(
  ctx: QueryCtx | MutationCtx,
  caller: Caller,
  area: Area,
  operation: Operation,
): Promise<Exclude<Decision, "refuse">> {
  const level = await levelFor(ctx, caller, area);
  const child = caller.kind !== "familyAgent" && caller.member.role === "child";
  const decision = decide(caller.kind, level, operation, { area, child });
  if (decision === "refuse") {
    throw new ConvexError(
      level === "off" ? `No Access to ${AREA_NAMES[area]}` : `Access to ${AREA_NAMES[area]} is See: no changes`,
    );
  }
  return decision;
}
