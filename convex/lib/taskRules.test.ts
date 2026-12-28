import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { ACCESS_LEVELS } from "./accessRules";
import {
  askAs,
  askAsProject,
  decideProject,
  decideTask,
  isOwnersAlone,
  isNewToAChild,
  isSeenByNoMore,
  markOf,
  MAX_NAME,
  MAX_SECTIONS,
  MAX_SUBTASKS,
  MAX_TASK_NOTES,
  MAX_TASK_TITLE,
  mayChangeTemplate,
  mayChooseWhoSees,
  maySaveAsTemplate,
  maySeeTask,
  parseProject,
  parseShownTo,
  parseTask,
  PROJECT_COLORS,
  sameAudience,
  sortAtOf,
  whoSees,
  whyNoChore,
  type ProjectAsk,
  type ShownTask,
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
    const choosers = (ownerId: Person) => everybody.filter((person) => mayChooseWhoSees(PEOPLE[person], { ownerId, ownerRole: PEOPLE[ownerId].role }));
    expect(choosers("pat")).toEqual(["pat"]);
    expect(choosers("sam")).toEqual(["pat", "alex", "sam"]);
    // One of somebody who left is nobody's to show.
    expect(everybody.filter((person) => mayChooseWhoSees(PEOPLE[person], { ownerId: "gone" }))).toEqual([]);
  });

  it("is told by name, also of those whose Access is Off", () => {
    const family = everybody.map((_id) => ({ _id, role: PEOPLE[_id].role }));
    for (const [ownerId, shownTo, seenBy] of TABLE) {
      expect(whoSees(family, { ownerId, ownerRole: PEOPLE[ownerId].role, shownTo }).map((m) => m._id)).toEqual(seenBy);
    }
  });

  it("is the same only when it stays so for whoever joins the Family", () => {
    const [pats, sams] = (["pat", "sam"] as const).map((ownerId) => (shownTo: string) => ({ ownerId, ownerRole: PEOPLE[ownerId].role, shownTo }));
    const family = everybody.map((_id) => ({ _id, role: PEOPLE[_id].role }));
    const same = (a: ShownTask, b: ShownTask, of = family) => sameAudience(of, a, b);
    expect(same(pats("everyone"), sams("everyone"))).toBe(true);
    expect(same(sams("owner"), sams("parents"))).toBe(true);
    // The same number of people, and others.
    expect(same(pats("owner"), { ...pats("owner"), ownerId: "alex" })).toBe(false);
    for (const [a, b] of [[pats("everyone"), pats("parents")], [pats("parents"), pats("owner")], [pats("parents"), sams("parents")]] as const) {
      expect([same(a, b), same(b, a)]).toEqual([false, false]);
    }
    // Without a Child, "Parents" and "Everyone" name the same people today.
    const parents = family.filter((m) => m.role === "parent");
    expect(same(pats("everyone"), pats("parents"), parents)).toBe(false);
    expect(same(pats("owner"), pats("parents"), parents.slice(0, 1))).toBe(false);
  });

  it("is new to a Child when one sees it who did not, by a Project of their own too", () => {
    const family = everybody.map((_id) => ({ _id, role: PEOPLE[_id].role }));
    const of = (ownerId: Person, shownTo: string) => ({ ownerId, ownerRole: PEOPLE[ownerId].role, shownTo });
    const isNew = (was: ShownTask, now: ShownTask, members = family) => isNewToAChild(members, was, now);
    for (const now of [of("pat", "everyone"), of("sam", "owner"), of("sam", "parents"), of("sam", "everyone")]) expect([now, isNew(of("pat", "parents"), now)]).toEqual([now, true]);
    // To a sibling.
    expect(isNew(of("sam", "owner"), of("robin", "owner"))).toBe(true);
    expect(isNew(of("sam", "owner"), of("sam", "everyone"))).toBe(true);
    for (const [was, now] of [[of("pat", "owner"), of("pat", "parents")], [of("pat", "parents"), of("alex", "parents")], [of("pat", "everyone"), of("sam", "owner")], [of("sam", "everyone"), of("sam", "parents")]] as const) expect([was, now, isNew(was, now)]).toEqual([was, now, false]);
    // Also while there is no Child yet.
    expect(isNew(of("pat", "parents"), of("pat", "everyone"), family.slice(0, 2))).toBe(true);
  });

  it("is no more people than before only when that stays so for whoever joins the Family", () => {
    const of = (ownerId: "pat" | "alex" | "sam", shownTo: string) => ({ ownerId, ownerRole: PEOPLE[ownerId].role, shownTo });
    const family = everybody.map((_id) => ({ _id, role: PEOPLE[_id].role }));
    const TABLE: [ShownTask, ShownTask, boolean][] = [
      [of("sam", "everyone"), of("pat", "everyone"), true],
      [of("alex", "owner"), of("pat", "everyone"), true],
      [of("pat", "owner"), of("pat", "parents"), true],
      [of("alex", "owner"), of("pat", "parents"), true],
      [of("alex", "owner"), of("pat", "owner"), false],
      [of("sam", "owner"), of("pat", "parents"), false],
      [of("pat", "parents"), of("sam", "owner"), true],
      [of("sam", "neighbors"), of("sam", "owner"), true],
      [of("sam", "owner"), of("sam", "neighbors"), false],
      [of("pat", "everyone"), of("pat", "parents"), false],
    ];
    for (const [a, than, expected] of TABLE) expect([a, than, isSeenByNoMore(family, a, than)]).toEqual([a, than, expected]);
    const alone = family.slice(0, 1);
    expect(isSeenByNoMore(alone, of("pat", "everyone"), of("pat", "parents"))).toBe(false);
    expect(isSeenByNoMore(alone, of("pat", "parents"), of("pat", "owner"))).toBe(false);
  });
});

