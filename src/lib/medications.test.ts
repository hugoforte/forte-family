import { afterEach, describe, expect, it, vi } from "vitest";
import { EVERY_DAY, type MedicationFields, type Schedule } from "../../convex/lib/medicationRules";
import { dayOf } from "../../convex/lib/repeat";
import {
  atText,
  byDay,
  canChange,
  canUndo,
  changedInMedication,
  daysOf,
  dueText,
  markedText,
  nextDaysText,
  reminderText,
  schedulesAt,
  sinceText,
  standingOf,
  timingText,
  weekdayName,
  whenOf,
  whoText,
  zoneName,
  zonesToPick,
  type DueDose,
  type Mark,
  type PastDoses,
} from "./medications";
import { deviceTimeZone, fromDateInput, toDateInput } from "./time";

// All made up.
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 26, 10, 0).getTime();
const here = deviceTimeZone();
const TODAY = dayOf(NOW, here);
const TABLET: MedicationFields & { every?: undefined } = { name: "White tablet", amount: "10 mg", times: [480, 1200], days: EVERY_DAY, timeZone: here };
const mark = (over: object = {}): Mark => ({ _id: "d1", status: "taken", at: NOW - HOUR, by: { name: "Avery Marlowe", isMe: false }, ...over }) as Mark;
const due = (dueAt: number, dose?: Mark): DueDose => ({ medicationId: "m1", name: "White tablet", amount: "10 mg", timeZone: here, dueAt, dose }) as DueDose;

// The clocks of other places, on a device that stands in one of them.
const deviceIn = (timeZone: string) => vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
afterEach(() => void vi.restoreAllMocks());

describe("when a Medication is taken", () => {
  it.each([
    [{}, "Every day at 8:00 AM and 8:00 PM"],
    [{ times: [0, 720, 1439] }, "Every day at 12:00 AM, 12:00 PM, and 11:59 PM"],
    [{ times: [480], days: [1, 2, 3, 4, 5] }, "Monday to Friday at 8:00 AM"],
    [{ times: [480], days: [1, 3, 5] }, "Mon, Wed, and Fri at 8:00 AM"],
    [{ times: [480], days: [0] }, "Sun at 8:00 AM"],
    [{ times: [], days: [] }, "As needed"],
  ])("%o reads as %s", (over, text) => {
    expect(timingText({ ...TABLET, ...over }, NOW)).toBe(text);
  });

  it("says two of its days where it is taken every few, from today on or from when it starts", () => {
    const every = (days: number, first: number, span?: { from?: number; until?: number }) => timingText({ ...TABLET, times: [480], days: [], every: { days, first: TODAY + first } }, NOW, span);
    // The Dose of this morning is one of today's.
    expect(every(2, 0)).toBe("Every other day (Dec 26, Dec 28, …) at 8:00 AM");
    expect(every(2, -3)).toBe("Every other day (Dec 27, Dec 29, …) at 8:00 AM");
    expect(every(3, 0, { from: NOW + DAY })).toBe("Every 3 days (Dec 29, Jan 1, …) at 8:00 AM");
    // What started long ago goes on from today.
    expect(every(31, 0, { from: NOW - 90 * DAY })).toBe("Every 31 days (Dec 26, Jan 26, …) at 8:00 AM");
    // What started after this morning has no Dose today.
    expect(every(2, 0, { from: NOW - HOUR })).toBe("Every other day (Dec 28, Dec 30, …) at 8:00 AM");
    // What ends has no day after that.
    expect(every(2, 0, { until: NOW + DAY })).toBe("Every other day (Dec 26) at 8:00 AM");
    expect(every(2, 1, { until: NOW + HOUR })).toBe("Every other day at 8:00 AM");
    // Half a year off, the year is no longer clear.
    expect(every(2, 200)).toBe("Every other day (Jul 14, 2027, Jul 16, 2027, …) at 8:00 AM");
  });

  it("says the next days on its own clock, each once, with a change that starts between them", () => {
    const schedule = (first: number, over: object = {}) => ({ ...TABLET, days: [], every: { days: 2, first: TODAY + first }, from: NOW - DAY, ...over });
    // 8:00 AM is over, 8:00 PM is not.
    expect(nextDaysText([schedule(0)], here, NOW)).toBe("today, then Mon, Dec 28, then Wed, Dec 30");
    expect(nextDaysText([schedule(0, { times: [480] })], here, NOW)).toBe("Mon, Dec 28, then Wed, Dec 30, then Fri, Jan 1");
    expect(nextDaysText([schedule(1)], here, NOW)).toBe("tomorrow, then Tue, Dec 29, then Thu, Dec 31");
    const [a, b] = [{ ...TABLET, from: NOW - DAY, until: NOW + 14 * HOUR }, schedule(3, { from: NOW + 14 * HOUR })];
    expect(nextDaysText([a, b], here, NOW)).toBe("today, then Tue, Dec 29, then Thu, Dec 31");
    // Today in Tokyo is another date.
    const tokyo = "Asia/Tokyo";
    const there = dayOf(NOW, tokyo);
    expect(nextDaysText([schedule(0, { timeZone: tokyo, times: [1439], every: { days: 2, first: there } })], tokyo, NOW)).toMatch(/^today, then /);
  });

  it("names the clock it goes by where this device shows another", () => {
    deviceIn("Europe/Stockholm");
    expect(timingText({ ...TABLET, timeZone: "America/New_York" }, NOW)).toBe("Every day at 8:00 AM and 8:00 PM (New York time)");
    expect(timingText({ ...TABLET, timeZone: "Europe/Berlin" }, NOW)).toBe("Every day at 8:00 AM and 8:00 PM");
    expect(timingText({ ...TABLET, times: [], days: [], timeZone: "America/New_York" }, NOW)).toBe("As needed");
    // 11:00 PM in New York on December 26 is the 27th in Stockholm.
    const evening: Schedule = { ...TABLET, times: [1380], days: [], every: { days: 2, first: dayOf(NOW, "America/New_York") }, timeZone: "America/New_York", from: NOW - DAY };
    expect(nextDaysText([evening], "America/New_York", NOW)).toMatch(/^today, then .* \(New York time\)$/);
    expect(nextDaysText([{ ...evening, timeZone: "Europe/Berlin" }], "Europe/Berlin", NOW)).not.toContain("time");
  });

  it("offers one time zone for each clock, the one it has first", () => {
    deviceIn("America/Detroit");
    expect(zonesToPick(["America/New_York"], NOW)).toEqual(["America/New_York"]);
    expect(zonesToPick([], NOW)).toEqual(["America/Detroit"]);
    // The same time in winter alone is not the same clock.
    expect(zonesToPick(["America/Panama", "Europe/Stockholm", "Europe/Paris"], NOW)).toEqual(["America/Panama", "Europe/Stockholm", "America/Detroit"]);
    expect([zoneName("America/New_York"), zoneName("UTC"), zoneName("America/Argentina/Buenos_Aires")]).toEqual(["New York", "UTC", "Buenos Aires"]);
  });

  it("counts the days of the week from Sunday", () => {
    expect(EVERY_DAY.map((d) => weekdayName(d))).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    expect(weekdayName(new Date(NOW).getDay(), "long")).toBe("Saturday");
  });

  it("knows the schedule in force and the one that starts later", () => {
    const [a, b] = [{ ...TABLET, from: NOW - DAY, until: NOW + HOUR }, { ...TABLET, amount: "20 mg", from: NOW + HOUR }];
    expect(schedulesAt({ schedules: [a, b] }, NOW)).toEqual({ current: a, next: b });
    expect(schedulesAt({ schedules: [a, b] }, NOW + HOUR)).toEqual({ current: b });
    expect(schedulesAt({ schedules: [b] }, NOW)).toEqual({ current: undefined, next: b });
  });
});

