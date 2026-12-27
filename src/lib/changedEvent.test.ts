// What the form of an Event that is there starts with, what the app is asked for once
// somebody typed in it, and what it keeps when the Event is another one by then. By the
// clocks of New York, which go forward on March 14, 2027 and back on November 7.
import { describe, expect, it } from "vitest";
import { parseChange } from "../../convex/lib/calendarAsks";
import { atMinutes } from "../../convex/lib/repeat";
import { changeOf, clocksOf, dayShown, isSameChange, typedFrom, withMine, type EventToChange, type TypedChange } from "./changedEvent";
import { withAllDay, withStarts } from "./newEvent";

const NY = "America/New_York";
const PARIS = "Europe/Paris";
const day = (date: string) => Date.parse(`${date}T00:00Z`) / 86_400_000;
const at = (date: string, minutes: number, zone = NY) => atMinutes(day(date), minutes, zone);

const timed = (startAt: number, endAt: number, startZone: string | undefined = NY, endZone: string | undefined = startZone) => ({ allDay: false, startAt, endAt, startZone, endZone, firstDay: day("2027-01-05"), lastDay: day("2027-01-05") });
const dentist = (over: Partial<EventToChange> = {}): EventToChange => ({
  title: "Dentist",
  place: "12 Example Street",
  notes: "Bring the card.",
  ...timed(at("2027-01-05", 16 * 60), at("2027-01-05", 17 * 60)),
  edit: { memberIds: ["theo"], timeZone: NY },
  ...over,
});
const camp = (over: Partial<EventToChange> = {}) => dentist({ title: "Camp", allDay: true, firstDay: day("2027-01-08"), lastDay: day("2027-01-10"), startAt: undefined, endAt: undefined, startZone: undefined, endZone: undefined, ...over });
// The fields that the app changes, by the same code that the backend has.
const fieldsOf = (e: EventToChange, typed: TypedChange) => parseChange(changeOf(typedFrom(e, NY), typed, ["theo", "dana"]), { ...e, memberIds: [...e.edit.memberIds] }, e.edit.timeZone).fields;

describe("the form", () => {
  it("starts with the Event as it is, by the clocks where it is", () => {
    expect(typedFrom(dentist(), PARIS)).toMatchObject({ title: "Dentist", allDay: false, starts: "2027-01-05T16:00", ends: "2027-01-05T17:00", place: "12 Example Street", notes: "Bring the card.", memberIds: ["theo"], zone: NY });
    // The service gave no time zone with it: then its calendar's counts.
    expect(typedFrom(dentist(timed(at("2027-01-05", 960), at("2027-01-05", 1020), undefined)), PARIS)).toMatchObject({ starts: "2027-01-05T16:00", zone: NY });
    expect(typedFrom(dentist(timed(at("2027-01-05", 960, PARIS), at("2027-01-05", 1020, PARIS), PARIS)), NY)).toMatchObject({ starts: "2027-01-05T16:00", zone: PARIS });
    expect(typedFrom(dentist({ title: undefined, place: undefined, notes: undefined }), NY)).toMatchObject({ title: "", place: "", notes: "" });
  });

  it("starts with the days of one that lasts all day, and with a morning when it no longer does", () => {
    const typed = typedFrom(camp(), PARIS);
    expect(typed).toMatchObject({ allDay: true, firstDay: "2027-01-08", lastDay: "2027-01-10", zone: PARIS });
    expect(withAllDay(typed, false)).toMatchObject({ starts: "2027-01-08T09:00", ends: "2027-01-10T10:00" });
  });
});

