// The rules of the agenda of the Family Meeting (ADR-0019): what an Agenda Item may say,
// who sees it, who does what with it, and which day the next Meeting is. Free of the
// database, so each rule is tested as a table (meetingRules.test.ts); meetings.ts
// applies them, and the pages work out the day from the same code.
import { ConvexError } from "convex/values";
import type { AccessLevel } from "./accessRules";
import { asObject, parseId, parseVersion } from "./parse";
import { atMinutes, dayOf, isTimeZone, weekdayOf } from "./repeat";

export const MAX_AGENDA_TEXT = 500;
// Of one Member, on the agenda and with the Parents together, and as many of their Agent. It
// says nothing of what others brought.
export const MAX_OPEN_OF_ONE = 30;
// Of those that were talked about, how many the page shows.
export const MAX_TALKED = 100;
// For so long somebody reads that a Parent deleted something of theirs.
export const SAY_TAKEN_OFF_MS = 14 * 24 * 60 * 60_000;

// Who an Agenda Item is for. The database holds a string, and only "everyone" is shown to
// everyone: whatever else stands there is for the Parents.
export type ShownTo = "everyone" | "parents";
export type AgendaFields = { text: string; shownTo: ShownTo };

// "open" waits for a Meeting, "talked" was talked about, and "apart" was taken out by a
// Parent, who wants to talk with whoever brought it first.
export type AgendaItem = { shownTo: string; status: string; addedBy?: string };

export const isForEveryone = ({ shownTo }: Pick<AgendaItem, "shownTo">): boolean => shownTo === "everyone";

export function parseAgendaItem(raw: unknown): AgendaFields {
  const { text, shownTo } = asObject(raw);
  const line = typeof text === "string" ? text.normalize("NFC").replace(/\s+/g, " ").trim() : "";
  if (line === "") throw new ConvexError("Write what you want to talk about");
  if (line.length > MAX_AGENDA_TEXT) throw new ConvexError(`That is too long: at most ${MAX_AGENDA_TEXT} characters`);
  // Never a guess: one that says nothing of it could be for the Parents alone.
  if (shownTo !== "everyone" && shownTo !== "parents") throw new ConvexError("Say who sees it: everyone, or the Parents first");
  return { text: line, shownTo };
}

// --- What an Agent put there (ADR-0024). ---------------------------------------------

// The end of its key says that an Agent did, so it is known on the agenda, in a Meeting, in
// one that is over and on its way back, and nothing in the database is new for older code.
// Whatever a key is made of by chance has no "-". It says no more: whose Agent it was is
// with whoever wrote it, with the server.
const OF_AGENT = "-agent";
export const newKey = (isAgent = false): string => Math.random().toString(36).slice(2, 12) + (isAgent ? OF_AGENT : "");
export const isOfAgent = ({ key }: { key: string }): boolean => key.endsWith(OF_AGENT);
// Whether it still says what the Agent sent. Once its Member wrote over it, the words are those
// of a person, and nobody else deletes them. The version says so: whatever is done with an Item
// adds one, and to write over the words of an Agent adds so much more. It goes along with the
// key, and is nothing new for older code either.
const WRITTEN_OVER = 1_000_000;
type Kept = { key: string; version?: number };
export const isAsSent = (item: Kept): boolean => isOfAgent(item) && item.version !== undefined && item.version < WRITTEN_OVER;
export const versionAfter = (item: { key: string; version: number }, areOtherWords = false): number => item.version + (areOtherWords && isAsSent(item) ? WRITTEN_OVER : 1);
// Whether it takes a place of the Agent. Every other one takes one of its Member: also what
// they wrote over, or gave to the Parents.
export const takesPlaceOfAgent = (item: Kept & Pick<AgendaItem, "shownTo">): boolean => isAsSent(item) && isForEveryone(item);

// How much the Agent of one Member puts there in so long: more than a Family talks about.
export const MAX_OF_AGENT = 20;
export const OF_AGENT_MS = 7 * 24 * 60 * 60_000;
// So many are taken off in one go. Fewer go one by one.
export const LEAST_TO_CLEAR = 5;

// --- Who does what. ----------------------------------------------------------------

export type Viewer = { memberId: string; role: "parent" | "child"; level: AccessLevel };

export const isTheirs = (viewer: Pick<Viewer, "memberId">, { addedBy }: Pick<AgendaItem, "addedBy">): boolean => addedBy !== undefined && addedBy === viewer.memberId;

// What only the Parents and whoever brought it see is nothing to anybody else, and what
// everyone sees is seen by everyone with Access.
export const maySee = (viewer: Viewer, item: AgendaItem): boolean => viewer.level !== "off" && (isForEveryone(item) || viewer.role === "parent" || isTheirs(viewer, item));

// change, takeOff: by whoever brought it. talked, notYet: it was talked about, or was not
// after all. takeOut, letBack: a Parent takes it out of the Meeting to talk about it
// first, and lets it back. settle: a Parent deletes what was for the Parents.
export const DEEDS = ["change", "takeOff", "talked", "notYet", "takeOut", "letBack", "settle"] as const;
export type Deed = (typeof DEEDS)[number];

