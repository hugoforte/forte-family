// What the page "Your Agent" shows: what the Agent of the signed-in Member may do now, by the
// rules that its tools go by. Nobody asks here about the Agent of somebody else.
import { v } from "convex/values";
import { query } from "./_generated/server";
import { levelFor, requireMember, requireParent, storedLevel } from "./lib/access";
import { accessLevelValidator, AREAS, areaValidator } from "./lib/accessRules";
import { IN_AREAS, offersAnywhere, offersIn, readsIn } from "./lib/agentTalk";
import { lastUseOf } from "./lib/agentUse";
import { addressForClients } from "./mcp";

const offers = v.array(v.object({ words: v.string(), asks: v.boolean() }));

export const mine = query({
  args: {},
  returns: v.object({
    // What it answers in no particular Area.
    anywhere: offers,
    areas: v.array(
      v.object({
        area: areaValidator,
        // What it acts as: never more than its Member.
        level: accessLevelValidator,
        // A Parent chose a level before Agents had tools there, which counts as Off.
        asksAgain: v.boolean(),
        // Whether an Agent can do anything there at any level.
        hasTools: v.boolean(),
        reads: v.boolean(),
        say: offers,
      }),
    ),
  }),
  handler: async (ctx) => {
    const member = await requireMember(ctx);
    const areas = [];
    for (const area of AREAS) {
      const level = await levelFor(ctx, { kind: "agent", member }, area);
      const { counts } = await storedLevel(ctx, "agent", member._id, area);
      areas.push({ area, level, asksAgain: !counts, hasTools: IN_AREAS[area] !== undefined, reads: readsIn(area, level), say: offersIn(area, level, member.role) });
    }
    return { anywhere: offersAnywhere(areas.some(({ level }) => level !== "off"), member.role), areas };
  },
});

// Where an outside AI client finds this Family, or null where none can sign in. For a Parent
// alone: nothing tells a Child how to connect one. Apart from the rest, because it breaks when
// the deployment has a wrong setting.
export const address = query({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => {
    await requireParent(ctx);
    return addressForClients();
  },
});

// The minute in which the Agent last called a tool, or null when no such call is known: one
// with Off in every Area leaves none. Apart from the rest, because each call changes it.
export const lastUse = query({
  args: {},
  returns: v.union(v.number(), v.null()),
  handler: async (ctx) => await lastUseOf(ctx, (await requireMember(ctx))._id),
});
