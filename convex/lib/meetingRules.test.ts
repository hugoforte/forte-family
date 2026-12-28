import { describe, expect, it } from "vitest";
import { ACCESS_LEVELS, type AccessLevel } from "./accessRules";
import {
  daysAhead,
  DEEDS,
  isAsSent,
  isOfAgent,
  LEFT_OUT_WEEKS,
  MAX_AGENDA_TEXT,
  mayClear,
  mayDo,
  maySee,
  movedBy,
  newKey,
  nextMeeting,
  parseAgendaItem,
  parseMeetingTime,
  parseMove,
  takesPlaceOfAgent,
  versionAfter,
  type AgendaItem,
  type Viewer,
} from "./meetingRules";
import { dayOf } from "./repeat";

const viewer = (memberId: string, role: Viewer["role"], level: AccessLevel = "act"): Viewer => ({ memberId, role, level });
const pat = viewer("pat", "parent");
const sam = viewer("sam", "child");
const robin = viewer("robin", "child");

const FOR_ALL: AgendaItem = { shownTo: "everyone", status: "open", addedBy: "sam" };
const FOR_PARENTS: AgendaItem = { shownTo: "parents", status: "open", addedBy: "sam" };
const APART: AgendaItem = { shownTo: "parents", status: "apart", addedBy: "sam" };
const TALKED: AgendaItem = { shownTo: "everyone", status: "talked", addedBy: "sam" };

describe("an Agenda Item", () => {
  it("is one line, however it was typed", () => {
    expect(parseAgendaItem({ text: "  Bed   at\n nine ", shownTo: "everyone" })).toEqual({ text: "Bed at nine", shownTo: "everyone" });
  });

  it("is refused when it is empty or too long, without a word of it", () => {
    for (const text of [undefined, "", " \n ", 7]) expect(() => parseAgendaItem({ text, shownTo: "everyone" })).toThrow("Write what you want to talk about");
    expect(parseAgendaItem({ text: "a".repeat(MAX_AGENDA_TEXT), shownTo: "parents" }).text).toHaveLength(MAX_AGENDA_TEXT);
    expect(() => parseAgendaItem({ text: "a".repeat(MAX_AGENDA_TEXT + 1), shownTo: "parents" })).toThrow("That is too long: at most 500 characters");
  });

  // An app that is older or newer than the backend, or a wrong call.
  it("is never put before everyone by a guess", () => {
    for (const shownTo of [undefined, null, "", "all", "Everyone", "parent", ["everyone"]]) expect(() => parseAgendaItem({ text: "Bed", shownTo })).toThrow("Say who sees it");
  });
});

describe("who sees an Agenda Item", () => {
  it("is everyone, or the Parents and whoever brought it", () => {
    for (const item of [FOR_ALL, TALKED]) for (const who of [pat, sam, robin]) expect(maySee(who, item)).toBe(true);
    for (const item of [FOR_PARENTS, APART]) expect([pat, sam, robin].map((who) => maySee(who, item))).toEqual([true, true, false]);
  });

  it("is never a Child by accident: a value that nobody knows, or a Member who is gone", () => {
    expect(maySee(robin, { shownTo: "somebody", status: "open", addedBy: "sam" })).toBe(false);
    expect(maySee(robin, { shownTo: "parents", status: "open" })).toBe(false);
  });

  it("is nobody without Access, and at every other level the same", () => {
    for (const level of ACCESS_LEVELS) {
      expect(maySee({ ...sam, level }, FOR_ALL)).toBe(level !== "off");
      expect(maySee({ ...robin, level }, FOR_PARENTS)).toBe(false);
    }
  });
});

