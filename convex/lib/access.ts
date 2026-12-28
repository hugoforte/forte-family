import { ConvexError } from "convex/values";
import type { QueryCtx, MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import {
  ACCESS_LEVEL_NAMES,
  AREA_NAMES,
  AREAS,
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

type Ctx = QueryCtx | MutationCtx;
const accessRow = async (ctx: Ctx, subjectKind: CallerKind, memberId: Id<"members"> | undefined, area: Area) =>
  await ctx.db
    .query("access")
    .withIndex("by_subject", (q) => q.eq("subjectKind", subjectKind).eq("memberId", memberId).eq("area", area))
    .unique();

// The Areas where a Parent could choose a level for an Agent long before Agents had a
// tool there. A level that lets an Agent in is in a table of its own, which older code does
// not know. So one in `access` is from before the tools, or from older code that ran again
// after a revert, whose page says nothing of tools: it lets no Agent in until a Parent sets
// it here.
const SET_BEFORE_TOOLS: readonly Area[] = ["food", "meetings"];
const agentAreaRow = async (ctx: Ctx, memberId: Id<"members">, area: Area) =>
  await ctx.db
    .query("agentAreas")
    .withIndex("by_member_area", (q) => q.eq("memberId", memberId).eq("area", area))
    .unique();

// The level that a Parent set, and whether it counts.
export async function storedLevel(ctx: Ctx, subjectKind: CallerKind, memberId: Id<"members"> | undefined, area: Area): Promise<{ level: AccessLevel; counts: boolean }> {
  const row = await accessRow(ctx, subjectKind, memberId, area);
  if (subjectKind !== "agent" || !memberId || !SET_BEFORE_TOOLS.includes(area)) return { level: row?.level ?? DEFAULT_LEVEL[subjectKind], counts: true };
  if (row) return { level: row.level, counts: row.level === "off" };
  return { level: (await agentAreaRow(ctx, memberId, area))?.level ?? DEFAULT_LEVEL.agent, counts: true };
}

export async function storeLevel(ctx: MutationCtx, subjectKind: CallerKind, memberId: Id<"members"> | undefined, area: Area, level: AccessLevel): Promise<void> {
  const row = await accessRow(ctx, subjectKind, memberId, area);
  if (subjectKind === "agent" && memberId && SET_BEFORE_TOOLS.includes(area)) {
    if (row) await ctx.db.delete("access", row._id);
    const own = await agentAreaRow(ctx, memberId, area);
    if (own) await ctx.db.patch("agentAreas", own._id, { level });
    else await ctx.db.insert("agentAreas", { memberId, area, level });
  } else if (row) await ctx.db.patch("access", row._id, { level });
  else await ctx.db.insert("access", { subjectKind, memberId, area, level });
}

// The Access a caller has in an Area. A Parent always has Act; an Agent never
// has more than its Member.
export async function levelFor(ctx: QueryCtx | MutationCtx, caller: Caller, area: Area): Promise<AccessLevel> {
  if (caller.kind === "familyAgent") return (await storedLevel(ctx, "familyAgent", undefined, area)).level;
  const memberLevel =
    caller.member.role === "parent" ? "act" : (await storedLevel(ctx, "member", caller.member._id, area)).level;
  if (caller.kind === "member") return memberLevel;
  const own = await storedLevel(ctx, "agent", caller.member._id, area);
  return own.counts ? effectiveLevel(own.level, memberLevel) : "off";
}

export async function isOffEverywhere(ctx: Ctx, caller: Caller): Promise<boolean> {
  for (const area of AREAS) if ((await levelFor(ctx, caller, area)) !== "off") return false;
  return true;
}

// What an Agent hears of itself, also with Off in every Area.
export const NO_ACCESS_YET = "A Parent has not given you Access to any Area yet";
export async function whoIsAgent(ctx: Ctx, agent: Extract<Caller, { kind: "agent" }>) {
  // By Area name: Off, See, Suggest or Act.
  const access: Record<string, string> = {};
  for (const area of AREAS) access[AREA_NAMES[area]] = ACCESS_LEVEL_NAMES[await levelFor(ctx, agent, area)];
  const { name, role } = agent.member;
  return { actingFor: `${name}'s Agent`, member: { name, role }, access };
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