describe("a template", () => {
  const project = (ownerId: Person, shownTo: string, holdsOthers = false) => ({ ownerId, ownerRole: PEOPLE[ownerId].role, shownTo, holdsOthers });
  const savers = (shown: ReturnType<typeof project>, level: "act" | "suggest" | "see" = "act") => everybody.filter((person) => maySaveAsTemplate({ ...PEOPLE[person], level }, shown));

  it("is saved by whoever could show the Project to others, and by all when everyone sees it", () => {
    expect(savers(project("pat", "everyone", true))).toEqual(everybody);
    expect(savers(project("pat", "parents"))).toEqual(["pat"]);
    expect(savers(project("sam", "owner"))).toEqual(["pat", "alex", "sam"]);
    // One that holds what somebody else wrote is no more a Child's to show.
    expect(savers(project("sam", "owner", true))).toEqual(["pat", "alex"]);
    for (const level of ["suggest", "see"] as const) expect(savers(project("sam", "everyone"), level)).toEqual([]);
  });

  it("is changed by its Owner and by a Parent", () => {
    expect(everybody.filter((person) => mayChangeTemplate(PEOPLE[person], "sam"))).toEqual(["pat", "alex", "sam"]);
    expect(everybody.filter((person) => mayChangeTemplate(PEOPLE[person], "pat"))).toEqual(["pat", "alex"]);
    expect(mayChangeTemplate({ ...PEOPLE.sam, level: "suggest" }, "sam")).toBe(false);
  });
});

