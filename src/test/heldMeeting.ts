import { ConvexError } from "convex/values";
import type { AccessLevel, Decision } from "../../convex/lib/accessRules";
import { END, endOf, following, goesOn, IMPROVE, isFixedPlace, isUnderWay, LATE_LINE_MS, LOOK_BACK, lookBackSince, mayChangeLine, parseLine, START, WEEK, type LineKind } from "../../convex/lib/familyMeetingRules";
import { isForEveryone, type MeetingDays, type Viewer } from "../../convex/lib/meetingRules";
import { parseTask } from "../../convex/lib/taskRules";
import type { Stored } from "./meetingBackend";

// The Meetings of a made-up Family in memory, for the tests of their pages, and those of its
// Parents. What is over, what comes next and who changes a line comes from the same rules as in
// the backend.

export type StoredMeeting = { id: string; startedAt: number; lastChangeAt: number; endedAt?: number; leaderId?: string; current: string; step: number };
export type StoredItem = { meeting: string; key: string; text: string; isWordless?: true; addedBy?: string };
export type StoredLine = { meeting: string; place: string; key: string; kind: LineKind; text: string; addedBy?: string; version: number };
// A Task that came of a line, at `place` when that is gone. `isAsked` while a Parent is asked
// for it, and `isTouched` once somebody did something with it.
export type StoredAction = { id: string; meeting: string; line: string; place?: string; title: string; ownerId: string; assigneeId?: string; dueDay?: number; shownTo?: "owner"; stands?: "done" | "chore"; isAsked?: true; isTouched?: true };
export type OfMeetings = { meetings: StoredMeeting[]; dealt: StoredItem[]; lines: StoredLine[]; actions: StoredAction[] };
// `childOf` is there for those of the Parents, and gives the name of a Child. `hasWeek` when
// a Standing Item has something.
export type Held = OfMeetings & { items: Stored[]; tasksLevel: AccessLevel; days?: MeetingDays; childOf?: Names; hasWeek?: boolean };
type Names = (id: string | undefined) => string | undefined;

const isOn = (meeting: StoredMeeting) => isUnderWay(meeting, Date.now());
const newest = ({ meetings }: Held) => [...meetings].sort((a, b) => b.startedAt - a.startedAt)[0];
// Those that everyone sees, and no others are spoken of.
const actionsOf = ({ actions }: Held, id: string) => actions.filter(({ meeting, shownTo }) => meeting === id && shownTo !== "owner");
const placeOf = (held: Held, { line, place }: StoredAction) => place ?? held.lines.find(({ key }) => key === line)?.place ?? "";
const isEmpty = (held: Held, id: string) => ![...held.dealt, ...held.lines, ...actionsOf(held, id)].some(({ meeting }) => meeting === id);
const agreedIn = (held: Held, id: string) => actionsOf(held, id).filter(({ isAsked }) => !isAsked);
function lookedBackAt(held: Held) {
  const over = held.meetings.filter((one) => !isOn(one) && !isEmpty(held, one.id)).sort((a, b) => a.startedAt - b.startedAt);
  const last = over.at(-1);
  return over.filter(({ startedAt, id }) => startedAt >= lookBackSince(last!.startedAt, Date.now()) && agreedIn(held, id).length > 0);
}
const mayAdd = (level: AccessLevel): Decision => (level === "act" ? "allow" : level === "suggest" ? "propose" : "refuse");

