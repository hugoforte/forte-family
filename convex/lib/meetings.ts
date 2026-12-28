// The agenda of the Family Meeting (glossary, ADR-0019): the only code that reads or
// writes its tables. What an Agenda Item may say, who sees it and who does what with it
// is in meetingRules.ts.
//
// To everybody but whoever brought it, an Item that everyone sees has no name, no time, no
// order that means anything and no ID of its row: a row's ID holds the day on which it was
// made. One for the Parents first is nothing to anybody but the Parents and whoever
// brought it: a Child's question never even reads its row, so nothing on their page moves
// when one comes.
//
// Nothing here goes to a log, and no refusal says what somebody wrote: Convex logs a
// refusal.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { allMembers, MAX_MEMBERS } from "../members";
import { levelFor, requireAccess, type Caller } from "./access";
import { PROPOSAL_ANSWERED, type Change, type Decision } from "./accessRules";
import { recordChangeIn } from "./activity";
import {
  daysAhead,
  isAsSent,
  isForEveryone,
  isOfAgent,
  isTheirs,
  MAX_OF_AGENT,
  MAX_OPEN_OF_ONE,
  MAX_TALKED,
  mayClear,
  mayDo,
  maySee,
  movedBy,
  newKey,
  OF_AGENT_MS,
  parseAgendaItem,
  parseKeyAndVersion,
  parseMeetingTime,
  parseMove,
  SAY_TAKEN_OFF_MS,
  takesPlaceOfAgent,
  versionAfter,
  type AgendaFields,
  type AgendaMove,
  type Deed,
  type MeetingDays,
  type MeetingTime,
  type ShownTo,
  type Viewer,
} from "./meetingRules";
import { isFamilyAtTheTable } from "./meetingUnderWay";
import { parentIds, sendTo } from "./notify";
import { asObject } from "./parse";
import { applyOrPropose, isAskedAlready, waitingOf, type ProposalKind } from "./proposals";

type Row = Doc<"agendaItems">;
type Member = Doc<"members">;

// The caller's part of each change. `version` is that of the Item they saw.
export type AddAgendaItem = AgendaFields;
export type TakeOffAgendaItem = { key: string; version: number };
export type ChangeAgendaItem = AgendaFields & TakeOffAgendaItem;
export type SetDay = MeetingTime & { version: number };

export const NO_AGENT = "An Agent does nothing in Meetings but put something on the agenda";
export const ONLY_AN_AGENT = "Only the Agent of a Member brings something this way";
export const NO_SUCH_AGENDA_ITEM = "This is not on the agenda any more";
export const AGENDA_ITEM_CHANGED = "This changed since. Look at it again";
export const NOT_YOURS = "Only whoever brought this changes it or takes it off";
export const NOT_THEIRS = "Only whoever brought this does that, or a Parent";
export const NOT_NOW = "This cannot be done with it any more. Look at it again";
export const ASK_A_PARENT = "Your Access to Meetings is Suggest. Ask a Parent to do this";
export const ONLY_A_PARENT_SETS = "Only a Parent sets the day of the Family Meeting";
export const DAY_CHANGED = "The day of the Family Meeting changed since. Look at it again";
export const ONLY_A_PARENT_DECIDES = "Only a Parent decides a Proposal";
const NOT_ASKED = "This Proposal is not about the agenda, or was decided already";

// --- Who asks. -----------------------------------------------------------------------

// No Agent, whatever its Access: what an Agent reads leaves the Family.
function memberOf(caller: Caller): Member {
  if (caller.kind !== "member") throw new ConvexError(NO_AGENT);
  return caller.member;
}

// For the one thing that the Agent of a Member does, which reads nothing (addForAgent).
function agentsMember(caller: Caller): Member {
  if (caller.kind !== "agent") throw new ConvexError(ONLY_AN_AGENT);
  return caller.member;
}

export async function viewerWith(ctx: QueryCtx, caller: Caller, operation: "read" | "doOwn"): Promise<Viewer & { member: Member; memberId: Id<"members"> }> {
  const member = memberOf(caller);
  await requireAccess(ctx, caller, "meetings", operation);
  return { member, memberId: member._id, role: member.role, level: await levelFor(ctx, caller, "meetings") };
}

