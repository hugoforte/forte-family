// The days of the week and what each may say, at midnight, at both changes of
// the clock and on a trip. The device's time zone is handed in, so each case has
// its own. All Events are made up.
import { describe, expect, it } from "vitest";
import { atMinutes } from "../../convex/lib/repeat";
import { addressOfWeek, choresOn, daysOf, gapOn, notesOn, ofDay, timesOn, timesThere, weekFrom, weekName, weekStart, whenLines, type Calendar, type Occurrence } from "./week";

const DAY = 24 * 60 * 60_000;
const NY = "America/New_York";
const PARIS = "Europe/Paris";
const day = (date: string) => Date.parse(`${date}T00:00Z`) / DAY;
// Monday, January 4, 2027.
const MONDAY = day("2027-01-04");
// What a clock in a time zone shows, as the moment it is.
const at = (date: string, time: string, zone = NY) => {
  const [hours, minutes] = time.split(":").map(Number);
  return atMinutes(day(date), hours * 60 + minutes, zone);
};
// The spaces that a browser puts in a time are not all the same.
const plain = (text: string | undefined) => text?.replace(/[\u00a0\u202f]/g, " ");

const timed = (startAt: number, endAt: number, over: Partial<Occurrence> = {}): Occurrence => ({ allDay: false, firstDay: 0, lastDay: 0, startAt, endAt, startZone: NY, endZone: NY, ...over });
const allDay = (first: string, last = first): Occurrence => ({ allDay: true, firstDay: day(first), lastDay: day(last) });

describe("the week an address stands for", () => {
  it.each([
    ["2027-01-04", "2027-01-04"],
    ["2027-01-10", "2027-01-04"],
    ["2027-01-11", "2027-01-11"],
    ["2027-01-01", "2026-12-28"],
  ])("%s is in the one from Monday, %s", (date, monday) => {
    expect(weekStart(day(date))).toBe(day(monday));
    expect(weekFrom(date, 0)).toBe(day(monday));
  });

  it.each([null, "", "soon", "2027-13-40", "2027-01-04T10:00", "1900-01-01", "9999-12-31", "+275760-09-13", "-1"])("%j is this week", (param) => {
    expect(weekFrom(param, MONDAY + 2)).toBe(MONDAY);
  });

  it("has the address of its Monday, and this one the plain one", () => {
    expect([-1, 0, 6, 7].map((days) => addressOfWeek(MONDAY + days, MONDAY + 2))).toEqual(["/calendar?week=2026-12-28", "/calendar", "/calendar", "/calendar?week=2027-01-11"]);
  });

  it("is named by its first and last day, with the year when it is not this one", () => {
    expect(weekName(MONDAY, MONDAY)).toBe("Jan 4 to Jan 10");
    expect(weekName(day("2026-12-28"), MONDAY)).toBe("Dec 28, 2026 to Jan 3, 2027");
    expect(weekName(day("2028-02-28"), MONDAY)).toBe("Feb 28 to Mar 5, 2028");
  });
});

