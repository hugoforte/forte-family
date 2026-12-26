// A Medication and its Doses in words, and where a Dose stands, as the pages
// of Health say it. None of it says what someone should take, or when.
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { CHANGES_FOR, EVERY_DAY, everyText, isAsNeeded, nextDueAt, sameDays, type EveryFew, type MedicationFields, type Schedule } from "../../convex/lib/medicationRules";
import type { CorrectedStatus } from "../../convex/lib/medications";
import { atMinutes, dayOf } from "../../convex/lib/repeat";
import { agoText, dayText, deviceTimeZone, formatWhenInYears, startOfDay } from "./time";

export type Doses = FunctionReturnType<typeof api.health.doses>;
export type PastDoses = FunctionReturnType<typeof api.health.pastDoses>;
export type DueDose = Doses["scheduled"][number];
export type AsNeeded = Doses["asNeeded"][number];
export type Mark = NonNullable<DueDose["dose"]>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const and = (words: string[]): string => new Intl.ListFormat("en").format(words);

// "8:05 AM", on the clock of this device or of a time zone.
export const clockText = (at: number, timeZone?: string): string => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone });
const minutesText = (minutes: number): string => clockText(minutes * MINUTE, "UTC");

// "Sun", by its number.
export const weekdayName = (day: number, weekday: "short" | "long" = "short"): string =>
  // January 4, 1970 was a Sunday.
  new Date((3 + day) * 24 * HOUR).toLocaleDateString(undefined, { weekday, timeZone: "UTC" });

function daysText(days: number[]): string {
  if (days.length === EVERY_DAY.length) return "Every day";
  if (days.join() === "1,2,3,4,5") return `${weekdayName(1, "long")} to ${weekdayName(5, "long")}`;
  return and(days.map((day) => weekdayName(day)));
}

// "Dec 28" or "Mon, Dec 28", by the number of the day (dayOf). With the year
// where one this far from today could be taken for another year's.
function dateText(day: number, today: number, weekday?: "short"): string {
  const year = Math.abs(day - today) > 180 ? "numeric" : undefined;
  return new Date(day * 24 * HOUR).toLocaleDateString(undefined, { weekday, year, month: "short", day: "numeric", timeZone: "UTC" });
}

// The first days on which a Dose is due by these schedules, by their numbers.
function daysDue(schedules: Schedule[], timeZone: string, from: number, count: number): number[] {
  const days: number[] = [];
  for (let at = nextDueAt(schedules, from); at !== undefined && days.length < count; at = nextDueAt(schedules, at + 1)) {
    const day = dayOf(at, timeZone);
    if (!days.includes(day)) days.push(day);
  }
  return days;
}

// Two of its days say which ones they are, as "every other day" alone does not:
// the first from today on that have a Dose, so none from before it started, or
// after it ends.
function everyFewText(every: EveryFew, schedule: Schedule, now: number): string {
  const { timeZone } = schedule;
  const today = dayOf(now, timeZone);
  const days = daysDue([schedule], timeZone, atMinutes(today, 0, timeZone), 2).map((day) => dateText(day, today));
  return `${everyText(every.days)}${days.length > 0 ? ` (${days.join(", ")}${days.length > 1 ? ", …" : ""})` : ""}`;
}

// "today, then Mon, Dec 28, then Wed, Dec 30": the next days on which a Dose is
// due by these schedules, on the clock of the time zone, which it names where
// this device shows another one: there it can be another day. `from`: the first
// instant that counts, where that is not now.
export function nextDaysText(schedules: Schedule[], timeZone: string, now: number, from = now): string {
  const today = dayOf(now, timeZone);
  const days = daysDue(schedules, timeZone, from, 3).map((day) => (day === today ? "today" : day === today + 1 ? "tomorrow" : dateText(day, today, "short")));
  return days.length > 0 ? `${days.join(", then ")}${zoneText(timeZone, now)}` : "";
}

// "New York", from "America/New_York".
export const zoneName = (timeZone: string): string => timeZone.split("/").pop()!.replace(/_/g, " ");