function meetingOf(held: Held, id: unknown): StoredMeeting {
  const meeting = held.meetings.find((one) => one.id === id);
  if (!meeting) throw new ConvexError("There is no such Meeting");
  return meeting;
}
const isOfMeeting = ({ childOf }: Held, item: Stored) => (childOf ? !isForEveryone(item) : isForEveryone(item) && item.status === "open");
// What a Parents' Meeting only has the key of, because it stays where it is.
const isOnAgenda = ({ text, isWordless }: StoredItem) => text === "" && !isWordless;
function wordsOf({ childOf }: Held, item: Stored) {
  const { key, text, addedBy, status } = item;
  const from = status === "open" && !isForEveryone(item) ? childOf?.(addedBy) : undefined;
  return { key, text, ...(from && { from }), ...(childOf && (from || status !== "open") && { stays: true as const }) };
}
function dealtWith(held: Held, item: StoredItem) {
  const { key, text, isWordless } = item;
  const there = isOnAgenda(item) ? held.items.find((one) => one.key === key) : undefined;
  return { key, text, isTalked: true, ...(isWordless && { isWordless }), ...(isOnAgenda(item) && (there ? { ...wordsOf(held, there), stays: true as const } : { isGone: true as const })) };
}
const agendaOf = (held: Held, id: string) => {
  const talked = held.dealt.filter(({ meeting }) => meeting === id).map((item) => dealtWith(held, item));
  const waits = held.items.filter((item) => isOfMeeting(held, item) && !talked.some(({ key }) => key === item.key));
  return [...waits.map((item) => ({ ...wordsOf(held, item), isTalked: false })), ...talked].sort((a, b) => (a.key < b.key ? -1 : 1));
};

export function answerOfHeld(held: Held, viewer: Viewer, nameOf: Names, what: string, args: Record<string, unknown>): unknown {
  const mayWrite = viewer.level === "act";
  const last = newest(held);
  const line = (meeting: StoredMeeting, { key, kind, text, ...rest }: StoredLine) => ({
    ...{ key, kind, text },
    ...(mayChangeLine({ memberId: viewer.memberId, isParent: viewer.role === "parent", mayWrite }, rest, isOn(meeting)) && { version: rest.version }),
  });
  if (what === "last") {
    const leader = nameOf(last?.leaderId);
    return { mayStart: mayWrite, ...(last && { last: { id: last.id, startedAt: last.startedAt, lastChangeAt: last.lastChangeAt, ...(last.endedAt !== undefined && { endedAt: last.endedAt }), ...(leader && { leader }) } }) };
  }
  if (what === "past") return { meetings: held.meetings.filter((one) => !isOn(one) && !isEmpty(held, one.id)).sort((a, b) => b.startedAt - a.startedAt).map(({ id, startedAt }) => ({ id, startedAt })), more: false };
  if (what === "now") {
    if (!last || !isOn(last)) return null;
    const items = agendaOf(held, last.id);
    const leader = nameOf(last.leaderId);
    const isThere = [LOOK_BACK, ...(held.childOf ? [] : [WEEK]), IMPROVE, END, ...items.map(({ key }) => key)].includes(last.current);
    const { id, startedAt, lastChangeAt, step } = last;
    return { id, startedAt, lastChangeAt, step, ...(leader && { leader }), youLead: last.leaderId === viewer.memberId, mayWrite, ...(isThere && { at: last.current }), items };
  }
  if (what === "lookBack") {
    const over = lookedBackAt(held);
    const agreed = over.flatMap(({ id }) => agreedIn(held, id));
    if (agreed.length === 0 || held.tasksLevel === "off") return null;
    return { startedAt: over[0].startedAt, ...(over.length > 1 && { isSeveral: true }), tasks: agreed.map(({ id, title, stands = "open", dueDay }) => ({ id, title, stands, ...(stands === "open" && { dueDay }) })) };
  }
  if (what === "tasks") {
    if (held.tasksLevel === "off" || !held.meetings.some(({ id }) => id === args.meeting)) return null;
    const came = actionsOf(held, args.meeting as string);
    return {
      add: mayAdd(held.tasksLevel),
      ...(held.days && { days: held.days }),
      tasks: came.filter(({ isAsked }) => !isAsked).map((one) => ({ id: one.id, line: one.line, place: placeOf(held, one), title: one.title, dueDay: one.dueDay, ...(one.assigneeId && { who: nameOf(one.assigneeId) }) })),
      asked: came.filter(({ isAsked }) => isAsked).map((one) => ({ line: one.line, place: placeOf(held, one) })),
    };
  }
  const meeting = meetingOf(held, args.meeting);
  const lines = held.lines.filter((one) => one.meeting === meeting.id);
  if (what === "lines") return lines.filter(({ place }) => place === args.place).map((one) => line(meeting, one));
  return {
    ...{ id: meeting.id, startedAt: meeting.startedAt, isOn: isOn(meeting), mayChange: viewer.role === "parent" && !isOn(meeting) },
    ...(mayWrite && viewer.role === "child" && !isOn(meeting) && Date.now() - endOf(meeting) < LATE_LINE_MS && { mayMakeUntil: endOf(meeting) + LATE_LINE_MS }),
    items: agendaOf(held, meeting.id).filter(({ isTalked }) => isTalked),
    lines: lines.map((one) => ({ ...line(meeting, one), place: one.place })),
  };
}

