// The MCP tools for Chores and Rewards (ADR-0005). Each acts as the Agent of
// the Member a verified token names: reading needs the Agent's Access to the
// Area, and every change goes through applyOrPropose, so assigning a Chore
// and changing a Reward wait as Proposals whatever the Agent's Access, and a
// Child's Agent may only mark the Child's own Chores done.
import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { agentFor, requireAccess } from "./lib/access";
import { MAX_OPEN_CHORES } from "./lib/chores";
import type { McpTool } from "./lib/mcp";
import { formatMoney, toMinorUnits } from "./lib/money";
import { applyOrPropose } from "./lib/proposals";
import { REPEATS, type Repeats } from "./lib/repeat";
import { MAX_REWARDS, rewardFor } from "./lib/rewards";
import { allMembers } from "./members";

const HISTORY = 20;
const signIn = { workosUserId: v.string() };

async function agentWithRead(
  ctx: QueryCtx | MutationCtx,
  workosUserId: string,
) {
  const agent = await agentFor(ctx, workosUserId);
  if (!agent)
    throw new ConvexError("This sign-in is no longer a Member of this Family");
  await requireAccess(ctx, agent, "choresAndRewards", "read");
  return agent;
}

const iso = (at: number | undefined) =>
  at === undefined ? undefined : new Date(at).toISOString();

// A Child by name, as the Agent knows them from list_members.
async function childNamed(
  ctx: QueryCtx | MutationCtx,
  name: unknown,
): Promise<Doc<"members"> | undefined> {
  if (name === undefined || name === null || name === "") return undefined;
  if (typeof name !== "string") throw new ConvexError("for is a Child's name");
  const matches = (await allMembers(ctx)).filter(
    (m) =>
      m.role === "child" &&
      m.name.trim().toLowerCase() === name.trim().toLowerCase(),
  );
  if (matches.length === 0) throw new ConvexError(`No Child is called ${name}`);
  if (matches.length > 1)
    throw new ConvexError(`More than one Child is called ${name}`);
  return matches[0];
}

// An ISO 8601 time with its offset, such as 2026-12-24T18:00:00-05:00.
function parseDue(due: unknown): number | undefined {
  if (due === undefined || due === null || due === "") return undefined;
  if (
    typeof due !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(
      due,
    )
  ) {
    throw new ConvexError(
      "due is an ISO 8601 time with its offset, such as 2026-12-24T18:00:00-05:00",
    );
  }
  const at = Date.parse(due);
  if (Number.isNaN(at)) throw new ConvexError(`${due} is not a time`);
  return at;
}

function parseRepeats(repeats: unknown): Repeats {
  if (repeats === undefined || repeats === null) return "never";
  if (
    typeof repeats !== "string" ||
    !(REPEATS as readonly string[]).includes(repeats)
  ) {
    throw new ConvexError(`repeats is one of ${REPEATS.join(", ")}`);
  }
  return repeats as Repeats;
}

function parseAllowanceArg(raw: unknown) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw))
    throw new ConvexError(
      'allowance is { amount, currency }, such as { amount: "5.00", currency: "USD" }',
    );
  const { amount, currency } = raw as Record<string, unknown>;
  if (typeof amount !== "string" || typeof currency !== "string") {
    throw new ConvexError(
      'allowance is { amount, currency }, such as { amount: "5.00", currency: "USD" }',
    );
  }
  const code = currency.trim().toUpperCase();
  return { amount: toMinorUnits(amount, code), currency: code };
}

function toAgent(
  outcome: { status: "applied" } | { status: "proposed" },
): { status: "done" } | { status: "proposed"; note: string } {
  return outcome.status === "applied"
    ? { status: "done" }
    : {
        status: "proposed",
        note: "This waits for a Parent as a Proposal; my_proposals shows what they decide.",
      };
}

const agentOutcome = v.union(
  v.object({ status: v.literal("done") }),
  v.object({ status: v.literal("proposed"), note: v.string() }),
);