// Whether two time zones show the same time now and half a year from now, as
// New York and Detroit do.
const sameClock = (a: string, b: string, now: number): boolean => [now, now + 182 * 24 * HOUR].every((at) => fullClock(at, a) === fullClock(at, b));
const fullClock = (at: number, timeZone: string): string => new Date(at).toLocaleString("en-US", { timeZone });
// " (New York time)", where this device shows another one.
const zoneText = (timeZone: string, now: number): string => (sameClock(timeZone, deviceTimeZone(), now) ? "" : ` (${zoneName(timeZone)} time)`);

// The time zones to choose from: this device's and those the times of this
// Member's Medications already have, one for each clock.
export function zonesToPick(used: string[], now: number): string[] {
  const zones: string[] = [];
  for (const zone of [...used, deviceTimeZone()]) if (!zones.some((z) => sameClock(z, zone, now))) zones.push(zone);
  return zones;
}

// "Every day at 8:00 AM and 8:00 PM", in the time zone it is taken by. One that
// is taken every few days says two of its days, from today on: `span` is from
// when until when it is taken like that, where that is known.
export type Span = Partial<Pick<Schedule, "from" | "until">>;
export function timingText(timing: Pick<MedicationFields, "times" | "days" | "every" | "timeZone">, now: number, { from = -Infinity, until }: Span = {}): string {
  if (isAsNeeded(timing)) return "As needed";
  const { every, times, days, timeZone } = timing;
  const often = every ? everyFewText(every, { times, days, every, timeZone, from, until }, now) : daysText(days);
  return `${often} at ${and(times.map(minutesText))}${zoneText(timeZone, now)}`;
}

// ", with a Reminder", after its times. That it has none is said only where
// that is a choice; an app from before Reminders said neither.
export function reminderText({ times, remind }: Pick<MedicationFields, "times" | "remind">, isChoice: boolean): string {
  if (isAsNeeded({ times }) || remind === undefined) return "";
  return remind ? ", with a Reminder" : isChoice ? ", without a Reminder" : "";
}

// When a Dose is due, on this device's clock, with the time that the
// Medication's own clock shows where that is another one.
export function dueText({ dueAt, timeZone }: Pick<DueDose, "dueAt" | "timeZone">): string {
  const here = clockText(dueAt);
  const there = clockText(dueAt, timeZone);
  return here === there ? here : `${here} (${there} ${zoneName(timeZone)} time)`;
}

// The schedule in force, and the one that starts later when there is one.
export function schedulesAt({ schedules }: { schedules: Schedule[] }, now: number): { current?: Schedule; next?: Schedule } {
  const last = schedules[schedules.length - 1];
  if (last.from <= now) return { current: last };
  return { current: schedules.find((s) => s.from <= now && (s.until === undefined || s.until > now)), next: last };
}

// "the name, how much and when": for a Parent who decides about a change.
export function changedInMedication(now: MedicationFields, then: MedicationFields): string {
  return and(
    [
      now.name !== then.name && "the name",
      now.amount !== then.amount && "how much",
      (now.times.join() !== then.times.join() || !sameDays(now, then) || now.timeZone !== then.timeZone) && "when",
      then.remind !== undefined && !isAsNeeded(then) && now.remind !== then.remind && "the Reminder",
    ].filter((part) => part !== false),
  );
}

// --- Where a Dose stands. ----------------------------------------------------

// `later`: more than an hour ahead, where a tap is more likely a mistake.
// `due`: from an hour before on. `over`: its time has passed, so it can also
// be marked as missed.
export type Standing = "taken" | "missed" | "later" | "due" | "over";
export function standingOf({ dueAt, dose }: DueDose, now: number): Standing {
  if (dose && dose.status !== "takenBack") return dose.status === "taken" ? "taken" : "missed";
  if (now < dueAt - HOUR) return "later";
  return now < dueAt ? "due" : "over";
}