describe("the days of an Event on this device", () => {
  const span = (e: Occurrence, zone = NY) => {
    const { first, last } = daysOf(e, zone);
    return [first, last].map((d) => new Date(d * DAY).toISOString().slice(0, 10));
  };

  it("ends the day before when it ends at midnight, and has a part in the next a minute later", () => {
    expect(span(timed(at("2027-01-05", "20:00"), at("2027-01-06", "00:00")))).toEqual(["2027-01-05", "2027-01-05"]);
    expect(span(timed(at("2027-01-05", "20:00"), at("2027-01-06", "00:01")))).toEqual(["2027-01-05", "2027-01-06"]);
    expect(span(timed(at("2027-01-06", "00:00"), at("2027-01-06", "01:00")))).toEqual(["2027-01-06", "2027-01-06"]);
  });

  it("has a day also when it takes no time, or ends before it starts", () => {
    expect(span(timed(at("2027-01-06", "00:00"), at("2027-01-06", "00:00")))).toEqual(["2027-01-06", "2027-01-06"]);
    expect(span(timed(at("2027-01-06", "10:00"), at("2027-01-05", "10:00")))).toEqual(["2027-01-06", "2027-01-06"]);
    expect(span({ ...timed(at("2027-01-06", "10:00"), 0), endAt: undefined })).toEqual(["2027-01-06", "2027-01-06"]);
  });

  it("goes along on a trip, and one that lasts all day does not", () => {
    const evening = timed(at("2027-01-05", "20:00"), at("2027-01-05", "21:00"));
    expect(span(evening, PARIS)).toEqual(["2027-01-06", "2027-01-06"]);
    expect(span(evening, "Asia/Tokyo")).toEqual(["2027-01-06", "2027-01-06"]);
    expect(span(timed(at("2027-01-05", "01:00"), at("2027-01-05", "02:00")), "America/Los_Angeles")).toEqual(["2027-01-04", "2027-01-04"]);
    for (const zone of [NY, PARIS, "Asia/Tokyo", "Pacific/Pago_Pago"]) expect(span(allDay("2027-01-05", "2027-01-07"), zone)).toEqual(["2027-01-05", "2027-01-07"]);
  });

  it("stays on its day where the clocks change, by a day of 23 or 25 hours", () => {
    // March 14 and November 7, 2027, in New York.
    for (const date of ["2027-03-14", "2027-11-07"]) {
      expect(span(timed(at(date, "00:00"), at(date, "23:59")))).toEqual([date, date]);
      expect(span(timed(at(date, "00:30"), at(new Date((day(date) + 1) * DAY).toISOString().slice(0, 10), "00:00")))).toEqual([date, date]);
    }
  });
});

describe("the Events of a day", () => {
  const names = (events: (Occurrence & { name: string })[], date: string, zone = NY) => ofDay(events, day(date), zone).map((e) => e.name);
  const named = (name: string, e: Occurrence) => ({ ...e, name });

  it("are in the order of the day: all of it, what goes on from before, and then by the clock", () => {
    const events = [
      named("evening", timed(at("2027-01-06", "19:00"), at("2027-01-06", "20:00"))),
      named("morning, long", timed(at("2027-01-06", "09:00"), at("2027-01-06", "12:00"))),
      named("sleepover", timed(at("2027-01-05", "18:00"), at("2027-01-06", "09:00"))),
      named("trip", allDay("2027-01-01", "2027-01-20")),
      named("recycling", allDay("2027-01-06")),
      named("morning, short", timed(at("2027-01-06", "09:00"), at("2027-01-06", "09:30"))),
      named("the day after", timed(at("2027-01-07", "00:00"), at("2027-01-07", "01:00"))),
    ];
    expect(names(events, "2027-01-06")).toEqual(["trip", "recycling", "sleepover", "morning, short", "morning, long", "evening"]);
  });

  // firstDay is a day of the calendar's time zone: 10 AM here is the day after in Tokyo.
  it("are by the clock also when their calendars are in different time zones", () => {
    const events = [
      named("evening, New York", timed(at("2027-01-06", "19:00"), at("2027-01-06", "20:00"), { firstDay: day("2027-01-06") })),
      named("morning, Tokyo", timed(at("2027-01-06", "10:00"), at("2027-01-06", "11:00"), { firstDay: day("2027-01-07") })),
      named("from 11 PM, New York", timed(at("2027-01-05", "23:00"), at("2027-01-06", "01:00"), { firstDay: day("2027-01-05") })),
      named("from 10 PM, Tokyo", timed(at("2027-01-05", "22:00"), at("2027-01-06", "01:00"), { firstDay: day("2027-01-06") })),
    ];
    expect(names(events, "2027-01-06")).toEqual(["from 10 PM, Tokyo", "from 11 PM, New York", "morning, Tokyo", "evening, New York"]);
  });
});

