// The Family Meeting itself (glossary, ADR-0021): the only code that writes its tables.
// The rules are in familyMeetingRules.ts.
//
// What a Meeting shows is what every Member may see, because a phone lies on the table for
// all to look at, and that can be the phone of a Parent. So nothing here asks for an
// Agenda Item that is not for everyone, no answer says that there is one, and a Parent
// gets the same answer as a Child. Nothing says who brought an Agenda Item or who wrote a
// line, not even to that Member; whoever may change a line gets its version.
//
// Nothing here goes to a log, and no refusal says what somebody wrote.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import { recordChangeIn } from "./activity";
import { END, endOf, following, goesOn, IMPROVE, isUnderWay, LATE_LINE_MS, MAX_ITEMS, MAX_LINES, mayChangeLine, parseLine, parseLineKey, START, type LineFields, type LineViewer } from "./familyMeetingRules";
import { forgetAsksAbout, hasRoom, NO_SUCH_AGENDA_ITEM, openForEveryone, putOnAgenda, takeFromAgenda, viewerWith } from "./meetings";
import { FAMILY_KIND, newestMeeting } from "./meetingUnderWay";
import { asObject, parseId, parseVersion } from "./parse";

type Meeting = Doc<"meetings">;
type Item = Doc<"meetingItems">;
type Line = Doc<"meetingLines">;

// What each change is sent with. `step` is that of the Meeting as the page shows it.
export type OfMeeting = { meeting: string };
export type Go = OfMeeting & { step: number; to?: string; isTalked: boolean };
export type AddLine = OfMeeting & LineFields & { place: string; key: string };
export type OfLine = OfMeeting & { key: string; version: number };
export type ChangeLine = OfLine & LineFields;
export type OfItem = OfMeeting & { item: string };
export type DeleteMeeting = OfMeeting & { keepsItems: boolean };

export const NO_SUCH_MEETING = "There is no such Meeting";
export const IT_IS_OVER = "This Meeting is over";
export const NOT_LEADING = "Somebody else leads the Meeting now";
export const ONLY_AT_ACT = "Your Access to Meetings is Suggest. Somebody else writes during the Meeting";
export const ONLY_A_PARENT_AFTER = "Once the Meeting is over, only a Parent does that";
export const LEADER_OR_PARENT = "Only whoever leads does that, or a Parent";
export const ONLY_A_PARENT_FORGETS = "Only a Parent deletes the words of this";
export const NO_SUCH_LINE = "This line is not there any more";
export const LINE_CHANGED = "This line changed since. Look at it again";
export const NOT_YOUR_LINE = "Only whoever wrote this line or a Parent changes it";
export const NO_WORDS_KEPT = "The Family keeps no words of this, so nothing is written under it but a Decision";
export const SOMETHING_IS_WRITTEN = "Something is written under this, so it stays in this Meeting. Put it on the agenda anew for the next one";
export const NO_ROOM_ON_AGENDA = "There is no room for this on the agenda now. Take something else off first";
export const END_IT_FIRST = "This Meeting is under way. End it first";
export const MAX_PAST = 100;

// --- Who asks, and for which. ---------------------------------------------------------

type Seat = LineViewer & { memberId: Id<"members"> };

async function seatOf(ctx: QueryCtx, caller: Caller, operation: "read" | "doOwn" = "read"): Promise<Seat> {
  const { memberId, role, level } = await viewerWith(ctx, caller, operation);
  return { memberId, isParent: role === "parent", mayWrite: level === "act" };
}
async function writerOf(ctx: QueryCtx, caller: Caller): Promise<Seat> {
  const seat = await seatOf(ctx, caller, "doOwn");
  if (!seat.mayWrite) throw new ConvexError(ONLY_AT_ACT);
  return seat;
}

async function meetingOf(ctx: QueryCtx, raw: unknown): Promise<Meeting> {
  const { meeting } = asObject(raw);
  const id = typeof meeting === "string" ? ctx.db.normalizeId("meetings", meeting) : null;
  const row = id && (await ctx.db.get("meetings", id));
  if (!row || row.kind !== FAMILY_KIND) throw new ConvexError(NO_SUCH_MEETING);
  return row;
}
const isOn = (meeting: Meeting): boolean => isUnderWay(meeting, Date.now());
const isLeading = (meeting: Meeting, { memberId }: Seat): boolean => isOn(meeting) && meeting.leaderId === memberId;