// Today's Doses, those of yesterday that nobody marked by midnight, and those
// that someone did. One that was marked for yesterday today stays where it was.
export function byDay(scheduled: DueDose[], now: number): { today: DueDose[]; yesterday: DueDose[]; marked: DueDose[] } {
  const midnight = startOfDay(now, 0);
  const before = scheduled.filter(({ dueAt }) => dueAt < midnight && dueAt >= startOfDay(now, 1));
  const wasMarked = ({ dose }: DueDose) => dose !== undefined && dose.status !== "takenBack" && dose.at < midnight;
  return {
    today: scheduled.filter(({ dueAt }) => dueAt >= midnight && dueAt < startOfDay(now, -1)),
    yesterday: before.filter((d) => !wasMarked(d)),
    marked: before.filter(wasMarked),
  };
}

// Whether a Dose can still be marked, or its mark be taken back, by when it was
// due or, as needed, when it was taken.
export const canChange = (at: number, now: number): boolean => at >= now - CHANGES_FOR;

// Doses of the past, the newest day first and each day from its morning on.
export type PastDose = DueDose | PastDoses["asNeeded"][number];
export const whenOf = (d: PastDose): number => ("dueAt" in d ? d.dueAt : d.dose.at);
export function daysOf({ scheduled, asNeeded }: Pick<PastDoses, "scheduled" | "asNeeded">): { day: number; doses: PastDose[] }[] {
  const days = new Map<number, PastDose[]>();
  for (const d of [...scheduled, ...asNeeded].sort((a, b) => whenOf(a) - whenOf(b))) {
    const day = startOfDay(whenOf(d), 0);
    days.set(day, [...(days.get(day) ?? []), d]);
  }
  return [...days].map(([day, doses]) => ({ day, doses })).reverse();
}

// When it was marked, under the heading of a day: the time alone, or the date
// with it where that was another day.
export const markedText = (at: number, day: number, now: number): string => (startOfDay(at, 0) === day ? `at ${clockText(at)}` : `on ${formatWhenInYears(at, now)}`);

// --- A mark that a Parent corrected later. ------------------------------------

export const STATUS_WORDS: Record<CorrectedStatus, string> = { taken: "taken", missed: "missed", notTaken: "not taken" };
export const statusWord = (status: string): string => STATUS_WORDS[status as CorrectedStatus];

// None from a backend of before there were any.
export const correctionsOf = ({ corrections = [] }: Mark): Mark["corrections"] => corrections;

// What was said of it last: the newest correction, or the mark.
type Word = Omit<Mark["corrections"][number], "_id"> & { _id: string };
export const lastWord = (dose: Mark): Word => correctionsOf(dose).at(-1) ?? dose;

// What a wrong one can only have been. One taken as needed was not due, so it
// was not missed.
export const correctedTo = (status: string, isDue: boolean): CorrectedStatus => (status !== "taken" ? "taken" : isDue ? "missed" : "notTaken");

// With `first`, as a sentence begins.
export function whoText({ by }: Pick<Mark, "by">, first = false): string {
  if (by.isMe) return first ? "You" : "you";
  return by.name ?? `${first ? "Someone" : "someone"} who left the Family`;
}

// "at 8:05 AM", with the day when that is not today.
export const atText = (at: number, now: number): string => (startOfDay(at, 0) === startOfDay(now, 0) ? `at ${clockText(at)}` : `${lower(dayText(at, now))}`);
const lower = (text: string): string => text.replace(/^(Yesterday|Tomorrow|Today)/, (day) => day.toLowerCase());

// How long ago one was taken: in hours for two days, where "yesterday" could be
// three hours or thirty.
export function sinceText(at: number, now: number): string {
  const hours = Math.floor((now - at) / HOUR);
  return hours >= 1 && hours < 48 ? `${hours} h ago` : agoText(at, now);
}

// How long someone can take their own mark back without a question.
const UNDO = 10 * MINUTE;
export const canUndo = ({ at, by }: Pick<Mark, "at" | "by">, now: number): boolean => by.isMe && now - at < UNDO;

// Whether the last one taken as needed is so near that a tap is more likely
// the same one again.
export const isJustNow = (at: number, now: number): boolean => now - at < UNDO;