export const listChores = internalQuery({
  args: signIn,
  returns: v.object({
    chores: v.array(
      v.object({
        choreId: v.string(),
        title: v.string(),
        points: v.number(),
        for: v.string(),
        due: v.optional(v.string()),
        repeats: v.string(),
        status: v.string(),
        doneBy: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx, { workosUserId }) => {
    await agentWithRead(ctx, workosUserId);
    const names = new Map(
      (await allMembers(ctx)).map((m) => [m._id as string, m.name]),
    );
    const chores: Doc<"chores">[] = [];
    for (const status of ["open", "done"] as const) {
      chores.push(
        ...(await ctx.db
          .query("chores")
          .withIndex("by_status", (q) => q.eq("status", status))
          .take(MAX_OPEN_CHORES)),
      );
    }
    return {
      chores: chores.map((c) => ({
        choreId: c._id,
        title: c.title,
        points: c.points,
        for: c.assigneeId
          ? (names.get(c.assigneeId) ?? "a removed Member")
          : "any Child",
        due: iso(c.dueAt),
        repeats: c.repeats,
        status:
          c.status === "open" ? "to do" : "waiting for a Parent to confirm",
        doneBy: c.doneById ? names.get(c.doneById) : undefined,
      })),
    };
  },
});

export const addChore = internalMutation({
  args: { ...signIn, arguments: v.any() },
  returns: agentOutcome,
  handler: async (ctx, { workosUserId, arguments: a }) => {
    const agent = await agentWithRead(ctx, workosUserId);
    const child = await childNamed(ctx, a.for);
    const dueAt = parseDue(a.due);
    if (dueAt !== undefined && typeof a.timeZone !== "string")
      throw new ConvexError(
        "A Chore with a due time needs timeZone, such as America/New_York",
      );
    const outcome = await applyOrPropose(ctx, agent, "chore.add", {
      title: a.title,
      points: a.points,
      dueAt,
      repeats: parseRepeats(a.repeats),
      timeZone: typeof a.timeZone === "string" ? a.timeZone : "UTC",
      ...(child ? { assigneeId: child._id } : {}),
    });
    return toAgent(outcome);
  },
});

export const markChoreDone = internalMutation({
  args: { ...signIn, arguments: v.any() },
  returns: agentOutcome,
  handler: async (ctx, { workosUserId, arguments: a }) => {
    const agent = await agentWithRead(ctx, workosUserId);
    return toAgent(
      await applyOrPropose(ctx, agent, "chore.markDone", {
        choreId: a.choreId,
      }),
    );
  },
});

export const listRewards = internalQuery({
  args: signIn,
  returns: v.object({
    rewards: v.array(
      v.object({
        rewardId: v.string(),
        title: v.string(),
        points: v.number(),
        allowance: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx, { workosUserId }) => {
    await agentWithRead(ctx, workosUserId);
    const rewards = (await ctx.db.query("rewards").take(MAX_REWARDS)).sort(
      (a, b) => a.points - b.points || a.title.localeCompare(b.title),
    );
    return {
      rewards: rewards.map((r) => ({
        rewardId: r._id,
        title: r.title,
        points: r.points,
        allowance: r.allowance ? formatMoney(r.allowance) : undefined,
      })),
    };
  },
});

export const addReward = internalMutation({
  args: { ...signIn, arguments: v.any() },
  returns: agentOutcome,
  handler: async (ctx, { workosUserId, arguments: a }) => {
    const agent = await agentWithRead(ctx, workosUserId);
    const allowance = parseAllowanceArg(a.allowance);
    return toAgent(
      await applyOrPropose(ctx, agent, "reward.add", {
        title: a.title,
        points: a.points,
        ...(allowance ? { allowance } : {}),
      }),
    );
  },
});

// Changes only the fields given; allowance null takes the money off.
export const changeReward = internalMutation({
  args: { ...signIn, arguments: v.any() },
  returns: agentOutcome,
  handler: async (ctx, { workosUserId, arguments: a }) => {
    const agent = await agentWithRead(ctx, workosUserId);
    if (typeof a.rewardId !== "string")
      throw new ConvexError("rewardId is a Reward's id from list_rewards");
    const reward = await rewardFor(ctx, a.rewardId);
    const allowance =
      a.allowance === null
        ? undefined
        : a.allowance === undefined
          ? reward.allowance
          : parseAllowanceArg(a.allowance);
    return toAgent(
      await applyOrPropose(ctx, agent, "reward.edit", {
        rewardId: reward._id,
        version: reward.version,
        title: a.title ?? reward.title,
        points: a.points ?? reward.points,
        ...(allowance ? { allowance } : {}),
      }),
    );
  },
});

export const points = internalQuery({
  args: { ...signIn, child: v.optional(v.string()) },
  returns: v.object({
    points: v.array(v.object({ child: v.string(), points: v.number() })),
    history: v.optional(
      v.array(
        v.object({
          at: v.string(),
          amount: v.number(),
          balanceAfter: v.number(),
          note: v.string(),
        }),
      ),
    ),
  }),
  handler: async (ctx, { workosUserId, child }) => {
    await agentWithRead(ctx, workosUserId);
    const children = (await allMembers(ctx)).filter((m) => m.role === "child");
    const balances = [];
    for (const c of children) {
      const newest = await ctx.db
        .query("pointEntries")
        .withIndex("by_member", (q) => q.eq("memberId", c._id))
        .order("desc")
        .first();
      balances.push({ child: c.name, points: newest?.balanceAfter ?? 0 });
    }
    const named =
      child === undefined ? undefined : await childNamed(ctx, child);
    const history = named
      ? (
          await ctx.db
            .query("pointEntries")
            .withIndex("by_member", (q) =>
              q.eq("memberId", named._id as Id<"members">),
            )
            .order("desc")
            .take(HISTORY)
        ).map((e) => ({
          at: new Date(e._creationTime).toISOString(),
          amount: e.amount,
          balanceAfter: e.balanceAfter,
          note: e.note,
        }))
      : undefined;
    return { points: balances, ...(history ? { history } : {}) };
  },
});

const str = (description: string) => ({ type: "string", description });
const int = (description: string, minimum: number, maximum: number) => ({
  type: "integer",
  description,
  minimum,
  maximum,
});
const allowanceSchema = {
  type: ["object", "null"],
  description:
    'Money paid with the Reward, which makes it an Allowance, such as { "amount": "5.00", "currency": "USD" }.',
  properties: {
    amount: str("The amount, such as 5 or 2.50."),
    currency: str("An ISO 4217 code, such as USD or SEK."),
  },
  required: ["amount", "currency"],
  additionalProperties: false,
};

export function choresAndRewardsTools(
  ctx: ActionCtx,
  workosUserId: string,
): McpTool[] {
  return [
    {
      name: "list_chores",
      description:
        "The Chores to do and those waiting for a Parent to confirm: who each is for, its Points and when it is due.",
      run: () => ctx.runQuery(internal.mcpChores.listChores, { workosUserId }),
    },
    {
      name: "add_chore",
      description:
        "Add a Chore. Giving it to a Child, and any Chore from a Child's Agent, waits for a Parent as a Proposal.",
      inputSchema: {
        type: "object",
        properties: {
          title: str("What to do, such as Empty the dishwasher."),
          points: int(
            "The Points it earns once a Parent confirms it.",
            1,
            1000,
          ),
          for: str(
            "The Child's name, from list_members. Leave it out for a Chore any Child may do.",
          ),
          due: str(
            "When it is due: ISO 8601 with its offset, such as 2026-12-24T18:00:00-05:00.",
          ),
          repeats: {
            type: "string",
            enum: [...REPEATS],
            description: "How often it comes back once confirmed.",
          },
          timeZone: str(
            "The IANA time zone it repeats in, such as America/New_York. Needed with due.",
          ),
        },
        required: ["title", "points"],
        additionalProperties: false,
      },
      run: (args) =>
        ctx.runMutation(internal.mcpChores.addChore, {
          workosUserId,
          arguments: args,
        }),
    },
    {
      name: "mark_chore_done",
      description:
        "Mark a Chore done for the Child you are the Agent of. A Parent then confirms it and the Child earns its Points.",
      inputSchema: {
        type: "object",
        properties: { choreId: str("The Chore's id, from list_chores.") },
        required: ["choreId"],
        additionalProperties: false,
      },
      run: (args) =>
        ctx.runMutation(internal.mcpChores.markChoreDone, {
          workosUserId,
          arguments: args,
        }),
    },
    {
      name: "list_rewards",
      description:
        "The Rewards a Child can buy with Points, cheapest first; one with money is an Allowance.",
      run: () => ctx.runQuery(internal.mcpChores.listRewards, { workosUserId }),
    },
    {
      name: "add_reward",
      description:
        "Suggest a new Reward. It always waits for a Parent as a Proposal.",
      inputSchema: {
        type: "object",
        properties: {
          title: str("What the Child gets, such as Movie night."),
          points: int("What it costs in Points.", 1, 100000),
          allowance: allowanceSchema,
        },
        required: ["title", "points"],
        additionalProperties: false,
      },
      run: (args) =>
        ctx.runMutation(internal.mcpChores.addReward, {
          workosUserId,
          arguments: args,
        }),
    },
    {
      name: "change_reward",
      description:
        "Suggest a change to a Reward: only the fields you give change. It always waits for a Parent as a Proposal.",
      inputSchema: {
        type: "object",
        properties: {
          rewardId: str("The Reward's id, from list_rewards."),
          title: str("Its new name."),
          points: int("Its new cost in Points.", 1, 100000),
          allowance: {
            ...allowanceSchema,
            description: `${allowanceSchema.description} null takes the money off.`,
          },
        },
        required: ["rewardId"],
        additionalProperties: false,
      },
      run: (args) =>
        ctx.runMutation(internal.mcpChores.changeReward, {
          workosUserId,
          arguments: args,
        }),
    },
    {
      name: "points",
      description:
        "Every Child's Points, and with child, that Child's newest Points history.",
      inputSchema: {
        type: "object",
        properties: {
          child: str("A Child's name, from list_members, for their history."),
        },
        additionalProperties: false,
      },
      run: (args) =>
        ctx.runQuery(internal.mcpChores.points, {
          workosUserId,
          ...(typeof args.child === "string" ? { child: args.child } : {}),
        }),
    },
  ];
}
