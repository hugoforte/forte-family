// The Family Meeting itself and the Parents' Meeting (glossary, ADR-0021, ADR-0023): the
// only code that writes their tables. The rules are in familyMeetingRules.ts.
//
// What a Family Meeting shows is what every Member may see, because a phone lies on the
// table for all to look at, and that can be the phone of a Parent. So nothing asks for an
// Agenda Item that is not for everyone, no answer says that there is one, and a Parent
// gets the same answer as a Child. Nothing says who brought an Agenda Item or who wrote a
// line, not even to that Member; whoever may change a line gets its version.
//
// The Parents' Meeting is the other way round: it is about what is for the Parents first,
// and nobody but a Parent hears that there is one. seatOf is the one door to it. Each
// function takes the kind of Meeting last, and the Family Meeting is what it is without
// one, so whatever forgets it shows no Parents' Meeting. No kind ever comes from a phone.
//
// Nothing here goes to a log, and no refusal says what somebody wrote.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import { recordChangeIn } from "./activity";
import { END, endOf, following, goesOn, IMPROVE, isFixedPlace, isUnderWay, LATE_LINE_MS, LOOK_BACK, lookBackSince, MAX_ACTION_ITEMS, MAX_ITEMS, MAX_LINES, mayChangeLine, parseLine, parseLineKey, START, WEEK, type LineFields, type LineViewer } from "./familyMeetingRules";
import { hasWeek } from "./meetingParts";
import { takesPlaceOfAgent } from "./meetingRules";
import { forgetAsksAbout, hasRoom, NO_AGENT, NO_SUCH_AGENDA_ITEM, openForEveryone, openForParents, putOnAgenda, readMeetingDays, takeForParents, takeFromAgenda, viewerWith, wordsForParents, type OfParents } from "./meetings";
import { forgetCame, forgetTasksOfMeeting, hasTaskOf, isTaskOf, makeRoomForTask, noteTaskOf, tasksAt, tasksOfMeeting } from "./meetingTasks";
import { FAMILY_KIND, newestMeeting, PARENTS_KIND, type MeetingKind } from "./meetingUnderWay";
import { asObject, parseId, parseVersion } from "./parse";
import { mayAddTasks, NO_SUCH_TASK, type AtTable, type TaskForEveryone } from "./taskAccess";
import { addForMeeting, forgetForMeeting, forgetWordsOf, takeBackAdded, type AddTask } from "./tasks";

type Meeting = Doc<"meetings">;
type Item = Doc<"meetingItems">;
type Line = Doc<"meetingLines">;

// What each change is sent with. `step` is that of the Meeting as the page shows it.
export type OfMeeting = { meeting: string };
export type Go = OfMeeting & { step: number; to?: string; isTalked: boolean; hasWeek?: boolean };
export type AddLine = OfMeeting & LineFields & { place: string; key: string };
export type OfLine = OfMeeting & { key: string; version: number };
export type ChangeLine = OfLine & LineFields;
export type OfItem = OfMeeting & { item: string };
// With the Tasks that came of it and the lines for which a Parent is asked for one, as whoever
// presses was told of them, and whether they stay. They do when nothing is said.
export type KeepNoWords = OfItem & { tasks?: string[]; asks?: string[]; keepsTasks?: boolean };
export type DeleteMeeting = OfMeeting & { keepsItems: boolean };
export type MakeTask = OfMeeting & { line: string } & Pick<AddTask, "title" | "assigneeId" | "dueDay">;
export type OfTask = OfMeeting & { task: string };

export const NO_SUCH_MEETING = "There is no such Meeting";
export const IT_IS_OVER = "This Meeting is over";
export const NOT_LEADING = "Somebody else leads the Meeting now";
export const ONLY_AT_ACT = "Your Access to Meetings is Suggest. Somebody else writes during the Meeting";
export const ONLY_A_PARENT_AFTER = "Once the Meeting is over, only a Parent does that";
export const LEADER_OR_PARENT = "Only whoever leads does that, or a Parent";
export const ONLY_A_PARENT_FORGETS = "Only a Parent deletes the words of this";
export const CAME_SINCE = "The Tasks that came of this changed since. Look at it again";
export const NO_SUCH_LINE = "This line is not there any more";
export const LINE_CHANGED = "This line changed since. Look at it again";
export const NOT_YOUR_LINE = "Only whoever wrote this line or a Parent changes it";
export const NO_WORDS_KEPT = "The Family keeps no words of this, so nothing is written under it but a Decision";
export const SOMETHING_IS_WRITTEN = "Something is written under this, so it stays in this Meeting. Put it on the agenda anew for the next one";
export const NO_ROOM_ON_AGENDA = "There is no room for this on the agenda now. Take something else off first";
export const END_IT_FIRST = "This Meeting is under way. End it first";
export const MAX_PAST = 100;

