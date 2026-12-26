import { afterEach, describe, expect, it, vi } from "vitest";
import { EVERY_DAY, type MedicationFields } from "../../convex/lib/medicationRules";
import { atText, byDay, canUndo, changedInMedication, dueText, reminderText, schedulesAt, sinceText, standingOf, timingText, weekdayName, whoText, zoneName, zonesToPick, type DueDose, type Mark } from "./medications";
import { deviceTimeZone } from "./time";

// All made up.
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 26, 10, 0).getTime();
const here = deviceTimeZone();
const TABLET: MedicationFields = { name: "White tablet", amount: "10 mg", times: [480, 1200], days: EVERY_DAY, timeZone: here };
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

  it("names the clock it goes by where this device shows another", () => {
    deviceIn("Europe/Stockholm");
    expect(timingText({ ...TABLET, timeZone: "America/New_York" }, NOW)).toBe("Every day at 8:00 AM and 8:00 PM (New York time)");
    expect(timingText({ ...TABLET, timeZone: "Europe/Berlin" }, NOW)).toBe("Every day at 8:00 AM and 8:00 PM");
    expect(timingText({ ...TABLET, times: [], days: [], timeZone: "America/New_York" }, NOW)).toBe("As needed");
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