describe("what the app is asked for", () => {
  it("is nothing when nothing is different, also after all day and back", () => {
    for (const e of [dentist(), camp(), dentist({ title: undefined, notes: undefined })]) {
      const typed = typedFrom(e, NY);
      expect(fieldsOf(e, typed)).toEqual({});
      const again = { ...typed, ...withAllDay({ ...typed, ...withAllDay(typed, !typed.allDay) }, typed.allDay) };
      expect([fieldsOf(e, again), isSameChange(typed, again)]).toEqual([{}, true]);
    }
  });

  it("is only what was typed", () => {
    const typed = typedFrom(dentist(), NY);
    expect(fieldsOf(dentist(), { ...typed, place: "Mill Park" })).toEqual({ place: "Mill Park" });
    expect(fieldsOf(dentist(), { ...typed, notes: "" })).toEqual({ notes: null });
    expect(fieldsOf(dentist(), { ...typed, ends: "2027-01-05T18:15" })).toEqual({ end: { day: day("2027-01-05"), minutes: 1095, timeZone: NY } });
    expect(fieldsOf(dentist(), { ...typed, ...withStarts(typed, "2027-03-15T16:00") })).toEqual({
      start: { day: day("2027-03-15"), minutes: 960, timeZone: NY },
      end: { day: day("2027-03-15"), minutes: 1020, timeZone: NY },
    });
    expect(fieldsOf(camp(), { ...typedFrom(camp(), NY), lastDay: "2027-01-11" })).toEqual({ end: { day: day("2027-01-11") } });
  });

  it("has no times when nobody touched them, so that the second 1:30 stays the second", () => {
    // From the first 1:45 to the second 1:15, of the hour that comes twice.
    const [first, second] = [at("2027-11-07", 105), at("2027-11-07", 75) + 3_600_000];
    const night = dentist(timed(first, second));
    const typed = typedFrom(night, NY);
    expect(changeOf(typed, { ...typed, title: "Night shift" }, ["theo"])).not.toHaveProperty("when");
    expect(fieldsOf(night, { ...typed, title: "Night shift" })).toEqual({ title: "Night shift" });
  });

  it("is for whoever is in the Family still, once somebody touched that", () => {
    const e = dentist({ edit: { memberIds: ["theo", "gone"], timeZone: NY } });
    const typed = typedFrom(e, NY);
    expect(fieldsOf(e, { ...typed, title: "Hygienist" })).toEqual({ title: "Hygienist" });
    expect(fieldsOf(e, { ...typed, memberIds: [...typed.memberIds, "dana"] })).toEqual({ isFor: ["theo", "dana"] });
    expect(isSameChange(typed, { ...typed, memberIds: ["gone", "theo"] })).toBe(true);
  });
});

describe("one that starts by the clocks of one place and ends by those of another", () => {
  const flight = dentist(timed(at("2027-01-06", 540, PARIS), at("2027-01-06", 660), PARIS, NY));

  it("does not offer its times", () => {
    expect([clocksOf(flight), clocksOf(dentist()), clocksOf(camp())]).toEqual(["two", "one", "one"]);
    expect(fieldsOf(flight, { ...typedFrom(flight, NY), title: "Flight home" })).toEqual({ title: "Flight home" });
  });
});

describe("an Event that somebody changed meanwhile", () => {
  const start = typedFrom(dentist(), NY);
  const now = dentist({ title: "Hygienist", place: "Mill Park", ...timed(at("2027-01-07", 960), at("2027-01-07", 1020)), edit: { memberIds: [], timeZone: NY } });

  it("gets what I typed, and keeps the rest of what is there now", () => {
    expect(withMine(now, start, { ...start, place: "3 Example Lane", memberIds: ["theo", "dana"] }, NY)).toEqual({ ...typedFrom(now, NY), place: "3 Example Lane", memberIds: ["theo", "dana"] });
    // The times are one thing: the start of one and the end of the other are nobody's.
    const mine = withMine(now, start, { ...start, ends: "2027-01-05T18:00" }, NY);
    expect(mine).toMatchObject({ title: "Hygienist", allDay: false, starts: "2027-01-05T16:00", ends: "2027-01-05T18:00" });
    expect(withMine(now, start, { ...start, notes: "" }, NY).notes).toBe("");
    expect(withMine(now, start, { ...start, changeId: "c1" } as TypedChange, NY)).toEqual(typedFrom(now, NY));
  });

  it("keeps my times by the clocks that I typed them by", () => {
    const abroad = { ...now, ...timed(at("2027-01-07", 960, PARIS), at("2027-01-07", 1020, PARIS), PARIS) };
    expect(withMine(abroad, start, { ...start, ends: "2027-01-05T18:00" }, NY)).toMatchObject({ ends: "2027-01-05T18:00", zone: NY });
    expect(withMine(abroad, start, { ...start, title: "Mine" }, NY)).toMatchObject({ title: "Mine", starts: "2027-01-07T16:00", zone: PARIS });
    // The form does not offer the times of this one, so it has to have its own.
    const flight = { ...now, ...timed(at("2027-01-07", 540, PARIS), at("2027-01-07", 660), PARIS, NY) };
    expect(withMine(flight, start, { ...start, ends: "2027-01-05T18:00" }, NY)).toEqual(typedFrom(flight, NY));
  });
});

it("is in the week of the day that it starts on here", () => {
  const typed = typedFrom(dentist(), NY);
  expect(dayShown(typed, NY)).toBe(day("2027-01-05"));
  // 8 PM in New York is the next day in Paris.
  expect(dayShown({ ...typed, starts: "2027-01-10T20:00" }, PARIS)).toBe(day("2027-01-11"));
  expect(dayShown(typedFrom(camp(), NY), PARIS)).toBe(day("2027-01-08"));
  expect(dayShown({ ...typed, starts: "" }, NY)).toBeUndefined();
  // The first of the two is 11:30 PM of the day before in Denver, and the second is not.
  expect(dayShown({ ...typed, starts: "2027-11-07T01:30" }, "America/Denver")).toBe(day("2027-11-06"));
});