describe("what somebody does with an Agenda Item", () => {
  const TABLE: [string, AgendaItem, { owner: string[]; parent: string[]; parentsOwn: string[] }][] = [
    ["open, for everyone", FOR_ALL, { owner: ["change", "takeOff", "talked"], parent: ["talked", "takeOut"], parentsOwn: ["change", "takeOff", "talked"] }],
    ["open, for the Parents first", FOR_PARENTS, { owner: ["change", "takeOff"], parent: ["settle"], parentsOwn: ["change", "takeOff"] }],
    ["taken out by a Parent", APART, { owner: ["takeOff"], parent: ["letBack", "settle"], parentsOwn: ["takeOff", "letBack"] }],
    ["talked about", TALKED, { owner: ["takeOff", "notYet"], parent: ["notYet", "takeOut"], parentsOwn: ["takeOff", "notYet"] }],
  ];
  for (const [name, item, may] of TABLE) {
    it(`is this, ${name}`, () => {
      expect(mayDo(sam, item)).toEqual(may.owner);
      expect(mayDo(pat, item)).toEqual(may.parent);
      expect(mayDo(pat, { ...item, addedBy: "pat" })).toEqual(may.parentsOwn);
      expect(mayDo(robin, item)).toEqual([]);
      // Nobody's: a Child has no part in it, and a Parent has theirs.
      expect(mayDo(sam, { ...item, addedBy: undefined })).toEqual([]);
      expect(mayDo(pat, { ...item, addedBy: undefined })).toEqual(may.parent);
    });
  }

  it("is only to ask for a change of their own at Suggest, and nothing below", () => {
    for (const [, item, { owner }] of TABLE) {
      expect(mayDo({ ...sam, level: "suggest" }, item)).toEqual(owner.filter((deed) => deed === "change" || deed === "takeOff"));
      for (const level of ["see", "off"] as const) expect(mayDo({ ...sam, level }, item)).toEqual([]);
    }
  });

  it("never lets a Parent delete what a Child brought for everyone", () => {
    expect(mayDo(pat, FOR_ALL)).not.toContain("takeOff");
    expect(mayDo(pat, FOR_ALL)).not.toContain("settle");
  });
});

describe("what an Agent put on the agenda", () => {
  it("is known by its key, which says nothing else and which no Member's has by chance", () => {
    for (let i = 0; i < 200; i++) expect([newKey(), newKey(true)].map((key) => isOfAgent({ key }))).toEqual([false, true]);
    expect(newKey(true)).toMatch(/^[0-9a-z]{1,10}-agent$/);
    // As the database and the app have made them until now.
    for (const key of ["k3j9x0q2ab", "made-up-item-1", "agent", ""]) expect(isOfAgent({ key })).toBe(false);
  });

  it("is taken off with all others by a Parent and by its Member, as long as it is open to everyone", () => {
    const clears = (who: Viewer, item: AgendaItem) => mayClear({ key: "a-agent", version: 1 }, mayDo(who, item));
    expect([pat, sam, robin].map((who) => clears(who, FOR_ALL))).toEqual([true, true, false]);
    for (const item of [FOR_PARENTS, APART, TALKED]) for (const who of [pat, sam, robin]) expect(clears(who, item)).toBe(false);
    for (const level of ["suggest", "see", "off"] as const) expect(clears({ ...sam, level }, FOR_ALL)).toBe(false);
    // What a person wrote is never among them, also over the words of an Agent.
    const over = versionAfter({ key: "a-agent", version: 1 }, true);
    for (const who of [pat, sam]) for (const item of [{ key: "a", version: 1 }, { key: "a-agent", version: over }, { key: "a-agent" }]) expect(mayClear(item, mayDo(who, FOR_ALL))).toBe(false);
  });

  it("is as the Agent sent it until its Member writes over it, whatever else is done with it before and after", () => {
    let item = { key: "a-agent", version: 1 };
    const next = (areOtherWords?: boolean) => {
      const version = versionAfter(item, areOtherWords);
      expect(version).toBeGreaterThan(item.version);
      item = { ...item, version };
      return [isAsSent(item), takesPlaceOfAgent({ ...item, shownTo: "everyone" }), takesPlaceOfAgent({ ...item, shownTo: "parents" })];
    };
    for (let i = 0; i < 50; i++) expect(next()).toEqual([true, true, false]);
    for (const areOtherWords of [true, false, true]) expect(next(areOtherWords)).toEqual([false, false, false]);
    // What a person wrote goes up by one, as ever.
    expect([versionAfter({ key: "a", version: 4 }), versionAfter({ key: "a", version: 4 }, true), isAsSent({ key: "a", version: 1 })]).toEqual([5, 5, false]);
  });
});

describe("a move", () => {
  it("makes of an Item what it says", () => {
    expect(movedBy(FOR_ALL, "talked")).toEqual(TALKED);
    expect(movedBy(TALKED, "notYet")).toEqual(FOR_ALL);
    expect(movedBy(FOR_ALL, "takeOut")).toEqual(APART);
    expect(movedBy(TALKED, "takeOut")).toEqual(APART);
    expect(movedBy(APART, "letBack")).toEqual(FOR_ALL);
    expect(movedBy(FOR_PARENTS, "settle")).toBeNull();
  });

  it("is one of these, and changes and deletes nothing by another way", () => {
    for (const deed of DEEDS) {
      const run = () => parseMove({ key: "k", version: 1, deed });
      if (deed === "change" || deed === "takeOff") expect(run).toThrow("No such thing to do");
      else expect(run()).toEqual({ key: "k", version: 1, deed });
    }
    for (const deed of [undefined, "toString", ["talked"]]) expect(() => parseMove({ key: "k", version: 1, deed })).toThrow("No such thing to do");
  });
});

