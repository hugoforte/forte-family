import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { getCaller, levelFor, requireAccess } from "./lib/access";

describe("access.forFamily", () => {
  it("shows a Parent every Member, every Member's Agent and the Family Agent, at their defaults", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const rows = await asParent.query(api.access.forFamily, {});
    expect(rows.map((r) => [r.label, r.editable, r.levels.health])).toEqual([
      ["Pat", false, "act"],
      ["Sam", true, "act"],
      ["Pat's Agent", true, "off"],
      ["Sam's Agent", true, "off"],
      ["The Family Agent", true, "off"],
    ]);
  });

  it("refuses a Child", async () => {
    const t = newTest();
    const { asChild } = await familyWithParentAndChild(t);
    await expect(asChild.query(api.access.forFamily, {})).rejects.toThrow("Only a Parent");
  });
});

describe("access.set", () => {
  it("lets a Parent set an Agent's Access and records it", async () => {
    const t = newTest();
    const { asParent, childId, parentId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "health", level: "see" });
    const rows = await asParent.query(api.access.forFamily, {});
    expect(rows.find((r) => r.label === "Sam's Agent")?.levels.health).toBe("see");
    const activity = await t.run(async (ctx) => ctx.db.query("activity").collect());
    expect(activity).toEqual([
      expect.objectContaining({
        action: "access.changed",
        actorId: parentId,
        subjectName: "Sam",
        accessSubject: "agent",
        area: "health",
        level: "see",
      }),
    ]);
  });

  it("changes a Child's Access and the Family Agent's, keeping one row each", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "food", level: "suggest" });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "food", level: "see" });
    await asParent.mutation(api.access.set, { subject: { kind: "familyAgent" }, area: "meetings", level: "act" });
    const rows = await asParent.query(api.access.forFamily, {});
    expect(rows.find((r) => r.label === "Sam")?.levels.food).toBe("see");
    expect(rows.find((r) => r.label === "The Family Agent")?.levels.meetings).toBe("act");
    const stored = await t.run(async (ctx) => ctx.db.query("access").collect());
    expect(stored).toHaveLength(2);
  });

  it("records nothing when the level does not change, a default included", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "health", level: "off" });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "health", level: "act" });
    await asParent.mutation(api.access.set, { subject: { kind: "familyAgent" }, area: "health", level: "off" });
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "food", level: "see" });
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "food", level: "see" });
    expect(await t.run(async (ctx) => ctx.db.query("activity").collect())).toHaveLength(1);
    expect(await t.run(async (ctx) => [...(await ctx.db.query("access").collect()), ...(await ctx.db.query("agentAreas").collect())])).toHaveLength(1);
  });

  it("sets a Parent's Agent, which acts at what it is set to", async () => {
    const t = newTest();
    const { asParent, parentId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: parentId }, area: "health", level: "act" });
    const row = (await asParent.query(api.access.forFamily, {})).find((r) => r.label === "Pat's Agent");
    expect(row?.levels.health).toBe("act");
    expect(row?.actsAs?.health).toBe("act");
  });

  it("shows what an Agent acts as when its Member has less", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "health", level: "act" });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "health", level: "see" });
    const row = (await asParent.query(api.access.forFamily, {})).find((r) => r.label === "Sam's Agent");
    expect(row?.levels.health).toBe("act");
    expect(row?.actsAs?.health).toBe("see");
  });

  it("refuses to limit a Parent, whose Access is always Act", async () => {
    const t = newTest();
    const { asParent, parentId } = await familyWithParentAndChild(t);
    await expect(
      asParent.mutation(api.access.set, { subject: { kind: "member", memberId: parentId }, area: "health", level: "see" }),
    ).rejects.toMatchObject({ data: "A Parent always has Act in every Area" });
  });

  it("refuses a Child, and a Member who is gone", async () => {
    const t = newTest();
    const { asParent, asChild, childId } = await familyWithParentAndChild(t);
    await expect(
      asChild.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "health", level: "act" }),
    ).rejects.toThrow("Only a Parent");
    await t.run(async (ctx) => ctx.db.delete("members", childId));
    await expect(
      asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "health", level: "act" }),
    ).rejects.toMatchObject({ data: "That Member is no longer in the Family" });
  });
});

