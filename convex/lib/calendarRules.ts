// The rules of the Calendar (ADR-0013): who sees which calendar, what a Child
// may do, which Event can be changed, and which days a week asks for. Free of
// the database, so each rule is tested as a table (calendarRules.test.ts);
// calendarAccess.ts applies them.
import type { AccessLevel, CallerKind, Change } from "./accessRules";

export const MAX_CALENDARS = 10;
// The Events of one calendar that the app keeps a copy of, at most.
export const MAX_EVENTS = 2000;
// How long the app keeps what it was asked to write, and what became of it.
export const KEPT_FOR_DAYS = 30;

// How long before an Event a Member can have the Reminder.
export const REMIND_MINUTES = [10, 30, 60, 120] as const;

// What the service lets the app do with a calendar. "busy": see the times only.
export const CALENDAR_RIGHTS = ["busy", "read", "write"] as const;
export type CalendarRight = (typeof CALENDAR_RIGHTS)[number];

// The app's own tones for a calendar, one of which a Parent picks.
export const CALENDAR_COLORS = ["teal", "blue", "purple", "pink", "red", "orange", "yellow", "green"] as const;
export type CalendarColor = (typeof CALENDAR_COLORS)[number];

// Who a calendar is shown to: "everyone", "parents", or the Members named. The
// database holds a string, so one that this code does not know shows it to
// nobody.
export type ShownTo = string | readonly string[];
export const NEW_CALENDAR_SHOWN_TO = "parents";

// Who asks: the Member, or the Member whose Agent it is, and their Access to
// the Calendar.
export type Viewer = { kind: CallerKind; memberId?: string; role?: "parent" | "child"; level: AccessLevel };

// The names are all there is: a Parent who is not named does not see it, and
// neither does the calendar's Owner. No Agent sees any (ADR-0013).
export function maySeeCalendar(viewer: Viewer, shownTo: ShownTo): boolean {
  if (viewer.kind !== "member" || viewer.memberId === undefined || viewer.level === "off") return false;
  if (typeof shownTo !== "string") return shownTo.includes(viewer.memberId);
  return shownTo === "everyone" || (shownTo === "parents" && viewer.role === "parent");
}

// What the app knows of an Event that makes one only the service can change.
export type EventTraits = {
  // Only its times are known here.
  isBusy: boolean;
  // Someone outside this calendar organizes it.
  isInvitation: boolean;
  hasGuests: boolean;
  // Made by the service itself: a birthday, or one read from a mail.
  isMadeByService: boolean;
  isLocked: boolean;
};

export const isPlainEvent = (e: EventTraits): boolean => !(e.isBusy || e.isInvitation || e.hasGuests || e.isMadeByService || e.isLocked);

// mayWrite: a Parent has turned on that the app may change it.
type Writable = { shownTo: ShownTo; right: string; mayWrite: boolean };

// Who adds an Event to a calendar, or asks a Parent for one: whoever sees it, and may
// do more than see. Who does it without a yes is asked of Access, with what askAs says.
export const mayAddEvent = (viewer: Viewer, calendar: Writable): boolean =>
  viewer.level !== "see" && maySeeCalendar(viewer, calendar.shownTo) && calendar.right === "write" && calendar.mayWrite;

// The same for a change to an Event, or its deletion.
export const mayChangeEvent = (viewer: Viewer, calendar: Writable, event: { changeable: boolean }): boolean => mayAddEvent(viewer, calendar) && event.changeable;

// How often an Event that a Child adds for themselves alone may repeat without a Parent's
// yes: a month of days, or a school year's half of weeks. A longer one takes up room in
// the copy, which is everyone's.
export const MAX_TIMES_ALONE = 30;

// What someone asks to do with an Event: whom it is for, was for, and who added
// it, where the app knows. For nobody means for the whole Family. `times`: how many
// there are of one that repeats.
export type EventAsk =
  | { ask: "add"; isFor: readonly string[]; times?: number }
  | { ask: "change"; isFor: readonly string[]; wasFor: readonly string[]; addedById?: string }
  | { ask: "delete"; wasFor: readonly string[]; addedById?: string };