it("says what a change changes", () => {
  const says = (then: Partial<MedicationFields>, now = TABLET) => changedInMedication(now, { ...now, ...then });
  expect(says({ amount: "20 mg" })).toBe("how much");
  expect(says({ days: [1] })).toBe("when");
  expect(says({ timeZone: "Asia/Tokyo" })).toBe("when");
  expect(says({ days: [], every: { days: 2, first: TODAY } })).toBe("when");
  expect(changedInMedication({ ...TABLET, days: [], every: { days: 2, first: TODAY } }, { ...TABLET, days: [], every: { days: 2, first: TODAY + 1 } })).toBe("when");
  expect(says({ every: null as never, amount: "20 mg" })).toBe("how much");
  expect(says({ name: "Oval tablet", amount: undefined, times: [540] })).toBe("the name, how much, and when");
  const reminded = { ...TABLET, remind: true };
  expect(says({ remind: false }, reminded)).toBe("the Reminder");
  // An app that knows no Reminders leaves it unsaid, and it stays.
  expect(says({ remind: undefined, amount: "20 mg" }, reminded)).toBe("how much");
  expect(says({ remind: false, times: [], days: [] }, reminded)).toBe("when");
});

it("says whether each Dose has a Reminder: that it has none only where it is a choice", () => {
  const says = (over: Partial<MedicationFields>) => [false, true].map((isChoice) => reminderText({ ...TABLET, ...over }, isChoice));
  expect(says({ remind: true })).toEqual([", with a Reminder", ", with a Reminder"]);
  expect(says({ remind: false })).toEqual(["", ", without a Reminder"]);
  expect(says({})).toEqual(["", ""]);
  expect(says({ remind: true, times: [], days: [] })).toEqual(["", ""]);
});