// What somebody does with an Item that they see. A Parent never deletes what a Child
// brought for everyone: they take it out first, and the Child reads that.
export function mayDo(viewer: Viewer, item: AgendaItem): Deed[] {
  if (!maySee(viewer, item) || viewer.level === "see") return [];
  const [isOwn, isParent] = [isTheirs(viewer, item), viewer.role === "parent"];
  const isOpen = item.status === "open";
  const may: Record<Deed, boolean> = {
    change: isOwn && isOpen,
    takeOff: isOwn,
    talked: (isOwn || isParent) && isOpen && isForEveryone(item),
    notYet: (isOwn || isParent) && item.status === "talked",
    takeOut: isParent && !isOwn && isForEveryone(item),
    letBack: isParent && item.status === "apart",
    settle: isParent && !isOwn && !isForEveryone(item),
  };
  // At Suggest a change waits for a Parent, and that somebody talked about it does not
  // wait for anything.
  const all = DEEDS.filter((deed) => may[deed]);
  return viewer.level === "suggest" ? all.filter((deed) => deed === "change" || deed === "takeOff") : all;
}

// Whether somebody takes this one off together with all that Agents put there: a Parent, and
// the Member whose Agent it was. `may` is what mayDo says, and only those two may say of one
// that is open to everyone that it was talked about.
export const mayClear = (item: Kept, may: readonly Deed[]): boolean => isAsSent(item) && may.includes("talked");

export type AgendaMove = Exclude<Deed, "change" | "takeOff">;
export type MoveItem = { key: string; version: number; deed: AgendaMove };

export function parseKeyAndVersion(raw: unknown): { key: string; version: number } {
  const { key, version } = asObject(raw);
  return { key: parseId(key, "key"), version: parseVersion(version) };
}

const MOVES: readonly string[] = DEEDS.filter((deed) => deed !== "change" && deed !== "takeOff");
export function parseMove(raw: unknown): MoveItem {
  const { deed } = asObject(raw);
  if (typeof deed !== "string" || !MOVES.includes(deed)) throw new ConvexError("No such thing to do with an Agenda Item");
  return { ...parseKeyAndVersion(raw), deed: deed as AgendaMove };
}

// What becomes of an Item, and null when it goes for good.
export function movedBy<T extends AgendaItem>(item: T, deed: AgendaMove): (T & { shownTo: string; status: string }) | null {
  switch (deed) {
    case "talked":
      return { ...item, status: "talked" };
    case "notYet":
      return { ...item, status: "open" };
    case "takeOut":
      return { ...item, shownTo: "parents", status: "apart" };
    case "letBack":
      return { ...item, shownTo: "everyone", status: "open" };
    case "settle":
      return null;
  }
}

// --- Which day it is. ----------------------------------------------------------------

// The day of the week (0 is Sunday) and the minutes past midnight on the Family's clock,
// and the days, by their number (repeat.ts), on which it is left out.
export type MeetingTime = { weekday: number; minutes: number; timeZone: string };
export type MeetingDays = MeetingTime & { leftOut: readonly number[] };

// How far ahead a week is left out: over a long summer.
export const LEFT_OUT_WEEKS = 12;
const WEEK = 7;

export function parseMeetingTime(raw: unknown): MeetingTime {
  const { weekday, minutes, timeZone } = asObject(raw);
  const isWhole = (n: unknown, below: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < below;
  if (!isWhole(weekday, WEEK)) throw new ConvexError("Pick a day of the week");
  if (!isWhole(minutes, 24 * 60)) throw new ConvexError("Pick a time");
  if (typeof timeZone !== "string" || timeZone.length > 64 || !isTimeZone(timeZone)) throw new ConvexError("That is not a time zone");
  return { weekday, minutes, timeZone };
}

// The first day from today on that is the Meeting's day of the week. All of that day it is
// still today's Meeting: the app does not know when the Family sits down.
const firstDay = ({ weekday, timeZone }: MeetingTime, now: number): number => {
  const today = dayOf(now, timeZone);
  return today + ((weekday - weekdayOf(today) + WEEK) % WEEK);
};

// The days on which a Meeting can be left out.
export const daysAhead = (time: MeetingTime, now: number): number[] => Array.from({ length: LEFT_OUT_WEEKS }, (_, week) => firstDay(time, now) + week * WEEK);

// The next Meeting, by its day and its instant, and the days before and after it that are
// left out. None when every one of the weeks ahead is.
export function nextMeeting(days: MeetingDays, now: number): { next?: { day: number; at: number }; leftOut: number[] } {
  const ahead = daysAhead(days, now);
  const day = ahead.find((one) => !days.leftOut.includes(one));
  return {
    ...(day !== undefined && { next: { day, at: atMinutes(day, days.minutes, days.timeZone) } }),
    leftOut: ahead.filter((one) => days.leftOut.includes(one)),
  };
}
