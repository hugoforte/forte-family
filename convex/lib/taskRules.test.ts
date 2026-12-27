import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { ACCESS_LEVELS } from "./accessRules";
import {
  askAs,
  decideTask,
  isMine,
  isOwnersAlone,
  MAX_SUBTASKS,
  MAX_TASK_NOTES,
  MAX_TASK_TITLE,
  mayChooseWhoSees,
  maySeeTask,
  parseShownTo,
  parseTask,
  sortAtOf,
  type TaskAsk,
  type Viewer,
} from "./taskRules";

const PEOPLE = {
  pat: { kind: "member", memberId: "pat", role: "parent", level: "act" },
  alex: { kind: "member", memberId: "alex", role: "parent", level: "act" },
  sam: { kind: "member", memberId: "sam", role: "child", level: "act" },
  robin: { kind: "member", memberId: "robin", role: "child", level: "act" },
} satisfies Record<string, Viewer>;
type Person = keyof typeof PEOPLE;
const everybody = Object.keys(PEOPLE) as Person[];

describe("who sees a Task", () => {
  const TABLE: [owner: Person, shownTo: string | undefined, seenBy: Person[]][] = [
    ["pat", "everyone", ["pat", "alex", "sam", "robin"]],
    ["pat", "parents", ["pat", "alex"]],
    ["pat", "owner", ["pat"]],
    ["pat", undefined, ["pat"]],
    ["pat", "neighbors", ["pat"]],
    ["sam", "everyone", ["pat", "alex", "sam", "robin"]],
    ["sam", "parents", ["pat", "alex", "sam"]],
    ["sam", "owner", ["pat", "alex", "sam"]],
    ["sam", undefined, ["sam"]],
    ["sam", "neighbors", ["sam"]],
  ];
  for (const [owner, shownTo, seenBy] of TABLE) {
    const task = { ownerId: owner, ownerRole: PEOPLE[owner].role, shownTo };
    it(`${owner}'s, shown to ${shownTo}, is seen by ${seenBy.join(", ")}`, () => {
      expect(everybody.filter((person) => maySeeTask(PEOPLE[person], task))).toEqual(seenBy);
      expect(isOwnersAlone(task)).toBe(seenBy.length === 1);
    });
    it(`${owner}'s, shown to ${shownTo}, is seen by no Agent, and by nobody whose Access is Off`, () => {
      for (const person of everybody) {
        for (const level of ACCESS_LEVELS) {
          expect(maySeeTask({ ...PEOPLE[person], kind: "agent", level }, task)).toBe(false);
          expect(maySeeTask({ kind: "familyAgent", level }, task)).toBe(false);
          expect(maySeeTask({ ...PEOPLE[person], level }, task)).toBe(level !== "off" && seenBy.includes(person));
        }
      }
    });
  }

  it("a Private one of somebody who left is seen by nobody", () => {
    expect(everybody.filter((person) => maySeeTask(PEOPLE[person], { ownerId: "gone", shownTo: "owner" }))).toEqual([]);
    expect(isOwnersAlone({ ownerId: "gone", shownTo: "owner" })).toBe(true);
  });

  it("is said by its Owner, and by a Parent for a Child's", () => {
    const choosers = (ownerId: Person, shownTo: string) => everybody.filter((person) => mayChooseWhoSees(PEOPLE[person], { ownerId, ownerRole: PEOPLE[ownerId].role, shownTo }));
    expect(choosers("pat", "everyone")).toEqual(["pat"]);
    expect(choosers("pat", "parents")).toEqual(["pat"]);
    expect(choosers("sam", "everyone")).toEqual(["pat", "alex", "sam"]);
    expect(choosers("sam", "owner")).toEqual(["pat", "alex", "sam"]);
    // A Parent cannot open one that this code does not know how to show.
    expect(choosers("sam", "neighbors")).toEqual(["sam"]);
  });
});

it("a Task is on the list of whom it is given to, or else of its Owner", () => {
  const on = (task: { ownerId: string; assigneeId?: string }) => everybody.filter((person) => isMine(person, task));
  expect(on({ ownerId: "pat" })).toEqual(["pat"]);
  expect(on({ ownerId: "pat", assigneeId: "pat" })).toEqual(["pat"]);
  expect(on({ ownerId: "pat", assigneeId: "sam" })).toEqual(["sam"]);
  expect(isMine(undefined, { ownerId: "pat" })).toBe(false);
});