// --- Who asks, and for which. ---------------------------------------------------------

type Seat = LineViewer & { memberId: Id<"members">; kind: MeetingKind };

// The door of both kinds. Whoever is no Parent gets the same answer to all that they ask
// about a Parents' Meeting, whatever their Access is and whether or not there is one, and
// nothing is read for it.
async function seatOf(ctx: QueryCtx, caller: Caller, kind: MeetingKind, operation: "read" | "doOwn" = "read"): Promise<Seat> {
  if (caller.kind !== "member") throw new ConvexError(NO_AGENT);
  if (kind !== FAMILY_KIND && caller.member.role !== "parent") throw new ConvexError(NO_SUCH_MEETING);
  const { memberId, role, level } = await viewerWith(ctx, caller, operation);
  return { memberId, kind, isParent: role === "parent", mayWrite: level === "act" };
}
async function writerOf(ctx: QueryCtx, caller: Caller, kind: MeetingKind): Promise<Seat> {
  const seat = await seatOf(ctx, caller, kind, "doOwn");
  if (!seat.mayWrite) throw new ConvexError(ONLY_AT_ACT);
  return seat;
}

// One of another kind than that of the seat is as one that never was, also to a Parent.
async function findMeeting(ctx: QueryCtx, { kind }: Seat, raw: unknown): Promise<Meeting | null> {
  const { meeting } = asObject(raw);
  const id = typeof meeting === "string" ? ctx.db.normalizeId("meetings", meeting) : null;
  const row = id && (await ctx.db.get("meetings", id));
  return row && row.kind === kind ? row : null;
}
async function meetingOf(ctx: QueryCtx, seat: Seat, raw: unknown): Promise<Meeting> {
  const row = await findMeeting(ctx, seat, raw);
  if (!row) throw new ConvexError(NO_SUCH_MEETING);
  return row;
}
const isParents = ({ kind }: Pick<Meeting, "kind">): boolean => kind === PARENTS_KIND;
// Who sees what comes out of a Meeting: a Task, or an Agenda Item that goes back.
const shownToOf = (meeting: Pick<Meeting, "kind">) => (isParents(meeting) ? "parents" : "everyone");
// The Parents' Meeting has no Standing Items.
const isFixedIn = (meeting: Pick<Meeting, "kind">, place: string): boolean => isFixedPlace(place) && !(place === WEEK && isParents(meeting));
const isOn = (meeting: Meeting): boolean => isUnderWay(meeting, Date.now());
// What was sent while there was no connection still comes in for a while after the end.
const isLongOver = (meeting: Meeting): boolean => !isOn(meeting) && Date.now() - endOf(meeting) >= LATE_LINE_MS;
const isLeading = (meeting: Meeting, { memberId }: Seat): boolean => isOn(meeting) && meeting.leaderId === memberId;