// A Parent could choose a level for an Agent in Food before an Agent could do anything
// there. On the day that it gets tools, that level lets nobody in.
describe("an Agent's Access to Food from before it had tools there", () => {
  async function setBefore(level: "see" | "suggest" | "act" = "act") {
    const t = newTest();
    const f = await familyWithParentAndChild(t);
    await t.run(async (ctx) => {
      for (const memberId of [f.parentId, f.childId]) await ctx.db.insert("access", { subjectKind: "agent", memberId, area: "food", level });
      await ctx.db.insert("access", { subjectKind: "agent", memberId: f.parentId, area: "tasks", level });
    });
    const levelOf = async (memberId: typeof f.parentId, area: "food" | "tasks" = "food") => await t.run(async (ctx) => await levelFor(ctx, { kind: "agent", member: (await ctx.db.get("members", memberId))! }, area));
    const rowOf = async (label: string) => (await f.asParent.query(api.access.forFamily, {})).find((r) => r.label === label)!;
    return { t, ...f, levelOf, rowOf };
  }

  it("counts as Off, whatever it is, and nothing changes in the other Areas", async () => {
    for (const level of ["see", "suggest", "act"] as const) {
      const { parentId, childId, levelOf, rowOf } = await setBefore(level);
      expect([level, await levelOf(parentId), await levelOf(childId), await levelOf(parentId, "tasks")]).toEqual([level, "off", "off", level]);
      expect(await rowOf("Pat's Agent")).toMatchObject({ levels: { food: level }, actsAs: { food: "off", tasks: level }, asksAgain: ["food"] });
      expect((await rowOf("Pat")).asksAgain).toBeUndefined();
    }
  });

  it("counts once a Parent sets it, to the same level too, for that Agent alone", async () => {
    const { t, asParent, parentId, childId, levelOf, rowOf } = await setBefore();
    for (let i = 0; i < 2; i++) await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: parentId }, area: "food", level: "act" });
    expect([await levelOf(parentId), await levelOf(childId)]).toEqual(["act", "off"]);
    expect((await rowOf("Pat's Agent")).asksAgain).toEqual([]);
    expect((await rowOf("Sam's Agent")).asksAgain).toEqual(["food"]);
    // Said once in the Activity, as any other change.
    expect(await t.run(async (ctx) => await ctx.db.query("activity").collect())).toEqual([expect.objectContaining({ action: "access.changed", area: "food", level: "act", subjectName: "Pat" })]);
    expect(await t.run(async (ctx) => await ctx.db.query("agentAreas").collect())).toHaveLength(1);
  });

  it("is a question no more once a Parent turns it Off, and a new level counts at once", async () => {
    const { asParent, childId, levelOf, rowOf } = await setBefore();
    const set = async (level: "off" | "see") => await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "food", level });
    await set("off");
    expect((await rowOf("Sam's Agent")).asksAgain).toEqual([]);
    expect(await levelOf(childId)).toBe("off");
    await set("see");
    expect(await levelOf(childId)).toBe("see");
  });

  // What the code before the tools does, which is there again after a revert: it finds the
  // row of a level, or makes one.
  it("is that of a Parent who says yes to the tools, until older code sets another one", async () => {
    const { t, asParent, childId, levelOf, rowOf } = await setBefore();
    const set = async (level: "off" | "see" | "act") => await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "food", level });
    const older = async (level: "off" | "see" | "act") =>
      await t.run(async (ctx) => {
        const row = await ctx.db.query("access").withIndex("by_subject", (q) => q.eq("subjectKind", "agent").eq("memberId", childId).eq("area", "food")).unique();
        if ((row?.level ?? "off") === level) return;
        if (row) await ctx.db.patch("access", row._id, { level });
        else await ctx.db.insert("access", { subjectKind: "agent", memberId: childId, area: "food", level });
      });
    await set("act");
    // It shows Off there, where an Agent has no tools, and so it is when nobody chose a level.
    await older("off");
    expect(await levelOf(childId)).toBe("act");
    for (const levels of [["act"], ["see"], ["see", "act"], ["see", "off", "act"], ["act", "off"]] as const) {
      await set("act");
      for (const level of levels) await older(level);
      const last = levels.at(-1);
      expect([levels, await levelOf(childId), (await rowOf("Sam's Agent")).levels.food, (await rowOf("Sam's Agent")).asksAgain]).toEqual([levels, "off", last, last === "off" ? [] : ["food"]]);
    }
    await set("see");
    expect([await levelOf(childId), (await rowOf("Sam's Agent")).levels.food]).toEqual(["see", "see"]);
  });

  it("is no change to write down where it is Off, and a Parent sets it Off", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "food", level: "off" });
    expect(await t.run(async (ctx) => [await ctx.db.query("activity").collect(), await ctx.db.query("agentAreas").collect()])).toEqual([[], []]);
  });

  it("goes with a Member who is removed", async () => {
    const { t, asParent, childId } = await setBefore();
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "food", level: "see" });
    await asParent.mutation(api.members.remove, { memberId: childId });
    expect(await t.run(async (ctx) => await ctx.db.query("agentAreas").collect())).toEqual([]);
  });
});