async function ledBy(ctx: QueryCtx, caller: Caller, raw: unknown): Promise<Meeting> {
  const seat = await writerOf(ctx, caller);
  const meeting = await meetingOf(ctx, raw);
  if (!isOn(meeting)) throw new ConvexError(IT_IS_OVER);
  if (!isLeading(meeting, seat)) throw new ConvexError(NOT_LEADING);
  return meeting;
}

// --- Reading. ------------------------------------------------------------------------

const itemsOf = async (ctx: QueryCtx, meetingId: Id<"meetings">): Promise<Item[]> =>
  await ctx.db
    .query("meetingItems")
    .withIndex("by_meeting_key", (q) => q.eq("meetingId", meetingId))
    .collect();
const itemOf = async (ctx: QueryCtx, meetingId: Id<"meetings">, key: string): Promise<Item | null> =>
  await ctx.db
    .query("meetingItems")
    .withIndex("by_meeting_key", (q) => q.eq("meetingId", meetingId).eq("key", key))
    .unique();
// No Meeting has more than MAX_LINES.
const linesOf = async (ctx: QueryCtx, meetingId: Id<"meetings">): Promise<Line[]> =>
  await ctx.db
    .query("meetingLines")
    .withIndex("by_meeting_place", (q) => q.eq("meetingId", meetingId))
    .take(MAX_LINES);
const linesUnder = async (ctx: QueryCtx, meetingId: Id<"meetings">, place: string): Promise<Line[]> =>
  await ctx.db
    .query("meetingLines")
    .withIndex("by_meeting_place", (q) => q.eq("meetingId", meetingId).eq("place", place))
    .take(MAX_LINES);
const lineOf = async (ctx: QueryCtx, meetingId: Id<"meetings">, key: string): Promise<Line | null> =>
  await ctx.db
    .query("meetingLines")
    .withIndex("by_meeting_key", (q) => q.eq("meetingId", meetingId).eq("key", key))
    .unique();

const isEmpty = async (ctx: QueryCtx, meetingId: Id<"meetings">): Promise<boolean> => {
  const item = await ctx.db
    .query("meetingItems")
    .withIndex("by_meeting_key", (q) => q.eq("meetingId", meetingId))
    .first();
  const line = await ctx.db
    .query("meetingLines")
    .withIndex("by_meeting_place", (q) => q.eq("meetingId", meetingId))
    .first();
  return item === null && line === null;
};

const leaderName = async (ctx: QueryCtx, { leaderId }: Meeting): Promise<string | undefined> => (leaderId ? (await ctx.db.get("members", leaderId))?.name : undefined);

export type ShownLine = { key: string; kind: string; text: string; version?: number };
const shownLine = (seat: Seat, meeting: Meeting, { key, kind, text, ...line }: Line): ShownLine => ({
  key,
  kind,
  text,
  ...(mayChangeLine(seat, line, isOn(meeting)) && { version: line.version }),
});
const byAge = (a: { _creationTime: number }, b: { _creationTime: number }) => a._creationTime - b._creationTime;

export type MeetingItem = { key: string; text: string; isTalked: boolean; isWordless?: true };
const dealtWith = ({ key, text, isWordless }: Item): MeetingItem => ({ key, text, isTalked: true, ...(isWordless && { isWordless: true as const }) });

// The whole agenda of a Meeting: what waits, for everyone, and what it has dealt with.
async function agendaOf(ctx: QueryCtx, meetingId: Id<"meetings">): Promise<MeetingItem[]> {
  const waits = (await openForEveryone(ctx)).map(({ key, text }): MeetingItem => ({ key, text, isTalked: false }));
  return [...waits, ...(await itemsOf(ctx, meetingId)).map(dealtWith)].sort((a, b) => (a.key < b.key ? -1 : 1));
}

