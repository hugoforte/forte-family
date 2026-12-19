import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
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

describe("activity.recent", () => {
  it("is for Parents only", async () => {
    const t = newTest();
    const { asChild, asParent } = await familyWithParentAndChild(t);
    await expect(asChild.query(api.activity.recent, {})).rejects.toThrow("Only a Parent");
    expect(await asParent.query(api.activity.recent, {})).toEqual([]);
  });
});

describe("seed.preview", () => {
  it("seeds a made-up Family once and leaves a started Family alone", async () => {
    const t = newTest();
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    const members = await t.run(async (ctx) => ctx.db.query("members").collect());
    expect(members).toHaveLength(4);
  });
});