describe("the times an Event shows on a day", () => {
  const on = (e: Occurrence, date: string, zone = NY) => plain(timesOn(e, day(date), zone));

  it("are its start and its end", () => {
    expect(on(timed(at("2027-01-05", "16:30"), at("2027-01-05", "17:30")), "2027-01-05")).toBe("4:30 to 5:30 PM");
    expect(on(timed(at("2027-01-05", "11:00"), at("2027-01-05", "12:00")), "2027-01-05")).toBe("11:00 AM to 12:00 PM");
    expect(on(timed(at("2027-01-05", "16:30"), at("2027-01-05", "16:30")), "2027-01-05")).toBe("4:30 PM");
    expect(on({ ...timed(at("2027-01-05", "16:30"), 0), endAt: undefined }, "2027-01-05")).toBe("4:30 PM");
    expect(on(timed(at("2027-01-05", "20:00"), at("2027-01-06", "00:00")), "2027-01-05")).toBe("8:00 PM to midnight");
  });

  it("say on each of its days which part that day has", () => {
    const sleepover = timed(at("2027-01-08", "18:00"), at("2027-01-10", "09:00"));
    expect(on(sleepover, "2027-01-08")).toBe("From 6:00 PM, until Sun 9:00 AM");
    expect(on(sleepover, "2027-01-09")).toBe("All day, until Sun 9:00 AM");
    expect(on(sleepover, "2027-01-10")).toBe("Until 9:00 AM");
    // Over a week off, the weekday alone would be a riddle.
    expect(on(timed(at("2027-01-08", "18:00"), at("2027-01-20", "09:00")), "2027-01-08")).toBe("From 6:00 PM, until Jan 20, 9:00 AM");
  });

  it("count the days of one that lasts more than a day", () => {
    expect(on(allDay("2027-01-05"), "2027-01-05")).toBe("All day");
    expect(on(allDay("2027-01-01", "2027-01-10"), "2027-01-05")).toBe("All day, day 5 of 10");
  });

  it("say which of two hours it is where the clocks go back, and why an hour is missing", () => {
    // From the first 1:30 to the second one, an hour later.
    const first = at("2027-11-07", "01:30");
    expect(on(timed(first, first + 60 * 60_000), "2027-11-07")).toBe("1:30 AM EDT to 1:30 AM EST");
    expect(on(timed(at("2027-03-14", "01:30"), at("2027-03-14", "01:30") + 60 * 60_000), "2027-03-14")).toBe("1:30 AM EST to 3:30 AM EDT");
    expect(on(timed(at("2027-03-14", "09:00"), at("2027-03-14", "10:00")), "2027-03-14")).toBe("9:00 to 10:00 AM");
  });

  it("say which hour it is for each time that the clock shows twice, and for no other", () => {
    const utc = (time: string) => Date.parse(`2027-11-07T${time}Z`);
    const times = (start: string, end: string) => on(timed(utc(start), utc(end)), "2027-11-07");
    expect(times("05:15", "05:45")).toBe("1:15 AM EDT to 1:45 AM EDT");
    expect(times("06:15", "06:45")).toBe("1:15 AM EST to 1:45 AM EST");
    expect(times("05:15", "05:15")).toBe("1:15 AM EDT");
    expect(times("04:00", "05:00")).toBe("12:00 AM EDT to 1:00 AM EDT");
    expect(times("04:00", "04:59")).toBe("12:00 to 12:59 AM");
    expect(times("07:00", "08:00")).toBe("2:00 to 3:00 AM");
    // Overnight, with one end in that hour.
    const [before, into, out, after] = [at("2027-11-06", "22:00"), utc("06:30"), utc("05:30"), at("2027-11-08", "02:00")];
    expect(on(timed(before, into), "2027-11-06")).toBe("From 10:00 PM, until Sun 1:30 AM EST");
    expect(on(timed(before, into), "2027-11-07")).toBe("Until 1:30 AM EST");
    expect(on(timed(out, after), "2027-11-07")).toBe("From 1:30 AM EDT, until Mon 2:00 AM");
    expect(whenLines(timed(before, into), NY, before).map(plain)).toEqual(["Saturday, November 6, 10:00 PM", "to Sunday, November 7, 1:30 AM EST"]);
    // Where the clocks go back by half an hour, only that half hour is there twice.
    const howe = "Australia/Lord_Howe";
    const back = at("2027-04-04", "01:30", howe);
    expect(on(timed(back, back + 15 * 60_000), "2027-04-04", howe)).toMatch(/^1:30 AM \S+ to 1:45 AM \S+$/);
    expect(on(timed(back - 30 * 60_000, back - 15 * 60_000), "2027-04-04", howe)).toBe("1:00 to 1:15 AM");
  });
});

