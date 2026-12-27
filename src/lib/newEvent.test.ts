// What the form of a new Event makes of what is typed. By the clock of New York,
// where the clocks go forward on March 14, 2027 and back on November 7.
import { describe, expect, it } from "vitest";
import { parseAsked, parseRepeating } from "../../convex/lib/calendarAsks";
import { askedFrom, blankEvent, blankEventAt, comesTwice, dayOfTyped, isForNobodyYet, repeatsFrom, startsFor, withAllDay, withStarts, type TypedEvent } from "./newEvent";

const DAY_MS = 86_400_000;
const NY = "America/New_York";
const day = (date: string) => Date.parse(`${date}T00:00Z`) / DAY_MS;
const typed = (over: Partial<TypedEvent> = {}): TypedEvent => ({ ...blankEvent(day("2027-01-06"), Date.parse("2027-01-06T15:10:00-05:00"), NY, "fam"), title: "Dentist", ...over });
const times = ({ starts, ends, firstDay, lastDay }: TypedEvent) => ({ starts, ends, firstDay, lastDay });

describe("the times that a new Event starts with", () => {
  const starts = (date: string, now: string) => {
    const { starts, ends } = blankEvent(day(date), Date.parse(now), NY, "fam");
    return [starts, ends];
  };

  it("are the next hour today, and the morning of any other day", () => {
    expect(starts("2027-01-06", "2027-01-06T15:10:00-05:00")).toEqual(["2027-01-06T16:00", "2027-01-06T17:00"]);
    expect(starts("2027-01-04", "2027-01-06T15:10:00-05:00")).toEqual(["2027-01-04T09:00", "2027-01-04T10:00"]);
    expect(starts("2027-01-07", "2027-01-06T15:10:00-05:00")).toEqual(["2027-01-07T09:00", "2027-01-07T10:00"]);
  });

  it("stay on the day late in the evening", () => {
    expect(starts("2027-01-06", "2027-01-06T23:40:00-05:00")).toEqual(["2027-01-06T23:00", "2027-01-07T00:00"]);
  });
});

describe("the form for a moment", () => {
  const at = (moment: string, zone = NY) => {
    const { starts, ends, firstDay, lastDay } = blankEventAt(Date.parse(moment), zone);
    return [starts, ends, firstDay, lastDay];
  };

  it("starts there, to the minute, and is an hour long, with nothing else in it, and nothing picked", () => {
    const { starts, ends, ...rest } = blankEventAt(Date.parse("2027-01-12T09:35:00-05:00"), NY);
    expect([starts, ends]).toEqual(["2027-01-12T09:35", "2027-01-12T10:35"]);
    expect(rest).toEqual({ title: "", allDay: false, firstDay: "2027-01-12", lastDay: "2027-01-12", repeats: { every: "never", endsBy: "day", until: "", times: "" }, place: "", notes: "", calendarId: "", memberIds: [], isForAll: false });
  });

  it("is for nobody until somebody is picked, and any other new Event is for the whole Family", () => {
    const picked = [{ isForAll: false, memberIds: [] }, { isForAll: true, memberIds: [] }, { isForAll: false, memberIds: ["theo"] }, { memberIds: [] }, { memberIds: ["theo"] }];
    expect(picked.map(isForNobodyYet)).toEqual([true, false, false, false, false]);
  });

  // Or the form would leave a mark of where it was opened.
  it("asks for the same as any other new Event does, once it is for the whole Family", () => {
    const other = { ...typed(), memberIds: [] };
    expect(askedFrom({ ...other, isForAll: true }, NY)).toStrictEqual(askedFrom(other, NY));
  });

  it("goes by the clock of the zone, on its day", () => {
    expect(at("2027-01-12T21:30:00-05:00", "Europe/Paris")).toEqual(["2027-01-13T03:30", "2027-01-13T04:30", "2027-01-13", "2027-01-13"]);
    expect(at("2027-01-12T00:00:00-05:00")).toEqual(["2027-01-12T00:00", "2027-01-12T01:00", "2027-01-12", "2027-01-12"]);
    expect(at("2027-01-12T23:30:00-05:00").slice(0, 2)).toEqual(["2027-01-12T23:30", "2027-01-13T00:30"]);
  });

  // The clock shows the same for both, and the form says which one counts.
  it("reads the same for both of an hour that comes twice, and says so", () => {
    const [first, second] = ["2027-11-07T01:30:00-04:00", "2027-11-07T01:30:00-05:00"].map((moment) => blankEventAt(Date.parse(moment), NY));
    expect([first.starts, second.starts]).toEqual(["2027-11-07T01:30", "2027-11-07T01:30"]);
    expect(comesTwice(second.starts, NY)).toBe(true);
  });

  it("is for the Child who opens it, and for nobody in particular with a Parent", () => {
    const blank = blankEventAt(Date.parse("2027-01-12T09:35:00-05:00"), NY);
    expect(startsFor({ _id: "theo", role: "child" }, blank)).toEqual({ ...blank, memberIds: ["theo"] });
    expect(startsFor({ _id: "dana", role: "parent" }, blank)).toEqual(blank);
  });
});

