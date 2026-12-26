import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { DEFAULT_THEME, themeFor, type ThemeId } from "./lib/themes";
import { familyWithParentAndChild, newTest } from "./test.setup";

const REFUSED = "Validator error";

describe("themeFor", () => {
  it("is the Member's own, else the Family's, else the first one", () => {
    expect(themeFor("rooms", "sticker-chart")).toBe("rooms");
    expect(themeFor(undefined, "rooms")).toBe("rooms");
    expect(themeFor(undefined, undefined)).toBe(DEFAULT_THEME);
  });

  it("reads an id this version does not know as not picked", () => {
    expect(themeFor("treehouse", "rooms")).toBe("rooms");
    expect(themeFor("treehouse", "constructor")).toBe(DEFAULT_THEME);
  });
});

describe("members.setTheme", () => {
  it("sets the signed-in Member's own theme and nobody else's, a Child's too", async () => {
    const t = newTest();
    const { asChild, asParent, childId, parentId } = await familyWithParentAndChild(t);
    await asChild.mutation(api.members.setTheme, { theme: "rooms" });
    expect((await asChild.query(api.members.viewer, {}))?.theme).toBe("rooms");
    expect((await asParent.query(api.members.viewer, {}))?.theme).toBeUndefined();
    // There is no way to name another Member, for a Parent neither.
    await expect(asParent.mutation(api.members.setTheme, { theme: "rooms", memberId: childId } as { theme: ThemeId })).rejects.toThrow(REFUSED);
    expect(await t.run(async (ctx) => await ctx.db.get("members", parentId))).not.toHaveProperty("theme");
  });

  it("takes the choice back, so the Member has the Family's again", async () => {
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    await asChild.mutation(api.members.setTheme, { theme: "rooms" });
    await asChild.mutation(api.members.setTheme, { theme: null });
    expect(await t.run(async (ctx) => Object.keys((await ctx.db.get("members", childId))!))).not.toContain("theme");
  });

  it("refuses a theme it does not know, and anyone who is no Member", async () => {
    const t = newTest();
    const { asChild, asStranger } = await familyWithParentAndChild(t);
    await expect(asChild.mutation(api.members.setTheme, { theme: "treehouse" as ThemeId })).rejects.toThrow(REFUSED);
    await expect(asStranger.mutation(api.members.setTheme, { theme: "rooms" })).rejects.toThrow("not a Member");
    await expect(t.mutation(api.members.setTheme, { theme: "rooms" })).rejects.toThrow("not a Member");
  });

  it("is told to the Member only", async () => {
    const t = newTest();
    const { asChild, asParent } = await familyWithParentAndChild(t);
    await asChild.mutation(api.members.setTheme, { theme: "rooms" });
    for (const member of await asParent.query(api.members.list, {})) expect(member).not.toHaveProperty("theme");
  });
});

describe("family.setTheme", () => {
  it("is a Parent's to set, and every Member sees it", async () => {
    const t = newTest();
    const { asChild, asParent, asStranger } = await familyWithParentAndChild(t);
    for (const other of [asChild, asStranger, t]) await expect(other.mutation(api.family.setTheme, { theme: "rooms" })).rejects.toThrow(/Only a Parent|not a Member/);
    expect(await asChild.query(api.family.get, {})).toEqual({ name: "Test Family" });
    await asParent.mutation(api.family.setTheme, { theme: "rooms" });
    expect(await asChild.query(api.family.get, {})).toEqual({ name: "Test Family", theme: "rooms" });
  });

  it("leaves the Members' own choices alone", async () => {
    const t = newTest();
    const { asChild, asParent } = await familyWithParentAndChild(t);
    await asChild.mutation(api.members.setTheme, { theme: "sticker-chart" });
    await asParent.mutation(api.family.setTheme, { theme: "rooms" });
    expect((await asChild.query(api.members.viewer, {}))?.theme).toBe("sticker-chart");
    expect((await asParent.query(api.members.viewer, {}))?.theme).toBeUndefined();
  });

  it("refuses a theme it does not know", async () => {
    const { asParent } = await familyWithParentAndChild(newTest());
    await expect(asParent.mutation(api.family.setTheme, { theme: "treehouse" as ThemeId })).rejects.toThrow(REFUSED);
  });
});

// Convex checks every stored document against the schema on each deploy, so
// what is stored must stay valid when a theme comes or goes.
describe("what is stored", () => {
  it("is valid with no theme, as every row was before there were themes, and with one this version does not know", async () => {
    const t = newTest();
    const { asChild, asParent, childId } = await familyWithParentAndChild(t);
    expect((await asChild.query(api.members.viewer, {}))?.name).toBe("Sam");
    await t.run(async (ctx) => {
      await ctx.db.patch("members", childId, { theme: "treehouse" });
      await ctx.db.patch("family", (await ctx.db.query("family").first())!._id, { theme: "treehouse" });
    });
    // The app is given it as it is, and reads it as not picked (themeFor).
    expect((await asChild.query(api.members.viewer, {}))?.theme).toBe("treehouse");
    expect(await asParent.query(api.family.get, {})).toEqual({ name: "Test Family", theme: "treehouse" });
  });
});