export async function hasMeetings(ctx: QueryCtx, caller: Caller): Promise<boolean> {
  return (await levelFor(ctx, { kind: "member", member: memberOf(caller) }, "meetings")) !== "off";
}

// --- Reading. ------------------------------------------------------------------------

export type ShownItem = {
  key: string;
  text: string;
  isYours: boolean;
  may: Deed[];
  // For whoever does something with it, and not for the others: it says how often it was
  // changed.
  version?: number;
  // A Parent wants to talk about it first.
  isApart?: true;
  // Who brought it: only of what was written for the Parents, and only to them.
  from?: string;
};

function shown(viewer: Viewer, row: Row, nameOf?: ReadonlyMap<Id<"members">, string>): ShownItem {
  const may = mayDo(viewer, row);
  const isYours = isTheirs(viewer, row);
  const from = nameOf && !isYours && row.status === "open" && !isForEveryone(row) && row.addedBy ? nameOf.get(row.addedBy) : undefined;
  return {
    key: row.key,
    text: row.text,
    isYours,
    may,
    ...(may.length > 0 && { version: row.version }),
    ...(row.status === "apart" && { isApart: true as const }),
    ...(from !== undefined && { from }),
  };
}

// The key of an Item is made by chance, so this order says nothing of who came first.
const byKey = (a: Row, b: Row) => (a.key < b.key ? -1 : 1);

// All that may wait: the places of each Member and of the Agent of each. Were it less, the
// newest would not be shown, and that may be what a person wrote. Worked out when asked:
// members.ts imports this file too, so while it loads there may be no MAX_MEMBERS yet.
const mostOnAgenda = () => 2 * MAX_MEMBERS * MAX_OPEN_OF_ONE;
export const openForEveryone = async (ctx: QueryCtx): Promise<Row[]> =>
  await ctx.db
    .query("agendaItems")
    .withIndex("by_shownTo_status", (q) => q.eq("shownTo", "everyone").eq("status", "open"))
    .take(mostOnAgenda());

const ofMember = async (ctx: QueryCtx, memberId: Id<"members">, status: string): Promise<Row[]> =>
  await ctx.db
    .query("agendaItems")
    .withIndex("by_addedBy_status", (q) => q.eq("addedBy", memberId).eq("status", status))
    // Theirs and those of their Agent, and more than both may have.
    .take(1000);

const allOfParents = async (ctx: QueryCtx): Promise<Row[]> =>
  await ctx.db
    .query("agendaItems")
    .withIndex("by_shownTo_status", (q) => q.eq("shownTo", "parents"))
    .take(mostOnAgenda());

// What is for the Parents first: all of it for a Parent, and for a Child what they brought.
async function ofParents(ctx: QueryCtx, viewer: Viewer & { memberId: Id<"members"> }): Promise<Row[]> {
  const rows = viewer.role === "parent" ? await allOfParents(ctx) : [...(await ofMember(ctx, viewer.memberId, "open")), ...(await ofMember(ctx, viewer.memberId, "apart"))];
  return rows.filter((row) => !isForEveryone(row));
}

const daysRow = async (ctx: QueryCtx): Promise<Doc<"meetingSettings"> | null> => await ctx.db.query("meetingSettings").first();
// When the Meeting is, for the pages of the Meeting itself, which do not ask for the agenda:
// that holds what is for the Parents first.
export async function readMeetingDays(ctx: QueryCtx): Promise<MeetingDays | null> {
  const days = await daysRow(ctx);
  return days && { weekday: days.weekday, minutes: days.minutes, timeZone: days.timeZone, leftOut: days.leftOut };
}

export async function readAgenda(ctx: QueryCtx, caller: Caller) {
  const viewer = await viewerWith(ctx, caller, "read");
  const isParent = viewer.role === "parent";
  const names = isParent ? new Map((await allMembers(ctx)).map(({ _id, name }) => [_id, name])) : undefined;
  const days = await daysRow(ctx);
  const add: Decision = viewer.level === "see" ? "refuse" : viewer.level === "suggest" ? "propose" : "allow";
  return {
    ...(days && { days: { weekday: days.weekday, minutes: days.minutes, timeZone: days.timeZone, leftOut: days.leftOut, version: days.version } }),
    maySetDay: isParent,
    add,
    open: (await openForEveryone(ctx)).sort(byKey).map((row) => shown(viewer, row)),
    first: (await ofParents(ctx, viewer)).sort(byKey).map((row) => shown(viewer, row, names)),
    asks: isParent ? [] : await asksOf(ctx, viewer),
    // For whoever wrote it alone, and not how many or when.
    ...((await isToldTakenOff(ctx, viewer.memberId)) && { takenOff: true as const }),
  };
}

