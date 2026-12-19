import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { familyWithParentAndChild, newTest } from "./test.setup";

describe("members.list", () => {
  it("shows a Parent email addresses and who has signed in", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const list = await asParent.query(api.members.list, {});
    expect(list.map((m) => m.name)).toEqual(["Pat", "Sam"]);
    expect(list[1]).toMatchObject({ email: "sam@example.org", signedIn: true });
  });

  it("shows a Child names and roles only", async () => {
    const t = newTest();
    const { asChild } = await familyWithParentAndChild(t);
    const list = await asChild.query(api.members.list, {});
    expect(list[0]).toEqual({ _id: expect.any(String), name: "Pat", role: "parent" });
  });

  it("refuses a sign-in that is no Member", async () => {
    const t = newTest();
    const { asStranger } = await familyWithParentAndChild(t);
    await expect(asStranger.query(api.members.list, {})).rejects.toThrow("not a Member");
  });
});

describe("members.add", () => {
  it("lets a Parent add a Member and records it", async () => {
    const t = newTest();
    const { asParent, parentId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.members.add, { name: " Robin ", email: " Robin@Example.org ", role: "child" });
    const robin = await t.run(async (ctx) =>
      ctx.db.query("members").withIndex("by_email", (q) => q.eq("email", "robin@example.org")).unique(),
    );
    expect(robin).toMatchObject({ name: "Robin", role: "child" });
    const audit = await t.run(async (ctx) => ctx.db.query("activity").collect());
    expect(audit).toEqual([expect.objectContaining({ action: "member.added", actorId: parentId, subjectName: "Robin" })]);
  });

  it("refuses a Child", async () => {
    const t = newTest();
    const { asChild } = await familyWithParentAndChild(t);
    await expect(
      asChild.mutation(api.members.add, { name: "Robin", email: "robin@example.org", role: "child" }),
    ).rejects.toThrow("Only a Parent");
  });

  it("refuses an email address already in use", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    await expect(
      asParent.mutation(api.members.add, { name: "Sam again", email: "SAM@example.org", role: "child" }),
    ).rejects.toThrow("already exists");
  });
});

describe("members.remove", () => {
  it("lets a Parent remove a Child", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.members.remove, { memberId: childId });
    expect(await t.run(async (ctx) => ctx.db.get("members", childId))).toBeNull();
  });

  it("keeps a Parent from removing themselves", async () => {
    const t = newTest();
    const { asParent, parentId } = await familyWithParentAndChild(t);
    await expect(asParent.mutation(api.members.remove, { memberId: parentId })).rejects.toThrow("themselves");
  });

  it("refuses a Child", async () => {
    const t = newTest();
    const { asChild, parentId } = await familyWithParentAndChild(t);
    await expect(asChild.mutation(api.members.remove, { memberId: parentId })).rejects.toThrow("Only a Parent");
  });
});

describe("members.linkSignIn", () => {
  it("links a first sign-in to the Member with that email address", async () => {
    const t = newTest();
    const id = await t.run(async (ctx) =>
      ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }),
    );
    const linked = await t.mutation(internal.members.linkSignIn, { workosUserId: "user_robin", email: "Robin@example.org" });
    expect(linked).toBe(id);
    expect(await t.run(async (ctx) => ctx.db.get("members", id))).toMatchObject({ workosUserId: "user_robin" });
  });

  it("refuses to relink a Member linked to another sign-in", async () => {
    const t = newTest();
    await familyWithParentAndChild(t);
    const linked = await t.mutation(internal.members.linkSignIn, { workosUserId: "user_other", email: "sam@example.org" });
    expect(linked).toBeNull();
  });

  it("returns null for an address no Member has", async () => {
    const t = newTest();
    expect(await t.mutation(internal.members.linkSignIn, { workosUserId: "u", email: "x@example.org" })).toBeNull();
  });
});

describe("members.linkCurrentMember", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("links only a verified email address", async () => {
    const t = newTest();
    await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }));
    vi.stubEnv("WORKOS_API_KEY", "sk_test_fake");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ email: "robin@example.org", email_verified: false }))),
    );
    const asRobin = t.withIdentity({ subject: "user_robin" });
    expect(await asRobin.action(api.members.linkCurrentMember, {})).toBeNull();
  });

  it("links a verified email address", async () => {
    const t = newTest();
    const id = await t.run(async (ctx) =>
      ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }),
    );
    vi.stubEnv("WORKOS_API_KEY", "sk_test_fake");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ email: "robin@example.org", email_verified: true })));
    vi.stubGlobal("fetch", fetchMock);
    const asRobin = t.withIdentity({ subject: "user_robin" });
    expect(await asRobin.action(api.members.linkCurrentMember, {})).toBe(id);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.workos.com/user_management/users/user_robin",
      expect.objectContaining({ headers: { Authorization: "Bearer sk_test_fake" } }),
    );
  });
});
