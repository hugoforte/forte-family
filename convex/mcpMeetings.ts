// The one MCP tool for Meetings (ADR-0024): an Agent puts something on the agenda of the
// Family Meeting, and learns nothing from it. It acts as the Agent of the Member a verified
// token names, and goes through the same door as the app (lib/meetings.ts): what waits for a
// Parent there waits here.
//
// It answers one of the two texts below, whatever is on the agenda and whether or not a
// Meeting is under way. An answer that depends on more than what the same Agent sent would
// tell it something of the Family, and so would what it takes of the daily budget: that is the
// same for each call. mcpMeetings.test.ts has all that it can say.
//
// Nothing here goes to a log. So the function declares no `returns`, and gets the arguments
// as one text: Convex logs what a validator refuses.
import { ConvexError, v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { agentFor } from "./lib/access";
import { allSeen } from "./lib/seen";
import type { AgentTool } from "./lib/mcp";
import { parseArguments } from "./lib/mcpArgs";
import { MAX_AGENDA_TEXT, MAX_OF_AGENT } from "./lib/meetingRules";
import { addForAgent } from "./lib/meetings";

const NOTES = {
  added: "It is on the agenda of the Family Meeting, where every Member of the Family can read it. This tool says nothing else of the agenda or of a Meeting: a person looks in the app.",
  proposed: "It is not on the agenda: it waits for a Parent as a Proposal. A Parent reads it, and once one says yes, every Member of the Family can read it. my_proposals shows what they decide.",
};

export const addAgendaItem = internalMutation({
  args: { workosUserId: v.string(), arguments: v.string() },
  handler: async (ctx, { workosUserId, arguments: json }) => {
    const agent = await agentFor(ctx, workosUserId);
    if (!agent) throw new ConvexError("This sign-in is no longer a Member of this Family");
    // Without the signs that nobody sees: whoever reads it at the table sees all that is there.
    const status = await addForAgent(ctx, agent, allSeen(parseArguments(json)));
    return { status, note: NOTES[status] };
  },
});

export const MEETING_TOOLS: readonly AgentTool[] = [
  {
    name: "add_agenda_item",
    description:
      "Puts one thing to talk about on the agenda of the Family Meeting. Before you call it, show the person the exact text and tell them this, and call it only once they agree: every Member of the Family can read it, Children too, as soon as it is there; the app says that an Agent put it there, and not whose, but where few in the Family have an Agent the others can tell. For something about a person in the Family, or something that the Parents should read first, do not call this: the person writes it in the app, where they choose who sees it. " +
      `At most ${MAX_OF_AGENT} in 7 days. This only writes. No tool here reads, changes or takes off what is on the agenda, or knows when a Meeting is: a person does that in the app.`,
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", minLength: 1, maxLength: MAX_AGENDA_TEXT, description: "What to talk about, in the person's own words: one line, as every Member of the Family will read it. A link is shown as plain text." } },
      required: ["text"],
      additionalProperties: false,
    },
    area: "meetings",
    isStrict: true,
    notKnown: "This tool takes the text and nothing else, so it did nothing. What it puts on the agenda is for every Member of the Family. What the Parents alone should read first, a person writes in the app",
    // More than nearly every call takes, and little of a day: 20 of them are a twelfth.
    countsFor: 50_000,
    changes: internal.mcpMeetings.addAgendaItem,
  },
];
