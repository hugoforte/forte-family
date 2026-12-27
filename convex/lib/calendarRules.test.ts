// The rules of the Calendar as tables: every kind of caller, at every Access,
// for every way a calendar can be shown. All Members are made up.
import { describe, expect, it } from "vitest";
import { ACCESS_LEVELS, CALLER_KINDS, decide, type AccessLevel } from "./accessRules";
import { askAs, daysOfWeek, groupSameEvents, isDay, isLongEvent, isPlainEvent, isWaiting, LONG_EVENT_DAYS, MAX_TIMES_ALONE, mayAddEvent, mayChangeEvent, maySeeCalendar, NEW_CALENDAR_SHOWN_TO, type EventAsk, type ShownTo, type Viewer } from "./calendarRules";
import { atMinutes, dayOf } from "./repeat";

const PEOPLE = { dana: "parent", sam: "parent", juniper: "child", theo: "child" } as const;
type Person = keyof typeof PEOPLE;
const everyone = Object.keys(PEOPLE) as Person[];
const viewer = (memberId: Person, over: Partial<Viewer> = {}): Viewer => ({ kind: "member", memberId, role: PEOPLE[memberId], level: "act", ...over });

// Who sees a calendar, for each way to show it.
const SEEN_BY: [string, ShownTo, Person[]][] = [
  ["everyone", "everyone", everyone],
  ["the Parents", "parents", ["dana", "sam"]],
  ["one Parent", ["dana"], ["dana"]],
  ["one Child, and no Parent", ["juniper"], ["juniper"]],
  ["a Parent and a Child", ["sam", "theo"], ["sam", "theo"]],
  ["nobody", [], []],
  ["someone who left", ["wren"], []],
  ["a word that this code does not know", "neighbors", []],
  // Text is no list of ids: no id is found within it.
  ["a word with an id in it", "dana and juniper", []],
  ["no word", "", []],
];

describe("who sees a calendar", () => {
  for (const [name, shownTo, seenBy] of SEEN_BY) {
    it(`that is shown to ${name}`, () => {
      expect(everyone.filter((person) => maySeeCalendar(viewer(person), shownTo))).toEqual(seenBy);
    });

    it(`that is shown to ${name}: at each Access but Off, and never an Agent or someone who is no Member`, () => {
      for (const person of everyone) {
        for (const level of ACCESS_LEVELS) {
          for (const kind of CALLER_KINDS) {
            const expected = kind === "member" && level !== "off" && seenBy.includes(person);
            expect([person, level, kind, maySeeCalendar(viewer(person, { level, kind }), shownTo)]).toEqual([person, level, kind, expected]);
          }
        }
      }
      expect(maySeeCalendar({ kind: "familyAgent", level: "act" }, shownTo)).toBe(false);
      expect(maySeeCalendar({ kind: "member", level: "act" }, shownTo)).toBe(false);
    });
  }

  it("when it is new: the Parents alone", () => {
    expect(everyone.filter((person) => maySeeCalendar(viewer(person), NEW_CALENDAR_SHOWN_TO))).toEqual(["dana", "sam"]);
  });
});

describe("which Event can be changed", () => {
  const plain = { isBusy: false, isInvitation: false, hasGuests: false, isMadeByService: false, isLocked: false };

  it("is a plain one: any one trait leaves it to the service", () => {
    expect(isPlainEvent(plain)).toBe(true);
    for (const trait of Object.keys(plain)) expect([trait, isPlainEvent({ ...plain, [trait]: true })]).toEqual([trait, false]);
  });

  it("is one on a calendar that the caller sees, that the service lets the app write and a Parent does too", () => {
    const calendar = { shownTo: "everyone", right: "write", mayWrite: true };
    expect(mayChangeEvent(viewer("dana"), calendar, { changeable: true })).toBe(true);
    expect(mayChangeEvent(viewer("dana"), calendar, { changeable: false })).toBe(false);
    expect(mayChangeEvent(viewer("dana"), { ...calendar, mayWrite: false }, { changeable: true })).toBe(false);
    for (const right of ["busy", "read", "owner", ""]) expect(mayChangeEvent(viewer("dana"), { ...calendar, right }, { changeable: true })).toBe(false);
    expect(mayChangeEvent(viewer("juniper"), { ...calendar, shownTo: "parents" }, { changeable: true })).toBe(false);
    expect(mayChangeEvent(viewer("dana", { kind: "agent" }), calendar, { changeable: true })).toBe(false);
  });
});

