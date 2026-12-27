// What somebody asks the app to do with the Family's calendars (ADR-0013). Access says
// whether it goes on its way at once (lib/calendarChanges.ts), or waits for a Parent as a
// Proposal (lib/proposals.ts): a Child does alone what is about an Event for themselves
// alone, that nobody else had a hand in.
//
// Such a Proposal is about one calendar. Whoever does not see that calendar hears nothing
// of it: not that it waits, nor what a Parent answered. What was typed is in its arguments
// only, and shows beside "Approve" and on the Child's own page.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import { PROPOSAL_ANSWERED } from "./accessRules";
import { recordChangeIn } from "./activity";
import { calendarsOf, CHANGED_SINCE, isSeenByAParent, namesOf, NO_SUCH_CALENDAR, NOT_TO_CHANGE, openForWish, requireViewer } from "./calendarAccess";
import { knownFrom, parseAsked, parseChange, parseWanted, withFields, type AskedEvent, type WantedEvent } from "./calendarAsks";
import { beforeAndAfter, isForgotten, isInActivity, judge, putChange, readyToAdd, readyToChange, readyToDelete, statusOf, writeOfProposal, type ChangeId, type Told, type Write } from "./calendarChanges";
import { shown } from "./calendarHistory";
import { KEPT_FOR_DAYS } from "./calendarRules";
import { EMPTIED_ARGS, MAX_WAITING_PER_PROPOSER, propose, TOO_LATE, type ProposalKind } from "./proposals";

type Wish = Doc<"proposals">;
type WishId = Id<"proposals">;

// What the app sends. Nothing has checked it when it comes. `ask` says that the button
// asked a Parent: a tap on another one is never turned into a wish.
export type AddArgs = { calendarId: string; event: AskedEvent; ask?: boolean };
export type ChangeArgs = { eventId: string; version: string; event: WantedEvent; ask?: boolean };