describe("members.remove", () => {
  it("deletes the removed Member's Access and their Agent's", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "food", level: "see" });
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "food", level: "act" });
    await asParent.mutation(api.access.set, { subject: { kind: "familyAgent" }, area: "food", level: "see" });
    await asParent.mutation(api.members.remove, { memberId: childId });
    const stored = await t.run(async (ctx) => ctx.db.query("access").collect());
    expect(stored).toEqual([expect.objectContaining({ subjectKind: "familyAgent" })]);
  });
});

describe("requireAccess", () => {
  it("allows a Child at their default Act, and makes a change a Proposal at Suggest", async () => {
    const t = newTest();
    const { asParent, asChild, childId } = await familyWithParentAndChild(t);
    await asChild.run(async (ctx) => {
      const caller = await getCaller(ctx);
      expect(await requireAccess(ctx, caller, "notes", "doOwn")).toBe("allow");
    });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "notes", level: "suggest" });
    await asChild.run(async (ctx) => {
      const caller = await getCaller(ctx);
      expect(await requireAccess(ctx, caller, "notes", "doOwn")).toBe("propose");
      expect(await requireAccess(ctx, caller, "notes", "read")).toBe("allow");
    });
  });

  it("refuses with the Area's name when Access does not allow it", async () => {
    const t = newTest();
    const { asParent, asChild, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "health", level: "off" });
    await asChild.run(async (ctx) => {
      const caller = await getCaller(ctx);
      await expect(requireAccess(ctx, caller, "health", "read")).rejects.toMatchObject({ data: "No Access to Health" });
    });
  });

  it("gives an Agent the lower of its own Access and its Member's, and the fixed list as Proposals", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "notes", level: "act" });
    await t.run(async (ctx) => {
      const child = (await ctx.db.get("members", childId))!;
      const agent = { kind: "agent" as const, member: child };
      expect(await levelFor(ctx, agent, "notes")).toBe("act");
      expect(await requireAccess(ctx, agent, "notes", "doOwn")).toBe("allow");
      expect(await requireAccess(ctx, agent, "notes", "delete")).toBe("propose");
      await expect(requireAccess(ctx, agent, "health", "read")).rejects.toMatchObject({ data: "No Access to Health" });
    });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "notes", level: "see" });
    await t.run(async (ctx) => {
      const child = (await ctx.db.get("members", childId))!;
      expect(await levelFor(ctx, { kind: "agent", member: child }, "notes")).toBe("see");
    });
  });

  it("always allows a Parent in the app", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    await asParent.run(async (ctx) => {
      const caller = await getCaller(ctx);
      expect(await requireAccess(ctx, caller, "health", "delete")).toBe("allow");
    });
  });
});
