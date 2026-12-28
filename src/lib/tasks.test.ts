// When a Task is late, which group it is in and in which words, also on a trip
// and at midnight. The device's time zone is handed in. All Tasks are made up.
import { describe, expect, it } from "vitest";
import { atMinutes } from "../../convex/lib/repeat";
import type { TaskEvery, TaskRule } from "../../convex/lib/taskRepeats";
import { askBeforeShowing, comingText, countText, doneText, dueText, everyText, groupsOf, isLate, leavingText, nextDue, repeatsText, sectionsOf, seenChoices, seenText, typedDue, dueOf, type Due, type Orders } from "./tasks";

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

  it("in a Project is whoever its Owner shows the Project to, whoever added the Task", () => {
    expect(seenText({ owner: owner("Sam"), shownTo: "parents", project: { owner: owner("Pat") } }, pat)).toBe("The Parents");
    expect(seenText({ owner: owner("Alex"), shownTo: "owner", project: { owner: owner("Pat") } }, pat)).toBe("Only you");
    expect(seenText({ owner: owner("Pat"), shownTo: "owner", project: { owner: owner("Sam") } }, pat)).toBe("Sam and the Parents");
    expect(seenText({ owner: owner("Pat"), shownTo: "owner", project: { owner: owner("Sam") } }, sam)).toBe("Only you and your Parents");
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

describe("the question before others see something", () => {
  const FAMILY = [
    { _id: "pat", name: "Pat", role: "parent" },
    { _id: "alex", name: "Alex", role: "parent" },
    { _id: "sam", name: "Sam", role: "child" },
    { _id: "robin", name: "Robin", role: "child" },
  ] as const;
  const ofPat = (shownTo: string) => ({ ownerId: "pat", ownerRole: "parent", shownTo }) as const;
  const ofSam = (shownTo: string) => ({ ownerId: "sam", ownerRole: "child", shownTo }) as const;
  const ask = (was: ReturnType<typeof ofPat | typeof ofSam>, will: ReturnType<typeof ofPat | typeof ofSam>) => askBeforeShowing(FAMILY, "this Task", was, will, " It is gone for them.");

  it("names who will see it, and who will not any more", () => {
    expect(ask(ofPat("owner"), ofPat("parents"))).toBe("Alex will see this Task. Go on?");
    expect(ask(ofPat("everyone"), ofPat("parents"))).toBe("Sam and Robin will no longer see this Task. It is gone for them. Go on?");
    expect(ask(ofPat("parents"), ofPat("owner"))).toBe("Alex will no longer see this Task. It is gone for them. Go on?");
  });

  it("names both where it goes from some to others", () => {
    expect(ask(ofPat("owner"), ofSam("owner"))).toBe("Alex and Sam will see this Task. Go on?");
    expect(ask(ofSam("owner"), ofPat("owner"))).toBe("Alex and Sam will no longer see this Task. It is gone for them. Go on?");
    expect(askBeforeShowing([...FAMILY], "it", ofSam("owner"), { ownerId: "robin", ownerRole: "child", shownTo: "owner" })).toBe("Robin will see it. Sam will no longer see it. Go on?");
  });

  it("says of a Project which Tasks go out with those who added them", () => {
    const added = (...by: string[]) => by.map((_id) => ({ owner: { _id, name: _id } }));
    const text = (...by: string[]) => leavingText(FAMILY, added(...by), ofPat("everyone"), ofPat("parents"));
    expect(text()).toBe("");
    expect(text("pat", "alex")).toBe(" What was given to them there is for Anyone then.");
    expect(text("pat", "sam")).toBe(" But 1 Task that Sam added leaves it and stays theirs, seen by them and the Parents. What else was given to them there is for Anyone then.");
    expect(text("sam", "robin", "sam")).toBe(" But 2 Tasks that Sam added and 1 Task that Robin added leave it and stay theirs, seen by them and the Parents. What else was given to them there is for Anyone then.");
  });

  it("is none where the same people see it", () => {
    expect(ask(ofPat("everyone"), ofSam("everyone"))).toBeNull();
    expect(ask(ofPat("parents"), ofPat("parents"))).toBeNull();
  });
});

describe("a Project", () => {
  const SECTIONS = [
    { id: "buy", name: "Buy" },
    { id: "do", name: "Do" },
  ];
  const parts = (tasks: (Due & { name: string; sectionId?: string })[], sections = SECTIONS, orders: Orders = []) =>
    sectionsOf(tasks.map((task) => ({ ...task, _id: task.name })), sections, NY, orders).map(({ id, name, tasks }) => [id, name, tasks.map((task) => task.name)]);

  it("has its Tasks by section in its own order, each with the soonest first, and the empty ones", () => {
    const tasks = [
      { name: "whenever", sectionId: "do" },
      { name: "at noon", sectionId: "do", ...due("2027-01-07", "12:00") },
      { name: "that day", sectionId: "do", ...due("2027-01-07") },
      { name: "before", sectionId: "do", ...due("2027-01-05") },
    ];
    expect(parts(tasks)).toEqual([
      ["buy", "Buy", []],
      ["do", "Do", ["before", "at noon", "that day", "whenever"]],
    ]);
  });

  it("has them in the order that somebody gave a section, and by due day behind those that came since", () => {
    const tasks = [
      { name: "whenever", sectionId: "do" },
      { name: "later", sectionId: "do", ...due("2027-01-08") },
      { name: "soon", sectionId: "do", ...due("2027-01-05") },
      { name: "b", sectionId: "buy", ...due("2027-01-09") },
      { name: "a", sectionId: "buy", ...due("2027-01-08") },
      { name: "loose" },
    ];
    // One that is elsewhere now, and one that is gone, take no place from another.
    const order = { sectionId: "do", taskIds: ["gone", "whenever", "a"] };
    expect(parts(tasks, SECTIONS, [order])).toEqual([
      ["", "In no section", ["loose"]],
      ["buy", "Buy", ["a", "b"]],
      ["do", "Do", ["whenever", "soon", "later"]],
    ]);
    expect(parts([{ name: "x" }, { name: "y" }], SECTIONS, [{ sectionId: "", taskIds: ["y", "x"] }])[0]).toEqual(["", "In no section", ["y", "x"]]);
  });

  it("has those in no section first, also one whose section is gone", () => {
    expect(parts([{ name: "a", sectionId: "buy" }, { name: "b", sectionId: "old" }, { name: "c" }])[0]).toEqual(["", "In no section", ["b", "c"]]);
  });

  it("without sections has one list, also with nothing in it", () => {
    expect(parts([{ name: "a", sectionId: "old" }], [])).toEqual([["", "To do", ["a"]]]);
    expect(parts([], [])).toEqual([["", "To do", []]]);
  });

  it.each([
    [0, 0, "No Tasks yet"],
    [0, 2, "2 of 2 done"],
    [3, 0, "0 of 3 done"],
  ])("with %i open and %i done says so: %s", (openCount, doneCount, words) => {
    expect(countText({ openCount, doneCount })).toBe(words);
  });
});

describe("a Task that repeats", () => {
  const rule = (every: TaskEvery, first: string, over: Partial<TaskRule> = {}): TaskRule => ({ every, from: "due", timeZone: NY, firstDay: day(first), ...over });

  it("says how often in few words, and what it counts from when that is not the due day", () => {
    expect([everyText({ every: "week" }), everyText({ every: "weekday" })]).toEqual(["Every week", "Every weekday"]);
    expect(repeatsText({ every: "quarter", from: "done" })).toBe("Every 3 months, counted from the day it is done");
    expect(repeatsText({ every: "year", from: "due" })).toBe("Every year");
  });

  it("says before it is saved when the next two come", () => {
    const coming = (...[of, on]: [TaskRule, Due]) => plain(comingText(of, on, NOW, NY));
    expect(coming(rule("week", "2027-01-08"), due("2027-01-08"))).toBe("Once it is done, the next one is due Fri, Jan 15, then Fri, Jan 22. If it is done late, the days that passed are left out.");
    // The 31st is back after the shorter month.
    expect(coming(rule("month", "2027-01-31"), due("2027-01-31"))).toContain("is due Sun, Feb 28, then Wed, Mar 31.");
    // Late by some: from today on.
    expect(coming(rule("day", "2027-01-01"), due("2027-01-01"))).toContain("is due tomorrow, then Fri, Jan 8.");
    expect(coming(rule("day", "2027-01-05"), due("2027-01-05", "16:00"))).toContain("is due today, 4:00 PM, then tomorrow, 4:00 PM.");
    expect(coming(rule("month", "2027-01-08", { from: "done" }), due("2027-01-08"))).toBe("If it is done today, the next one is due Sat, Feb 6. If it is done later, the next one is counted from that day.");
    // Not "that much later": done on Friday, Saturday or Sunday, it is due on Monday.
    expect(coming(rule("weekday", "2027-01-08", { from: "done" }), due("2027-01-08"))).toMatch(/If it is done later, the next one is counted from that day\.$/);
    expect(coming({ ...rule("day", "2027-01-08"), firstDay: 100_000 }, { dueDay: 100_000 })).toBe("It is the last one: there is no later day.");
    expect(coming({ ...rule("day", "2027-01-08"), firstDay: 99_999 }, { dueDay: 99_999 })).not.toContain("then");
  });

  it("says the day of one that is skipped, on this device's clock", () => {
    const weekly = rule("week", "2027-01-08");
    expect(dueText(nextDue(weekly, due("2027-01-08"), NOW, "skipped")!, NOW, NY)).toBe("Fri, Jan 15");
    expect(plain(dueText(nextDue(weekly, due("2027-01-08", "20:00"), NOW, "skipped")!, NOW, PARIS))).toBe("Sat, Jan 16, 2:00 AM");
    expect(nextDue(weekly, {}, NOW, "done")).toBeUndefined();
  });
});

describe("a done Task", () => {
  it("says who did it and when, when that is known", () => {
    expect(doneText({ doneBy: "Alex", doneAt: NOW - 5 * 60_000 }, NOW)).toBe("Done by Alex, 5 min ago");
    expect(doneText({ doneAt: NOW - 5 * 60_000 }, NOW)).toBe("Done 5 min ago");
    expect(doneText({}, NOW)).toBe("Done");
  });
});
