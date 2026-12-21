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

// The Member this sign-in is linked to, or null when it is linked to none.
export async function getCurrentMember(ctx: QueryCtx | MutationCtx): Promise<Doc<"members"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("members")
    .withIndex("by_workos_user", (q) => q.eq("workosUserId", identity.subject))
    .unique();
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

// The caller of a public function: the signed-in Member. Only session tokens
// of the AuthKit application reach the backend so far (auth.config.ts); the
// MCP stage adds outside AI clients' tokens, resolves them to the Member's
// Agent here, and keeps them out of requireMember.
export async function getCaller(ctx: QueryCtx | MutationCtx): Promise<Caller> {
  return { kind: "member", member: await requireMember(ctx) };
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

// The Access a caller has in an Area. A Parent always has Act; an Agent never
// has more than its Member.
export async function levelFor(ctx: QueryCtx | MutationCtx, caller: Caller, area: Area): Promise<AccessLevel> {
  if (caller.kind === "familyAgent") return await storedLevel(ctx, "familyAgent", undefined, area);
  const memberLevel =
    caller.member.role === "parent" ? "act" : await storedLevel(ctx, "member", caller.member._id, area);
  if (caller.kind === "member") return memberLevel;
  return effectiveLevel(await storedLevel(ctx, "agent", caller.member._id, area), memberLevel);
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
  const decision = decide(caller.kind, level, operation);
  if (decision === "refuse") {
    throw new ConvexError(
      level === "off" ? `No Access to ${AREA_NAMES[area]}` : `Access to ${AREA_NAMES[area]} is See: no changes`,
    );
  }
  return decision;
}