// --- What a Parent deleted of somebody else. ---------------------------------------------

// Whoever wrote it reads that it was taken off, so that nobody has to wonder.
const takenOffRow = async (ctx: QueryCtx, memberId: Id<"members">): Promise<Doc<"agendaTakenOff"> | null> =>
  await ctx.db
    .query("agendaTakenOff")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

async function isToldTakenOff(ctx: QueryCtx, memberId: Id<"members">): Promise<boolean> {
  const row = await takenOffRow(ctx, memberId);
  return row !== null && Date.now() - row.at < SAY_TAKEN_OFF_MS;
}

async function tellTakenOff(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const row = await takenOffRow(ctx, memberId);
  if (row) await ctx.db.patch("agendaTakenOff", row._id, { at: Date.now() });
  else await ctx.db.insert("agendaTakenOff", { memberId, at: Date.now() });
}

async function forgetTakenOff(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const row = await takenOffRow(ctx, memberId);
  if (row) await ctx.db.delete("agendaTakenOff", row._id);
}

export async function sawTakenOff(ctx: MutationCtx, caller: Caller): Promise<{ status: "applied" }> {
  await forgetTakenOff(ctx, (await viewerWith(ctx, caller, "read")).memberId);
  return { status: "applied" };
}

// What was talked about, the newest first: whoever was there knows when that was.
export async function readTalked(ctx: QueryCtx, caller: Caller) {
  const viewer = await viewerWith(ctx, caller, "read");
  const rows = await ctx.db
    .query("agendaItems")
    .withIndex("by_shownTo_status", (q) => q.eq("shownTo", "everyone").eq("status", "talked"))
    .order("desc")
    .take(MAX_TALKED + 1);
  return { items: rows.slice(0, MAX_TALKED).map((row) => shown(viewer, row)), more: rows.length > MAX_TALKED };
}

// --- What waits for a Parent. ----------------------------------------------------------

// What was asked, with the words that the summary of the Proposal leaves out. `was` is
// what it says now, when that would become something else.
export type Asked = { kind: "add" | "change" | "takeOff"; text: string; shownTo: string; was?: string; byAgent?: true };

async function askedIn(ctx: QueryCtx, { kind, args }: Doc<"proposals">): Promise<Asked | null> {
  const sent: unknown = JSON.parse(args);
  if (kind === "agenda.add") return { kind: "add", ...parseAgendaItem(sent) };
  if (kind === BY_AGENT) return { kind: "add", ...agentAdd.parse(sent), shownTo: "everyone", byAgent: true };
  const row = await rowOf(ctx, parseKeyAndVersion(sent).key);
  if (kind === "agenda.change") return { kind: "change", ...parseAgendaItem(sent), ...(row && { was: row.text }) };
  if (kind === "agenda.takeOff") return row && { kind: "takeOff", text: row.text, shownTo: row.shownTo };
  return null;
}

// Of a Member, and of their Agent: what it asked for in their name is theirs to take back.
async function asksOf(ctx: QueryCtx, { member }: { member: Member }): Promise<(Asked & { proposalId: Id<"proposals"> })[]> {
  const waiting = [...(await waitingOf(ctx, { kind: "member", member })), ...(await waitingOf(ctx, { kind: "agent", member }))];
  const asks = await Promise.all(
    waiting
      .filter(({ area }) => area === "meetings")
      .map(async (proposal) => {
        const asked = await askedIn(ctx, proposal);
        return asked ? [{ proposalId: proposal._id, ...asked }] : [];
      }),
  );
  return asks.flat();
}

// For the Parent who decides it.
export async function readAsked(ctx: QueryCtx, caller: Caller, proposalId: string): Promise<Asked> {
  const { role } = await viewerWith(ctx, caller, "read");
  if (role !== "parent") throw new ConvexError(ONLY_A_PARENT_DECIDES);
  const id = ctx.db.normalizeId("proposals", proposalId);
  const proposal = id && (await ctx.db.get("proposals", id));
  const asked = proposal?.area === "meetings" && proposal.status === "pending" ? await askedIn(ctx, proposal) : null;
  if (!asked) throw new ConvexError(NOT_ASKED);
  return asked;
}

