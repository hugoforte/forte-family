// The Standing Items of the Family Meeting (glossary, ADR-0021): what the other Areas have
// for a Family that sits at a table. Nobody writes them, and nothing here keeps them: each is
// read from its Area at that moment, through the door of that Area, by a function there that
// asks for what every Member may see. So the phone of a Parent on the table shows what that of
// a Child shows. What Access keeps from the caller is null, as is a part with nothing in it
// and one that a Parent turned off: no answer says which of these it is.
//
// The Parents' Meeting has none of it. No function here takes a kind of Meeting.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { Caller } from "./access";
import { waitsToConfirm } from "./chores";
import { PARTS, type Part } from "./familyMeetingRules";
import { mealsForEveryone } from "./meals";
import { viewerWith } from "./meetings";
import { waitsToGive } from "./rewards";
import { countToBuy } from "./shopping";
import { comingForEveryone, DAYS_AHEAD, lateForEveryone, type AtTable, type TasksAtTable } from "./taskAccess";
import { parseTimeZone } from "./taskRules";

export const ONLY_A_PARENT_CHOOSES = "Only a Parent chooses what the Family Meeting shows";
export const NO_SUCH_PART = "The Meeting has no such part. Load the page again";

const settingOf = async (ctx: QueryCtx): Promise<Doc<"meetingParts"> | null> => await ctx.db.query("meetingParts").first();

// The answer of a part to somebody at the table.
async function partFor<T>(ctx: QueryCtx, caller: Caller, part: Part, read: () => Promise<T | null>): Promise<T | null> {
  await viewerWith(ctx, caller, "read");
  return (await settingOf(ctx))?.off.includes(part) ? null : await read();
}

function parseAtTable({ day, timeZone }: AtTable): AtTable {
  if (!Number.isInteger(day)) throw new ConvexError("day must be a whole number");
  return { day, timeZone: parseTimeZone(timeZone) };
}
const orNothing = (found: TasksAtTable | null) => (found && found.tasks.length > 0 ? found : null);

export const readComing = async (ctx: QueryCtx, caller: Caller, at: AtTable) => await partFor(ctx, caller, "coming", async () => orNothing(await comingForEveryone(ctx, caller, parseAtTable(at))));
export const readLate = async (ctx: QueryCtx, caller: Caller, at: AtTable) => await partFor(ctx, caller, "late", async () => orNothing(await lateForEveryone(ctx, caller, parseAtTable(at))));

// That something waits for a Parent, and nothing of what, whose, or how many.
export const readChores = async (ctx: QueryCtx, caller: Caller) =>
  await partFor(ctx, caller, "chores", async () => {
    const [toConfirm, toGive] = [await waitsToConfirm(ctx, caller), await waitsToGive(ctx, caller)];
    return toConfirm || toGive ? { toConfirm, toGive } : null;
  });

// Of the same days as the Tasks that are coming. A day has no time zone on the Meal Plan.
export const readMeals = async (ctx: QueryCtx, caller: Caller, { day }: Pick<AtTable, "day">) =>
  await partFor(ctx, caller, "meals", async () => await mealsForEveryone(ctx, caller, { first: day, last: day + DAYS_AHEAD }));

// Up to here the number is said. A Family that has more on its list needs none.
export const MOST_COUNTED = 20;
export const readShopping = async (ctx: QueryCtx, caller: Caller) =>
  await partFor(ctx, caller, "shopping", async () => {
    const toBuy = await countToBuy(ctx, caller, MOST_COUNTED);
    return toBuy && toBuy.count > 0 ? toBuy : null;
  });

// Whether there is something in any of them, for a Meeting that begins with nothing else.
export async function hasWeek(ctx: QueryCtx, caller: Caller, at: AtTable): Promise<boolean> {
  for (const read of [readComing, readLate, readChores, readMeals, readShopping]) if ((await read(ctx, caller, at)) !== null) return true;
  return false;
}

// --- Which of them the Family wants. ------------------------------------------------------

async function requireChooser(ctx: QueryCtx, caller: Caller): Promise<void> {
  if ((await viewerWith(ctx, caller, "read")).role !== "parent") throw new ConvexError(ONLY_A_PARENT_CHOOSES);
}

export async function readParts(ctx: QueryCtx, caller: Caller): Promise<{ off: Part[] }> {
  await requireChooser(ctx, caller);
  const off = (await settingOf(ctx))?.off ?? [];
  return { off: PARTS.filter((part) => off.includes(part)) };
}

// One at a time, so that two Parents who change two of them at once both have their way.
export async function setPart(ctx: MutationCtx, caller: Caller, { part, isOn }: { part: string; isOn: boolean }): Promise<{ status: "applied" }> {
  await requireChooser(ctx, caller);
  if (!PARTS.some((one) => one === part)) throw new ConvexError(NO_SUCH_PART);
  const row = await settingOf(ctx);
  const off = [...(row?.off ?? []).filter((one) => one !== part), ...(isOn ? [] : [part])];
  if (row) await ctx.db.patch("meetingParts", row._id, { off });
  else await ctx.db.insert("meetingParts", { off });
  return { status: "applied" };
}