describe("when an Event is, in full", () => {
  const now = at("2027-01-06", "10:00");
  const lines = (e: Occurrence, zone = NY) => whenLines(e, zone, now).map(plain);

  it("is its day and then its times, or its start and then its end", () => {
    expect(lines(timed(at("2027-01-05", "16:30"), at("2027-01-05", "17:30")))).toEqual(["Tuesday, January 5", "4:30 to 5:30 PM"]);
    expect(lines(timed(at("2027-01-05", "20:00"), at("2027-01-06", "00:00")))).toEqual(["Tuesday, January 5", "8:00 PM to midnight"]);
    expect(lines(timed(at("2027-01-08", "18:00"), at("2027-01-09", "09:00")))).toEqual(["Friday, January 8, 6:00 PM", "to Saturday, January 9, 9:00 AM"]);
    expect(lines(allDay("2027-01-05"))).toEqual(["Tuesday, January 5", "All day"]);
    expect(lines(allDay("2027-01-05", "2027-01-14"))).toEqual(["Tuesday, January 5 to Thursday, January 14", "All day, 10 days"]);
  });

  it("has the year when that is not this one", () => {
    expect(lines(allDay("2026-12-31", "2027-01-01"))).toEqual(["Thursday, December 31, 2026 to Friday, January 1, 2027", "All day, 2 days"]);
  });
});

describe("the times where the Event is", () => {
  const there = (e: Occurrence, zone = NY) => plain(timesThere(e, zone));

  it("are said when a clock there shows another time than this device", () => {
    const inParis = timed(at("2027-01-05", "16:00", PARIS), at("2027-01-05", "18:00", PARIS), { startZone: PARIS, endZone: PARIS });
    expect(there(inParis)).toBe("4:00 to 6:00 PM in Paris");
    expect(there(inParis, PARIS)).toBeUndefined();
    expect(there(inParis, "Europe/Madrid")).toBeUndefined();
    // On the trip itself, what is at home shows the time at home.
    expect(there(timed(at("2027-01-05", "19:00"), at("2027-01-05", "20:00")), PARIS)).toBe("Tue 7:00 to 8:00 PM in New York");
  });

  it("are those of a flight, which ends in another time zone than it starts in", () => {
    const flight = timed(at("2027-01-10", "13:00", PARIS), at("2027-01-10", "15:45"), { startZone: PARIS, endZone: NY });
    expect(there(flight)).toBe("Starts 1:00 PM in Paris");
    expect(there(flight, PARIS)).toBe("Ends 3:45 PM in New York");
    expect(there(flight, "Asia/Tokyo")).toBe("Starts 1:00 PM in Paris, ends Sun 3:45 PM in New York");
  });

  it("are left out for all day, a time zone it does not have, and one the device does not know", () => {
    expect(there(allDay("2027-01-05"))).toBeUndefined();
    const e = timed(at("2027-01-05", "16:00"), at("2027-01-05", "18:00"));
    expect(there({ ...e, startZone: undefined, endZone: undefined })).toBeUndefined();
    expect(there({ ...e, startZone: "Mars/Olympus", endZone: "Mars/Olympus" })).toBeUndefined();
    expect(there({ ...e, startZone: "UTC", endZone: "UTC" })).toBe("9:00 to 11:00 PM UTC");
  });

  it("follow the clocks, which do not change everywhere on one day", () => {
    // Between March 14 and 28, 2027, Paris is 5 hours ahead and not 6.
    const call = timed(at("2027-03-20", "10:00"), at("2027-03-20", "11:00"), { startZone: PARIS, endZone: PARIS });
    expect(there(call)).toBe("3:00 to 4:00 PM in Paris");
  });
});