describe("who adds an Event", () => {
  for (const [name, shownTo, seenBy] of SEEN_BY) {
    it(`to a calendar that is shown to ${name}, or asks to: whoever sees it and may do more than see`, () => {
      const calendar = { shownTo, right: "write", mayWrite: true };
      for (const level of ACCESS_LEVELS) {
        const expected = level === "act" || level === "suggest" ? seenBy : [];
        expect([level, everyone.filter((person) => mayAddEvent(viewer(person, { level }), calendar))]).toEqual([level, expected]);
        expect([level, everyone.filter((person) => mayChangeEvent(viewer(person, { level }), calendar, { changeable: true }))]).toEqual([level, expected]);
      }
      for (const kind of ["agent", "familyAgent"] as const) expect(everyone.filter((person) => mayAddEvent(viewer(person, { kind }), calendar))).toEqual([]);
    });
  }

  it("needs the yes of a Parent, and the service's", () => {
    const calendar = { shownTo: "everyone", right: "write", mayWrite: true };
    expect(mayAddEvent(viewer("dana"), { ...calendar, mayWrite: false })).toBe(false);
    for (const right of ["busy", "read", "owner", ""]) expect([right, mayAddEvent(viewer("dana"), { ...calendar, right })]).toEqual([right, false]);
  });
});

describe("what may be done with an Event", () => {
  // What Juniper, a Child at Act, does herself, and what waits for a Parent.
  const ASKS: [string, EventAsk, "allow" | "propose"][] = [
    ["adds one for herself", { ask: "add", isFor: ["juniper"] }, "allow"],
    ["adds one for herself and Theo", { ask: "add", isFor: ["juniper", "theo"] }, "propose"],
    ["adds one for Theo", { ask: "add", isFor: ["theo"] }, "propose"],
    ["adds one for the whole Family", { ask: "add", isFor: [] }, "propose"],
    ["changes one she added for herself", { ask: "change", isFor: ["juniper"], wasFor: ["juniper"], addedById: "juniper" }, "allow"],
    ["changes one a Parent added for her", { ask: "change", isFor: ["juniper"], wasFor: ["juniper"], addedById: "dana" }, "propose"],
    ["changes one that nobody knows who added", { ask: "change", isFor: ["juniper"], wasFor: ["juniper"] }, "propose"],
    ["makes her own one Theo's too", { ask: "change", isFor: ["juniper", "theo"], wasFor: ["juniper"], addedById: "juniper" }, "propose"],
    ["makes Theo's one her own", { ask: "change", isFor: ["juniper"], wasFor: ["theo"], addedById: "juniper" }, "propose"],
    ["changes the Family's", { ask: "change", isFor: [], wasFor: [], addedById: "juniper" }, "propose"],
    ["deletes one she added for herself", { ask: "delete", wasFor: ["juniper"], addedById: "juniper" }, "allow"],
    ["deletes one a Parent added for her", { ask: "delete", wasFor: ["juniper"], addedById: "dana" }, "propose"],
    ["deletes one she added for everyone", { ask: "delete", wasFor: [], addedById: "juniper" }, "propose"],
    ["adds one for herself that repeats", { ask: "add", isFor: ["juniper"], times: MAX_TIMES_ALONE }, "allow"],
    ["adds one for herself that repeats too often", { ask: "add", isFor: ["juniper"], times: MAX_TIMES_ALONE + 1 }, "propose"],
    ["adds one for everyone that repeats", { ask: "add", isFor: [], times: 2 }, "propose"],
  ];

  const answer = (asking: Viewer, e: EventAsk, level: AccessLevel = "act") => decide(asking.kind, level, askAs(asking, e), { area: "calendar", child: asking.role === "child" });

  for (const [name, ask, expected] of ASKS) {
    it(`when a Child ${name}: ${expected === "allow" ? "at once" : "with a Parent's yes"}`, () => {
      expect(answer(viewer("juniper"), ask)).toBe(expected);
      // A Parent does each at once.
      expect(answer(viewer("dana"), ask)).toBe("allow");
      expect(answer(viewer("juniper"), ask, "suggest")).toBe("propose");
      for (const level of ["see", "off"] as const) expect(answer(viewer("juniper"), ask, level)).toBe("refuse");
    });
  }

  it("is on the button before the tap: what waits, as the backend then has it", () => {
    const lists: string[][] = [["juniper"],["juniper", "theo"], ["theo"], []];
    for (const isFor of lists) {
      expect([isFor, isWaiting("forOthers", "juniper", isFor)]).toEqual([isFor, answer(viewer("juniper"), { ask: "add", isFor }) === "propose"]);
      expect([isFor, isWaiting("forOthers", "juniper", isFor)]).toEqual([isFor, answer(viewer("juniper"), { ask: "change", isFor, wasFor: ["juniper"], addedById: "juniper" }) === "propose"]);
      expect([isWaiting("everything", "juniper", isFor), isWaiting("nothing", "juniper", isFor)]).toEqual([true, false]);
      for (const times of [2, MAX_TIMES_ALONE, MAX_TIMES_ALONE + 1]) expect([isFor, times, isWaiting("forOthers", "juniper", isFor, times)]).toEqual([isFor, times, answer(viewer("juniper"), { ask: "add", isFor, times }) === "propose"]);
    }
  });

  it("leaves an Agent's delete and an Event for someone else to a Parent, whatever its Access (ADR-0005)", () => {
    const danasAgent = viewer("dana", { kind: "agent" });
    expect(answer(danasAgent, { ask: "add", isFor: ["dana"] })).toBe("allow");
    for (const isFor of [["sam"], ["dana", "sam"], []]) {
      expect(answer(danasAgent, { ask: "add", isFor })).toBe("propose");
      expect(answer(danasAgent, { ask: "change", isFor, wasFor: ["dana"], addedById: "dana" })).toBe("propose");
      expect(answer({ kind: "familyAgent", level: "act" }, { ask: "add", isFor })).toBe("propose");
    }
    expect(answer(danasAgent, { ask: "delete", wasFor: ["dana"], addedById: "dana" })).toBe("propose");
    expect(answer(viewer("juniper", { kind: "agent" }), { ask: "delete", wasFor: ["juniper"], addedById: "juniper" })).toBe("propose");
  });

  it("knows the same Members in another order", () => {
    const danasAgent = viewer("dana", { kind: "agent" });
    expect(askAs(danasAgent, { ask: "change", isFor: ["sam", "dana"], wasFor: ["dana", "sam"] })).toBe("edit");
    expect(askAs(danasAgent, { ask: "change", isFor: ["sam", "sam"], wasFor: ["dana", "sam"] })).toBe("addEventForSomeoneElse");
  });
});

