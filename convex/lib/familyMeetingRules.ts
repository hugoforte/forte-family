// The rules of the Family Meeting itself (ADR-0021): where it is, what comes next, what a
// line says and who changes it, and when a Meeting that nobody ended is over. Free of the
// database, so each rule is tested as a table (familyMeetingRules.test.ts);
// familyMeeting.ts applies them, and the pages use the same code.
import { ConvexError } from "convex/values";
import { asObject, parseId } from "./parse";

export const MAX_LINE_TEXT = 500;
// Of one Meeting, Minutes and Decisions together.
export const MAX_LINES = 200;
// Agenda Items that one Meeting deals with.
export const MAX_ITEMS = 200;
// Action Items: the Tasks that came of one Meeting.
export const MAX_ACTION_ITEMS = 50;
// Before a Child sees a Task that came of a Parents' Meeting. The app asks then (sendTold in
// src/lib/tasks.ts), and a page from before that reads this.
export const CAME_OF_PARENTS = "This came of a Parents' Meeting. Load the page again, then say once more who sees it";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
// A Meeting in which nothing happened for so long is over: somebody forgot to end it.
export const SILENT_MS = 6 * HOUR;
// One that was ended is gone on with for so long, in the place of a new one: somebody
// ended it too early.
export const GO_ON_MS = 30 * MINUTE;
// A line that was written while there was no connection still comes in for so long.
export const LATE_LINE_MS = HOUR;

// --- Whether it is under way. ----------------------------------------------------------

export type Times = { startedAt: number; lastChangeAt: number; endedAt?: number };

export const isUnderWay = ({ lastChangeAt, endedAt }: Pick<Times, "lastChangeAt" | "endedAt">, now: number): boolean => endedAt === undefined && now - lastChangeAt < SILENT_MS;
// One that nobody ended was over when the last thing happened.
export const endOf = ({ lastChangeAt, endedAt }: Pick<Times, "lastChangeAt" | "endedAt">): number => endedAt ?? lastChangeAt;
export const goesOn = ({ endedAt }: Pick<Times, "endedAt">, now: number): boolean => endedAt !== undefined && now - endedAt < GO_ON_MS;

// --- Where it is. ------------------------------------------------------------------------

// A Meeting is at an Agenda Item, by its key, or at one of these four. No key has a "=".
// It begins with the Tasks that came of the Meeting before it, when there are any.
export const LOOK_BACK = "=back";
// The Standing Items (meetingParts.ts), in a Family Meeting alone.
export const WEEK = "=week";
export const IMPROVE = "=improve";
export const END = "=end";
// Something can be written under these, as under an Agenda Item.
export const isFixedPlace = (place: string): boolean => place === LOOK_BACK || place === WEEK || place === IMPROVE;

// The Standing Items, in their order. What each is called, and what it shows, is in
// src/lib/meetings.ts. A Parent turns each one off for the Family.
export const PARTS = ["coming", "late", "chores", "meals", "shopping"] as const;
export type Part = (typeof PARTS)[number];

// `isTalked` once this Meeting has dealt with it.
export type Stop = { key: string; isTalked: boolean };

// What comes after `from`: the next Agenda Item that still waits, by the order of the
// keys, then the week ahead when a Standing Item has something, then how to improve, then
// the end. `from` itself can be gone by now.
export function following(stops: readonly Stop[], from: string, hasWeek = false): string {
  if (from === IMPROVE || from === END) return END;
  if (from === WEEK) return IMPROVE;
  const after = from === LOOK_BACK ? START : from;
  const waits = stops.filter(({ key, isTalked }) => !isTalked && key > after).map(({ key }) => key);
  return waits.sort()[0] ?? (hasWeek ? WEEK : IMPROVE);
}
// No key is before this one.
export const START = "";

const DAY = 24 * HOUR;
// A Meeting begins with the Tasks of the last one, and of each that began since this time.
// The last one alone would not do: a Child plays with it on a Monday, or the Family goes on
// after dinner, and what was agreed on Sunday would be gone. Nine days hold the Meeting of
// last week and not the one before it. After a longer break it is the last one with what was
// a day or two before it.
export const lookBackSince = (lastStartedAt: number, now: number): number => Math.min(now - 9 * DAY, lastStartedAt - 2 * DAY);

// --- What somebody writes. ---------------------------------------------------------------

export type LineKind = "minute" | "decision";
export type LineFields = { kind: LineKind; text: string };

export function parseLine(raw: unknown): LineFields {
  const { kind, text } = asObject(raw);
  const line = typeof text === "string" ? text.normalize("NFC").replace(/\s+/g, " ").trim() : "";
  if (line === "") throw new ConvexError("Write something first");
  if (line.length > MAX_LINE_TEXT) throw new ConvexError(`That is too long: at most ${MAX_LINE_TEXT} characters. Make two lines of it`);
  if (kind !== "minute" && kind !== "decision") throw new ConvexError("Say whether it is a Decision");
  return { kind, text: line };
}

// The key that a phone makes for a line, by which it is stored once however often it is
// sent.
export function parseLineKey(raw: unknown): string {
  const key = parseId(raw, "key");
  if (!/^[a-z0-9-]{8,40}$/.test(key)) throw new ConvexError("key must be an id");
  return key;
}

// Who changes or deletes a line: while the Meeting is under way whoever wrote it and the
// Parents, and after it the Parents alone. To lead gives nothing here: anybody takes the
// lead with one press, also a Child who does not like what a sibling wrote.
export type LineViewer = { memberId: string; isParent: boolean; mayWrite: boolean };
export const mayChangeLine = ({ memberId, isParent, mayWrite }: LineViewer, line: { addedBy?: string }, isOn: boolean): boolean => mayWrite && (isParent || (isOn && line.addedBy === memberId));