// The operation Access judges it as. A Member's own part (doOwn), which is all
// that a Child does without a Parent's yes, is an Event for themselves alone:
// to add one, and to change or delete one that they added and that stays so.
// An Agent's delete is a delete, whoever's Event it is (ADR-0005).
export function askAs(caller: { kind: CallerKind; memberId?: string }, e: EventAsk): Change {
  const isOwn = (memberIds: readonly string[]) => caller.memberId !== undefined && memberIds.length === 1 && memberIds[0] === caller.memberId;
  if (e.ask === "add") return isOwn(e.isFor) && (e.times ?? 1) <= MAX_TIMES_ALONE ? "doOwn" : "addEventForSomeoneElse";
  const wasOwn = isOwn(e.wasFor) && e.addedById === caller.memberId;
  if (e.ask === "delete") return wasOwn && caller.kind === "member" ? "doOwn" : "delete";
  if (!isOwn(e.isFor) && !sameMembers(e.isFor, e.wasFor)) return "addEventForSomeoneElse";
  return wasOwn ? "doOwn" : "edit";
}

const sameMembers = (a: readonly string[], b: readonly string[]) => a.every((id) => b.includes(id)) && b.every((id) => a.includes(id));

// What of a new Event, or of a change to one, waits for a Parent when this Member asks
// for it: nothing, all but one for themselves alone, or everything. The backend says
// which of the three it is, and the form says on its button what a tap does.
export type Waits = "nothing" | "forOthers" | "everything";
export const isWaiting = (waits: Waits, memberId: string, isFor: readonly string[], times?: number): boolean =>
  waits === "everything" || (waits === "forOthers" && askAs({ kind: "member", memberId }, { ask: "add", isFor, times }) !== "doOwn");

// --- Days. Each is a day of the calendar by its number (repeat.ts). ---------

// An Event of more days than this is found by its last day, so that a week need
// not look back further than this for the others.
export const LONG_EVENT_DAYS = 7;
export const isLongEvent = (firstDay: number, lastDay: number): boolean => lastDay - firstDay + 1 > LONG_EVENT_DAYS;

const WEEK_DAYS = 7;
const FURTHEST_DAY = 100_000;
export const isDay = (day: number): boolean => Number.isInteger(day) && day >= 0 && day <= FURTHEST_DAY;

// How many days the date in one time zone can be from the date in another: two,
// because clocks are up to 26 hours apart.
export const DATES_APART = 2;

// The days to read for the week that starts on `first`, with more on each side,
// because an Event's days are those of its calendar's time zone, and the device
// sorts them into its own.
export const daysOfWeek = (first: number): { from: number; to: number } => ({ from: first - DATES_APART, to: first + WEEK_DAYS - 1 + DATES_APART });

// --- The same Event on two calendars. ---------------------------------------

type OnACalendar = {
  uid?: string;
  originalStart?: string;
  isBusy: boolean;
  firstDay: number;
  lastDay: number;
  startAt?: number;
  endAt?: number;
};

// The Events in groups, one for each to show, in the order of the first of
// each. The same Event on two calendars has one uid, and an occurrence of a
// series the start it had at first. Two that differ in their time are two: one
// of the calendars was read before the change. The time is the moments, where it
// has them: its days are other ones in another calendar's time zone. One that is
// Busy is no part of any, because that would say what it is.
export function groupSameEvents<E extends OnACalendar>(events: readonly E[]): E[][] {
  const groups = new Map<unknown, E[]>();
  for (const e of events) {
    const time = e.startAt === undefined ? { days: [e.firstDay, e.lastDay] } : { moments: [e.startAt, e.endAt] };
    const key = e.isBusy || e.uid === undefined ? e : JSON.stringify([e.uid, e.originalStart, time]);
    const group = groups.get(key);
    if (group) group.push(e);
    else groups.set(key, [e]);
  }
  return [...groups.values()];
}