describe("the days of a week", () => {
  it("are its seven and two more on each side", () => {
    expect(daysOfWeek(20_822)).toEqual({ from: 20_820, to: 20_830 });
  });

  it("have every moment of the week in them, however far the device's time zone is from the calendar's", () => {
    const { from, to } = daysOfWeek(20_822);
    for (const here of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Etc/GMT+12"]) {
      for (const there of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Etc/GMT+12"]) {
        expect(dayOf(atMinutes(20_822, 0, here), there)).toBeGreaterThanOrEqual(from);
        expect(dayOf(atMinutes(20_829, 0, here) - 1, there)).toBeLessThanOrEqual(to);
      }
    }
  });

  it("start on a whole day that a calendar has", () => {
    expect([0, 20_822, 100_000].every(isDay)).toBe(true);
    expect([-1, 1.5, 100_001, Number.NaN, Number.POSITIVE_INFINITY].some(isDay)).toBe(false);
  });

  it("tell a long Event by its days, both ends counted", () => {
    expect(isLongEvent(100, 100 + LONG_EVENT_DAYS - 1)).toBe(false);
    expect(isLongEvent(100, 100 + LONG_EVENT_DAYS)).toBe(true);
  });
});

describe("the same Event on two calendars", () => {
  const event = { uid: "u1", isBusy: false, firstDay: 10, lastDay: 10, startAt: 1000, endAt: 2000 };
  const sizes = (events: Parameters<typeof groupSameEvents>[0]) => groupSameEvents(events).map((g) => g.length);

  it("is one, in the place of the first", () => {
    const [other, first, second] = [{ ...event, uid: "u2" }, { ...event }, { ...event }];
    const groups = groupSameEvents([other, first, second]);
    expect(groups).toEqual([[other], [first, second]]);
    expect(groups[1][0]).toBe(first);
  });

  it("is two for two occurrences of a series, and while one calendar still has it at the old time", () => {
    expect(sizes([{ ...event, originalStart: "1" }, { ...event, originalStart: "2" }])).toEqual([1, 1]);
    for (const moved of [{ startAt: 1500 }, { endAt: 2500 }]) expect(sizes([event, { ...event, ...moved }])).toEqual([1, 1]);
    const allDay = { ...event, startAt: undefined, endAt: undefined };
    for (const moved of [{ firstDay: 9 }, { lastDay: 11 }]) expect(sizes([allDay, { ...allDay, ...moved }])).toEqual([1, 1]);
    expect(sizes([allDay, { ...allDay }])).toEqual([2]);
  });

  // The days of one with times are those of its calendar's time zone.
  it("is one where the calendars are in different time zones, and so have it on different days", () => {
    expect(sizes([event, { ...event, firstDay: 11, lastDay: 11 }])).toEqual([2]);
  });

  it("is never found for one that is Busy, or that names no uid", () => {
    expect(sizes([event, { ...event, isBusy: true }, { ...event, isBusy: true }])).toEqual([1, 1, 1]);
    expect(sizes([{ ...event, uid: undefined }, { ...event, uid: undefined }])).toEqual([1, 1]);
  });
});