// A Child takes back what they asked for, as if they never had: their words go with it.
export async function takeBackAsk(ctx: MutationCtx, caller: Caller, proposalId: string): Promise<{ status: "takenBack" }> {
  const { memberId } = await viewerWith(ctx, caller, "read");
  const id = ctx.db.normalizeId("proposals", proposalId);
  const proposal = id && (await ctx.db.get("proposals", id));
  if (proposal?.area !== "meetings" || proposal.proposerId !== memberId) throw new ConvexError(NOT_ASKED);
  if (proposal.status !== "pending") throw new ConvexError(PROPOSAL_ANSWERED);
  await ctx.db.delete("proposals", proposal._id);
  // The Activity says that they asked, so it says this too.
  await recordChangeIn(ctx, "meetings", "meeting.changed", caller, undefined, `took back what ${proposal.proposerKind === "agent" ? "their Agent" : "they"} asked for in Meetings`);
  return { status: "takenBack" };
}

// --- Writing. ------------------------------------------------------------------------

const rowOf = async (ctx: QueryCtx, key: string): Promise<Row | null> =>
  await ctx.db
    .query("agendaItems")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();

// The Item as the caller saw it, for something that they may do with it. One that they do
// not see is refused as one that never was.
async function openedItem(ctx: QueryCtx, caller: Caller, { key, version }: TakeOffAgendaItem, deed: Deed): Promise<Row> {
  const viewer = await viewerWith(ctx, caller, "doOwn");
  const row = await rowOf(ctx, key);
  if (!row || !maySee(viewer, row)) throw new ConvexError(NO_SUCH_AGENDA_ITEM);
  if (!isTheirs(viewer, row)) {
    if (deed === "change" || deed === "takeOff") throw new ConvexError(NOT_YOURS);
    if (viewer.role !== "parent") throw new ConvexError(NOT_THEIRS);
  }
  if (row.version !== version) throw new ConvexError(AGENDA_ITEM_CHANGED);
  if (mayDo(viewer, row).includes(deed)) return row;
  throw new ConvexError(viewer.level === "suggest" ? ASK_A_PARENT : NOT_NOW);
}

// Whether a Member may bring one more. What their Agent put there takes no place of theirs.
export const hasRoom = async (ctx: QueryCtx, memberId: Id<"members">): Promise<boolean> => (await ofMember(ctx, memberId, "open")).filter((row) => !takesPlaceOfAgent(row)).length < MAX_OPEN_OF_ONE;

async function requireRoom(ctx: QueryCtx, _args: unknown, caller: Caller): Promise<void> {
  if (!(await hasRoom(ctx, memberOf(caller)._id))) {
    throw new ConvexError(`${MAX_OPEN_OF_ONE} things of yours wait to be talked about, which is the most. Take one off first`);
  }
}

const insertItem = async (ctx: MutationCtx, { _id: addedBy }: Member, fields: AgendaFields, isAgent: boolean): Promise<void> =>
  void (await ctx.db.insert("agendaItems", { key: newKey(isAgent), ...fields, status: "open", addedBy, version: 1 }));

// While the Family sits at the table a Parent's phone may lie on it, for all to see. So a
// notice waits for so long.
export const AFTER_THE_MEETING_MS = 2 * 60 * 60_000;

// Tells the Parents that somebody wrote something for them. It names nobody and says no
// word of it, because a phone shows it while it is locked.
async function tellParents(ctx: MutationCtx, from: Id<"members">): Promise<void> {
  const others = (await parentIds(ctx)).filter((id) => id !== from);
  const message = { title: "Meetings", body: "Something is waiting in Meetings.", url: "/meetings", tag: "meetings" };
  await sendTo(ctx, others, message, (await isFamilyAtTheTable(ctx)) ? AFTER_THE_MEETING_MS : 0);
}

export async function insertAgendaItem(ctx: MutationCtx, caller: Caller, fields: AgendaFields): Promise<void> {
  await requireRoom(ctx, fields, caller);
  await insertItem(ctx, memberOf(caller), fields, false);
}

