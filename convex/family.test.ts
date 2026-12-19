import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { normalizeEmail } from "./lib/email";
import { familyWithParentAndChild, newTest } from "./test.setup";

describe("family.start", () => {
  it("names the Family and adds its first Parent once", async () => {
    const t = newTest();
    await t.mutation(internal.family.start, { familyName: "The Testers", parentName: "Pat", parentEmail: "Pat@example.org" });
    const parent = await t.run(async (ctx) => ctx.db.query("members").first());
    expect(parent).toMatchObject({ email: "pat@example.org", role: "parent" });
    await expect(
      t.mutation(internal.family.start, { familyName: "Again", parentName: "X", parentEmail: "x@example.org" }),
    ).rejects.toThrow("already started");
  });
});

describe("family.get", () => {
  it("gives every Member the Family's name and refuses anyone else", async () => {
    const t = newTest();
    const { asChild, asStranger } = await familyWithParentAndChild(t);
    expect(await asChild.query(api.family.get, {})).toEqual({ name: "Test Family" });
    await expect(asStranger.query(api.family.get, {})).rejects.toThrow("not a Member");
    await expect(t.query(api.family.get, {})).rejects.toThrow("not a Member");
  });
});

describe("activity.recent", () => {
  it("is for Parents only", async () => {
    const t = newTest();
    const { asChild, asParent } = await familyWithParentAndChild(t);
    await expect(asChild.query(api.activity.recent, {})).rejects.toThrow("Only a Parent");
    expect(await asParent.query(api.activity.recent, {})).toEqual([]);
  });

  it("lists the newest change first, with who made it", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const robinId = await asParent.mutation(api.members.add, { name: "Robin", email: "robin@example.org", role: "child" });
    await asParent.mutation(api.members.remove, { memberId: robinId });
    const recent = await asParent.query(api.activity.recent, {});
    expect(recent.map(({ action, actorName, subjectName }) => ({ action, actorName, subjectName }))).toEqual([
      { action: "member.removed", actorName: "Pat", subjectName: "Robin" },
      { action: "member.added", actorName: "Pat", subjectName: "Robin" },
    ]);
  });
});

describe("seed.preview", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuses to run where ALLOW_DEMO_SEED is not true", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "");
    await expect(t.mutation(internal.seed.preview, {})).rejects.toThrow("ALLOW_DEMO_SEED");
    expect(await t.run(async (ctx) => ctx.db.query("members").collect())).toEqual([]);
  });

  it("seeds a made-up Family once", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    expect(await t.run(async (ctx) => ctx.db.query("members").collect())).toHaveLength(4);
  });

  it("leaves a started Family alone", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.family.start, { familyName: "The Testers", parentName: "Pat", parentEmail: "pat@example.org" });
    await t.mutation(internal.seed.preview, {});
    const members = await t.run(async (ctx) => ctx.db.query("members").collect());
    expect(members.map((m) => m.email)).toEqual(["pat@example.org"]);
  });
});

describe("normalizeEmail", () => {
  it("ignores case and surrounding space", () => {
    expect(normalizeEmail("  Pat@Example.ORG ")).toBe("pat@example.org");
  });

  it("does not fold a look-alike such as the Kelvin sign into an ASCII letter", () => {
    expect(normalizeEmail("Kid@example.org")).not.toBe("kid@example.org");
  });
});
