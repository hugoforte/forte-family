import { ConvexError } from "convex/values";
import { END, endOf, following, goesOn, IMPROVE, isUnderWay, LATE_LINE_MS, mayChangeLine, parseLine, START, type LineKind } from "../../convex/lib/familyMeetingRules";
import { isForEveryone, type Viewer } from "../../convex/lib/meetingRules";
import type { Stored } from "./meetingBackend";

// The Family Meetings of a made-up Family in memory, for the tests of their pages. What is
// over, what comes next and who changes a line comes from the same rules as in the backend.

export type StoredMeeting = { id: string; startedAt: number; lastChangeAt: number; endedAt?: number; leaderId?: string; current: string; step: number };
export type StoredItem = { meeting: string; key: string; text: string; isWordless?: true; addedBy?: string };
export type StoredLine = { meeting: string; place: string; key: string; kind: LineKind; text: string; addedBy?: string; version: number };
export type Held = { items: Stored[]; meetings: StoredMeeting[]; dealt: StoredItem[]; lines: StoredLine[] };
type Names = (id: string | undefined) => string | undefined;

const isOn = (meeting: StoredMeeting) => isUnderWay(meeting, Date.now());
const newest = ({ meetings }: Held) => [...meetings].sort((a, b) => b.startedAt - a.startedAt)[0];
const isEmpty = ({ dealt, lines }: Held, id: string) => !dealt.some(({ meeting }) => meeting === id) && !lines.some(({ meeting }) => meeting === id);

function meetingOf(held: Held, id: unknown): StoredMeeting {
  const meeting = held.meetings.find((one) => one.id === id);
  if (!meeting) throw new ConvexError("There is no such Meeting");
  return meeting;
}
const agendaOf = (held: Held, id: string) =>
  [
    ...held.items.filter((item) => isForEveryone(item) && item.status === "open").map(({ key, text }) => ({ key, text, isTalked: false })),
    ...held.dealt.filter(({ meeting }) => meeting === id).map(({ key, text, isWordless }) => ({ key, text, isTalked: true, ...(isWordless && { isWordless }) })),
  ].sort((a, b) => (a.key < b.key ? -1 : 1));

export function answerOfHeld(held: Held, viewer: Viewer, nameOf: Names, what: string, args: Record<string, unknown>): unknown {
  const mayWrite = viewer.level === "act";
  const last = newest(held);
  const line = (meeting: StoredMeeting, { key, kind, text, ...rest }: StoredLine) => ({
    ...{ key, kind, text },
    ...(mayChangeLine({ memberId: viewer.memberId, isParent: viewer.role === "parent", mayWrite, isLeading: isOn(meeting) && meeting.leaderId === viewer.memberId }, rest, isOn(meeting)) && { version: rest.version }),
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
    const isThere = [IMPROVE, END, ...items.map(({ key }) => key)].includes(last.current);
    const { id, startedAt, lastChangeAt, step } = last;
    return { id, startedAt, lastChangeAt, step, ...(leader && { leader }), youLead: last.leaderId === viewer.memberId, mayWrite, ...(isThere && { at: last.current }), items };
  }
  const meeting = meetingOf(held, args.meeting);
  const lines = held.lines.filter((one) => one.meeting === meeting.id);
  if (what === "lines") return lines.filter(({ place }) => place === args.place).map((one) => line(meeting, one));
  return {
    ...{ id: meeting.id, startedAt: meeting.startedAt, isOn: isOn(meeting), mayChange: viewer.role === "parent" && !isOn(meeting) },
    items: agendaOf(held, meeting.id).filter(({ isTalked }) => isTalked),
    lines: lines.map((one) => ({ ...line(meeting, one), place: one.place })),
  };
}

type Sent = { meeting: string; key: string; place: string; item: string; to?: string; step: number; isTalked: boolean; version: number; keepsItems: boolean };
let started = 0;

// Changes `held` in its place, and gives back what the server would answer.
export function changeHeld(held: Held, viewer: Viewer, what: string, args: Sent): { status: string } {
  const [DONE, ALREADY] = [{ status: "applied" }, { status: "already" }];
  const now = Date.now();
  if (viewer.level !== "act") throw new ConvexError("Your Access to Meetings is Suggest. Somebody else writes during the Meeting");
  const change = (id: string, over: Partial<StoredMeeting>) => (held.meetings = held.meetings.map((one) => (one.id === id ? { ...one, ...over } : one)));
  if (what === "start") {
    const last = newest(held);
    if (last && isOn(last)) return ALREADY;
    if (last && goesOn(last, now)) change(last.id, { endedAt: undefined, leaderId: viewer.memberId, lastChangeAt: now, step: last.step + 1 });
    else held.meetings = [...held.meetings, { id: `meeting${++started}`, startedAt: now, lastChangeAt: now, leaderId: viewer.memberId, current: following(agendaOf(held, ""), START), step: 1 }];
    return DONE;
  }
  const meeting = meetingOf(held, args.meeting);
  const { id } = meeting;
  const isParent = viewer.role === "parent";
  const isLeading = isOn(meeting) && meeting.leaderId === viewer.memberId;
  const dealWith = (key: string) => {
    if (held.dealt.some((one) => one.meeting === id && one.key === key)) return;
    const item = held.items.find((one) => one.key === key && isForEveryone(one) && one.status === "open");
    if (!item) throw new ConvexError("This is not on the agenda any more");
    held.items = held.items.filter((one) => one !== item);
    held.dealt = [...held.dealt, { meeting: id, key, text: item.text, addedBy: item.addedBy }];
  };
  const putBack = ({ key, text, addedBy }: StoredItem) => (held.items = [...held.items, { key, text, addedBy, shownTo: "everyone", status: "open", version: 1 }]);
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
    change(id, { current: args.to ?? following(stops, meeting.current), step: meeting.step + 1, lastChangeAt: now });
    return DONE;
  }
  if (what === "addLine") {
    const fields = parseLine(args);
    if (held.lines.some(({ key }) => key === args.key)) return ALREADY;
    if (!isOn(meeting) && now - endOf(meeting) >= LATE_LINE_MS && !isParent) throw new ConvexError("This Meeting is over");
    if (args.place !== IMPROVE) dealWith(args.place);
    held.lines = [...held.lines, { meeting: id, place: args.place, key: args.key, ...fields, addedBy: viewer.memberId, version: 1 }];
    return DONE;
  }
  if (what === "changeLine" || what === "deleteLine") {
    const line = held.lines.find(({ key }) => key === args.key);
    if (!line) throw new ConvexError("This line is not there any more");
    if (!mayChangeLine({ memberId: viewer.memberId, isParent, mayWrite: true, isLeading }, line, isOn(meeting))) throw new ConvexError("Only whoever wrote this line, whoever leads or a Parent changes it");
    if (line.version !== args.version) throw new ConvexError("This line changed since. Look at it again");
    held.lines = held.lines.flatMap((one) => (one !== line ? [one] : what === "deleteLine" ? [] : [{ ...one, ...parseLine(args), version: one.version + 1 }]));
    return DONE;
  }
  if (what === "keepNoWords") {
    dealWith(args.item);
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
  }
  return DONE;
}
