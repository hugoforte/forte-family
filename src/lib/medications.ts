// A Medication and its Doses in words, and where a Dose stands, as the pages
// of Health say it. None of it says what someone should take, or when.
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { EVERY_DAY, isAsNeeded, type MedicationFields, type Schedule, type Timing } from "../../convex/lib/medicationRules";
import { agoText, dayText, deviceTimeZone, startOfDay } from "./time";

export type Doses = FunctionReturnType<typeof api.health.doses>;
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

// "New York", from "America/New_York".
export const zoneName = (timeZone: string): string => timeZone.split("/").pop()!.replace(/_/g, " ");

// Whether two time zones show the same time now and half a year from now, as
// New York and Detroit do.
const sameClock = (a: string, b: string, now: number): boolean => [now, now + 182 * 24 * HOUR].every((at) => fullClock(at, a) === fullClock(at, b));
const fullClock = (at: number, timeZone: string): string => new Date(at).toLocaleString("en-US", { timeZone });

// The time zones to choose from: this device's and those the times of this
// Member's Medications already have, one for each clock.
export function zonesToPick(used: string[], now: number): string[] {
  const zones: string[] = [];
  for (const zone of [...used, deviceTimeZone()]) if (!zones.some((z) => sameClock(z, zone, now))) zones.push(zone);
  return zones;
}

// "Every day at 8:00 AM and 8:00 PM", in the time zone it is taken by.
export function timingText(timing: Timing, now: number): string {
  if (isAsNeeded(timing)) return "As needed";
  const zone = sameClock(timing.timeZone, deviceTimeZone(), now) ? "" : ` (${zoneName(timing.timeZone)} time)`;
  return `${daysText(timing.days)} at ${and(timing.times.map(minutesText))}${zone}`;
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
      (now.times.join() !== then.times.join() || now.days.join() !== then.days.join() || now.timeZone !== then.timeZone) && "when",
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
