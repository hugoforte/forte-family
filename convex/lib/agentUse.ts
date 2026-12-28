// How much the Agents do with all their tools: enough for a Family that talks to them all
// day, no more than a person can look through when it went wrong, and no more reading and
// writing than the plan that the app runs on bears. Counted for the Agent of each Member
// apart, whatever became of a call, but for the bytes: the app of the whole Family lives on
// those, so its Agents share them. Only mcpDoor.ts lets a call begin.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

export const MAX_CALLS_A_MINUTE = 30;
export const MAX_CALLS = 400;
export const MAX_ITEMS_A_DAY = 150;
export const MAX_MEALS_A_DAY = 42;
export const MAX_RECIPES_A_DAY = 20;
// Read and written, of all Agents together. The free plan has 1 GB in a month, and this
// leaves more than half of it to the pages.
export const MAX_BYTES_A_DAY = 12_000_000;
// What the counting itself takes for one call, which no function can see of itself: more
// than Convex's own backend says (about 3 KB), because that also has some bytes for each
// row that a tool reads, which the tool does not see.
export const CALL_BYTES = 8_000;
// What a call that broke off counts for, because nobody knows what it read. Hardly one
// reads more.
export const LOST_BYTES = 3_000_000;
// How long a call has its turn when its end never comes.
const TURN_MS = 30_000;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export type Use = Omit<Doc<"agentUse">, "_id" | "_creationTime">;
type Did = Partial<Pick<Use, "itemsPut" | "mealsPlanned" | "recipesAdded">>;

// The row as it is in this minute and on this day.
function asOfNow(row: Use | null | undefined, memberId: Id<"members">, now: number): Use {
  const [minute, day] = [Math.floor(now / MINUTE_MS), Math.floor(now / DAY_MS)];
  const today = row?.day === day ? row : { calls: 0, itemsPut: 0, mealsPlanned: 0, recipesAdded: 0, bytes: 0 };
  return {
    memberId,
    minute,
    callsInMinute: row?.minute === minute ? row.callsInMinute : 0,
    day,
    calls: today.calls,
    itemsPut: today.itemsPut,
    mealsPlanned: today.mealsPlanned,
    recipesAdded: today.recipesAdded,
    bytes: today.bytes,
    turn: row?.turn ?? 0,
  };
}

// Whether a call of this Agent broke off: its turn is over, and its end never came.
const isLost = ({ turn }: Use, now: number): boolean => turn !== 0 && turn <= now;

// What all Agents took of that day by now, with those calls that broke off.
const bytesOn = (uses: readonly Use[], day: number, now: number): number => uses.reduce((sum, row) => sum + (row.day === day ? row.bytes + (isLost(row, now) ? LOST_BYTES : 0) : 0), 0);

// When a day's limit ends, so that the Agent can say it.
function untilTomorrow(now: number): string {
  const left = DAY_MS - (now % DAY_MS);
  const [count, unit] = left > HOUR_MS ? [Math.ceil(left / HOUR_MS), "hour"] : [Math.ceil(left / MINUTE_MS), "minute"];
  return `This works again after midnight UTC, in about ${count} ${unit}${count === 1 ? "" : "s"}. Until then a person can do it in the app`;
}

// Why this Agent makes no further call now, or null when it may. `uses` are the rows of all
// Agents of the Family.
export function refusalOf(uses: readonly Use[], memberId: Id<"members">, now: number): string | null {
  const { callsInMinute, calls, day } = asOfNow(uses.find((row) => row.memberId === memberId), memberId, now);
  if (calls >= MAX_CALLS) return `An Agent uses these tools at most ${MAX_CALLS} times on one day (UTC). Nothing was done. ${untilTomorrow(now)}. Call no tool of this server before then: each answers the same`;
  if (bytesOn(uses, day, now) >= MAX_BYTES_A_DAY) return `The Agents of the Family looked up as much as they may on one day (UTC). Nothing was done. ${untilTomorrow(now)}. Call no tool of this server before then: each answers the same`;
  if (callsInMinute >= MAX_CALLS_A_MINUTE) return `An Agent uses these tools at most ${MAX_CALLS_A_MINUTE} times in a minute. Nothing was done. Wait a minute, and send many Items in one call`;
  return null;
}

// The Members whose Agent met a limit of a day, each with that day. One that all share is
// met by each Agent that did something on that day. `from` is the time from which on that is
// so: 0, or when a turn is over, if its call does not end before. Nothing is written then, so
// whoever shows this has to look at the clock.
export function limitsMetIn(uses: readonly Use[]): { memberId: Id<"members">; day: number; from: number }[] {
  const times = [0, ...uses.map(({ turn }) => turn)].sort((a, b) => a - b);
  return uses.flatMap(({ memberId, day, calls }) => {
    const from = calls >= MAX_CALLS ? 0 : times.find((now) => bytesOn(uses, day, now) >= MAX_BYTES_A_DAY);
    return from === undefined ? [] : [{ memberId, day, from }];
  });
}

