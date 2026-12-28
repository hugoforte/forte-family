// The one way to every tool of the MCP server: whether the Agent may call now, its turn, the
// tool, and what that took (lib/agentUse.ts). A tool is only a line in TOOLS, with the
// function that does it, and nothing else runs one. So all tools share one budget, and a
// new one has it from its first day.
//
// Nothing here goes to a log, and no refusal says what a call was about.
import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { agentFor, isOffEverywhere, NO_ACCESS_YET, requireAccess, whoIsAgent } from "./lib/access";
import { areaValidator, type Area } from "./lib/accessRules";
import { allUses, beginCall, bytesOf, endCall, hasTurn, isTaken, LOST_BYTES, refusalOf, type Use } from "./lib/agentUse";
import type { AgentTool } from "./lib/mcp";
import { hasUnknown, parseArguments } from "./lib/mcpArgs";
import { CHORES_AND_REWARDS_TOOLS } from "./mcpChores";
import { FOOD_TOOLS } from "./mcpFood";
import { MEETING_TOOLS } from "./mcpMeetings";
import { TRAINING_TOOLS } from "./mcpTraining";

const WHO_AM_I = "who_am_i";
export const TOOLS: readonly AgentTool[] = [
  {
    name: WHO_AM_I,
    description: "Whose Agent you are, and your Access in every Area of the Family (Off, See, Suggest or Act).",
    reads: internal.mcp.whoAmI,
  },
  {
    name: "list_members",
    description: "The Family's Members: their names and whether each is a Parent or a Child.",
    reads: internal.mcp.members,
  },
  {
    name: "my_proposals",
    description: "Your newest Proposals: changes you asked for that wait for a Parent, or that a Parent approved or declined.",
    reads: internal.mcp.myProposals,
  },
  ...FOOD_TOOLS,
  ...CHORES_AND_REWARDS_TOOLS,
  ...TRAINING_TOOLS,
  ...MEETING_TOOLS,
];

const caller = { workosUserId: v.string(), area: v.optional(areaValidator) };

const NO_MEMBER = "This sign-in is no longer a Member of this Family";
async function callerIn(ctx: QueryCtx | MutationCtx, workosUserId: string, area: Area | undefined) {
  const agent = await agentFor(ctx, workosUserId);
  if (agent && area) await requireAccess(ctx, agent, area, "read");
  return agent;
}

const refusalIn = (err: unknown): string => {
  if (!(err instanceof ConvexError)) throw err;
  return typeof err.data === "string" ? err.data : JSON.stringify(err.data);
};

// Asked before each call: null for nobody of this Family. Convex keeps the answer until a
// row of it changes, so an Agent that calls on and on once it is refused reads nothing any
// more. For that the clock stays out of here, and a refusal is an answer.
//
// Off in every Area is how a Parent stops an Agent. Such a one gets no turn and takes nothing
// from what all share, also not with the tools that are about itself: all that it may hear is
// in here.
export type Look = null | { refused: string; whoIs?: Awaited<ReturnType<typeof whoIsAgent>> } | { memberId: Id<"members">; uses: Use[] };
export const look = internalQuery({
  args: caller,
  handler: async (ctx, { workosUserId, area }): Promise<Look> => {
    try {
      const agent = await callerIn(ctx, workosUserId, area);
      if (!agent) return null;
      if (!area && (await isOffEverywhere(ctx, agent))) return { refused: NO_ACCESS_YET, whoIs: await whoIsAgent(ctx, agent) };
      return { memberId: agent.member._id, uses: await allUses(ctx) };
    } catch (err) {
      return { refused: refusalIn(err) };
    }
  },
});

export const begin = internalMutation({
  args: caller,
  handler: async (ctx, { workosUserId, area }) => {
    const agent = await callerIn(ctx, workosUserId, area);
    if (!agent) throw new ConvexError(NO_MEMBER);
    return await beginCall(ctx, agent.member._id);
  },
});