describe("a Dose", () => {
  it("is due from an hour before its time, and over from that time on", () => {
    expect([NOW + HOUR + 1, NOW + HOUR, NOW + 1, NOW, NOW - DAY].map((dueAt) => standingOf(due(dueAt), NOW))).toEqual(["later", "due", "due", "over", "over"]);
    expect(standingOf(due(NOW + 5 * HOUR, mark()), NOW)).toBe("taken");
    expect(standingOf(due(NOW, mark({ status: "missed" })), NOW)).toBe("missed");
    expect(standingOf(due(NOW, mark({ status: "takenBack" })), NOW)).toBe("over");
  });

  it("belongs to the day it was due on; yesterday's are apart, by whether they were marked by midnight", () => {
    const midnight = new Date(2026, 11, 26).getTime();
    const last = midnight - 1;
    const evening = midnight - 2 * HOUR;
    const all = [due(evening - 1, mark({ at: evening })), due(evening), due(evening + 1, mark({ at: midnight + MIN })), due(evening + 2, mark({ status: "takenBack", at: evening })), due(last), due(midnight), due(midnight + DAY - 1), due(midnight + DAY), due(midnight - DAY - 1)];
    const { today, yesterday, marked } = byDay(all, NOW);
    expect(today.map((d) => d.dueAt)).toEqual([midnight, midnight + DAY - 1]);
    expect(yesterday.map((d) => d.dueAt)).toEqual([evening, evening + 1, evening + 2, last]);
    expect(marked.map((d) => d.dueAt)).toEqual([evening - 1]);
  });

  it("says when it is due here, and there where the clocks differ", () => {
    const at = new Date(2026, 11, 26, 8, 0).getTime();
    expect(dueText({ dueAt: at, timeZone: here })).toBe("8:00 AM");
    // One of the two shows another time, wherever this runs.
    const clock = (timeZone: string) => new Date(at).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
    const city = ["Kolkata", "Tokyo"].find((name) => clock(`Asia/${name}`) !== "8:00 AM")!;
    expect(dueText({ dueAt: at, timeZone: `Asia/${city}` })).toBe(`8:00 AM (${clock(`Asia/${city}`)} ${city} time)`);
  });

  it("says who marked it and when", () => {
    expect([mark(), mark({ by: { name: "Dana Marlowe", isMe: true } }), mark({ by: { isMe: false } })].map((m) => [whoText(m), whoText(m, true)])).toEqual([["Avery Marlowe", "Avery Marlowe"], ["you", "You"], ["someone who left the Family", "Someone who left the Family"]]);
    expect(atText(NOW - HOUR, NOW)).toBe("at 9:00 AM");
    expect(atText(NOW - DAY, NOW)).toBe("yesterday, 10:00 AM");
  });

  it("is taken back without a question by whoever marked it, for ten minutes", () => {
    const mine = { by: { isMe: true } };
    expect([NOW, NOW - 10 * MIN + 1, NOW - 10 * MIN].map((at) => canUndo(mark({ ...mine, at }), NOW))).toEqual([true, true, false]);
    expect(canUndo(mark({ at: NOW }), NOW)).toBe(false);
  });

  it("says in hours how long ago the last one was, also over midnight, and in days after two", () => {
    expect([0, 5 * MIN, 3 * HOUR, 11 * HOUR, 47 * HOUR, 49 * HOUR].map((ago) => sinceText(NOW - ago, NOW))).toEqual(["just now", "5 min ago", "3 h ago", "11 h ago", "47 h ago", "2 days ago"]);
  });
});

describe("past Doses", () => {
  const dayAt = (date: number, hour: number) => new Date(2026, 11, date, hour).getTime();
  const taken = (at: number, _id: string) => ({ medicationId: "m2", name: "Blue drops", dose: mark({ _id, at }) }) as PastDoses["asNeeded"][number];

  it("are in days, the newest first and each from its morning on, those taken as needed among them", () => {
    const days = daysOf({ scheduled: [due(dayAt(23, 8)), due(dayAt(23, 20)), due(dayAt(24, 0))], asNeeded: [taken(dayAt(23, 12), "a"), taken(dayAt(21, 23), "b")] });
    expect(days.map(({ day, doses }) => [new Date(day).getDate(), doses.map((d) => new Date(whenOf(d)).getHours())])).toEqual([
      [24, [0]],
      [23, [8, 12, 20]],
      [21, [23]],
    ]);
    expect(daysOf({ scheduled: [], asNeeded: [] })).toEqual([]);
  });

  it("say when one was marked, with the date where that was another day", () => {
    const day = dayAt(23, 0);
    expect(markedText(dayAt(23, 8), day, NOW)).toBe("at 8:00 AM");
    expect(markedText(dayAt(24, 0), day, NOW)).toBe("on Thu, Dec 24, 12:00 AM");
    expect(markedText(new Date(2025, 11, 23, 8).getTime(), day, NOW)).toBe("on Dec 23, 2025, 8:00 AM");
  });

  it("can be changed for three days", () => {
    expect([0, 3 * DAY, 3 * DAY + 1].map((ago) => canChange(NOW - ago, NOW))).toEqual([true, true, false]);
  });
});

it("reads the date of a date input as a day of the calendar, and gives it back", () => {
  expect([fromDateInput(""), fromDateInput("2026-13-01"), fromDateInput("1970-01-02")]).toEqual([undefined, undefined, 1]);
  for (const date of ["2026-12-26", "2028-02-29", "1999-12-31"]) expect(toDateInput(fromDateInput(date)!)).toBe(date);
});
