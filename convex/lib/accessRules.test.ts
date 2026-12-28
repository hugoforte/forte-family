import { describe, expect, it } from "vitest";
import { ALWAYS_PROPOSALS, decide, effectiveLevel, type Change } from "./accessRules";

const anyChange: Change = "add";
// An Area with no Child rule, as a Parent or a Parent's Agent.
const plain = { area: "notes", child: false } as const;

describe("decide", () => {
  it("refuses everything at Off", () => {
    expect(decide("member", "off", "read", plain)).toBe("refuse");
    expect(decide("agent", "off", anyChange, plain)).toBe("refuse");
  });

  it("allows reading and refuses changes at See", () => {
    expect(decide("member", "see", "read", plain)).toBe("allow");
    expect(decide("member", "see", anyChange, plain)).toBe("refuse");
    expect(decide("agent", "see", "delete", plain)).toBe("refuse");
  });

  it("turns every change into a Proposal at Suggest", () => {
    expect(decide("member", "suggest", "read", plain)).toBe("allow");
    expect(decide("member", "suggest", "add", plain)).toBe("propose");
    expect(decide("agent", "suggest", "edit", plain)).toBe("propose");
  });

  it("lets a Member at Act make any change, the fixed list included", () => {
    for (const change of ["add", "edit", "doOwn", ...ALWAYS_PROPOSALS] as Change[]) {
      expect(decide("member", "act", change, plain)).toBe("allow");
    }
  });

  it("lets an Agent at Act make changes that can be undone, and makes the fixed list Proposals", () => {
    expect(decide("agent", "act", "add", plain)).toBe("allow");
    expect(decide("agent", "act", "edit", plain)).toBe("allow");
    expect(decide("familyAgent", "act", "add", plain)).toBe("allow");
    for (const change of ALWAYS_PROPOSALS) {
      expect(decide("agent", "act", change, plain)).toBe("propose");
      expect(decide("familyAgent", "act", change, plain)).toBe("propose");
    }
  });

  it("lists exactly the changes ADR-0005 and ADR-0014 make always Proposals", () => {
    expect([...ALWAYS_PROPOSALS].sort()).toEqual(
      ["addEventForSomeoneElse", "assignChore", "assignTaskToSomeoneElse", "changeReward", "delete", "messageChildBeyondReminder"].sort(),
    );
  });
});

describe("decide for a Child", () => {
  const child = { area: "choresAndRewards", child: true } as const;

  it("lets a Child at Act only do their own part in Chores and Rewards, and makes the rest Proposals", () => {
    expect(decide("member", "act", "doOwn", child)).toBe("allow");
    for (const change of ["add", "edit", ...ALWAYS_PROPOSALS] as Change[]) {
      expect(decide("member", "act", change, child)).toBe("propose");
    }
  });

  it("holds for a Child's Agent too, on top of the fixed list", () => {
    expect(decide("agent", "act", "doOwn", child)).toBe("allow");
    expect(decide("agent", "act", "add", child)).toBe("propose");
    expect(decide("agent", "act", "assignChore", child)).toBe("propose");
  });

  it("lets a Child at Act only do their own part in Training too", () => {
    const training = { area: "training", child: true } as const;
    expect(decide("member", "act", "doOwn", training)).toBe("allow");
    for (const change of ["add", "edit", "delete"] as Change[]) expect(decide("member", "act", change, training)).toBe("propose");
    expect(decide("member", "act", "add", { area: "training", child: false })).toBe("allow");
  });

  it("makes a Child's delete in Health a Proposal, and a Parent's not", () => {
    const health = { area: "health", child: true } as const;
    expect(decide("member", "act", "doOwn", health)).toBe("allow");
    for (const change of ["add", "edit", "delete"] as Change[]) expect(decide("member", "act", change, health)).toBe("propose");
    expect(decide("member", "act", "delete", { area: "health", child: false })).toBe("allow");
  });

  it("lets a Child at Act only do their own part in the Calendar, and a Parent anything", () => {
    const calendar = { area: "calendar", child: true } as const;
    expect(decide("member", "act", "doOwn", calendar)).toBe("allow");
    for (const change of ["add", "edit", ...ALWAYS_PROPOSALS] as Change[]) {
      expect(decide("member", "act", change, calendar)).toBe("propose");
      expect(decide("member", "act", change, { area: "calendar", child: false })).toBe("allow");
    }
  });

  it("lets a Child at Act only do their own part in Tasks, and a Parent anything", () => {
    const tasks = { area: "tasks", child: true } as const;
    expect(decide("member", "act", "doOwn", tasks)).toBe("allow");
    for (const change of ["add", "edit", ...ALWAYS_PROPOSALS] as Change[]) {
      expect(decide("member", "act", change, tasks)).toBe("propose");
      expect(decide("member", "act", change, { area: "tasks", child: false })).toBe("allow");
    }
  });

  it("lets a Child at Act only do their own part in Food, and a Parent anything", () => {
    const food = { area: "food", child: true } as const;
    expect(decide("member", "act", "doOwn", food)).toBe("allow");
    expect(decide("agent", "act", "doOwn", food)).toBe("allow");
    for (const change of ["add", "edit", ...ALWAYS_PROPOSALS] as Change[]) {
      expect(decide("member", "act", change, food)).toBe("propose");
      expect(decide("agent", "act", change, food)).toBe("propose");
      expect(decide("member", "act", change, { area: "food", child: false })).toBe("allow");
    }
  });

  it("lets a Child at Act only do their own part in Meetings, and a Parent anything", () => {
    const meetings = { area: "meetings", child: true } as const;
    expect(decide("member", "act", "doOwn", meetings)).toBe("allow");
    for (const change of ["add", "edit", ...ALWAYS_PROPOSALS] as Change[]) {
      expect(decide("member", "act", change, meetings)).toBe("propose");
      expect(decide("member", "act", change, { area: "meetings", child: false })).toBe("allow");
    }
  });

  it("lets a Child at Act only do their own part in Notes, and a Parent anything", () => {
    const notes = { area: "notes", child: true } as const;
    expect(decide("member", "act", "doOwn", notes)).toBe("allow");
    for (const change of ["add", "edit", ...ALWAYS_PROPOSALS] as Change[]) {
      expect(decide("member", "act", change, notes)).toBe("propose");
      expect(decide("member", "act", change, plain)).toBe("allow");
    }
  });

  it("still refuses at See and proposes everything at Suggest", () => {
    expect(decide("member", "see", "doOwn", child)).toBe("refuse");
    expect(decide("member", "suggest", "doOwn", child)).toBe("propose");
    expect(decide("member", "act", "read", child)).toBe("allow");
  });

  it("changes nothing for a Parent", () => {
    expect(decide("member", "act", "add", { area: "choresAndRewards", child: false })).toBe("allow");
    expect(decide("agent", "act", "add", { area: "choresAndRewards", child: false })).toBe("allow");
  });
});

describe("effectiveLevel", () => {
  it("never lets an Agent do more than its Member may", () => {
    expect(effectiveLevel("act", "see")).toBe("see");
    expect(effectiveLevel("suggest", "act")).toBe("suggest");
    expect(effectiveLevel("act", "off")).toBe("off");
    expect(effectiveLevel("see", "suggest")).toBe("see");
  });
});