describe("another start", () => {
  it("takes the end along, over midnight and into another year too", () => {
    expect(times(withStarts(typed(), "2027-01-08T10:30"))).toMatchObject({ starts: "2027-01-08T10:30", ends: "2027-01-08T11:30" });
    expect(withStarts(typed({ ends: "2027-01-07T01:15" }), "2027-12-31T20:00").ends).toBe("2028-01-01T05:15");
  });

  it("keeps an end that nothing can be said of", () => {
    expect(withStarts(typed(), "")).toMatchObject({ starts: "", ends: "2027-01-06T17:00" });
    expect(withStarts(typed({ ends: "" }), "2027-01-08T10:30").ends).toBe("");
    // The start was taken away and typed anew, after the end: an hour long again.
    expect(withStarts(typed({ starts: "" }), "2027-01-08T10:30").ends).toBe("2027-01-08T11:30");
    expect(withStarts(typed({ starts: "" }), "2027-01-06T10:30").ends).toBe("2027-01-06T17:00");
  });

  it("of one that lasts all day keeps how many days it takes", () => {
    const trip = typed({ allDay: true, firstDay: "2027-01-06", lastDay: "2027-01-09" });
    expect(times(withStarts(trip, "2027-02-27"))).toMatchObject({ firstDay: "2027-02-27", lastDay: "2027-03-02" });
    expect(withStarts(trip, "")).toMatchObject({ firstDay: "", lastDay: "2027-01-09" });
    expect(withStarts({ ...trip, firstDay: "" }, "2027-02-27").lastDay).toBe("2027-02-27");
  });
});

describe("all day, and back", () => {
  it("takes the days that the times are on", () => {
    expect(withAllDay(typed({ starts: "2027-01-06T20:00", ends: "2027-01-08T09:00" }), true)).toMatchObject({ allDay: true, firstDay: "2027-01-06", lastDay: "2027-01-08" });
    // Until midnight is not on the day after.
    expect(withAllDay(typed({ starts: "2027-01-06T23:00", ends: "2027-01-07T00:00" }), true)).toMatchObject({ firstDay: "2027-01-06", lastDay: "2027-01-06" });
  });

  it("gives the times back, on the days picked meanwhile", () => {
    const late = withAllDay(typed({ starts: "2027-01-06T23:00", ends: "2027-01-07T00:00" }), true);
    expect(withAllDay(late, false)).toMatchObject({ allDay: false, starts: "2027-01-06T23:00", ends: "2027-01-07T00:00" });
    expect(withAllDay(withStarts(late, "2027-02-01"), false)).toMatchObject({ starts: "2027-02-01T23:00", ends: "2027-02-02T00:00" });
    expect(withAllDay({ ...late, lastDay: "2027-01-09" }, false)).toMatchObject({ starts: "2027-01-06T23:00", ends: "2027-01-10T00:00" });
    // A night that was made one day keeps its hours.
    const night = withAllDay(typed({ starts: "2027-01-06T19:00", ends: "2027-01-07T09:00" }), true);
    expect(night.lastDay).toBe("2027-01-07");
    expect(withAllDay({ ...night, lastDay: "2027-01-06" }, false)).toMatchObject({ starts: "2027-01-06T19:00", ends: "2027-01-07T09:00" });
  });

  it("leaves empty what is empty", () => {
    expect(withAllDay(typed({ starts: "", ends: "" }), true)).toMatchObject({ firstDay: "", lastDay: "" });
    expect(withAllDay(typed({ allDay: true, firstDay: "", lastDay: "" }), false)).toMatchObject({ starts: "", ends: "" });
  });
});

