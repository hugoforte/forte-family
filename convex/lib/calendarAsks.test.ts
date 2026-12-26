// What a person may ask for, and the times that it means. All of it is made up.
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { daysAsked, fieldsBefore, fieldsOf, knownFrom, MAX_FOR, momentOf, parseAsked, parseChange, withFields, type EventBefore } from "./calendarAsks";
import { MAX_EVENT_NOTES, MAX_EVENT_PLACE, MAX_EVENT_TITLE } from "./calendarEvents";

const NY = "America/New_York";
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / (24 * 60 * 60_000);
const at = (date: string, clock: string) => ({ day: day(date), minutes: Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) });

const timed = (start: [string, string], end: [string, string], timeZone = NY) => ({ start: at(...start), end: at(...end), timeZone });
const ASKED = { title: "Dentist", when: timed(["2027-02-02", "16:00"], ["2027-02-02", "17:00"]), memberIds: ["sam"] };

function refusal(raw: unknown): string {
  try {
    parseAsked(raw);
  } catch (err) {
    expect(err).toBeInstanceOf(ConvexError);
    return (err as ConvexError<string>).data;
  }
  return "no refusal";
}

describe("what is asked for", () => {
  it("is kept as it was typed, but for the space around it, control characters and halves of characters", () => {
    expect(parseAsked({ ...ASKED, title: "  Den\u0000tist\n\ud800 ", place: " 12 Example Street ", notes: " Bring <b>both</b> cards.\r\n\r\nAsk Kim \u{1f600} ", more: "not kept" })).toEqual({
      ...ASKED,
      title: "Den tist",
      place: "12 Example Street",
      notes: "Bring <b>both</b> cards.\n\nAsk Kim \u{1f600}",
    });
    expect(parseAsked({ ...ASKED, place: "  ", notes: undefined })).toEqual({ ...ASKED, place: undefined, notes: undefined });
    expect(parseAsked({ ...ASKED, memberIds: ["sam", "pat", "sam"] }).memberIds).toEqual(["sam", "pat"]);
  });

  it("needs a title", () => {
    for (const title of ["", "  \n ", undefined, 5, null, {}]) expect(refusal({ ...ASKED, title })).toBe("Give the Event a title");
  });

  // Cut in silence, a note would lose its end.
  it("is refused when it is too long, and never cut", () => {
    for (const [field, max, words] of [
      ["title", MAX_EVENT_TITLE, "A title is at most 300 characters"],
      ["place", MAX_EVENT_PLACE, "A place is at most 300 characters"],
      ["notes", MAX_EVENT_NOTES, "A note is at most 4,000 characters"],
    ] as const) {
      expect(refusal({ ...ASKED, [field]: "x".repeat(max + 1) })).toBe(words);
      expect(refusal({ ...ASKED, [field]: "x".repeat(max) })).toBe("no refusal");
    }
  });

  it("is for the Family or for some by name", () => {
    expect(parseAsked({ ...ASKED, memberIds: [] }).memberIds).toEqual([]);
    for (const memberIds of [undefined, "sam", [5], Array.from({ length: MAX_FOR + 1 }, (_, i) => `m${i}`)]) {
      expect(refusal({ ...ASKED, memberIds })).toBe("An Event is for the whole Family, or for up to 20 of you by name");
    }
  });

  it("has both of its times, on days that there are", () => {
    const start = at("2027-02-02", "16:00");
    for (const when of [
      undefined,
      {},
      { start, timeZone: NY },
      { firstDay: day("2027-02-02") },
      { firstDay: 1.5, lastDay: 2 },
      { firstDay: -1, lastDay: 2 },
      { ...ASKED.when, start: { day: start.day, minutes: 24 * 60 } },
      { ...ASKED.when, start: { day: start.day, minutes: -1 } },
      { ...ASKED.when, start: { day: start.day, minutes: 0.5 } },
      { ...ASKED.when, start: { day: "2027-02-02", minutes: 0 } },
      { ...ASKED.when, end: { day: Number.NaN, minutes: 0 } },
    ]) {
      expect([when, refusal({ ...ASKED, when })]).toEqual([when, "Say when the Event starts and ends"]);
    }
    for (const timeZone of [undefined, "", "Not/AZone", "x".repeat(5000)]) expect(refusal({ ...ASKED, when: { ...ASKED.when, timeZone } })).toBe("That is not a time zone");
  });

  it("ends after it starts", () => {
    expect(refusal({ ...ASKED, when: timed(["2027-02-02", "16:00"], ["2027-02-02", "16:00"]) })).toBe("An Event has to end after it starts");
    expect(refusal({ ...ASKED, when: timed(["2027-02-02", "16:00"], ["2027-02-01", "17:00"]) })).toBe("An Event has to end after it starts");
    expect(refusal({ ...ASKED, when: { firstDay: day("2027-02-02"), lastDay: day("2027-02-01") } })).toBe("The last day comes before the first");
    expect(parseAsked({ ...ASKED, when: { firstDay: day("2027-02-02"), lastDay: day("2027-02-02") } }).when).toEqual({ firstDay: day("2027-02-02"), lastDay: day("2027-02-02") });
  });

  it("repeats nothing that was typed when it is refused", () => {
    for (const raw of [{ ...ASKED, title: `Secret ${"x".repeat(400)}` }, { ...ASKED, when: { ...ASKED.when, timeZone: "Secret/Zone" } }, { ...ASKED, memberIds: "Secret" }, "Secret", null]) {
      expect(refusal(raw)).not.toContain("Secret");
    }
  });
});