// Runs a tool and ends its turn, with the bytes that it took. One that is refused or breaks
// wrote nothing, and what it read counts all the same.
type Ran = { answer: unknown } | { refused: string } | { broke: string };
const TOO_LATE = "This call took too long to begin, and another one had its turn since. Nothing was done. Call this again";
export const NOT_KNOWN = "This tool does not know one of the arguments, so it did nothing. Its input schema has all that it takes. A link is not among them: a person gives a Recipe its link, in the app";
export const run = internalMutation({
  args: { workosUserId: v.string(), arguments: v.string(), tool: v.string(), memberId: v.id("members"), turn: v.number() },
  handler: async (ctx, { tool: name, memberId, turn, workosUserId, arguments: json }): Promise<Ran> => {
    if (!(await hasTurn(ctx, memberId, turn))) return { refused: TOO_LATE };
    const tool = TOOLS.find((one) => one.name === name);
    if (!tool) throw new Error("No such tool");
    let ran: Ran;
    if (tool.isStrict && hasUnknown(tool.inputSchema, parseArguments(json))) ran = { refused: tool.notKnown ?? NOT_KNOWN };
    else {
      const args = tool.inputSchema ? { workosUserId, arguments: json } : { workosUserId };
      try {
        ran = { answer: "reads" in tool ? await ctx.runQuery(tool.reads, args) : await ctx.runMutation(tool.changes, args) };
      } catch (err) {
        ran = err instanceof ConvexError ? { refused: refusalIn(err) } : { broke: err instanceof Error ? err.message : String(err) };
      }
    }
    // A change counts twice, because an open page reads about the same rows again then.
    const took = (await bytesOf(ctx)) * ("reads" in tool ? 1 : 2);
    await endCall(ctx, memberId, turn, "answer" in ran ? (tool.countsFor ?? took) : took);
    return ran;
  },
});

export const lose = internalMutation({
  args: { memberId: v.id("members"), turn: v.number() },
  handler: async (ctx, { memberId, turn }) => await endCall(ctx, memberId, turn, LOST_BYTES),
});

// The Member and the turn of a call, once no other one runs. An AI client may send several
// at once, and each takes a moment, so they wait here for each other.
const WAITS_MS = [200, 400, 800, 1_600, 3_200, 6_400];
const TOO_MANY_AT_ONCE = "Other calls of the Family's Agents are still running. Nothing was done. Call this again in a moment, one call after another";
async function takeTurn(ctx: ActionCtx, who: { workosUserId: string; area?: Area }, first: Look): Promise<{ memberId: Id<"members">; turn: number }> {
  let now = first;
  for (const wait of [...WAITS_MS, null]) {
    if (now === null) throw new ConvexError(NO_MEMBER);
    if ("refused" in now) throw new ConvexError(now.refused);
    const refusal = refusalOf(now.uses, now.memberId, Date.now());
    if (refusal !== null) throw new ConvexError(refusal);
    const turn = isTaken(now.uses, Date.now()) ? null : await ctx.runMutation(internal.mcpDoor.begin, who);
    if (turn !== null) return { memberId: now.memberId, turn };
    if (wait === null) break;
    // Not all at the same moment again.
    await new Promise((resolve) => setTimeout(resolve, wait * (0.5 + Math.random() / 2)));
    now = await ctx.runQuery(internal.mcpDoor.look, who);
  }
  throw new ConvexError(TOO_MANY_AT_ONCE);
}

// A call of a tool. `first` is what look answered for it, which whoever has the request
// asks to know whether this is somebody of the Family. Each call that gets a turn counts, also
// one that is refused then.
export async function callTool(ctx: ActionCtx, workosUserId: string, first: Look, tool: AgentTool, args: Record<string, unknown>): Promise<unknown> {
  if (tool.name === WHO_AM_I && first && "refused" in first && first.whoIs) return first.whoIs;
  // Before its turn: this breaks on arguments that are too deep, and then no call was lost.
  const json = JSON.stringify(args);
  const mine = await takeTurn(ctx, { workosUserId, area: tool.area }, first);
  let ran: Ran;
  try {
    ran = await ctx.runMutation(internal.mcpDoor.run, { ...mine, workosUserId, tool: tool.name, arguments: json });
  } catch (err) {
    await ctx.runMutation(internal.mcpDoor.lose, mine);
    throw err;
  }
  if ("refused" in ran) throw new ConvexError(ran.refused);
  if ("broke" in ran) throw new Error(`The tool ${tool.name} broke: ${ran.broke}`);
  return ran.answer;
}