// Every Parent sees the summary of a Proposal, and the Activity keeps it for good: so it
// has no word of what was written, and does not say for whom it is.
const add: ProposalKind<AgendaFields> = {
  area: "meetings",
  operation: (_args, caller) => {
    memberOf(caller);
    return "doOwn";
  },
  parse: parseAgendaItem,
  check: requireRoom,
  summarize: () => "Put something on the agenda of the Family Meeting",
  apply: async (ctx, args, caller, proposalId) => {
    await insertAgendaItem(ctx, caller, args);
    // One that waited for a yes is known to the Parent who gave it.
    if (!isForEveryone(args) && proposalId === undefined) await tellParents(ctx, memberOf(caller)._id);
  },
};

const ownPart =
  (deed: Deed) =>
  async (args: TakeOffAgendaItem, caller: Caller, ctx: MutationCtx): Promise<Change> => {
    await openedItem(ctx, caller, args, deed);
    return "doOwn";
  };

// What was in a place of the Agent's needs one of the Member's own, once it is theirs.
async function requireRoomToChange(ctx: QueryCtx, { key, text, shownTo }: ChangeAgendaItem, caller: Caller): Promise<void> {
  const row = await rowOf(ctx, key);
  if (row && takesPlaceOfAgent(row) && !takesPlaceOfAgent({ key, shownTo, version: versionAfter(row, row.text !== text) })) await requireRoom(ctx, null, caller);
}

const change: ProposalKind<ChangeAgendaItem> = {
  area: "meetings",
  operation: ownPart("change"),
  parse: (raw) => ({ ...parseKeyAndVersion(raw), ...parseAgendaItem(raw) }),
  check: requireRoomToChange,
  summarize: () => "Change something that they put on the agenda of the Family Meeting",
  apply: async (ctx, args, caller, proposalId) => {
    const row = await openedItem(ctx, caller, args, "change");
    const { text, shownTo } = args;
    if (row.text === text && row.shownTo === shownTo) return;
    await requireRoomToChange(ctx, args, caller);
    await ctx.db.patch("agendaItems", row._id, { text, shownTo, version: versionAfter(row, row.text !== text) });
    const isNewToParents = isForEveryone(row) && shownTo === "parents";
    if (isNewToParents && proposalId === undefined) await tellParents(ctx, memberOf(caller)._id);
  },
};

const takeOff: ProposalKind<TakeOffAgendaItem> = {
  area: "meetings",
  operation: ownPart("takeOff"),
  parse: parseKeyAndVersion,
  summarize: () => "Take something that they brought off the agenda of the Family Meeting",
  apply: async (ctx, args, caller) => {
    await ctx.db.delete("agendaItems", (await openedItem(ctx, caller, args, "takeOff"))._id);
  },
};

// The one thing that an Agent does (ADR-0024). It has no choice of who sees it, so there is
// none in what a Parent decides. Whether the same words of this Agent are there already, it
// is not told: they are there once, and the answer is as true as for new ones.
type AgentAdd = Pick<AgendaFields, "text">;
const BY_AGENT = "agenda.agentAdd";
const agentAdd: ProposalKind<AgentAdd> = {
  area: "meetings",
  operation: (_args, caller) => {
    agentsMember(caller);
    return "doOwn";
  },
  parse: (raw) => ({ text: parseAgendaItem({ text: asObject(raw).text, shownTo: "everyone" }).text }),
  summarize: () => "Put something on the agenda of the Family Meeting",
  apply: async (ctx, { text }, caller) => {
    const member = agentsMember(caller);
    const there = (await ofMember(ctx, member._id, "open")).filter((row) => isOfAgent(row) && isForEveryone(row));
    if (there.some((row) => row.text === text)) return;
    // An agenda that nobody clears would fill up with what Agents put there, and a page shows only
    // so much. So the oldest make room, which the Agent is not told, and none that a person changed.
    const asSent = there.filter(isAsSent);
    for (const { _id } of asSent.slice(0, Math.max(0, asSent.length + 1 - MAX_OPEN_OF_ONE))) await ctx.db.delete("agendaItems", _id);
    await insertItem(ctx, member, { text, shownTo: "everyone" }, true);
  },
  // At Suggest too it is not told how many are left.
  makesRoom: true,
};

export const AGENDA_KINDS = {
  "agenda.add": add,
  "agenda.change": change,
  "agenda.takeOff": takeOff,
  [BY_AGENT]: agentAdd,
} satisfies Record<string, ProposalKind<any>>;