// The Meeting that is under way, for the page that everyone follows.
export async function readNow(ctx: QueryCtx, caller: Caller) {
  const seat = await seatOf(ctx, caller);
  const meeting = await newestMeeting(ctx);
  if (!meeting || !isOn(meeting)) return null;
  const items = await agendaOf(ctx, meeting._id);
  const leader = await leaderName(ctx, meeting);
  const isThere = meeting.current === IMPROVE || meeting.current === END || items.some(({ key }) => key === meeting.current);
  return {
    id: meeting._id as string,
    startedAt: meeting.startedAt,
    lastChangeAt: meeting.lastChangeAt,
    step: meeting.step,
    ...(leader !== undefined && { leader }),
    youLead: isLeading(meeting, seat),
    mayWrite: seat.mayWrite,
    // Absent when what it was at left the agenda meanwhile.
    ...(isThere && { at: meeting.current }),
    items,
  };
}

// What is written under one place of a Meeting. It is a question of its own, so that a new
// line does not send the whole agenda to every phone.
export async function readLines(ctx: QueryCtx, caller: Caller, raw: unknown) {
  const seat = await seatOf(ctx, caller);
  const meeting = await meetingOf(ctx, raw);
  const place = parseId(asObject(raw).place, "place");
  return (await linesUnder(ctx, meeting._id, place)).sort(byAge).map((line) => shownLine(seat, meeting, line));
}

// All of one Meeting, in the order in which it came.
export async function readRecord(ctx: QueryCtx, caller: Caller, raw: unknown) {
  const seat = await seatOf(ctx, caller);
  const meeting = await meetingOf(ctx, raw);
  return {
    id: meeting._id as string,
    startedAt: meeting.startedAt,
    isOn: isOn(meeting),
    mayChange: seat.isParent && !isOn(meeting),
    items: (await itemsOf(ctx, meeting._id)).sort(byAge).map(dealtWith),
    lines: (await linesOf(ctx, meeting._id)).sort(byAge).map((line) => ({ ...shownLine(seat, meeting, line), place: line.place })),
  };
}

// The newest Meeting, for the page of the agenda: to go to it, to go on with it or to
// start one.
export async function readLast(ctx: QueryCtx, caller: Caller) {
  const { mayWrite } = await seatOf(ctx, caller);
  const meeting = await newestMeeting(ctx);
  if (!meeting) return { mayStart: mayWrite };
  const { startedAt, lastChangeAt, endedAt } = meeting;
  const leader = await leaderName(ctx, meeting);
  return { mayStart: mayWrite, last: { id: meeting._id as string, startedAt, lastChangeAt, ...(endedAt !== undefined && { endedAt }), ...(leader !== undefined && { leader }) } };
}

export async function readPast(ctx: QueryCtx, caller: Caller) {
  await seatOf(ctx, caller);
  const rows = await ctx.db
    .query("meetings")
    .withIndex("by_kind_startedAt", (q) => q.eq("kind", FAMILY_KIND))
    .order("desc")
    .take(MAX_PAST + 1);
  const [newest, ...older] = rows.slice(0, MAX_PAST);
  // One that nobody ended can be empty until the next one begins.
  const isShown = newest && !isOn(newest) && !(await isEmpty(ctx, newest._id));
  return { meetings: [...(isShown ? [newest] : []), ...older].map(({ _id, startedAt }) => ({ id: _id as string, startedAt })), more: rows.length > MAX_PAST };
}

// --- To hold it. -----------------------------------------------------------------------

type Done = { status: "applied" | "already" };
const DONE: Done = { status: "applied" };
// Somebody else did it a moment before, or the same press came twice.
const ALREADY: Done = { status: "already" };

const deleteItem = async (ctx: MutationCtx, { _id }: Item) => await ctx.db.delete("meetingItems", _id);
const deleteLines = async (ctx: MutationCtx, lines: Line[]) => {
  for (const { _id } of lines) await ctx.db.delete("meetingLines", _id);
};

// A Meeting with nothing in it leaves nothing behind.
async function close(ctx: MutationCtx, meeting: Meeting, endedAt: number): Promise<"kept" | "nothing"> {
  if (await isEmpty(ctx, meeting._id)) {
    await ctx.db.delete("meetings", meeting._id);
    return "nothing";
  }
  await ctx.db.patch("meetings", meeting._id, { endedAt, leaderId: undefined });
  return "kept";
}

