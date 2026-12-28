import { ConvexError, v, type Infer } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { levelFor, requireParent, storedLevel, storeLevel } from "./lib/access";
import { recordActivity } from "./lib/activity";
import { allUses, limitsMetIn } from "./lib/agentUse";
import { AREAS, accessLevelValidator, areaValidator, type AccessLevel, type Area } from "./lib/accessRules";
import { allMembers } from "./members";

const levelsValidator = v.object(Object.fromEntries(AREAS.map((a) => [a, accessLevelValidator])) as Record<
  Area,
  typeof accessLevelValidator
>);

async function levels(get: (area: Area) => Promise<AccessLevel>): Promise<Record<Area, AccessLevel>> {
  const entries = await Promise.all(AREAS.map(async (area) => [area, await get(area)] as const));
  return Object.fromEntries(entries) as Record<Area, AccessLevel>;
}

const subjectValidator = v.union(
  v.object({ kind: v.literal("member"), memberId: v.id("members") }),
  v.object({ kind: v.literal("agent"), memberId: v.id("members") }),
  v.object({ kind: v.literal("familyAgent") }),
);

const accessRowValidator = v.object({
  subject: subjectValidator,
  label: v.string(),
  editable: v.boolean(),
  levels: levelsValidator,
  // For a Member's Agent: what it acts as, which is never more than its
  // Member has.
  actsAs: v.optional(levelsValidator),
  // Also for an Agent: the Areas whose level is from before Agents had tools there. It
  // counts once a Parent sets it again.
  asksAgain: v.optional(v.array(areaValidator)),
});

// Every Member, every Member's Agent and the Family Agent, with their Access
// in each Area. A Parent's own Access is always Act and cannot be changed.
export const forFamily = query({
  args: {},
  returns: v.array(accessRowValidator),
  handler: async (ctx): Promise<Infer<typeof accessRowValidator>[]> => {
    await requireParent(ctx);
    const members = await allMembers(ctx);
    const memberRows = members.map(async (member) => ({
      subject: { kind: "member" as const, memberId: member._id },
      label: member.name,
      editable: member.role !== "parent",
      levels: await levels((area) => levelFor(ctx, { kind: "member", member }, area)),
    }));
    // An Agent's own setting, not capped by its Member: the cap applies when
    // the Agent acts, so changing the Member's Access later takes effect.
    const agentRows = members.map(async (member) => {
      const asksAgain: Area[] = [];
      const own = await levels(async (area) => {
        const { level, counts } = await storedLevel(ctx, "agent", member._id, area);
        if (!counts) asksAgain.push(area);
        return level;
      });
      return {
        subject: { kind: "agent" as const, memberId: member._id },
        label: `${member.name}'s Agent`,
        editable: true,
        levels: own,
        actsAs: await levels((area) => levelFor(ctx, { kind: "agent", member }, area)),
        asksAgain,
      };
    });
    const familyAgentRow = {
      subject: { kind: "familyAgent" as const },
      label: "The Family Agent",
      editable: true,
      levels: await levels((area) => levelFor(ctx, { kind: "familyAgent" }, area)),
    };
    return [...(await Promise.all(memberRows)), ...(await Promise.all(agentRows)), familyAgentRow];
  },
});

// The Members whose Agent met a limit of a day, each with that day (UTC, by its number) and
// the time from which on that is so. No clock in here: the page has one that goes on. Apart
// from forFamily, because this is read again at each call of an Agent while the page is open.
export const limitsMet = query({
  args: {},
  returns: v.array(v.object({ memberId: v.id("members"), day: v.number(), from: v.number() })),
  handler: async (ctx) => {
    await requireParent(ctx);
    return limitsMetIn(await allUses(ctx));
  },
});

// A Parent sets the Access of a Child, of any Member's Agent, or of the Family
// Agent, in one Area.
export const set = mutation({
  args: { subject: subjectValidator, area: areaValidator, level: accessLevelValidator },
  returns: v.null(),
  handler: async (ctx, { subject, area, level }) => {
    const parent = await requireParent(ctx);
    let member: Doc<"members"> | null = null;
    let memberId: Id<"members"> | undefined;
    if (subject.kind !== "familyAgent") {
      member = await ctx.db.get("members", subject.memberId);
      if (!member) throw new ConvexError("That Member is no longer in the Family");
      if (subject.kind === "member" && member.role === "parent") {
        throw new ConvexError("A Parent always has Act in every Area");
      }
      memberId = member._id;
    }
    // An Agent's level can be from before it had tools in the Area. It counts from now on.
    const was = await storedLevel(ctx, subject.kind, memberId, area);
    if (was.counts && was.level === level) return null;
    await storeLevel(ctx, subject.kind, memberId, area, level);
    await recordActivity(ctx, "access.changed", parent._id, member, { accessSubject: subject.kind, area, level });
    return null;
  },
});