describe("the Chores of a day", () => {
  const chore = (over: object) => ({ _id: "c", title: "Water the plants", status: "open" as const, repeats: "never" as const, timeZone: NY, dueAt: at("2027-01-06", "18:00"), ...over });
  const now = at("2027-01-06", "10:00");
  const days = (c: ReturnType<typeof chore>, zone = NY, from = MONDAY) => Array.from({ length: 14 }, (_, i) => from + i).filter((d) => choresOn([c], d, zone, now).length > 0).map((d) => d - MONDAY);

  it("are those due then, on the device's own day", () => {
    expect(days(chore({}))).toEqual([2]);
    expect(days(chore({ dueAt: at("2027-01-06", "20:00") }), PARIS)).toEqual([3]);
    expect(days(chore({ dueAt: undefined }))).toEqual([]);
  });

  it("are not those already done, which wait for a Parent", () => {
    expect(days(chore({ status: "done" }))).toEqual([]);
  });

  // An empty Wednesday in two weeks would be wrong when the plants need water.
  it("come again when they repeat, from the next time ahead", () => {
    expect(days(chore({ repeats: "weekly" }))).toEqual([2, 9]);
    expect(days(chore({ repeats: "daily" }))).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(days(chore({ repeats: "weekly", status: "done" }))).toEqual([9]);
    // Two days late: due then still, and next tomorrow, but not yesterday.
    expect(days(chore({ repeats: "daily", dueAt: at("2027-01-04", "09:00") }))).toEqual([0, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it("keep their time of day where the clocks change", () => {
    const [c] = choresOn([chore({ repeats: "weekly" })], day("2027-03-17"), NY, now);
    expect(c.dueAt).toBe(at("2027-03-17", "18:00"));
  });

  it("are in the order they are due", () => {
    const due = (title: string, time: string) => chore({ _id: title, title, dueAt: at("2027-01-06", time) });
    expect(choresOn([due("late", "20:00"), due("early", "08:00")], MONDAY + 2, NY, now).map((c) => c.title)).toEqual(["early", "late"]);
  });
});

describe("what an empty day may say", () => {
  const now = at("2027-01-06", "10:00");
  const calendar = (over: Partial<Calendar> = {}): Calendar => ({ name: "Family", lastReadAt: now - 60_000, freshUntil: now + 60_000, readFrom: MONDAY - 35, readTo: MONDAY + 400, ...over });
  const known = { calendars: [calendar(), calendar({ name: "Parents" })], more: false };
  const gap = (week: typeof known, over: { day?: number; isLost?: boolean; choresFailed?: boolean } = {}) => gapOn({ week, day: MONDAY, now, isLost: false, choresFailed: false, ...over });

  it("is Nothing when every calendar was read for that day, lately and without trouble", () => {
    expect(gap(known)).toBeUndefined();
  });

  it.each([
    ["one calendar was never read", { calendars: [calendar(), calendar({ lastReadAt: undefined, freshUntil: undefined, readFrom: undefined, readTo: undefined })], more: false }],
    ["one is no longer shared", { calendars: [calendar(), calendar({ trouble: "notShared" })], more: false }],
    ["there are more Events than fit", { ...known, more: true }],
    ["the Chores could not load", known, { choresFailed: true }],
    ["one begins after that day", { calendars: [calendar(), calendar({ readFrom: MONDAY + 1 })], more: false }],
    ["one ends before that day", { calendars: [calendar(), calendar({ readTo: MONDAY - 1 })], more: false }],
  ] as [string, typeof known, { choresFailed: true }?][])("is not known while %s", (_, week, over) => {
    expect(gap(week, over)).toBe("unknown");
  });

  // The days of the copy are those of the calendar's time zone: at its edge the
  // device's day may have hours that were not read.
  it("is not known on the first two and the last two days of what was read", () => {
    for (const edge of [{ readFrom: MONDAY - 1 }, { readTo: MONDAY + 1 }]) expect(gap({ calendars: [calendar(edge)], more: false })).toBe("unknown");
    for (const edge of [{ readFrom: MONDAY - 2 }, { readTo: MONDAY + 2 }]) expect(gap({ calendars: [calendar(edge)], more: false })).toBeUndefined();
  });

  it("is Nothing only when all of the device's day was read, however far its time zone is from the calendar's", () => {
    const zones = ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Etc/GMT+12", NY, "Asia/Kathmandu"];
    for (const there of zones) {
      for (const here of zones) {
        for (const edge of [-2, -1, 0, 1, 2].map((n) => MONDAY + n)) {
          const starts = atMinutes(edge, 0, there) <= atMinutes(MONDAY, 0, here);
          const ends = atMinutes(edge + 1, 0, there) >= atMinutes(MONDAY + 1, 0, here);
          if (!starts) expect([there, here, edge, gap({ calendars: [calendar({ readFrom: edge })], more: false })]).toEqual([there, here, edge, "unknown"]);
          if (!ends) expect([there, here, edge, gap({ calendars: [calendar({ readTo: edge })], more: false })]).toEqual([there, here, edge, "unknown"]);
        }
      }
    }
  });

  it.each([
    ["the last read failed", { calendars: [calendar(), calendar({ trouble: "notRead" })], more: false }, {}],
    ["the copy is old", { calendars: [calendar(), calendar({ freshUntil: now - 1 })], more: false }, {}],
    ["there is no connection", known, { isLost: true }],
  ])("may be old while %s", (_, week, over) => {
    expect(gap(week, over)).toBe("old");
  });

  const notes = (calendars: Calendar[], more = false, first = MONDAY) => notesOn({ week: { calendars, more }, first, now }).map(plain);

  it("is explained above the week, for each calendar by name", () => {
    expect(notes([calendar()])).toEqual([]);
    expect(notes([calendar({ readFrom: undefined, readTo: undefined, lastReadAt: undefined, freshUntil: undefined })])).toEqual(["“Family” has not been read yet, so its Events are missing here."]);
    expect(notes([calendar({ trouble: "notShared" })])).toEqual(["“Family” is no longer shared with the app, so its Events are missing here."]);
    expect(notes([calendar({ trouble: "notRead", lastReadAt: now - 3 * 60 * 60_000 })])).toEqual(["“Family” could not be read. You see it as it was 3 h ago."]);
    expect(notes([calendar({ freshUntil: now - 1, lastReadAt: now - DAY })])).toEqual(["“Family” was last read yesterday. What changed since is missing here."]);
    // Those of which the same is to be said, in one sentence.
    const old = { freshUntil: now - 1, lastReadAt: now - DAY };
    expect(notes([calendar(old), calendar({ ...old, trouble: "notRead" }), calendar({ ...old, name: "Parents" }), calendar({ ...old, name: "Band" })])).toEqual([
      "“Family”, “Parents” and “Band” were last read yesterday. What changed since is missing here.",
      "“Family” could not be read. You see it as it was yesterday.",
    ]);
    expect(notes([calendar()], true)).toEqual(["This week has more Events than the app can show. Some are missing here."]);
  });

  it("says from when to when the app holds Events, once for calendars that hold the same", () => {
    const from = day("2026-12-02");
    const both = [calendar({ readFrom: from }), calendar({ name: "Parents", readFrom: from }), calendar({ name: "Band" })];
    expect(notes(both, false, day("2026-11-30"))).toEqual(["The app has the Events of “Family” and “Parents” from Dec 4, 2026 on. Earlier ones are missing here.", "The app has the Events of “Band” from Dec 2, 2026 on. Earlier ones are missing here."]);
    expect(notes(both, false, day("2026-12-07"))).toEqual([]);
    expect(notes([calendar({ readTo: MONDAY + 3 })])).toEqual(["The app has the Events of “Family” up to Jan 5. Later ones are missing here."]);
  });

  it("explains each day that is not known, and only then", () => {
    const cases = [{}, { readFrom: MONDAY + 2 }, { readTo: MONDAY + 2 }, { readFrom: undefined }, { trouble: "notShared" as const }, { trouble: "notRead" as const }, { freshUntil: now - 1 }];
    for (const over of cases) {
      const week = { calendars: [calendar(over)], more: false };
      const isGap = Array.from({ length: 7 }, (_, i) => gapOn({ week, day: MONDAY + i, now, isLost: false, choresFailed: false })).some((g) => g !== undefined);
      expect([over, notesOn({ week, first: MONDAY, now }).length > 0]).toEqual([over, isGap]);
    }
  });
});