type Sent = { week?: unknown; hasWeek?: boolean; meeting: string; key: string; place: string; item: string; to?: string; step: number; isTalked: boolean; version: number; keepsItems: boolean; line: string; task: string; tasks: string[]; asks: string[]; keepsTasks: boolean };
let started = 0;
let tasksMade = 0;

// Changes `held` in its place, and gives back what the server would answer.
export function changeHeld(held: Held, viewer: Viewer, what: string, args: Sent): { status: string; task?: string } {
  const [DONE, ALREADY] = [{ status: "applied" }, { status: "already" }];
  const now = Date.now();
  if (viewer.level !== "act") throw new ConvexError("Your Access to Meetings is Suggest. Somebody else writes during the Meeting");
  const change = (id: string, over: Partial<StoredMeeting>) => (held.meetings = held.meetings.map((one) => (one.id === id ? { ...one, ...over } : one)));
  if (what === "start") {
    const last = newest(held);
    if (last && isOn(last)) return ALREADY;
    if (last && goesOn(last, now)) change(last.id, { endedAt: undefined, leaderId: viewer.memberId, lastChangeAt: now, step: last.step + 1 });
    else held.meetings = [...held.meetings, { id: `meeting${++started}`, startedAt: now, lastChangeAt: now, leaderId: viewer.memberId, current: lookedBackAt(held).length > 0 ? LOOK_BACK : following(agendaOf(held, ""), START, args.week !== undefined && held.hasWeek === true), step: 1 }];
    return DONE;
  }
  const meeting = meetingOf(held, args.meeting);
  const { id } = meeting;
  const isParent = viewer.role === "parent";
  const isLeading = isOn(meeting) && meeting.leaderId === viewer.memberId;
  const dealWith = (key: string) => {
    if (held.dealt.some((one) => one.meeting === id && one.key === key)) return;
    const item = held.items.find((one) => one.key === key && isOfMeeting(held, one));
    if (!item) throw new ConvexError("This is not on the agenda any more");
    if (item.status === "apart" || held.childOf?.(item.addedBy)) return void (held.dealt = [...held.dealt, { meeting: id, key, text: "" }]);
    held.items = held.items.filter((one) => one !== item);
    held.dealt = [...held.dealt, { meeting: id, key, text: item.text, addedBy: item.addedBy }];
  };
  const putBack = (item: StoredItem) => {
    const { key, text, addedBy } = item;
    if (!isOnAgenda(item)) held.items = [...held.items, { key, text, addedBy, shownTo: held.childOf ? "parents" : "everyone", status: "open", version: 1 }];
  };
  if (what === "lead") {
    change(id, { leaderId: viewer.memberId });
    return DONE;
  }
  if (what === "goOn" || what === "end") {
    if (!isOn(meeting)) throw new ConvexError("This Meeting is over");
    if (!isLeading) throw new ConvexError("Somebody else leads the Meeting now");
    if (what === "end") {
      if (isEmpty(held, id)) {
        held.meetings = held.meetings.filter((one) => one !== meeting);
        return { status: "nothing" };
      }
      change(id, { endedAt: now, leaderId: undefined });
      return DONE;
    }
    if (args.step !== meeting.step) return ALREADY;
    const stops = agendaOf(held, id);
    if (args.isTalked && stops.some(({ key }) => key === meeting.current)) dealWith(meeting.current);
    change(id, { current: args.to ?? following(stops, meeting.current, args.hasWeek === true && !held.childOf), step: meeting.step + 1, lastChangeAt: now });
    return DONE;
  }
  if (what === "addLine") {
    const fields = parseLine(args);
    if (held.lines.some(({ key }) => key === args.key)) return ALREADY;
    if (!isOn(meeting) && now - endOf(meeting) >= LATE_LINE_MS && !isParent) throw new ConvexError("This Meeting is over");
    if (!isFixedPlace(args.place)) dealWith(args.place);
    held.lines = [...held.lines, { meeting: id, place: args.place, key: args.key, ...fields, addedBy: viewer.memberId, version: 1 }];
    return DONE;
  }
  if (what === "changeLine" || what === "deleteLine") {
    const line = held.lines.find(({ key }) => key === args.key);
    if (!line) throw new ConvexError("This line is not there any more");
    if (!mayChangeLine({ memberId: viewer.memberId, isParent, mayWrite: true }, line, isOn(meeting))) throw new ConvexError("Only whoever wrote this line or a Parent changes it");
    if (line.version !== args.version) throw new ConvexError("This line changed since. Look at it again");
    held.lines = held.lines.flatMap((one) => (one !== line ? [one] : what === "deleteLine" ? [] : [{ ...one, ...parseLine(args), version: one.version + 1 }]));
    return DONE;
  }
  if (what === "makeTask") {
    if (!held.lines.some(({ meeting: of, key }) => of === id && key === args.line)) throw new ConvexError("This line is not there any more");
    if (actionsOf(held, id).some(({ line }) => line === args.line)) return ALREADY;
    const { title, assigneeId, dueDay } = parseTask({ ...args, subtasks: [] });
    const asks = held.tasksLevel === "suggest" || (!isParent && assigneeId !== undefined && assigneeId !== viewer.memberId);
    // One that was taken back made a number free, which is not given again.
    const made: StoredAction = { id: `task${++tasksMade}`, meeting: id, line: args.line, title, ownerId: viewer.memberId, ...(assigneeId && { assigneeId }), ...(dueDay !== undefined && { dueDay }), ...(asks && { isAsked: true }) };
    held.actions = [...held.actions, made];
    return asks ? { status: "proposed" } : { ...DONE, task: made.id };
  }
  if (what === "takeBackTask") {
    const made = held.actions.find((one) => one.id === args.task && one.ownerId === viewer.memberId);
    if (!made) throw new ConvexError("There is no such Task");
    if (made.isTouched) throw new ConvexError("Somebody did something with this Task since, so it stays. You find it under Tasks");
    held.actions = held.actions.filter((one) => one !== made);
    return DONE;
  }
  if (what === "keepNoWords") {
    if (!isParent) throw new ConvexError("Only a Parent deletes the words of this");
    dealWith(args.item);
    const goes = actionsOf(held, id).filter((one) => placeOf(held, one) === args.item && !held.lines.some(({ key, kind }) => key === one.line && kind === "decision"));
    const named = goes.filter(({ isAsked }) => !isAsked).map((one) => one.id);
    const asks = goes.filter(({ isAsked }) => isAsked).map(({ line }) => line);
    if (JSON.stringify(named) !== JSON.stringify(args.tasks) || (!args.keepsTasks && JSON.stringify(asks) !== JSON.stringify(args.asks))) throw new ConvexError("The Tasks that came of this changed since. Look at it again");
    if (!args.keepsTasks) held.actions = held.actions.filter((one) => !goes.includes(one));
    // Where it stood, once its line is gone.
    else held.actions = held.actions.map((one) => (goes.includes(one) ? { ...one, place: args.item } : one));
    held.lines = held.lines.filter(({ place, kind }) => place !== args.item || kind === "decision");
    held.dealt = held.dealt.map((one) => (one.key === args.item ? { meeting: one.meeting, key: one.key, text: "", isWordless: true } : one));
    return DONE;
  }
  const gone = held.dealt.filter((one) => one.meeting === id && (what === "remove" || one.key === args.item));
  if (what === "bringBack" || args.keepsItems) gone.forEach(putBack);
  held.dealt = held.dealt.filter((one) => !gone.includes(one));
  if (what === "remove") {
    held.lines = held.lines.filter((line) => line.meeting !== id);
    held.meetings = held.meetings.filter((one) => one !== meeting);
    held.actions = held.actions.filter((one) => one.meeting !== id);
  }
  return DONE;
}