// So long after the last change the time of it is written again: each time it is, every
// phone gets the Meeting anew.
const TOUCH_MS = 10 * 60_000;
async function touch(ctx: MutationCtx, meeting: Meeting): Promise<void> {
  const now = Date.now();
  if (isOn(meeting) && now - meeting.lastChangeAt > TOUCH_MS) await ctx.db.patch("meetings", meeting._id, { lastChangeAt: now });
}

// One Family Meeting at a time: Convex runs one change after the other, so whoever
// presses a moment later is in the same one. Whoever starts it leads.
export async function startMeeting(ctx: MutationCtx, caller: Caller): Promise<Done> {
  const { memberId } = await writerOf(ctx, caller);
  const now = Date.now();
  const newest = await newestMeeting(ctx);
  if (newest && isUnderWay(newest, now)) return ALREADY;
  if (newest && goesOn(newest, now)) {
    await ctx.db.patch("meetings", newest._id, { endedAt: undefined, leaderId: memberId, lastChangeAt: now, step: newest.step + 1 });
    return DONE;
  }
  if (newest && newest.endedAt === undefined) await close(ctx, newest, endOf(newest));
  const waits = (await openForEveryone(ctx)).map(({ key }) => ({ key, isTalked: false }));
  await ctx.db.insert("meetings", { kind: FAMILY_KIND, startedAt: now, lastChangeAt: now, leaderId: memberId, current: following(waits, START), step: 1 });
  return DONE;
}

// For the made-up Family (seed.ts): one that was over at `endedAt`. There is none yet that
// is as old.
export type PastItem = { text: string; isWordless?: true; lines: LineFields[] };
export async function insertPastMeeting(ctx: MutationCtx, memberId: Id<"members">, { items, improve, ...times }: { startedAt: number; endedAt: number; items: PastItem[]; improve: LineFields[] }): Promise<void> {
  const oldest = await ctx.db
    .query("meetings")
    .withIndex("by_kind_startedAt", (q) => q.eq("kind", FAMILY_KIND))
    .first();
  if (oldest && oldest.startedAt <= times.startedAt) return;
  const meetingId = await ctx.db.insert("meetings", { kind: FAMILY_KIND, ...times, lastChangeAt: times.endedAt, current: END, step: 1 });
  const places = [...items.map(({ lines }, i) => ({ place: `made-up-${i}`, lines })), { place: IMPROVE, lines: improve }];
  for (const [i, { lines: _, ...item }] of items.entries()) await ctx.db.insert("meetingItems", { meetingId, key: places[i].place, ...item, addedBy: memberId, version: 1 });
  for (const [i, line] of places.flatMap(({ place, lines }) => lines.map((one) => ({ place, ...one }))).entries()) {
    await ctx.db.insert("meetingLines", { meetingId, ...line, addedBy: memberId, key: `made-up-line-${i}`, version: 1 });
  }
}