const partsOf = (raw: unknown) => (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
const textOf = (raw: unknown): string => (typeof raw === "string" ? raw : "");
const eventFrom = ({ eventId, version }: Record<string, unknown>) => ({ eventId: textOf(eventId), version: textOf(version) });

type AskName = "add" | "change" | "delete";
// `ready` gives the write that it stands for, or refuses, as things are now.
type Kind<Args> = ProposalKind<Args> & { ask: AskName; ready: (ctx: QueryCtx, asking: Caller, args: Args) => Promise<Write> };

// `words` and whom the Event is for are all that a Parent hears before they look, and all
// that the Activity gets.
const wish = <Args>(ask: AskName, words: string, parse: Kind<Args>["parse"], ready: Kind<Args>["ready"]): Kind<Args> => ({
  ask,
  area: "calendar",
  // What Access judges it as depends on the Event, so doOrAsk asks that, and it alone.
  operation: "delete",
  check: () => Promise.reject(new Error("An Event is asked for through calendarWishes.ts")),
  parse,
  ready,
  summarize: async (args, ctx, caller) => {
    const { asked, before } = await ready(ctx, caller, args);
    const names = (await namesOf(ctx))((asked ?? before)!.memberIds).map(({ name }) => name);
    return `${words}${asked?.repeats ? " that repeats" : ""} for ${new Intl.ListFormat("en-US").format(names) || "the whole Family"}`;
  },
  apply: async (ctx, args, proposer, proposalId) => {
    const write = await ready(ctx, proposer, args).catch((err: unknown) => {
      // These two are words for whoever asked.
      throw err instanceof ConvexError && [NO_SUCH_CALENDAR, NOT_TO_CHANGE].includes(err.data as string) ? new ConvexError(TOO_LATE) : err;
    });
    await putChange(ctx, proposer, { ...write, proposalId });
  },
});

export const EVENT_WISHES = {
  "event.add": wish<{ calendarId: string; event: AskedEvent }>(
    "add",
    "Add an Event",
    (raw) => ({ calendarId: textOf(partsOf(raw).calendarId), event: parseAsked(partsOf(raw).event) }),
    (ctx, asking, { calendarId, event }) => readyToAdd(ctx, asking, calendarId, event),
  ),
  "event.change": wish<{ eventId: string; version: string; event: WantedEvent }>(
    "change",
    "Change an Event",
    (raw) => ({ ...eventFrom(partsOf(raw)), event: parseWanted(partsOf(raw).event) }),
    (ctx, asking, { eventId, version, event }) => readyToChange(ctx, asking, eventId, version, event),
  ),
  "event.delete": wish<{ eventId: string; version: string }>(
    "delete",
    "Delete an Event",
    (raw) => eventFrom(partsOf(raw)),
    (ctx, asking, { eventId, version }) => readyToDelete(ctx, asking, eventId, version),
  ),
};
type WishKind = keyof typeof EVENT_WISHES;
const kindOf = ({ kind }: { kind: string }) => EVENT_WISHES[kind as WishKind] as Kind<any>;

export const ASK_FIRST = "A Parent has to say yes to that. Close the app, open it again, and ask a Parent there.";
export const NOBODY_TO_ASK = "No Parent sees this calendar in the app, so nobody could say yes here. Talk to a Parent about it.";
export const ASKED_ALREADY = "You asked a Parent about this Event already. Wait for the answer, or take that back first.";

export type Asked = { changeId: ChangeId; proposalId?: undefined } | { proposalId: WishId; changeId?: undefined };

// The one way for a person to have an Event added, changed or deleted.
async function doOrAsk(ctx: MutationCtx, asking: Caller, name: WishKind, raw: unknown): Promise<Asked> {
  const { memberId } = await requireViewer(ctx, asking);
  const kind = kindOf({ kind: name });
  const args = kind.parse(raw);
  const write = await kind.ready(ctx, asking, args);
  if ((await judge(ctx, asking, write)) === "allow") return { changeId: await putChange(ctx, asking, write) };
  if (partsOf(raw).ask !== true) throw new ConvexError(ASK_FIRST);
  if (!(await isSeenByAParent(ctx, write.calendarId))) throw new ConvexError(NOBODY_TO_ASK);
  // Of two about one Event, a yes to the first would make the other too late.
  const waiting = await wishesOf(ctx, memberId as Id<"members">, "pending");
  if (args.eventId !== undefined && waiting.some((one) => argsOf(one).eventId === args.eventId)) throw new ConvexError(ASKED_ALREADY);
  return { proposalId: await propose(ctx, asking, name, kind, args, write.calendarId) };
}
export const addEvent = (ctx: MutationCtx, asking: Caller, args: unknown): Promise<Asked> => doOrAsk(ctx, asking, "event.add", args);
export const changeEvent = (ctx: MutationCtx, asking: Caller, args: unknown): Promise<Asked> => doOrAsk(ctx, asking, "event.change", args);
export const deleteEvent = (ctx: MutationCtx, asking: Caller, args: unknown): Promise<Asked> => doOrAsk(ctx, asking, "event.delete", args);

// --- Who hears of one. ------------------------------------------------------

// Whether a Member hears of a Proposal: of each that is about no calendar, and of those
// about a calendar that they see.
export async function heardBy(ctx: QueryCtx, member: Doc<"members">): Promise<(proposal: Pick<Wish, "calendarId">) => boolean> {
  const seen = await calendarsOf(ctx, member);
  return ({ calendarId }) => calendarId === undefined || seen.has(calendarId);
}

// Every Parent reads the Activity.
export const isInActivityOfAll = async (ctx: QueryCtx, { calendarId }: Pick<Wish, "calendarId">): Promise<boolean> => calendarId === undefined || (await isInActivity(ctx, calendarId));

// --- What a wish is about, for the Parent who decides and for the Child. ----

const ANSWERS_SHOWN = 20;

const argsOf = ({ args }: Wish) => JSON.parse(args) as { eventId?: string; version?: string; event?: WantedEvent };

const wishesOf = async (ctx: QueryCtx, memberId: Id<"members">, status: Wish["status"]): Promise<Wish[]> =>
  await ctx.db
    .query("proposals")
    .withIndex("by_proposer_status", (q) => q.eq("proposerKind", "member").eq("proposerId", memberId).eq("status", status))
    .order("desc")
    .filter((q) => q.eq(q.field("area"), "calendar"))
    .take(status === "pending" ? MAX_WAITING_PER_PROPOSER : ANSWERS_SHOWN);

// Whether a yes could do it still. "changed": the Event is another one than the Child
// saw. "gone": it is not there any more, or the app may no longer do that for them.
async function standing(ctx: QueryCtx, one: Wish): Promise<Content["stands"]> {
  const member = one.proposerId && (await ctx.db.get("members", one.proposerId));
  if (!member || one.args === EMPTIED_ARGS) return "gone";
  const kind = kindOf(one);
  try {
    await kind.ready(ctx, { kind: "member", member }, kind.parse(JSON.parse(one.args)));
    return "open";
  } catch (err) {
    if (!(err instanceof ConvexError)) throw err;
    return err.data === CHANGED_SINCE ? "changed" : "gone";
  }
}

type Shown = ReturnType<typeof shown>;
type Content = { calendar: NonNullable<Awaited<ReturnType<typeof openForWish>>>["calendar"]; stands: "open" | "changed" | "gone"; eventId?: string; now?: Shown; then?: Shown; isOccurrence?: boolean };

// The Event as it is now, and as the Child wants it, for whoever sees its calendar.
async function contentOf(ctx: QueryCtx, asking: Caller, one: Wish): Promise<Content | null> {
  const { eventId, event: wanted } = argsOf(one);
  const open = await openForWish(ctx, asking, one.calendarId!, eventId);
  if (!open) return null;
  const { c, names, calendar, event } = open;
  const { ask } = kindOf(one);
  const stands = await standing(ctx, one);
  const say = (told: Told) => shown(told, c, names);
  if (ask === "add" && wanted) return { calendar, stands, then: say(beforeAndAfter({ kind: ask, externalId: "", asked: parseAsked(wanted) as Write["asked"] }).now!) };
  if (!event) return { calendar, stands };
  const known = knownFrom(event.externalId, event.version, event);
  // What the Child wants is all that their form had, also where somebody changed the
  // Event since.
  const then = wanted && say(withFields(known, parseChange({ ...wanted, title: wanted.title ?? event.title }, event, c.timeZone).fields));
  return { calendar, stands, eventId: event._id, now: say(known), then, isOccurrence: event.seriesId !== undefined };
}

export const NO_SUCH_WISH = "There is no such question, or it is not for you";

async function wishOf(ctx: QueryCtx, asking: Caller, proposalId: string): Promise<Wish> {
  const id = ctx.db.normalizeId("proposals", proposalId);
  const one = id && (await ctx.db.get("proposals", id));
  if (!one?.calendarId || !(await openForWish(ctx, asking, one.calendarId))) throw new ConvexError(NO_SUCH_WISH);
  return one;
}

// What a waiting Proposal is about, for a Parent who sees its calendar; and once it is
// answered, what became of the write that a yes made.
export async function readProposed(ctx: QueryCtx, asking: Caller, proposalId: string) {
  const { role } = await requireViewer(ctx, asking);
  if (role !== "parent") throw new ConvexError("Only a Parent decides what a Child asks for");
  const one = await wishOf(ctx, asking, proposalId);
  if (one.status !== "pending") return { isAnswered: true as const, write: await writeFor(ctx, one) };
  return { isAnswered: false as const, ask: kindOf(one).ask, ...(await contentOf(ctx, asking, one))! };
}

async function writeFor(ctx: QueryCtx, { _id }: Wish) {
  const last = await writeOfProposal(ctx, _id);
  return last ? { changeId: last._id, status: await statusOf(ctx, last), reason: last.reason, mayTryAgain: !isForgotten(last) } : undefined;
}

// What a Member asked a Parent for in the Calendar, the newest first: all that waits, and
// what was answered in the last days, with what became of it. Nothing about a calendar
// that they do not see any more.
export async function readWishes(ctx: QueryCtx, asking: Caller) {
  const { memberId } = await requireViewer(ctx, asking);
  const own = (await Promise.all((["pending", "approved", "declined"] as const).map((status) => wishesOf(ctx, memberId as Id<"members">, status)))).flat();
  const since = Date.now() - KEPT_FOR_DAYS * 24 * 60 * 60_000;
  const wishes = await Promise.all(
    own.map(async (one) => {
      const { _id, _creationTime: at, status, summary, decidedByName, decidedAt } = one;
      const head = { _id, at, status, summary, ask: kindOf(one).ask };
      if (status === "pending") {
        const content = await contentOf(ctx, asking, one);
        return content ? [{ ...head, ...content, decidedByName, write: undefined }] : [];
      }
      const open = decidedAt! > since && (await openForWish(ctx, asking, one.calendarId!));
      if (!open) return [];
      // What was typed went with the answer. Of a yes, the write has it.
      const last = await writeOfProposal(ctx, _id);
      const { was, now } = last && open.hasWords ? beforeAndAfter(last) : {};
      const say = (told: Told | undefined) => told && shown(told, open.c, open.names);
      const isOccurrence = open.hasWords && last?.before?.seriesId !== undefined;
      return [{ ...head, decidedByName, calendar: open.calendar, stands: undefined, eventId: undefined, now: say(was), then: say(now), isOccurrence, write: await writeFor(ctx, one) }];
    }),
  );
  return wishes.flat().sort((a, b) => b.at - a.at);
}

// Takes back what the caller asked for, while no Parent has answered. It changes no
// Event, so it takes no more Access than to see.
export async function takeWishBack(ctx: MutationCtx, asking: Caller, proposalId: string): Promise<void> {
  const { memberId } = await requireViewer(ctx, asking);
  const one = await wishOf(ctx, asking, proposalId);
  if (one.proposerKind !== "member" || one.proposerId !== memberId) throw new ConvexError(NO_SUCH_WISH);
  if (one.status !== "pending") throw new ConvexError(PROPOSAL_ANSWERED);
  await ctx.db.delete("proposals", one._id);
  // The Activity says that they asked, so it says this too.
  if (await isInActivityOfAll(ctx, one)) await recordChangeIn(ctx, "calendar", "event.changed", asking, undefined, "took back what they asked for in the Calendar");
}

// --- For the copy (lib/calendarCopy.ts). ------------------------------------

const waitingWishes = async (ctx: MutationCtx): Promise<Wish[]> =>
  await ctx.db
    .query("proposals")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .filter((q) => q.eq(q.field("area"), "calendar"))
    .collect();

// Of Events that are gone or private now, nothing stays of what somebody typed about
// them. The Proposals wait on, and can only be declined or taken back.
export async function emptyWishesAbout(ctx: MutationCtx, eventIds: readonly (string | undefined)[]): Promise<void> {
  if (eventIds.length === 0) return;
  for (const one of await waitingWishes(ctx)) if (eventIds.includes(argsOf(one).eventId)) await ctx.db.patch("proposals", one._id, { args: EMPTIED_ARGS });
}

// The waiting ones about a calendar that goes from the app: nobody could see them again.
export async function dropWishesOn(ctx: MutationCtx, calendarId: string): Promise<void> {
  for (const one of await waitingWishes(ctx)) if (one.calendarId === calendarId) await ctx.db.delete("proposals", one._id);
}
