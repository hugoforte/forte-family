// When a Task is late, which group it is in and in which words, also on a trip
// and at midnight. The device's time zone is handed in. All Tasks are made up.
import { describe, expect, it } from "vitest";
import { atMinutes } from "../../convex/lib/repeat";
import { doneText, dueText, groupsOf, isLate, seenChoices, seenText, typedDue, dueOf, type Due } from "./tasks";

const NY = "America/New_York";
const PARIS = "Europe/Paris";
const day = (date: string) => Date.parse(`${date}T00:00Z`) / (24 * 60 * 60_000);
const at = (date: string, time: string, zone = NY) => {
  const [hours, minutes] = time.split(":").map(Number);
  return atMinutes(day(date), hours * 60 + minutes, zone);
};
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
const due = (date: string, time?: string, timeZone = NY): Due => {
  if (time === undefined) return { dueDay: day(date) };
  const [hours, minutes] = time.split(":").map(Number);
  return { dueDay: day(date), dueMinutes: hours * 60 + minutes, timeZone };
};
// Wednesday afternoon.
const NOW = at("2027-01-06", "15:10");

describe("a Task", () => {
  it.each([
    ["yesterday", due("2027-01-05"), true],
    ["today, with no time", due("2027-01-06"), false],
    ["today, an hour ago", due("2027-01-06", "14:10"), true],
    ["this minute", due("2027-01-06", "15:10"), false],
    ["today, in an hour", due("2027-01-06", "16:10"), false],
    ["tomorrow", due("2027-01-07"), false],
    ["no day", {}, false],
  ])("due %s is late: %s", (_, task, late) => {
    expect(isLate(task, NOW, NY)).toBe(late);
  });

  it("with no time is due on its day wherever the device is, until that day is over there", () => {
    const almostMidnight = at("2027-01-06", "23:59");
    expect(isLate(due("2027-01-06"), almostMidnight, NY)).toBe(false);
    expect(isLate(due("2027-01-06"), almostMidnight, PARIS)).toBe(true);
    expect(isLate(due("2027-01-06"), at("2027-01-07", "00:00"), NY)).toBe(true);
  });

  it("with a time is due at one moment, which another clock shows as another", () => {
    const call = due("2027-01-06", "20:00");
    expect(plain(dueText(call, NOW, NY))).toBe("Today, 8:00 PM");
    expect(plain(dueText(call, NOW, PARIS))).toBe("Tomorrow, 2:00 AM");
    expect(isLate(call, at("2027-01-06", "20:01"), PARIS)).toBe(true);
  });

  it("with a time zone that this browser does not know is due on its day", () => {
    const strange = due("2027-01-06", "09:00", "Mars/Olympus");
    expect(isLate(strange, NOW, NY)).toBe(false);
    expect(dueText(strange, NOW, NY)).toBe("Today");
  });
});

describe("the groups", () => {
  const task = (title: string, when: Due) => ({ title, ...when });
  const all = [
    task("no day", {}),
    task("in eight days", due("2027-01-14")),
    task("in seven days", due("2027-01-13")),
    task("tomorrow", due("2027-01-07")),
    task("today", due("2027-01-06")),
    task("tonight", due("2027-01-06", "20:00")),
    task("an hour ago", due("2027-01-06", "14:00")),
    task("last year", due("2026-12-30")),
  ];

  it("are in the order of what comes first, each with its own, soonest first", () => {
    expect(groupsOf(all, NOW, NY).map(({ name, tasks }) => [name, tasks.map((t) => t.title)])).toEqual([
      ["Late", ["last year", "an hour ago"]],
      ["Today", ["tonight", "today"]],
      ["Next 7 days", ["tomorrow", "in seven days"]],
      ["Later", ["in eight days"]],
      ["No date", ["no day"]],
    ]);
  });

  it("leave out one with nothing in it, and keep the order of what is due alike", () => {
    expect(groupsOf([task("b", {}), task("a", {})], NOW, NY).map(({ name, tasks }) => [name, tasks.map((t) => t.title)])).toEqual([["No date", ["b", "a"]]]);
    expect(groupsOf([], NOW, NY)).toEqual([]);
  });

  it("move on at midnight", () => {
    const tomorrow = [task("tomorrow", due("2027-01-07"))];
    expect(groupsOf(tomorrow, at("2027-01-06", "23:59"), NY)[0].name).toBe("Next 7 days");
    expect(groupsOf(tomorrow, at("2027-01-07", "00:00"), NY)[0].name).toBe("Today");
    expect(groupsOf(tomorrow, at("2027-01-08", "00:00"), NY)[0].name).toBe("Late");
  });
});