async function ledBy(ctx: QueryCtx, caller: Caller, raw: unknown, kind: MeetingKind): Promise<Meeting> {
  const seat = await writerOf(ctx, caller, kind);
  const meeting = await meetingOf(ctx, seat, raw);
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

// Whether it was only started: nothing was written in it or talked about, and no Task came
// of it.
export const isEmpty = async (ctx: QueryCtx, meetingId: Id<"meetings">): Promise<boolean> => {
  const item = await ctx.db
    .query("meetingItems")
    .withIndex("by_meeting_key", (q) => q.eq("meetingId", meetingId))
    .first();
  const line = await ctx.db
    .query("meetingLines")
    .withIndex("by_meeting_place", (q) => q.eq("meetingId", meetingId))
    .first();
  return item === null && line === null && (await tasksOfMeeting(ctx, meetingId)).length === 0;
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

// The last three only in a Parents' Meeting: whose words of a Child they are, that it stays on
// the agenda all the time, and that it is not there any more, where its words were.
export type MeetingItem = { key: string; text: string; isTalked: boolean; isWordless?: true; from?: string; stays?: true; isGone?: true };
const isOnAgenda = ({ text, isWordless }: Item): boolean => text === "" && !isWordless;
async function dealtWith(ctx: QueryCtx, item: Item): Promise<MeetingItem> {
  const { key, text, isWordless } = item;
  const talked = { key, text, isTalked: true, ...(isWordless && { isWordless: true as const }) };
  if (!isOnAgenda(item)) return talked;
  const there = await wordsForParents(ctx, key);
  return there ? { ...talked, ...there, stays: true } : { ...talked, isGone: true };
}
const itemsIn = async (ctx: QueryCtx, meetingId: Id<"meetings">): Promise<MeetingItem[]> =>
  await Promise.all((await itemsOf(ctx, meetingId)).sort(byAge).map(async (item) => await dealtWith(ctx, item)));

// What waits for a Meeting of this kind.
const waitsFor = async (ctx: QueryCtx, meeting: Pick<Meeting, "kind">): Promise<OfParents[]> =>
  isParents(meeting) ? await openForParents(ctx) : (await openForEveryone(ctx)).map(({ key, text }) => ({ key, text }));

// The whole agenda of a Meeting: what waits, and what it has dealt with.
async function agendaOf(ctx: QueryCtx, meeting: Meeting): Promise<MeetingItem[]> {
  const talked = await itemsIn(ctx, meeting._id);
  const waits = (await waitsFor(ctx, meeting)).filter(({ key }) => !talked.some((one) => one.key === key));
  return [...waits.map((one) => ({ ...one, isTalked: false })), ...talked].sort((a, b) => (a.key < b.key ? -1 : 1));
}

// The Meeting that is under way, for the page that everyone follows.
export async function readNow(ctx: QueryCtx, caller: Caller, kind: MeetingKind = FAMILY_KIND) {
  const seat = await seatOf(ctx, caller, kind);
  const meeting = await newestMeeting(ctx, seat.kind);
  if (!meeting || !isOn(meeting)) return null;
  const items = await agendaOf(ctx, meeting);
  const leader = await leaderName(ctx, meeting);
  const isThere = isFixedIn(meeting, meeting.current) || meeting.current === END || items.some(({ key }) => key === meeting.current);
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
export async function readLines(ctx: QueryCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND) {
  const seat = await seatOf(ctx, caller, kind);
  const meeting = await meetingOf(ctx, seat, raw);
  const place = parseId(asObject(raw).place, "place");
  return (await linesUnder(ctx, meeting._id, place)).sort(byAge).map((line) => shownLine(seat, meeting, line));
}

// All of one Meeting, in the order in which it came. After its end a Parent alone changes it,
// and whoever else writes in a Meeting makes a Task of a line `mayMakeUntil` then.
export async function readRecord(ctx: QueryCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND) {
  const seat = await seatOf(ctx, caller, kind);
  const meeting = await meetingOf(ctx, seat, raw);
  return {
    id: meeting._id as string,
    startedAt: meeting.startedAt,
    isOn: isOn(meeting),
    mayChange: seat.isParent && !isOn(meeting),
    ...(seat.mayWrite && !seat.isParent && !isOn(meeting) && !isLongOver(meeting) && { mayMakeUntil: endOf(meeting) + LATE_LINE_MS }),
    items: await itemsIn(ctx, meeting._id),
    lines: (await linesOf(ctx, meeting._id)).sort(byAge).map((line) => ({ ...shownLine(seat, meeting, line), place: line.place })),
  };
}

// The newest Meeting, for the page of the agenda: to go to it, to go on with it or to
// start one.
export async function readLast(ctx: QueryCtx, caller: Caller, asked: MeetingKind = FAMILY_KIND) {
  const { mayWrite, kind } = await seatOf(ctx, caller, asked);
  const meeting = await newestMeeting(ctx, kind);
  if (!meeting) return { mayStart: mayWrite };
  const { startedAt, lastChangeAt, endedAt } = meeting;
  const leader = await leaderName(ctx, meeting);
  return { mayStart: mayWrite, last: { id: meeting._id as string, startedAt, lastChangeAt, ...(endedAt !== undefined && { endedAt }), ...(leader !== undefined && { leader }) } };
}

export async function readPast(ctx: QueryCtx, caller: Caller, asked: MeetingKind = FAMILY_KIND) {
  const { kind } = await seatOf(ctx, caller, asked);
  const rows = await ctx.db
    .query("meetings")
    .withIndex("by_kind_startedAt", (q) => q.eq("kind", kind))
    .order("desc")
    .take(MAX_PAST + 1);
  const [newest, ...older] = rows.slice(0, MAX_PAST);
  // One that nobody ended can be empty until the next one begins.
  const isShown = newest && !isOn(newest) && !(await isEmpty(ctx, newest._id));
  return { meetings: [...(isShown ? [newest] : []), ...older].map(({ _id, startedAt }) => ({ id: _id as string, startedAt })), more: rows.length > MAX_PAST };
}

// --- The Tasks that came of it. ----------------------------------------------------------
//
// No answer of a Meeting says whose a Task is and that it is not done, both: that would
// show, at the table, who did not do what they said. readTasks says for whom each one is,
// and readLookBack how each one stands.

// Who agreed to do what, in the order in which it was said, and the lines for which a
// Parent is asked. `add` is what Access says to one more, and `days` when the next Meeting
// is, by which one is usually done: the Parents have no day of their own. Null for whoever
// has no Access to Tasks, and once the Meeting is no more: a form on a phone can still ask
// then.
export async function readTasks(ctx: QueryCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND) {
  const seat = await seatOf(ctx, caller, kind);
  const meeting = await findMeeting(ctx, seat, raw);
  const add = await mayAddTasks(ctx, caller);
  if (!meeting || add === null) return null;
  const [came, days] = [await tasksOfMeeting(ctx, meeting._id), isParents(meeting) ? null : await readMeetingDays(ctx)];
  return {
    add,
    ...(days && { days }),
    tasks: came.flatMap(({ line, place, task }) => (task ? [{ id: task._id as string, line, place, title: task.title, dueDay: task.dueDay, dueMinutes: task.dueMinutes, timeZone: task.timeZone, ...(task.who && { who: task.who }) }] : [])),
    asked: came.flatMap(({ line, place, task }) => (task ? [] : [{ line, place }])),
  };
}

// So many Meetings are looked at, besides one that is under way, and so many Tasks of them:
// one change may ask the database 4,096 times at most, and with these it does about 3,000
// times when each Meeting has all that it can have.
const MOST_LOOKED_BACK = 14;
const MOST_AGREED = 4 * MAX_ACTION_ITEMS;
// The Meetings whose Tasks the next one begins with, or the one that is under way, the oldest
// first (lookBackSince). One with nothing in it, that nobody ended, is not the last one.
async function lookedBackAt(ctx: QueryCtx, { kind }: Seat): Promise<{ startedAt: number; tasks: TaskForEveryone[] }[]> {
  const newest = await ctx.db
    .query("meetings")
    .withIndex("by_kind_startedAt", (q) => q.eq("kind", kind))
    .order("desc")
    .take(MOST_LOOKED_BACK + 1);
  const found: { startedAt: number; tasks: TaskForEveryone[] }[] = [];
  let [since, count]: [number | undefined, number] = [undefined, 0];
  for (const { _id, startedAt } of newest.filter((meeting) => !isOn(meeting)).slice(0, MOST_LOOKED_BACK)) {
    if (since !== undefined && startedAt < since) break;
    const tasks = (await tasksOfMeeting(ctx, _id)).flatMap(({ task }) => task ?? []);
    if (since === undefined && (tasks.length > 0 || !(await isEmpty(ctx, _id)))) since = lookBackSince(startedAt, Date.now());
    count += tasks.length;
    if (count > MOST_AGREED) break;
    if (tasks.length > 0) found.unshift({ startedAt, tasks });
  }
  return found;
}

// What the Family said last time that it would do, and how it stands: for the page of the
// agenda, and for the first place of a Meeting. `startedAt` is that of the first Meeting of
// `isSeveral`. Null when there is nothing, and for whoever has no Access to Tasks.
export async function readLookBack(ctx: QueryCtx, caller: Caller, kind: MeetingKind = FAMILY_KIND) {
  const seat = await seatOf(ctx, caller, kind);
  if ((await mayAddTasks(ctx, caller)) === null) return null;
  const found = await lookedBackAt(ctx, seat);
  if (found.length === 0) return null;
  const agreed = found.flatMap(({ tasks }) => tasks);
  return {
    startedAt: found[0].startedAt,
    ...(found.length > 1 && { isSeveral: true as const }),
    tasks: agreed.map(({ _id, title, stands, dueDay, dueMinutes, timeZone }) => ({ id: _id as string, title, stands, ...(stands === "open" && { dueDay, dueMinutes, timeZone }) })),
  };
}

// A line becomes a Task that all who see the Meeting see, added by whoever presses, by the
// rules of Tasks: so one of the Parents' Meeting is given to no Child.
export async function makeTask(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<{ status: "applied"; task: string } | { status: "proposed" } | { status: "already" }> {
  const seat = await writerOf(ctx, caller, kind);
  const { isParent } = seat;
  const { title, assigneeId, dueDay, ...args } = asObject(raw);
  const key = parseLineKey(args.line);
  const meeting = await meetingOf(ctx, seat, raw);
  if (!isParent && isLongOver(meeting)) throw new ConvexError(ONLY_A_PARENT_AFTER);
  const line = await lineOf(ctx, meeting._id, key);
  if (!line) throw new ConvexError(NO_SUCH_LINE);
  // Somebody else made it one a moment before: theirs is the one.
  if (await hasTaskOf(ctx, meeting._id, key)) return ALREADY;
  await forgetWordsOf(ctx, await makeRoomForTask(ctx, meeting._id));
  const made = await addForMeeting(ctx, caller, { title, assigneeId, dueDay, shownTo: shownToOf(meeting), subtasks: [] });
  await noteTaskOf(ctx, line, made);
  await touch(ctx, meeting);
  return "taskId" in made ? { status: "applied", task: made.taskId } : { status: "proposed" };
}

// The Undo of whoever just made it.
export async function takeBackTask(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<Done> {
  const meeting = await meetingOf(ctx, await writerOf(ctx, caller, kind), raw);
  const task = parseId(asObject(raw).task, "task");
  if (!(await isTaskOf(ctx, meeting._id, task))) throw new ConvexError(NO_SUCH_TASK);
  await takeBackAdded(ctx, caller, task);
  return DONE;
}

// --- To hold it. -----------------------------------------------------------------------

type Done = { status: "applied" | "already" };
const DONE = { status: "applied" } as const;
// Somebody else did it a moment before, or the same press came twice.
const ALREADY = { status: "already" } as const;

const deleteItem = async (ctx: MutationCtx, { _id }: Item) => await ctx.db.delete("meetingItems", _id);
const deleteLines = async (ctx: MutationCtx, lines: Line[]) => {
  for (const { _id } of lines) await ctx.db.delete("meetingLines", _id);
};

// A Meeting with nothing in it leaves nothing behind.
async function close(ctx: MutationCtx, meeting: Meeting, endedAt: number): Promise<"kept" | "nothing"> {
  if (await isEmpty(ctx, meeting._id)) {
    await forgetTasksOfMeeting(ctx, meeting._id);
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

// One Meeting of a kind at a time: Convex runs one change after the other, so whoever
// presses a moment later is in the same one. Whoever starts it leads. A page that knows the
// week ahead says which day it is where it is.
export type Start = { week?: AtTable };
export async function startMeeting(ctx: MutationCtx, caller: Caller, { week }: Start = {}, asked: MeetingKind = FAMILY_KIND): Promise<Done> {
  const seat = await writerOf(ctx, caller, asked);
  const { memberId, kind } = seat;
  const now = Date.now();
  const newest = await newestMeeting(ctx, kind);
  if (newest && isUnderWay(newest, now)) return ALREADY;
  if (newest && goesOn(newest, now)) {
    await ctx.db.patch("meetings", newest._id, { endedAt: undefined, leaderId: memberId, lastChangeAt: now, step: newest.step + 1 });
    return DONE;
  }
  if (newest && newest.endedAt === undefined) await close(ctx, newest, endOf(newest));
  const waits = (await waitsFor(ctx, seat)).map(({ key }) => ({ key, isTalked: false }));
  const looksBack = (await lookedBackAt(ctx, seat)).length > 0;
  const isAllThereIs = !looksBack && waits.length === 0 && !isParents(seat);
  // A Standing Item that fails says so on the page, and holds up no Meeting.
  const beginsWithWeek = isAllThereIs && week !== undefined && (await hasWeek(ctx, caller, week).catch(() => false));
  await ctx.db.insert("meetings", { kind, startedAt: now, lastChangeAt: now, leaderId: memberId, current: looksBack ? LOOK_BACK : following(waits, START, beginsWithWeek), step: 1 });
  return DONE;
}

// For the made-up Family (seed.ts): one that was over at `endedAt`. There is none yet that
// is as old.
export type PastItem = { text: string; isWordless?: true; lines: LineFields[] };
export async function insertPastMeeting(ctx: MutationCtx, memberId: Id<"members">, { items, improve, ...times }: { startedAt: number; endedAt: number; items: PastItem[]; improve: LineFields[] }, kind: MeetingKind = FAMILY_KIND): Promise<void> {
  const oldest = await ctx.db
    .query("meetings")
    .withIndex("by_kind_startedAt", (q) => q.eq("kind", kind))
    .first();
  if (oldest && oldest.startedAt <= times.startedAt) return;
  const meetingId = await ctx.db.insert("meetings", { kind, ...times, lastChangeAt: times.endedAt, current: END, step: 1 });
  const places = [...items.map(({ lines }, i) => ({ place: `made-up-${i}`, lines })), { place: IMPROVE, lines: improve }];
  for (const [i, { lines: _, ...item }] of items.entries()) await ctx.db.insert("meetingItems", { meetingId, key: places[i].place, ...item, addedBy: memberId, version: 1 });
  for (const [i, line] of places.flatMap(({ place, lines }) => lines.map((one) => ({ place, ...one }))).entries()) {
    await ctx.db.insert("meetingLines", { meetingId, ...line, addedBy: memberId, key: `made-up-line-${i}`, version: 1 });
  }
}

export async function leadMeeting(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<Done> {
  const seat = await writerOf(ctx, caller, kind);
  const { memberId } = seat;
  const meeting = await meetingOf(ctx, seat, raw);
  if (!isOn(meeting)) throw new ConvexError(IT_IS_OVER);
  if (meeting.leaderId === memberId) return ALREADY;
  await ctx.db.patch("meetings", meeting._id, { leaderId: memberId, lastChangeAt: Date.now() });
  return DONE;
}

// The Agenda Item of this Meeting by its key. One that still waits comes into the Meeting
// with this: from then on it is in its record, and not on the agenda, but for one of a Child
// that the Parents talk about (takeForParents).
async function dealWith(ctx: MutationCtx, meeting: Meeting, key: string): Promise<Item> {
  const there = await itemOf(ctx, meeting._id, key);
  if (there) return there;
  if ((await itemsOf(ctx, meeting._id)).length >= MAX_ITEMS) throw new ConvexError(`A Meeting is about at most ${MAX_ITEMS} things. The others wait for the next one`);
  const { text, addedBy, version } = isParents(meeting) ? await takeForParents(ctx, key) : await takeFromAgenda(ctx, key);
  const id = await ctx.db.insert("meetingItems", { meetingId: meeting._id, key, text, addedBy, version });
  return (await ctx.db.get("meetingItems", id))!;
}

// To the next place, or to `to`. `isTalked` says whether the one that it leaves was talked
// about, or waits for the next Meeting. A page that knows the week ahead says with `hasWeek`
// that something is in it, and it comes next once no Agenda Item does, also none that somebody
// added just now. A page from before it goes past it.
export async function goOn(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<Done> {
  const meeting = await ledBy(ctx, caller, raw, kind);
  const { step, to, isTalked, hasWeek: isWeekNext } = asObject(raw);
  if (typeof step !== "number" || typeof isTalked !== "boolean") throw new ConvexError("Say from where, and whether it was talked about");
  if (step !== meeting.step) return ALREADY;
  const stops = await agendaOf(ctx, meeting);
  const isPlace = (place: unknown): place is string => typeof place === "string" && (isFixedIn(meeting, place) || place === END || stops.some(({ key }) => key === place));
  if (to !== undefined && !isPlace(to)) throw new ConvexError(NO_SUCH_AGENDA_ITEM);
  if (isTalked && stops.some(({ key }) => key === meeting.current)) await dealWith(ctx, meeting, meeting.current);
  await ctx.db.patch("meetings", meeting._id, { current: to ?? following(stops, meeting.current, isWeekNext === true && !isParents(meeting)), step: meeting.step + 1, lastChangeAt: Date.now() });
  return DONE;
}

export async function endMeeting(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<{ status: "applied" | "already" | "nothing" }> {
  const seat = await writerOf(ctx, caller, kind);
  const meeting = await meetingOf(ctx, seat, raw);
  if (!isOn(meeting)) return ALREADY;
  if (!isLeading(meeting, seat)) throw new ConvexError(NOT_LEADING);
  return { status: (await close(ctx, meeting, Date.now())) === "nothing" ? "nothing" : "applied" };
}

// --- What is written. --------------------------------------------------------------------

export async function addLine(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<Done> {
  const seat = await writerOf(ctx, caller, kind);
  const { memberId, isParent } = seat;
  const args = asObject(raw);
  const [fields, key, place] = [parseLine(raw), parseLineKey(args.key), parseId(args.place, "place")];
  const meeting = await meetingOf(ctx, seat, raw);
  if (await lineOf(ctx, meeting._id, key)) return ALREADY;
  const isLate = isLongOver(meeting);
  if (isLate && !isParent) throw new ConvexError(IT_IS_OVER);
  if ((await linesOf(ctx, meeting._id)).length >= MAX_LINES) throw new ConvexError(`A Meeting has at most ${MAX_LINES} lines. Delete one first`);
  if (!isFixedIn(meeting, place)) {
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
async function openedLine(ctx: QueryCtx, caller: Caller, raw: unknown, kind: MeetingKind): Promise<{ meeting: Meeting; line: Line }> {
  const seat = await writerOf(ctx, caller, kind);
  const args = asObject(raw);
  const [key, version] = [parseLineKey(args.key), parseVersion(args.version)];
  const meeting = await meetingOf(ctx, seat, raw);
  const line = await lineOf(ctx, meeting._id, key);
  if (!line) throw new ConvexError(NO_SUCH_LINE);
  if (!mayChangeLine(seat, line, isOn(meeting))) throw new ConvexError(isOn(meeting) ? NOT_YOUR_LINE : ONLY_A_PARENT_AFTER);
  if (line.version !== version) throw new ConvexError(LINE_CHANGED);
  return { meeting, line };
}

export async function changeLine(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<Done> {
  const { meeting, line } = await openedLine(ctx, caller, raw, kind);
  const fields = parseLine(raw);
  if (fields.kind === "minute" && (await itemOf(ctx, meeting._id, line.place))?.isWordless) throw new ConvexError(NO_WORDS_KEPT);
  if (line.text !== fields.text || line.kind !== fields.kind) await ctx.db.patch("meetingLines", line._id, { ...fields, version: line.version + 1 });
  await touch(ctx, meeting);
  return DONE;
}

export async function deleteLine(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<Done> {
  const { meeting, line } = await openedLine(ctx, caller, raw, kind);
  await deleteLines(ctx, [line]);
  await touch(ctx, meeting);
  return DONE;
}

// --- What becomes of an Agenda Item. -------------------------------------------------------

function parseNamed(raw: unknown = []): ReadonlySet<string> {
  if (!Array.isArray(raw)) throw new ConvexError("The Tasks are a list");
  return new Set(raw.map((id) => parseId(id, "task")));
}
const areNamed = (there: readonly string[], named: ReadonlySet<string>): boolean => there.length === named.size && there.every((one) => named.has(one));

// Its words and its Minutes are deleted, here and in a Proposal about it, and so is whose
// it was. The Tasks that came of it have words of their own, and somebody may need one: they
// stay, with the questions to a Parent for one, unless a Parent says that they go too, and
// names each of both. What was decided stays, with its Task: that is what the Family wants to
// remember of it. For a Parent alone: it cannot be undone, and anybody takes the lead with
// one press.
export async function keepNoWords(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<Done> {
  const seat = await writerOf(ctx, caller, kind);
  const meeting = await meetingOf(ctx, seat, raw);
  if (!seat.isParent) throw new ConvexError(ONLY_A_PARENT_FORGETS);
  const args = asObject(raw);
  const { keepsTasks = true } = args;
  if (typeof keepsTasks !== "boolean") throw new ConvexError("Say whether its Tasks stay");
  const [key, named, asked] = [parseId(args.item, "item"), parseNamed(args.tasks), parseNamed(args.asks)];
  const item = isOn(meeting) ? await dealWith(ctx, meeting, key) : await dealtItem(ctx, meeting, key);
  const lines = await linesUnder(ctx, meeting._id, key);
  const decided = new Set(lines.filter(({ kind }) => kind === "decision").map((line) => line.key));
  const came = await tasksAt(ctx, meeting._id, key, decided);
  const isSaid = areNamed(came.flatMap(({ taskId }) => taskId ?? []), named);
  const asks = came.flatMap(({ isAsked, line }) => (isAsked ? [line] : []));
  if (!isSaid || (!keepsTasks && !areNamed(asks, asked))) throw new ConvexError(CAME_SINCE);
  const going = keepsTasks ? came.filter(({ isThere }) => !isThere) : came;
  await forgetForMeeting(ctx, caller, going);
  await forgetCame(ctx, going);
  await deleteLines(ctx, lines.filter((line) => !decided.has(line.key)));
  await ctx.db.patch("meetingItems", item._id, { text: "", isWordless: true, addedBy: undefined });
  if (!isParents(meeting)) await forgetAsksAbout(ctx, key);
  await touch(ctx, meeting);
  return DONE;
}

// The Item leaves the record and waits again. What a Child wrote for the Parents waits all
// the time.
async function putBack(ctx: MutationCtx, meeting: Meeting, item: Item): Promise<void> {
  if (!isOnAgenda(item)) await putOnAgenda(ctx, item, shownToOf(meeting));
}

// It was not talked about after all, and waits for the next Meeting.
export async function bringBack(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<Done> {
  const seat = await writerOf(ctx, caller, kind);
  const meeting = await meetingOf(ctx, seat, raw);
  if (!seat.isParent && !isLeading(meeting, seat)) throw new ConvexError(isOn(meeting) ? LEADER_OR_PARENT : ONLY_A_PARENT_AFTER);
  const key = parseId(asObject(raw).item, "item");
  const item = await dealtItem(ctx, meeting, key);
  if (item.isWordless) throw new ConvexError(NO_WORDS_KEPT);
  if ((await linesUnder(ctx, meeting._id, key)).length > 0) throw new ConvexError(SOMETHING_IS_WRITTEN);
  // Only for their own: to a Parent it would say how many of what is open are of one Member.
  if (item.addedBy === seat.memberId && !takesPlaceOfAgent({ ...item, shownTo: shownToOf(meeting) }) && !(await hasRoom(ctx, seat.memberId))) throw new ConvexError(NO_ROOM_ON_AGENDA);
  await putBack(ctx, meeting, item);
  await deleteItem(ctx, item);
  await touch(ctx, meeting);
  return DONE;
}

// All of a Meeting goes, for good. With `keepsItems` what it dealt with is on the agenda
// again, as if there had been no Meeting: a Child may have played with it. The Activity says
// nothing of a Parents' Meeting, as of all that was written for the Parents.
export async function deleteMeeting(ctx: MutationCtx, caller: Caller, raw: unknown, kind: MeetingKind = FAMILY_KIND): Promise<Done> {
  const seat = await writerOf(ctx, caller, kind);
  const meeting = await meetingOf(ctx, seat, raw);
  const { keepsItems } = asObject(raw);
  if (typeof keepsItems !== "boolean") throw new ConvexError("Say whether its Agenda Items stay");
  if (!seat.isParent) throw new ConvexError(ONLY_A_PARENT_AFTER);
  if (isOn(meeting)) throw new ConvexError(END_IT_FIRST);
  for (const item of await itemsOf(ctx, meeting._id)) {
    if (keepsItems && !item.isWordless) await putBack(ctx, meeting, item);
    else if (!isParents(meeting)) await forgetAsksAbout(ctx, item.key);
    await deleteItem(ctx, item);
  }
  await deleteLines(ctx, await linesOf(ctx, meeting._id));
  // The Tasks themselves stay: somebody may be at one of them by now.
  await forgetTasksOfMeeting(ctx, meeting._id);
  await ctx.db.delete("meetings", meeting._id);
  if (!isParents(meeting)) await recordChangeIn(ctx, "meetings", "meeting.changed", caller, undefined, keepsItems ? "deleted a Family Meeting, and put what it was about back on the agenda" : "deleted a Family Meeting");
  return DONE;
}

// --- The rest. ---------------------------------------------------------------------------

// A Member leaves the Family. What was said stays, and is nobody's. The Tasks that were given
// to them go another way (releaseTasksOf in tasks.ts).
export async function releaseMeetingsOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  for (const kind of [FAMILY_KIND, PARENTS_KIND] as const) {
    const newest = await newestMeeting(ctx, kind);
    if (newest?.leaderId === memberId) await ctx.db.patch("meetings", newest._id, { leaderId: undefined });
  }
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