describe("what someone asks of a Project", () => {
  // As Sam asks it, a Child at Act, and what Access says to them.
  const TABLE: [string, ProjectAsk, ReturnType<typeof askAsProject>, "allow" | "propose"][] = [
    ["add one", { ask: "add" }, "doOwn", "allow"],
    ["change their own", { ask: "change", ownerId: "sam" }, "doOwn", "allow"],
    ["finish their own", { ask: "finish", ownerId: "sam" }, "doOwn", "allow"],
    ["show their own to others", { ask: "show", ownerId: "sam", holdsOthers: false }, "doOwn", "allow"],
    ["show others a Task that is not theirs, with their own Project", { ask: "show", ownerId: "sam", holdsOthers: true }, "edit", "propose"],
    ["delete their own", { ask: "delete", ownerId: "sam", holdsOthers: false }, "doOwn", "allow"],
    ["delete a Task that is not theirs, with their own Project", { ask: "delete", ownerId: "sam", holdsOthers: true }, "delete", "propose"],
    ["change one of someone else", { ask: "change", ownerId: "pat" }, "edit", "propose"],
    ["finish one of someone else", { ask: "finish", ownerId: "pat" }, "edit", "propose"],
    ["show one of someone else to others", { ask: "show", ownerId: "pat", holdsOthers: false }, "edit", "propose"],
    ["delete one of someone else", { ask: "delete", ownerId: "pat", holdsOthers: false }, "delete", "propose"],
  ];
  it.each(TABLE)("to %s", (_, ask, operation, decision) => {
    expect(askAsProject(PEOPLE.sam, ask)).toBe(operation);
    expect(decideProject(PEOPLE.sam, ask)).toBe(decision);
    // A Parent does each of them.
    expect(decideProject(PEOPLE.pat, ask)).toBe("allow");
    expect(["off", "see", "suggest"].map((level) => decideProject({ ...PEOPLE.sam, level: level as "off" }, ask))).toEqual(["refuse", "refuse", "propose"]);
  });

  it("an Agent's delete waits, whatever its Access", () => {
    expect(decideProject({ ...PEOPLE.pat, kind: "agent" }, { ask: "delete", ownerId: "pat", holdsOthers: false })).toBe("propose");
    expect(askAsProject({ kind: "familyAgent" }, { ask: "change", ownerId: "pat" })).toBe("edit");
  });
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
    ["move one given to them", { ask: "move", ownerId: "pat", assigneeId: "sam", projectOwnerId: "pat" }, "doOwn", "allow"],
    ["move one for Anyone", { ask: "move", ownerId: "pat", projectOwnerId: "pat" }, "doOwn", "allow"],
    ["move their own that someone else was given", { ask: "move", ownerId: "sam", assigneeId: "robin", projectOwnerId: "pat" }, "doOwn", "allow"],
    ["move one given to someone else, in their own Project", { ask: "move", ownerId: "pat", assigneeId: "robin", projectOwnerId: "sam" }, "doOwn", "allow"],
    ["move one given to someone else", { ask: "move", ownerId: "pat", assigneeId: "robin", projectOwnerId: "pat" }, "edit", "propose"],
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

describe("what a Project holds", () => {
  const PAINT = { name: "Paint the shed", color: "teal" };
  const refusal = (o: Record<string, unknown>) => {
    try {
      parseProject({ ...PAINT, ...o });
    } catch (err) {
      return (err as ConvexError<string>).data;
    }
    return "no refusal";
  };

  it("is kept as it was typed, without the spaces around it", () => {
    expect(parseProject({ ...PAINT, name: "  Paint the shed ", extra: "dropped" })).toEqual({ ...PAINT, sections: [] });
    expect(parseProject({ ...PAINT, sections: [{ id: "a", name: " Buy ", extra: 1 }, { name: "Do" }] }).sections).toEqual([{ id: "a", name: "Buy" }, { name: "Do" }]);
    for (const color of PROJECT_COLORS) expect(refusal({ color })).toBe("no refusal");
  });

  it("has limits, and a refusal repeats nothing", () => {
    const TABLE: [Record<string, unknown>, string][] = [
      [{ name: " " }, "A Project needs a name"],
      [{ name: 5 }, "A Project needs a name"],
      [{ name: "x".repeat(MAX_NAME + 1) }, `A Project's name is at most ${MAX_NAME} characters`],
      [{ color: "secret" }, "That is not a color for a Project"],
      [{ color: undefined }, "That is not a color for a Project"],
      [{ sections: "secret" }, "Sections are a list"],
      [{ sections: ["secret"] }, "Expected an object"],
      [{ sections: [{ name: "" }] }, "A section needs a name"],
      [{ sections: [{ name: "x".repeat(MAX_NAME + 1) }] }, `A section's name is at most ${MAX_NAME} characters`],
      [{ sections: [{ id: 7, name: "Buy" }] }, "A section's id must be an id"],
      [{ sections: Array.from({ length: MAX_SECTIONS + 1 }, () => ({ name: "x" })) }, `A Project has at most ${MAX_SECTIONS} sections`],
    ];
    for (const [over, message] of TABLE) expect(refusal(over)).toBe(message);
    expect(refusal({ name: "x".repeat(MAX_NAME), sections: Array.from({ length: MAX_SECTIONS }, () => ({ name: "x".repeat(MAX_NAME) })) })).toBe("no refusal");
  });
});

describe("the mark of some Tasks", () => {
  const ids = Array.from({ length: 200 }, (_, i) => `${(i * 7919).toString(36)}tasks`);

  it("is the same in any order", () => {
    expect(markOf([...ids].reverse())).toBe(markOf(ids));
    expect(markOf(ids)).toMatch(/^[0-9a-z]+-[0-9a-z]+$/);
  });

  it("is another one when one of them is another, is missing or came in", () => {
    const marks = [ids, ...ids.flatMap((_, at) => [ids.toSpliced(at, 1), ...["another", "b", "c"].map((other) => ids.toSpliced(at, 1, other))]), [...ids, "another"], []].map(markOf);
    expect(new Set(marks).size).toBe(marks.length);
  });
});

describe("a Task that becomes a Chore", () => {
  it("is open, a Child's, comes once, and is seen by more than its Owner", () => {
    const FITS = { isDone: false, assigneeRole: "child", usesChores: true, repeats: false, isInProject: false, shownTo: "everyone" } as const;
    const TABLE: [object, string | undefined][] = [
      [{}, undefined],
      [{ shownTo: "parents" }, undefined],
      [{ isInProject: true }, undefined],
      [{ isDone: true }, "is done by now"],
      [{ assigneeRole: "parent" }, "Only a Child"],
      [{ assigneeRole: undefined }, "Only a Child"],
      [{ usesChores: false }, "does not use Chores"],
      [{ repeats: true }, "repeats"],
      [{ shownTo: "owner" }, "is Private"],
      [{ shownTo: "neighbors" }, "is Private"],
      [{ shownTo: undefined }, "is Private"],
      [{ isInProject: true, shownTo: "owner" }, "in a Private Project"],
      // What the Parent cannot settle first is not what they are told.
      [{ repeats: true, shownTo: "owner" }, "repeats"],
    ];
    for (const [over, said] of TABLE) expect([over, whyNoChore({ ...FITS, ...over })?.data]).toEqual([over, said && expect.stringContaining(said)]);
  });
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
