import { END, IMPROVE, LOOK_BACK, WEEK, type Part } from "../../convex/lib/familyMeetingRules";
import { isOfAgent, nextMeeting, type MeetingDays } from "../../convex/lib/meetingRules";
import { dayOf } from "../../convex/lib/repeat";
import { deviceTimeZone, formatWhen, minutesText, sameClock, zoneName } from "./time";

// When the Family Meeting is, and what it is at, in words.

export const WORDLESS = "Something we talked about";
// It was only on the agenda, and its words went with it.
export const GONE = "Something that is off the agenda";
export const WEEK_NAME = "The week ahead";
export const PART_NAMES: Record<Part, string> = { coming: "The next 7 days", late: "Still open from before", chores: "Chores and Rewards", meals: "What we eat", shopping: "Shopping List" };
// The name of a place of a Meeting. Undefined for an Agenda Item that is not there.
export function placeName(place: string, items: readonly { key: string; text: string; isWordless?: true; isGone?: true }[]): string | undefined {
  if (place === LOOK_BACK) return "What we said we would do";
  if (place === WEEK) return WEEK_NAME;
  if (place === IMPROVE) return "How we improve as a family";
  if (place === END) return "The end";
  const item = items.find(({ key }) => key === place);
  return item?.isWordless ? WORDLESS : item?.isGone ? GONE : item?.text;
}

// Beside the words of an Agenda Item that an Agent put there (ADR-0024): they may come from
// anywhere, so everybody reads that. Nobody reads here whose Agent it was. Of one without
// its words there is nothing to say.
export const byAgentText = (item: { key: string; isWordless?: true; isGone?: true } | undefined): string | undefined =>
  item && isOfAgent(item) && !item.isWordless && !item.isGone ? "An Agent put this on the agenda" : undefined;

// "24 minutes", of whole minutes.
export function minutesSoFar(startedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - startedAt) / 60_000));
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

// "Sunday, January 10", or with its year when that is another one.
export const meetingDay = (at: number, now: number): string =>
  new Date(at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(new Date(at).getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });

const DAY_MS = 24 * 60 * 60_000;
const inWords = (day: number, how: Intl.DateTimeFormatOptions): string => new Date(day * DAY_MS).toLocaleDateString(undefined, { ...how, timeZone: "UTC" });

// "Sunday, January 10", of a day by its number (convex/lib/repeat.ts).
export const longDay = (day: number): string => inWords(day, { weekday: "long", month: "long", day: "numeric" });
// "Sunday", for 0. The first day of 2023 was one.
const SUNDAY = Date.UTC(2023, 0, 1) / DAY_MS;
export const weekdayName = (weekday: number): string => inWords(SUNDAY + weekday, { weekday: "long" });

// "17:00", as a field for a time has it, and back.
export const toTimeInput = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
export function fromTimeInput(value: string): number | undefined {
  const [, hours, minutes] = /^(\d\d):(\d\d)/.exec(value) ?? [];
  return hours === undefined ? undefined : Number(hours) * 60 + Number(minutes);
}

// The day by which a Task of a Meeting is usually done: that of the next one after today,
// and a week from today while no day is set for it, or every week ahead is left out.
export function nextTime(days: MeetingDays | undefined, now: number): { day: number; isMeeting: boolean } {
  const next = days && nextMeeting({ ...days, leftOut: [...days.leftOut, dayOf(now, days.timeZone)] }, now).next;
  return next ? { day: next.day, isMeeting: true } : { day: dayOf(now, deviceTimeZone()) + 7, isMeeting: false };
}

const farText = (days: number) => (days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);

export type NextMeeting = {
  // The one that comes, by its day, and none when every week ahead is left out.
  next?: { day: number; when: string; far: string; elsewhere?: string };
  leftOut: number[];
};

// It is said by the clock of the Family, on which it was set. Whoever is where the clocks
// say another time reads both.
export function nextMeetingText(days: MeetingDays, now: number): NextMeeting {
  const { next, leftOut } = nextMeeting(days, now);
  if (!next) return { leftOut };
  const isElsewhere = !sameClock(days.timeZone, deviceTimeZone(), now);
  return {
    next: {
      day: next.day,
      when: `${longDay(next.day)}, ${minutesText(days.minutes)}`,
      far: farText(next.day - dayOf(now, days.timeZone)),
      ...(isElsewhere && { elsewhere: `By the clock of ${zoneName(days.timeZone)}. Where you are now that is ${formatWhen(next.at)}.` }),
    },
    leftOut,
  };
}