const statusOf = async (run: ReturnType<typeof applyOrPropose>): Promise<{ status: "applied" | "proposed" }> => ({ status: (await run).status });

export const addAgendaItem = async (ctx: MutationCtx, caller: Caller, raw: unknown) => await statusOf(applyOrPropose(ctx, caller, "agenda.add", raw));
export const changeAgendaItem = async (ctx: MutationCtx, caller: Caller, raw: unknown) => await statusOf(applyOrPropose(ctx, caller, "agenda.change", raw));
export const takeOffAgendaItem = async (ctx: MutationCtx, caller: Caller, raw: unknown) => await statusOf(applyOrPropose(ctx, caller, "agenda.takeOff", raw));

// What an Agent brings. All that this answers or refuses comes from what the same Agent sent,
// and from its Access: never from what is on the agenda, from a Meeting, or from what became
// of what it brought. So every call that would do something counts, also one with words that
// it sent before: else the refusal would say whether those are still there.
export async function addForAgent(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<"added" | "proposed"> {
  const { _id: memberId } = agentsMember(caller);
  const args = agentAdd.parse(raw);
  const decision = await requireAccess(ctx, caller, "meetings", "doOwn");
  await countForAgent(ctx, memberId);
  if (decision === "propose" && (await isAskedAlready(ctx, caller, BY_AGENT, args))) return "proposed";
  return (await applyOrPropose(ctx, caller, BY_AGENT, args)).status === "applied" ? "added" : "proposed";
}

const countOf = async (ctx: QueryCtx, memberId: Id<"members">): Promise<Doc<"agendaByAgents"> | null> =>
  await ctx.db
    .query("agendaByAgents")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

async function countForAgent(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const now = Date.now();
  const row = await countOf(ctx, memberId);
  const times = (row?.times ?? []).filter((at) => at > now - OF_AGENT_MS);
  if (times.length >= MAX_OF_AGENT) throw new ConvexError(`An Agent puts at most ${MAX_OF_AGENT} things on the agenda in 7 days, and what waits for a Parent and what was sent twice count too. Nothing was put there. A person can do it in the app`);
  if (row) await ctx.db.patch("agendaByAgents", row._id, { times: [...times, now] });
  else await ctx.db.insert("agendaByAgents", { memberId, times: [now] });
}

// What Agents put on the agenda goes in one go, once one ran wild: all of it for a Parent, and
// for anybody else what their own Agent put there. Whoever presses sent what they saw. What
// changed since stays, and so does what is no longer open to everyone, and what the Member
// wrote over the words of the Agent.
export type ClearAgents = { items: TakeOffAgendaItem[] };
export async function clearAgents(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" }> {
  const viewer = await viewerWith(ctx, caller, "doOwn");
  if (viewer.level !== "act") throw new ConvexError(ASK_A_PARENT);
  const { items } = asObject(raw);
  if (!Array.isArray(items) || items.length > mostOnAgenda()) throw new ConvexError("Expected a list of Agenda Items");
  const seen = new Map(items.map(parseKeyAndVersion).map(({ key, version }) => [key, version]));
  const gone = (await openForEveryone(ctx)).filter((row) => seen.get(row.key) === row.version && mayClear(row, mayDo(viewer, row)));
  for (const { _id } of gone) await ctx.db.delete("agendaItems", _id);
  const others = [...new Set(gone.flatMap((row) => (row.addedBy && !isTheirs(viewer, row) ? [row.addedBy] : [])))];
  for (const memberId of others) await tellTakenOff(ctx, memberId);
  // As ever, what somebody takes off of their own is in no line.
  if (gone.some((row) => !isTheirs(viewer, row))) await recordChangeIn(ctx, "meetings", "meeting.changed", caller, undefined, "took what Agents had put there off the agenda of the Family Meeting");
  return { status: "applied" };
}

// What the Activity says of a Parent's part. It never has a word of an Item, and has
// nothing at all of one that was written for the Parents.
const LINES: Partial<Record<AgendaMove, string>> = {
  takeOut: "took something out of the Family Meeting, to talk about it first",
  letBack: "let something back into the Family Meeting",
  settle: "deleted something that was taken out of the Family Meeting",
};

export async function moveAgendaItem(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" }> {
  memberOf(caller);
  const { deed, ...args } = parseMove(raw);
  const row = await openedItem(ctx, caller, args, deed);
  const next = movedBy(row, deed);
  // Only for their own: to a Parent it would say how many of what is open are of one Member.
  if (next?.status === "open" && row.addedBy === memberOf(caller)._id && !takesPlaceOfAgent({ ...row, shownTo: next.shownTo })) await requireRoom(ctx, args, caller);
  if (next) await ctx.db.patch("agendaItems", row._id, { shownTo: next.shownTo, status: next.status, talkedAt: next.status === "talked" ? Date.now() : undefined, version: versionAfter(row) });
  else {
    await ctx.db.delete("agendaItems", row._id);
    if (row.addedBy) await tellTakenOff(ctx, row.addedBy);
  }
  const line = deed === "settle" && row.status !== "apart" ? undefined : LINES[deed];
  if (line) await recordChangeIn(ctx, "meetings", "meeting.changed", caller, undefined, line);
  return { status: "applied" };
}

// --- The day. --------------------------------------------------------------------------

async function requireParentHere(ctx: QueryCtx, caller: Caller): Promise<void> {
  if ((await viewerWith(ctx, caller, "read")).role !== "parent") throw new ConvexError(ONLY_A_PARENT_SETS);
}

// `version` is that of the day the Parent saw, and 0 when there was none.
function parseSeen(raw: unknown): number {
  const { version } = asObject(raw);
  if (!Number.isInteger(version) || (version as number) < 0) throw new ConvexError("version must be a whole number");
  return version as number;
}

export async function setDay(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" }> {
  await requireParentHere(ctx, caller);
  const [time, version] = [parseMeetingTime(raw), parseSeen(raw)];
  const was = await daysRow(ctx);
  if ((was?.version ?? 0) !== version) throw new ConvexError(DAY_CHANGED);
  if (!was) await ctx.db.insert("meetingSettings", { ...time, leftOut: [], version: 1 });
  // A week that is left out is left out by its day, so another day begins anew.
  else await ctx.db.patch("meetingSettings", was._id, { ...time, leftOut: was.weekday === time.weekday ? was.leftOut : [], version: version + 1 });
  return { status: "applied" };
}

export async function clearDay(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" }> {
  await requireParentHere(ctx, caller);
  const was = await daysRow(ctx);
  if ((was?.version ?? 0) !== parseSeen(raw)) throw new ConvexError(DAY_CHANGED);
  if (was) await ctx.db.delete("meetingSettings", was._id);
  return { status: "applied" };
}

export type LeaveOut = { day: number; isLeftOut: boolean };

// One Meeting is left out, or happens after all. It says which day, so two Parents who
// press it at once leave out that one, and not the next one too.
export async function leaveOut(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" }> {
  await requireParentHere(ctx, caller);
  const { day, isLeftOut } = asObject(raw);
  const was = await daysRow(ctx);
  const ahead = was ? daysAhead(was, Date.now()) : [];
  if (!was || !ahead.includes(day as number)) throw new ConvexError(DAY_CHANGED);
  // Those that are over are forgotten.
  const others = was.leftOut.filter((one) => one !== day && ahead.includes(one));
  // The version stays: it is that of the day and the time, which a form holds.
  await ctx.db.patch("meetingSettings", was._id, { leftOut: isLeftOut === true ? [...others, day as number].sort((a, b) => a - b) : others });
  return { status: "applied" };
}

// --- For the Meeting (familyMeeting.ts). ------------------------------------------------

// One that is for everyone and waits goes from the agenda into the Meeting. Whatever else
// has this key is not looked at: a phone may still have that of one that its author gave to
// the Parents since.
export async function takeFromAgenda(ctx: MutationCtx, key: string): Promise<Row> {
  const row = (await openForEveryone(ctx)).find((one) => one.key === key);
  if (!row) throw new ConvexError(NO_SUCH_AGENDA_ITEM);
  await ctx.db.delete("agendaItems", row._id);
  return row;
}

// It goes back as it was, also to whoever brought it, and to those who saw it before.
export async function putOnAgenda(ctx: MutationCtx, { key, text, addedBy, version }: Pick<Row, "key" | "text" | "addedBy" | "version">, shownTo: ShownTo): Promise<void> {
  await ctx.db.insert("agendaItems", { key, text, addedBy, version, shownTo, status: "open" });
}

// --- For the Parents' Meeting, whose door has let a Parent in (familyMeeting.ts). --------

// What that Meeting says of one for the Parents first: its words, and who wrote it as the
// agenda says it to a Parent. Nothing says who wrote one that was taken out of the Family
// Meeting, or that is for everyone by now. With `stays` it is on the agenda all the time
// (takeForParents).
export type OfParents = { key: string; text: string; from?: string; stays?: true };
async function ofParentsFrom(ctx: QueryCtx, rows: readonly Row[]): Promise<OfParents[]> {
  const authorOf = (row: Row) => (row.status === "open" && !isForEveryone(row) ? row.addedBy : undefined);
  // Each Member once, however much they wrote: a Meeting that starts looks back at many
  // Tasks as well, and one change may ask the database only so often.
  const authors = await Promise.all([...new Set(rows.flatMap((row) => authorOf(row) ?? []))].map(async (id) => await ctx.db.get("members", id)));
  return rows.map((row) => {
    const author = authors.find((one) => one !== null && one._id === authorOf(row));
    const isOfChild = author?.role === "child";
    return { key: row.key, text: row.text, ...(isOfChild && { from: author.name }), ...((isOfChild || row.status !== "open") && { stays: true as const }) };
  });
}
export const openForParents = async (ctx: QueryCtx): Promise<OfParents[]> => await ofParentsFrom(ctx, await allOfParents(ctx));

// How one that stayed on the agenda stands there now. Whoever wrote it may have changed it,
// given it to everyone or taken it off since.
export async function wordsForParents(ctx: QueryCtx, key: string): Promise<OfParents | null> {
  const row = await rowOf(ctx, key);
  return row && (await ofParentsFrom(ctx, [row]))[0]!;
}

// One that a Parent wrote for the Parents goes into their Meeting. One of a Child stays
// where it is, and so does one that was taken out of the Family Meeting: were it gone or
// changed, whoever wrote it would see that the Parents talked about it. The Meeting gets no
// words of such a one, only its key.
export async function takeForParents(ctx: MutationCtx, key: string): Promise<Pick<Row, "text" | "addedBy" | "version">> {
  const row = (await allOfParents(ctx)).find((one) => one.key === key);
  if (!row) throw new ConvexError(NO_SUCH_AGENDA_ITEM);
  const { text, addedBy, version, status } = row;
  const isOfParent = !addedBy || (await ctx.db.get("members", addedBy))?.role === "parent";
  if (status !== "open" || !isOfParent) return { text: "", addedBy: undefined, version };
  await ctx.db.delete("agendaItems", row._id);
  return { text, addedBy, version };
}

// What waits for a Parent about this one holds words of it, and can no longer be done.
export async function forgetAsksAbout(ctx: MutationCtx, key: string): Promise<void> {
  const waiting = await ctx.db
    .query("proposals")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .collect();
  for (const { _id, kind, args } of waiting) {
    if ((kind === "agenda.change" || kind === "agenda.takeOff") && parseKeyAndVersion(JSON.parse(args)).key === key) await ctx.db.delete("proposals", _id);
  }
}

// --- The rest. ---------------------------------------------------------------------------

// A Member leaves the Family. What they wrote for the Parents goes. What everyone sees
// stays and is nobody's: were it to go with them, everyone would know that it was theirs.
export async function releaseAgendaOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  await forgetTakenOff(ctx, memberId);
  const count = await countOf(ctx, memberId);
  if (count) await ctx.db.delete("agendaByAgents", count._id);
  const rows = await ctx.db
    .query("agendaItems")
    .withIndex("by_addedBy_status", (q) => q.eq("addedBy", memberId))
    // An ID that is left after so many shows no name, because nobody has it any more.
    .take(1000);
  for (const row of rows) {
    if (row.status === "open" && !isForEveryone(row)) await ctx.db.delete("agendaItems", row._id);
    else await ctx.db.patch("agendaItems", row._id, { addedBy: undefined });
  }
}

export const isAgendaEmpty = async (ctx: QueryCtx): Promise<boolean> => (await ctx.db.query("agendaItems").first()) === null;
export const isDaySet = async (ctx: QueryCtx): Promise<boolean> => (await daysRow(ctx)) !== null;