const useOf = async (ctx: QueryCtx, memberId: Id<"members">) =>
  await ctx.db
    .query("agentUse")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

// When the Agent last called a tool, to the minute, or null when nobody counted one.
export async function lastUseOf(ctx: QueryCtx, memberId: Id<"members">): Promise<number | null> {
  const row = await useOf(ctx, memberId);
  return row && row.minute * MINUTE_MS;
}

// One row for each Member at most, so all of them are a few.
export const allUses = async (ctx: QueryCtx): Promise<Use[]> => (await ctx.db.query("agentUse").collect()).map(({ _id, _creationTime, ...use }) => use);

// What this function read and wrote until now, also in one that it called and that was
// refused.
export async function bytesOf(ctx: MutationCtx): Promise<number> {
  const { bytesRead, bytesWritten } = await ctx.meta.getTransactionMetrics();
  return bytesRead.used + bytesWritten.used;
}

async function keep(ctx: MutationCtx, use: Use): Promise<void> {
  const row = await useOf(ctx, use.memberId);
  if (row) await ctx.db.replace("agentUse", row._id, use);
  else await ctx.db.insert("agentUse", use);
}

// The Agents of the Family take turns, one call at a time. Of several at once each would
// count on the same room, and Convex would run those again that write what another one
// reads, which nobody could count.
export const isTaken = (uses: readonly Use[], now: number): boolean => uses.some(({ turn }) => turn > now);

// A call begins, and counts. Gives back its turn, or null while another one has it.
export async function beginCall(ctx: MutationCtx, memberId: Id<"members">): Promise<number | null> {
  const now = Date.now();
  const uses = await allUses(ctx);
  const refusal = refusalOf(uses, memberId, now);
  if (refusal !== null) throw new ConvexError(refusal);
  if (isTaken(uses, now)) return null;
  for (const lost of uses.filter((row) => isLost(row, now))) await endCall(ctx, lost.memberId, lost.turn, LOST_BYTES);
  const use = asOfNow(await useOf(ctx, memberId), memberId, now);
  const turn = now + TURN_MS;
  await keep(ctx, { ...use, calls: use.calls + 1, callsInMinute: use.callsInMinute + 1, bytes: use.bytes + CALL_BYTES, turn });
  return turn;
}

// Whether that is still the turn of this Agent, so that a call which comes after its time
// does nothing once another one has begun.
export const hasTurn = async (ctx: QueryCtx, memberId: Id<"members">, turn: number): Promise<boolean> => (await useOf(ctx, memberId))?.turn === turn;

export async function endCall(ctx: MutationCtx, memberId: Id<"members">, turn: number, took: number): Promise<void> {
  const row = await useOf(ctx, memberId);
  // Another one had to begin before this came, and counted it as one that broke off.
  if (row?.turn !== turn) return;
  await ctx.db.patch("agentUse", row._id, { bytes: row.bytes + took, turn: 0 });
}

// What a call put there. Refuses, and with it all that the same mutation did, when that is
// too much.
export async function countUse(ctx: MutationCtx, memberId: Id<"members">, did: Did): Promise<void> {
  const now = Date.now();
  const was = asOfNow(await useOf(ctx, memberId), memberId, now);
  const use = { ...was, itemsPut: was.itemsPut + (did.itemsPut ?? 0), mealsPlanned: was.mealsPlanned + (did.mealsPlanned ?? 0), recipesAdded: was.recipesAdded + (did.recipesAdded ?? 0) };
  if (use.itemsPut > MAX_ITEMS_A_DAY) throw new ConvexError(`An Agent puts at most ${MAX_ITEMS_A_DAY} Items on the Shopping List on one day (UTC). Nothing of this call was put there. ${untilTomorrow(now)}`);
  if (use.mealsPlanned > MAX_MEALS_A_DAY) throw new ConvexError(`An Agent plans at most ${MAX_MEALS_A_DAY} Meals on one day (UTC). This one is not planned. ${untilTomorrow(now)}`);
  if (use.recipesAdded > MAX_RECIPES_A_DAY) throw new ConvexError(`An Agent adds at most ${MAX_RECIPES_A_DAY} Recipes on one day (UTC). This one is not saved. ${untilTomorrow(now)}`);
  await keep(ctx, use);
}

export async function forgetUseOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const row = await useOf(ctx, memberId);
  if (row) await ctx.db.delete("agentUse", row._id);
}
