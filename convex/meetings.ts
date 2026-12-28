// The public functions of the agenda of the Family Meeting, for Members in the app. What
// they do is in lib/meetings.ts, and meetings.test.ts calls every function here as every
// kind of caller, and looks at the whole answer.
//
// Convex gets nothing of an Agenda Item to check, because it logs the whole value that it
// refuses: a change takes its arguments unchecked, an id is any string, and no function
// declares `returns`.
import { v, type Validator } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import type { MoveItem } from "./lib/meetingRules";
import {
  addAgendaItem,
  changeAgendaItem,
  clearAgents as clearAllOfAgents,
  clearDay as clearTheDay,
  hasMeetings,
  leaveOut as leaveOneOut,
  moveAgendaItem,
  readAgenda,
  readAsked,
  readTalked,
  sawTakenOff as sawItTakenOff,
  setDay as setTheDay,
  takeBackAsk as takeBackOneAsk,
  takeOffAgendaItem,
  type AddAgendaItem,
  type ChangeAgendaItem,
  type ClearAgents,
  type LeaveOut,
  type SetDay,
  type TakeOffAgendaItem,
} from "./lib/meetings";

// Arguments that the app's code sees as T and Convex does not check. A handler takes
// them as unknown, so the compiler lets it do nothing but parse them.
const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

// Whether to show the way to Meetings.
export const isShown = query({
  args: {},
  handler: async (ctx) => await hasMeetings(ctx, await getCaller(ctx)),
});

export const agenda = query({
  args: {},
  handler: async (ctx) => await readAgenda(ctx, await getCaller(ctx)),
});

export const talked = query({
  args: {},
  handler: async (ctx) => await readTalked(ctx, await getCaller(ctx)),
});

export const add = mutation({
  args: unchecked<AddAgendaItem>(),
  handler: async (ctx, args: unknown) => await addAgendaItem(ctx, await getCaller(ctx), args),
});

export const change = mutation({
  args: unchecked<ChangeAgendaItem>(),
  handler: async (ctx, args: unknown) => await changeAgendaItem(ctx, await getCaller(ctx), args),
});

export const takeOff = mutation({
  args: unchecked<TakeOffAgendaItem>(),
  handler: async (ctx, args: unknown) => await takeOffAgendaItem(ctx, await getCaller(ctx), args),
});

// It was talked about or was not, a Parent takes it out, lets it back or settles it.
export const move = mutation({
  args: unchecked<MoveItem>(),
  handler: async (ctx, args: unknown) => await moveAgendaItem(ctx, await getCaller(ctx), args),
});

// Takes off what Agents put there, of what the caller saw.
export const clearAgents = mutation({
  args: unchecked<ClearAgents>(),
  handler: async (ctx, args: unknown) => await clearAllOfAgents(ctx, await getCaller(ctx), args),
});

// Somebody read that a Parent deleted something of theirs.
export const sawTakenOff = mutation({
  args: {},
  handler: async (ctx) => await sawItTakenOff(ctx, await getCaller(ctx)),
});

// What a waiting Proposal would write. Parents only.
export const asked = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await readAsked(ctx, await getCaller(ctx), proposalId),
});

export const takeBackAsk = mutation({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await takeBackOneAsk(ctx, await getCaller(ctx), proposalId),
});

export const setDay = mutation({
  args: unchecked<SetDay>(),
  handler: async (ctx, args: unknown) => await setTheDay(ctx, await getCaller(ctx), args),
});

export const clearDay = mutation({
  args: unchecked<{ version: number }>(),
  handler: async (ctx, args: unknown) => await clearTheDay(ctx, await getCaller(ctx), args),
});

export const leaveOut = mutation({
  args: unchecked<LeaveOut>(),
  handler: async (ctx, args: unknown) => await leaveOneOut(ctx, await getCaller(ctx), args),
});