describe("the words for when it is due", () => {
  it.each([
    [due("2027-01-05"), "Yesterday"],
    [due("2027-01-06"), "Today"],
    [due("2027-01-07"), "Tomorrow"],
    [due("2027-01-07", "09:05"), "Tomorrow, 9:05 AM"],
    [due("2027-01-13"), "Wed, Jan 13"],
    [due("2026-12-30"), "Wed, Dec 30, 2026"],
  ])("%j: %s", (when, words) => {
    expect(plain(dueText(when, NOW, NY))).toBe(words);
  });

  it("are none without a day", () => {
    expect(dueText({}, NOW, NY)).toBe("");
  });
});

describe("the fields of a form", () => {
  it("show the day and time by this device's clock", () => {
    expect(typedDue(due("2027-01-06", "20:00"), PARIS)).toEqual({ day: "2027-01-07", time: "02:00" });
    expect(typedDue(due("2027-01-06"), PARIS)).toEqual({ day: "2027-01-06", time: "" });
    expect(typedDue({}, NY)).toEqual({ day: "", time: "" });
  });

  it("give back what was there when nobody touched them, in the time zone it was set in", () => {
    const call = due("2027-01-06", "20:00");
    expect(dueOf(typedDue(call, PARIS), PARIS, call)).toEqual(call);
  });

  it("give what is typed when only the day or only the time is another", () => {
    const call = due("2027-01-06", "20:00");
    expect(dueOf({ day: "2027-01-07", time: "03:00" }, PARIS, call)).toEqual({ dueDay: day("2027-01-07"), dueMinutes: 180, timeZone: PARIS });
    expect(dueOf({ day: "2027-01-08", time: "02:00" }, PARIS, call)).toEqual({ dueDay: day("2027-01-08"), dueMinutes: 120, timeZone: PARIS });
    expect(dueOf({ day: "2027-01-07", time: "" }, PARIS, call)).toEqual({ dueDay: day("2027-01-07") });
  });

  it.each([
    ["a day", { day: "2027-01-09", time: "" }, { dueDay: day("2027-01-09") }],
    ["a day and a time", { day: "2027-01-09", time: "07:30" }, { dueDay: day("2027-01-09"), dueMinutes: 450, timeZone: PARIS }],
    ["midnight", { day: "2027-01-09", time: "00:00" }, { dueDay: day("2027-01-09"), dueMinutes: 0, timeZone: PARIS }],
    ["nothing", { day: "", time: "" }, {}],
  ])("give %s, by this device's clock", (_, typed, expected) => {
    expect(dueOf(typed, PARIS)).toEqual(expected);
  });

  it("do not drop a time without a day unseen", () => {
    expect(() => dueOf({ day: "", time: "07:30" }, NY)).toThrow("Say on which day, too");
  });
});

describe("who sees a Task", () => {
  const pat = { _id: "pat", role: "parent" } as const;
  const sam = { _id: "sam", role: "child" } as const;
  const owner = (name: string) => ({ _id: name.toLowerCase(), name });

  it.each([
    [pat, "Pat", "everyone", "Everyone"],
    [pat, "Pat", "parents", "The Parents"],
    [pat, "Pat", "owner", "Only you"],
    [pat, "Alex", "parents", "The Parents"],
    [pat, "Sam", "owner", "Sam and the Parents"],
    [sam, "Sam", "owner", "Only you and your Parents"],
    [sam, "Sam", "parents", "Only you and your Parents"],
    // What this page does not know is shown to its Owner alone.
    [pat, "Pat", "cousins", "Only you"],
    [pat, "Pat", undefined, "Only you"],
  ])("%j reads of one of %s, shown to %s: %s", (viewer, name, shownTo, words) => {
    expect(seenText({ owner: owner(name), shownTo }, viewer)).toBe(words);
  });

  it("is said without a name for an Owner who is gone", () => {
    expect(seenText({ owner: undefined, shownTo: "parents" }, pat)).toBe("The Parents");
    expect(seenText({ owner: undefined, shownTo: "owner" }, pat)).toBe("The Parents");
  });

  it("is a choice of three for a Parent, and of two for a Child and for a Child's", () => {
    expect(seenChoices("parent")).toEqual([
      ["everyone", "Everyone"],
      ["parents", "The Parents"],
      ["owner", "Only me"],
    ]);
    expect(seenChoices("child")).toEqual([
      ["everyone", "Everyone"],
      ["owner", "Only me and my Parents"],
    ]);
    expect(seenChoices("child", "Sam")).toEqual([
      ["everyone", "Everyone"],
      ["owner", "Sam and the Parents"],
    ]);
  });
});

describe("a done Task", () => {
  it("says who did it and when, when that is known", () => {
    expect(doneText({ doneBy: "Alex", doneAt: NOW - 5 * 60_000 }, NOW)).toBe("Done by Alex, 5 min ago");
    expect(doneText({ doneAt: NOW - 5 * 60_000 }, NOW)).toBe("Done 5 min ago");
    expect(doneText({}, NOW)).toBe("Done");
  });
});