describe("what someone asks", () => {
  // As Sam asks it, a Child at Act, and what Access says to them.
  const TABLE: [string, TaskAsk, ReturnType<typeof askAs>, "allow" | "propose"][] = [
    ["add one for themselves", { ask: "add", assigneeId: "sam" }, "doOwn", "allow"],
    ["add one for Anyone", { ask: "add" }, "doOwn", "allow"],
    ["add one for someone else", { ask: "add", assigneeId: "robin" }, "assignTaskToSomeoneElse", "propose"],
    ["change their own", { ask: "change", ownerId: "sam", assigneeId: "sam", newAssigneeId: "sam" }, "doOwn", "allow"],
    ["change their own for Anyone", { ask: "change", ownerId: "sam" }, "doOwn", "allow"],
    ["open their own to Anyone", { ask: "change", ownerId: "sam", assigneeId: "sam" }, "doOwn", "allow"],
    ["give their own to someone else", { ask: "change", ownerId: "sam", assigneeId: "sam", newAssigneeId: "robin" }, "assignTaskToSomeoneElse", "propose"],
    ["change their own that someone else was given", { ask: "change", ownerId: "sam", assigneeId: "robin", newAssigneeId: "robin" }, "edit", "propose"],
    ["take back their own from someone else", { ask: "change", ownerId: "sam", assigneeId: "robin", newAssigneeId: "sam" }, "edit", "propose"],
    ["change one of someone else, given to them", { ask: "change", ownerId: "pat", assigneeId: "sam", newAssigneeId: "sam" }, "edit", "propose"],
    ["take one of someone else, for Anyone", { ask: "change", ownerId: "pat", newAssigneeId: "sam" }, "edit", "propose"],
    ["tick one given to them", { ask: "tick", ownerId: "pat", assigneeId: "sam" }, "doOwn", "allow"],
    ["tick one for Anyone", { ask: "tick", ownerId: "pat" }, "doOwn", "allow"],
    ["tick one given to someone else", { ask: "tick", ownerId: "pat", assigneeId: "robin" }, "edit", "propose"],
    ["tick their own that someone else was given", { ask: "tick", ownerId: "sam", assigneeId: "robin" }, "edit", "propose"],
    ["delete their own", { ask: "delete", ownerId: "sam", assigneeId: "sam" }, "doOwn", "allow"],
    ["delete their own for Anyone", { ask: "delete", ownerId: "sam" }, "doOwn", "allow"],
    ["delete their own that someone else was given", { ask: "delete", ownerId: "sam", assigneeId: "robin" }, "delete", "propose"],
    ["delete one of someone else, given to them", { ask: "delete", ownerId: "pat", assigneeId: "sam" }, "delete", "propose"],
  ];
  it.each(TABLE)("to %s", (_, ask, operation, decision) => {
    expect(askAs(PEOPLE.sam, ask)).toBe(operation);
    expect(decideTask(PEOPLE.sam, ask)).toBe(decision);
    // A Parent does each of them.
    expect(decideTask(PEOPLE.pat, ask)).toBe("allow");
    expect(["off", "see", "suggest"].map((level) => decideTask({ ...PEOPLE.sam, level: level as "off" }, ask))).toEqual(["refuse", "refuse", "propose"]);
  });

  it("an Agent's delete, and giving a Task to someone else, wait whatever its Access", () => {
    for (const person of [PEOPLE.pat, PEOPLE.sam]) {
      const agent = { ...person, kind: "agent" } as const;
      expect(decideTask(agent, { ask: "delete", ownerId: person.memberId })).toBe("propose");
      expect(decideTask(agent, { ask: "add", assigneeId: "robin" })).toBe("propose");
      expect(decideTask(agent, { ask: "change", ownerId: person.memberId, newAssigneeId: "robin" })).toBe("propose");
    }
    expect(askAs({ kind: "familyAgent" }, { ask: "change", ownerId: "pat" })).toBe("edit");
  });
});

