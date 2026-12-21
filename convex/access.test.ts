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
    expect(await t.run(async (ctx) => ctx.db.query("access").collect())).toHaveLength(1);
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

describe("access.mine", () => {
  it("shows a Member their own Access and their Agent's", async () => {
    const t = newTest();
    const { asParent, asChild, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "health", level: "see" });
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "health", level: "act" });
    const mine = await asChild.query(api.access.mine, {});
    expect(mine.member.health).toBe("see");
    // Capped at what the Member has.
    expect(mine.agent.health).toBe("see");
    expect(mine.agent.food).toBe("off");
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
      expect(await requireAccess(ctx, caller, "tasks", "add")).toBe("allow");
    });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "tasks", level: "suggest" });
    await asChild.run(async (ctx) => {
      const caller = await getCaller(ctx);
      expect(await requireAccess(ctx, caller, "tasks", "add")).toBe("propose");
      expect(await requireAccess(ctx, caller, "tasks", "read")).toBe("allow");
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
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "food", level: "act" });
    await t.run(async (ctx) => {
      const child = (await ctx.db.get("members", childId))!;
      const agent = { kind: "agent" as const, member: child };
      expect(await levelFor(ctx, agent, "food")).toBe("act");
      expect(await requireAccess(ctx, agent, "food", "add")).toBe("allow");
      expect(await requireAccess(ctx, agent, "food", "delete")).toBe("propose");
      await expect(requireAccess(ctx, agent, "health", "read")).rejects.toMatchObject({ data: "No Access to Health" });
    });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "food", level: "see" });
    await t.run(async (ctx) => {
      const child = (await ctx.db.get("members", childId))!;
      expect(await levelFor(ctx, { kind: "agent", member: child }, "food")).toBe("see");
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