// 2027-03-14 and 2027-11-07 in New York.
describe("where the clocks change", () => {
  it("a time that they skip is refused, for either end", () => {
    const words = "The clocks go forward over that time, so that day does not have it. Pick another time.";
    expect(refusal({ ...ASKED, when: timed(["2027-03-14", "02:30"], ["2027-03-14", "04:00"]) })).toBe(words);
    expect(refusal({ ...ASKED, when: timed(["2027-03-14", "01:00"], ["2027-03-14", "02:00"]) })).toBe(words);
    // It is there on the same day elsewhere.
    expect(refusal({ ...ASKED, when: timed(["2027-03-14", "02:30"], ["2027-03-14", "04:00"], "Europe/Paris") })).toBe("no refusal");
  });

  it("a time that comes twice is the first of the two", () => {
    expect(momentOf(at("2027-11-07", "01:30"), NY)).toBe(Date.UTC(2027, 10, 7, 5, 30));
    // Two hours by the clock, and three that pass.
    const { start, end } = timed(["2027-11-07", "00:30"], ["2027-11-07", "02:30"]);
    expect(momentOf(end, NY) - momentOf(start, NY)).toBe(3 * 60 * 60_000);
  });
});

describe("a change to an Event that is there", () => {
  const was: EventBefore = {
    allDay: false,
    firstDay: day("2027-02-02"),
    lastDay: day("2027-02-02"),
    startAt: Date.UTC(2027, 1, 2, 21),
    endAt: Date.UTC(2027, 1, 2, 22),
    startZone: NY,
    endZone: NY,
    title: "Dentist",
    place: "12 Example Street",
    memberIds: ["sam", "pat"],
  };
  const same = { title: was.title, place: was.place, memberIds: ["pat", "sam"], when: ASKED.when };
  const known = knownFrom("dentist", "1", was);

  it("is the fields that are other than before, and none that only look it", () => {
    expect(parseChange(same, was, NY)).toEqual({ fields: {}, days: undefined });
    expect(parseChange({ ...same, title: " Dentist ", notes: "  ", when: undefined }, was, NY).fields).toEqual({});
    expect(parseChange({ ...same, title: "Hygienist", place: "", notes: "Both cards", memberIds: [] }, was, NY)).toEqual({ fields: { title: "Hygienist", place: null, notes: "Both cards", isFor: [] }, days: undefined });
    const { fields, days } = parseChange({ ...same, when: timed(["2027-02-02", "16:00"], ["2027-02-02", "17:30"]) }, was, NY);
    expect([fields, days]).toEqual([{ end: { ...at("2027-02-02", "17:30"), timeZone: NY } }, { firstDay: day("2027-02-02"), lastDay: day("2027-02-02") }]);
  });

  // The same moment, and other clocks from the next change of them on.
  it("is one too when it goes to another time zone at the same moment", () => {
    expect(parseChange({ ...same, when: timed(["2027-02-02", "15:00"], ["2027-02-02", "16:00"], "America/Chicago") }, was, NY).fields).toEqual({
      start: { ...at("2027-02-02", "15:00"), timeZone: "America/Chicago" },
      end: { ...at("2027-02-02", "16:00"), timeZone: "America/Chicago" },
    });
  });

  it("measures an Event without a time zone by the clocks of its calendar", () => {
    const { startZone: _, endZone: __, ...bare } = was;
    expect(parseChange(same, bare, NY).fields).toEqual({});
    expect(Object.keys(parseChange(same, bare, "America/Chicago").fields)).toEqual(["start", "end"]);
  });

  it("may leave an Event without a title that had none, and take away none that is there", () => {
    const { title: _, ...untitled } = was;
    expect(parseChange({ ...same, title: "" }, untitled, NY).fields).toEqual({});
    expect(() => parseChange({ ...same, title: " " }, was, NY)).toThrow("Give the Event a title");
  });

  it("gives the Event as it is then, and back again as it was", () => {
    const changes = [
      { ...same, title: "Hygienist", place: "", notes: "Both cards", memberIds: [] },
      { ...same, when: timed(["2027-03-14", "09:00"], ["2027-03-14", "10:00"], "America/Chicago") },
      { ...same, when: { firstDay: day("2027-02-03"), lastDay: day("2027-02-04") } },
    ];
    for (const change of changes) {
      const { fields } = parseChange(change, was, NY);
      const now = withFields(known, fields);
      expect(now).not.toEqual(known);
      expect(withFields(now, fieldsBefore(known, fields))).toEqual(known);
      expect(Object.keys(fieldsBefore(known, fields))).toEqual(Object.keys(fields));
    }
    expect(withFields(known, parseChange(changes[2], was, NY).fields).when).toEqual({ firstDay: day("2027-02-03"), lastDay: day("2027-02-04") });
    expect(withFields(known, parseChange(changes[1], was, NY).fields).when).toMatchObject({ startAt: Date.UTC(2027, 2, 14, 14), endAt: Date.UTC(2027, 2, 14, 15) });
  });

  // The rest of it is not here, and would be lost.
  it("never puts back a text that was cut", () => {
    expect(Object.keys(fieldsOf(knownFrom("dentist", "1", { ...was, isCut: true })))).toEqual(["start", "end", "isFor"]);
  });
});

describe("the days that it takes", () => {
  it("are those of the calendar's time zone, and none that it only ends at the start of", () => {
    const evening = timed(["2027-02-02", "22:00"], ["2027-02-03", "00:00"]);
    expect(daysAsked(evening, NY)).toEqual({ firstDay: day("2027-02-02"), lastDay: day("2027-02-02") });
    expect(daysAsked(evening, "Europe/Paris")).toEqual({ firstDay: day("2027-02-03"), lastDay: day("2027-02-03") });
  });

  it("are the same everywhere for one that lasts all day", () => {
    const days = { firstDay: day("2027-02-02"), lastDay: day("2027-02-04") };
    for (const zone of [NY, "Asia/Tokyo", "Pacific/Pago_Pago"]) expect(daysAsked(days, zone)).toEqual(days);
  });
});