it("the lists sort by due day, then time, those without a day last, and the done ones by when", () => {
  const due = [{ dueDay: 5, dueMinutes: 60 }, { dueDay: 5, dueMinutes: 1439 }, { dueDay: 6, dueMinutes: 0 }, { dueDay: 100_000 }, {}];
  const numbers = due.map(sortAtOf);
  expect([...numbers].sort((a, b) => a - b)).toEqual(numbers);
  expect(new Set(numbers).size).toBe(numbers.length);
  expect(sortAtOf({ dueDay: 5 })).toBeGreaterThan(sortAtOf({ dueDay: 5, dueMinutes: 1438 }));
  expect(sortAtOf({ dueDay: 5, doneAt: 1234 })).toBe(1234);
});

describe("what a Task holds", () => {
  const refusal = (o: Record<string, unknown>) => {
    try {
      parseTask({ title: "Buy milk", ...o });
    } catch (err) {
      return (err as ConvexError<string>).data;
    }
    return "no refusal";
  };

  it("is kept as it was typed, without the spaces around it", () => {
    expect(parseTask({ title: "  Buy milk " })).toEqual({ title: "Buy milk", subtasks: [] });
    expect(parseTask({ title: "Buy milk", assigneeId: null, dueDay: null, dueMinutes: null, notes: "  ", subtasks: null })).toEqual({ title: "Buy milk", subtasks: [] });
    const full = { title: "Paint", assigneeId: "sam", dueDay: 20_000, dueMinutes: 540, timeZone: "America/Chicago", notes: "<b>two</b>\ncoats", subtasks: [{ id: "a", title: "Tape" }, { title: "Roll" }] };
    expect(parseTask({ ...full, extra: "dropped" })).toEqual(full);
    // A time zone says nothing without a time.
    expect(parseTask({ title: "Paint", dueDay: 20_000, timeZone: "America/Chicago" })).toEqual({ title: "Paint", dueDay: 20_000, subtasks: [] });
  });

  it("has limits, and a refusal repeats nothing", () => {
    const TABLE: [Record<string, unknown>, string][] = [
      [{ title: " " }, "A Task needs a title"],
      [{ title: 5 }, "A Task needs a title"],
      [{ title: "x".repeat(MAX_TASK_TITLE + 1) }, `A Task's title is at most ${MAX_TASK_TITLE} characters`],
      [{ assigneeId: "x".repeat(65) }, "assigneeId must be an id"],
      [{ notes: "x".repeat(MAX_TASK_NOTES + 1) }, `A Task's notes are at most ${MAX_TASK_NOTES} characters`],
      [{ notes: { secret: 1 } }, "Notes are text"],
      [{ dueDay: 1.5 }, "That is not a day"],
      [{ dueDay: -1 }, "That is not a day"],
      [{ dueDay: "2027-01-04" }, "That is not a day"],
      [{ dueMinutes: 60 }, "A time needs a day"],
      [{ dueDay: 20_000, dueMinutes: 1440, timeZone: "UTC" }, "That is not a time of day"],
      [{ dueDay: 20_000, dueMinutes: 60 }, "That is not a time zone"],
      [{ dueDay: 20_000, dueMinutes: 60, timeZone: "Secret/Place" }, "That is not a time zone"],
      [{ subtasks: "secret" }, "Subtasks are a list"],
      [{ subtasks: ["secret"] }, "Expected an object"],
      [{ subtasks: [{ title: "" }] }, "A subtask needs a title"],
      [{ subtasks: Array.from({ length: MAX_SUBTASKS + 1 }, () => ({ title: "x" })) }, `A Task has at most ${MAX_SUBTASKS} subtasks`],
    ];
    for (const [over, message] of TABLE) expect(refusal(over)).toBe(message);
    expect(refusal({ title: "x".repeat(MAX_TASK_TITLE), notes: "x".repeat(MAX_TASK_NOTES), subtasks: Array.from({ length: MAX_SUBTASKS }, () => ({ title: "x" })) })).toBe("no refusal");
  });

  it("is shown in one of three ways", () => {
    expect(["owner", "parents", "everyone"].map(parseShownTo)).toEqual(["owner", "parents", "everyone"]);
    for (const raw of [undefined, null, "", "secret", ["everyone"]]) expect(() => parseShownTo(raw)).toThrow("A Task is shown to its Owner, the Parents or everyone");
  });
});