export async function leadMeeting(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Done> {
  const { memberId } = await writerOf(ctx, caller);
  const meeting = await meetingOf(ctx, raw);
  if (!isOn(meeting)) throw new ConvexError(IT_IS_OVER);
  if (meeting.leaderId === memberId) return ALREADY;
  await ctx.db.patch("meetings", meeting._id, { leaderId: memberId, lastChangeAt: Date.now() });
  return DONE;
}

// The Agenda Item of this Meeting by its key. One that still waits comes into the Meeting
// with this: from then on it is in its record, and not on the agenda.
async function dealWith(ctx: MutationCtx, meeting: Meeting, key: string): Promise<Item> {
  const there = await itemOf(ctx, meeting._id, key);
  if (there) return there;
  if ((await itemsOf(ctx, meeting._id)).length >= MAX_ITEMS) throw new ConvexError(`A Meeting is about at most ${MAX_ITEMS} things. The others wait for the next one`);
  const { text, addedBy, version } = await takeFromAgenda(ctx, key);
  const id = await ctx.db.insert("meetingItems", { meetingId: meeting._id, key, text, addedBy, version });
  return (await ctx.db.get("meetingItems", id))!;
}

// To the next place, or to `to`. `isTalked` says whether the one that it leaves was talked
// about, or waits for the next Meeting.
export async function goOn(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Done> {
  const meeting = await ledBy(ctx, caller, raw);
  const { step, to, isTalked } = asObject(raw);
  if (typeof step !== "number" || typeof isTalked !== "boolean") throw new ConvexError("Say from where, and whether it was talked about");
  if (step !== meeting.step) return ALREADY;
  const stops = await agendaOf(ctx, meeting._id);
  const isPlace = (place: unknown): place is string => place === IMPROVE || place === END || stops.some(({ key }) => key === place);
  if (to !== undefined && !isPlace(to)) throw new ConvexError(NO_SUCH_AGENDA_ITEM);
  if (isTalked && stops.some(({ key }) => key === meeting.current)) await dealWith(ctx, meeting, meeting.current);
  await ctx.db.patch("meetings", meeting._id, { current: to ?? following(stops, meeting.current), step: meeting.step + 1, lastChangeAt: Date.now() });
  return DONE;
}

export async function endMeeting(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" | "already" | "nothing" }> {
  const seat = await writerOf(ctx, caller);
  const meeting = await meetingOf(ctx, raw);
  if (!isOn(meeting)) return ALREADY;
  if (!isLeading(meeting, seat)) throw new ConvexError(NOT_LEADING);
  return { status: (await close(ctx, meeting, Date.now())) === "nothing" ? "nothing" : "applied" };
}

// --- What is written. --------------------------------------------------------------------

export async function addLine(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Done> {
  const { memberId, isParent } = await writerOf(ctx, caller);
  const args = asObject(raw);
  const [fields, key, place] = [parseLine(raw), parseLineKey(args.key), parseId(args.place, "place")];
  const meeting = await meetingOf(ctx, raw);
  if (await lineOf(ctx, meeting._id, key)) return ALREADY;
  const isLate = !isOn(meeting) && Date.now() - endOf(meeting) >= LATE_LINE_MS;
  if (isLate && !isParent) throw new ConvexError(IT_IS_OVER);
  if ((await linesOf(ctx, meeting._id)).length >= MAX_LINES) throw new ConvexError(`A Meeting has at most ${MAX_LINES} lines. Delete one first`);
  if (place !== IMPROVE) {
    const { isWordless } = isLate ? await dealtItem(ctx, meeting, place) : await dealWith(ctx, meeting, place);
    if (isWordless && fields.kind === "minute") throw new ConvexError(NO_WORDS_KEPT);
  }
  await ctx.db.insert("meetingLines", { meetingId: meeting._id, place, ...fields, addedBy: memberId, key, version: 1 });
  await touch(ctx, meeting);
  return DONE;
}

async function dealtItem(ctx: QueryCtx, meeting: Meeting, key: string): Promise<Item> {
  const item = await itemOf(ctx, meeting._id, key);
  if (!item) throw new ConvexError(NO_SUCH_AGENDA_ITEM);
  return item;
}

// The line as the caller saw it, for a change that they may make.
async function openedLine(ctx: QueryCtx, caller: Caller, raw: unknown): Promise<{ meeting: Meeting; line: Line }> {
  const seat = await writerOf(ctx, caller);
  const args = asObject(raw);
  const [key, version] = [parseLineKey(args.key), parseVersion(args.version)];
  const meeting = await meetingOf(ctx, raw);
  const line = await lineOf(ctx, meeting._id, key);
  if (!line) throw new ConvexError(NO_SUCH_LINE);
  if (!mayChangeLine(seat, line, isOn(meeting))) throw new ConvexError(isOn(meeting) ? NOT_YOUR_LINE : ONLY_A_PARENT_AFTER);
  if (line.version !== version) throw new ConvexError(LINE_CHANGED);
  return { meeting, line };
}

export async function changeLine(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Done> {
  const fields = parseLine(raw);
  const { meeting, line } = await openedLine(ctx, caller, raw);
  if (fields.kind === "minute" && (await itemOf(ctx, meeting._id, line.place))?.isWordless) throw new ConvexError(NO_WORDS_KEPT);
  if (line.text !== fields.text || line.kind !== fields.kind) await ctx.db.patch("meetingLines", line._id, { ...fields, version: line.version + 1 });
  await touch(ctx, meeting);
  return DONE;
}

export async function deleteLine(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Done> {
  const { meeting, line } = await openedLine(ctx, caller, raw);
  await deleteLines(ctx, [line]);
  await touch(ctx, meeting);
  return DONE;
}

// --- What becomes of an Agenda Item. -------------------------------------------------------

// Its words and its Minutes are deleted, here and in a Proposal about it, and so is whose
// it was. What was decided stays: that is what the Family wants to remember of it. For a
// Parent alone: it cannot be undone, and anybody takes the lead with one press.
export async function keepNoWords(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Done> {
  const { isParent } = await writerOf(ctx, caller);
  const meeting = await meetingOf(ctx, raw);
  if (!isParent) throw new ConvexError(ONLY_A_PARENT_FORGETS);
  const key = parseId(asObject(raw).item, "item");
  const item = isOn(meeting) ? await dealWith(ctx, meeting, key) : await dealtItem(ctx, meeting, key);
  await deleteLines(ctx, (await linesUnder(ctx, meeting._id, key)).filter(({ kind }) => kind !== "decision"));
  await ctx.db.patch("meetingItems", item._id, { text: "", isWordless: true, addedBy: undefined });
  await forgetAsksAbout(ctx, key);
  await touch(ctx, meeting);
  return DONE;
}

// It was not talked about after all, and waits for the next Meeting.
export async function bringBack(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Done> {
  const seat = await writerOf(ctx, caller);
  const meeting = await meetingOf(ctx, raw);
  if (!seat.isParent && !isLeading(meeting, seat)) throw new ConvexError(isOn(meeting) ? LEADER_OR_PARENT : ONLY_A_PARENT_AFTER);
  const key = parseId(asObject(raw).item, "item");
  const item = await dealtItem(ctx, meeting, key);
  if (item.isWordless) throw new ConvexError(NO_WORDS_KEPT);
  if ((await linesUnder(ctx, meeting._id, key)).length > 0) throw new ConvexError(SOMETHING_IS_WRITTEN);
  // Only for their own: to a Parent it would say how many of what is open are of one Member.
  if (item.addedBy === seat.memberId && !(await hasRoom(ctx, seat.memberId))) throw new ConvexError(NO_ROOM_ON_AGENDA);
  await putOnAgenda(ctx, item);
  await deleteItem(ctx, item);
  await touch(ctx, meeting);
  return DONE;
}

// All of a Meeting goes, for good. With `keepsItems` what it dealt with is on the agenda
// again, as if there had been no Meeting: a Child may have played with it.
export async function deleteMeeting(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Done> {
  const { isParent } = await writerOf(ctx, caller);
  const meeting = await meetingOf(ctx, raw);
  const { keepsItems } = asObject(raw);
  if (typeof keepsItems !== "boolean") throw new ConvexError("Say whether its Agenda Items stay");
  if (!isParent) throw new ConvexError(ONLY_A_PARENT_AFTER);
  if (isOn(meeting)) throw new ConvexError(END_IT_FIRST);
  for (const item of await itemsOf(ctx, meeting._id)) {
    if (keepsItems && !item.isWordless) await putOnAgenda(ctx, item);
    else await forgetAsksAbout(ctx, item.key);
    await deleteItem(ctx, item);
  }
  await deleteLines(ctx, await linesOf(ctx, meeting._id));
  await ctx.db.delete("meetings", meeting._id);
  await recordChangeIn(ctx, "meetings", "meeting.changed", caller, undefined, keepsItems ? "deleted a Family Meeting, and put what it was about back on the agenda" : "deleted a Family Meeting");
  return DONE;
}

// --- The rest. ---------------------------------------------------------------------------

// A Member leaves the Family. What was said stays, and is nobody's.
export async function releaseMeetingsOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const newest = await newestMeeting(ctx);
  if (newest?.leaderId === memberId) await ctx.db.patch("meetings", newest._id, { leaderId: undefined });
  // An ID that is left after so many shows no name, because nobody has it any more.
  const items = await ctx.db
    .query("meetingItems")
    .withIndex("by_addedBy", (q) => q.eq("addedBy", memberId))
    .take(1000);
  for (const { _id } of items) await ctx.db.patch("meetingItems", _id, { addedBy: undefined });
  const lines = await ctx.db
    .query("meetingLines")
    .withIndex("by_addedBy", (q) => q.eq("addedBy", memberId))
    .take(1000);
  for (const { _id } of lines) await ctx.db.patch("meetingLines", _id, { addedBy: undefined });
}