describe("the next Family Meeting", () => {
  // Chicago goes to summer time on Sunday 14 March 2027 and back on Sunday 7 November.
  const SUNDAY = { weekday: 0, minutes: 17 * 60, timeZone: "America/Chicago", leftOut: [] as number[] };
  const at = (iso: string) => Date.parse(iso);
  const iso = (days: Parameters<typeof nextMeeting>[0], now: string) => {
    const { next } = nextMeeting(days, at(now));
    return next && new Date(next.at).toISOString();
  };

  it("is on its day of the week, at its time on the Family's clock", () => {
    // Wednesday.
    expect(iso(SUNDAY, "2027-01-06T18:00:00Z")).toBe("2027-01-10T23:00:00.000Z");
  });

  it("stays 17:00 in the week when the clocks change, both ways", () => {
    expect(iso(SUNDAY, "2027-03-13T18:00:00Z")).toBe("2027-03-14T22:00:00.000Z");
    expect(iso(SUNDAY, "2027-11-06T18:00:00Z")).toBe("2027-11-07T23:00:00.000Z");
  });

  it("has an hour in the night when the clocks change too: there is no 02:30, and 01:30 comes twice", () => {
    const missing = nextMeeting({ ...SUNDAY, minutes: 150 }, at("2027-03-13T18:00:00Z")).next!;
    expect(dayOf(missing.at, SUNDAY.timeZone)).toBe(missing.day);
    expect(["2027-03-14T07:30:00.000Z", "2027-03-14T08:00:00.000Z", "2027-03-14T08:30:00.000Z"]).toContain(new Date(missing.at).toISOString());
    const twice = nextMeeting({ ...SUNDAY, minutes: 90 }, at("2027-11-06T18:00:00Z")).next!;
    expect(["2027-11-07T06:30:00.000Z", "2027-11-07T07:30:00.000Z"]).toContain(new Date(twice.at).toISOString());
  });

  it("is today's all day long, and from midnight on the Family's clock the next one", () => {
    expect(iso(SUNDAY, "2027-01-10T14:00:00Z")).toBe("2027-01-10T23:00:00.000Z");
    // 23:59 in Chicago, and Monday in London.
    expect(iso(SUNDAY, "2027-01-11T05:59:00Z")).toBe("2027-01-10T23:00:00.000Z");
    expect(iso(SUNDAY, "2027-01-11T06:00:00Z")).toBe("2027-01-17T23:00:00.000Z");
  });

  it("is the same day for whoever is far away", () => {
    // Sunday morning in Tokyo is Saturday in Chicago.
    expect(iso(SUNDAY, "2027-01-09T23:00:00Z")).toBe("2027-01-10T23:00:00.000Z");
  });

  it("skips a week that is left out, and says which", () => {
    const now = "2027-01-06T18:00:00Z";
    const ahead = daysAhead(SUNDAY, at(now));
    expect(ahead).toHaveLength(LEFT_OUT_WEEKS);
    const first = { ...SUNDAY, leftOut: [ahead[0]] };
    expect(iso(first, now)).toBe("2027-01-17T23:00:00.000Z");
    expect(nextMeeting(first, at(now)).leftOut).toEqual([ahead[0]]);
    // A later one leaves the next as it is, and one that is over is not told any more.
    expect(iso({ ...SUNDAY, leftOut: [ahead[1]] }, now)).toBe("2027-01-10T23:00:00.000Z");
    expect(nextMeeting(first, at("2027-01-12T18:00:00Z"))).toMatchObject({ next: { day: ahead[1] }, leftOut: [] });
  });

  it("is none when every week ahead is left out", () => {
    const now = at("2027-01-06T18:00:00Z");
    expect(nextMeeting({ ...SUNDAY, leftOut: daysAhead(SUNDAY, now) }, now).next).toBeUndefined();
  });

  it("has a day, a time and a time zone that are some", () => {
    const { leftOut: _, ...time } = SUNDAY;
    expect(parseMeetingTime({ ...time, more: "x" })).toEqual(time);
    for (const weekday of [-1, 7, 1.5, "0", undefined]) expect(() => parseMeetingTime({ ...time, weekday })).toThrow("Pick a day");
    for (const minutes of [-1, 1440, 0.5, undefined]) expect(() => parseMeetingTime({ ...time, minutes })).toThrow("Pick a time");
    for (const timeZone of ["", "Mars/Base", undefined, 7]) expect(() => parseMeetingTime({ ...time, timeZone })).toThrow("time zone");
  });
});