describe("what the app is asked for", () => {
  it("has the times by the clock on the wall, and the name of the time zone", () => {
    expect(askedFrom(typed({ place: "12 Example Street", notes: "Bring the card.", memberIds: ["theo"] }), NY)).toEqual({
      title: "Dentist",
      place: "12 Example Street",
      notes: "Bring the card.",
      when: { start: { day: day("2027-01-06"), minutes: 16 * 60 }, end: { day: day("2027-01-06"), minutes: 17 * 60 }, timeZone: NY },
      memberIds: ["theo"],
    });
  });

  it("has the first and the last day of one that lasts all day, and no time", () => {
    expect(askedFrom(typed({ allDay: true, firstDay: "2027-01-06", lastDay: "2027-01-07" }), NY).when).toEqual({ firstDay: day("2027-01-06"), lastDay: day("2027-01-07") });
  });

  it("says nothing false of a time that is missing: the rules refuse it", () => {
    for (const over of [{ starts: "" }, { ends: "" }, { starts: "2027-01-06" }, { allDay: true, firstDay: "" }, { allDay: true, lastDay: "" }]) {
      expect(() => parseAsked(askedFrom(typed(over), NY))).toThrow("Say when the Event starts and ends");
    }
  });
});

describe("how it is asked to repeat", () => {
  const repeats = (over: Partial<TypedEvent["repeats"]>) => repeatsFrom({ ...typed().repeats, ...over });

  it("is not at all to begin with, and by the one end that is picked", () => {
    expect(repeats({})).toBeUndefined();
    const both = { until: "2027-03-30", times: "12" };
    expect(repeats({ every: "week", endsBy: "day", ...both })).toEqual({ every: "week", until: day("2027-03-30") });
    expect(repeats({ every: "week", endsBy: "times", ...both })).toEqual({ every: "week", times: 12 });
    expect(repeats({ every: "never", ...both })).toBeUndefined();
  });

  it("says nothing false of an end that is missing or no whole number: the rules refuse it", () => {
    const when = { firstDay: day("2027-01-12"), lastDay: day("2027-01-12") };
    for (const over of [{}, { endsBy: "times" }, { endsBy: "times", times: "2.5" }, { endsBy: "times", times: "1e1" }, { endsBy: "times", times: "-3" }] as const) {
      expect(() => parseRepeating(when, repeats({ every: "day", ...over }))).toThrow("Say when it ends: on a day, or after a number of times");
    }
  });
});

it("a time in the hour that the clock shows twice is known, and no other", () => {
  expect(["2027-11-07T00:59", "2027-11-07T01:00", "2027-11-07T01:59", "2027-11-07T02:00", "2027-03-14T02:30", ""].map((time) => comesTwice(time, NY))).toEqual([false, true, true, false, false, false]);
  expect(comesTwice("2027-11-07T01:30", "Europe/Paris")).toBe(false);
});

it("the week it is in is that of its first day", () => {
  expect(dayOfTyped(typed({ starts: "2027-02-01T23:00" }))).toBe(day("2027-02-01"));
  expect(dayOfTyped(typed({ allDay: true, firstDay: "2027-03-01" }))).toBe(day("2027-03-01"));
  expect(dayOfTyped(typed({ starts: "" }))).toBeUndefined();
});
