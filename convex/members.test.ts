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
    const activity = await t.run(async (ctx) => ctx.db.query("activity").collect());
    expect(activity).toEqual([expect.objectContaining({ action: "member.added", actorId: parentId, subjectName: "Robin" })]);
  });

  it("explains a bad email address or name in a message production keeps", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    await expect(
      asParent.mutation(api.members.add, { name: "Robin", email: "robin at example", role: "child" }),
    ).rejects.toMatchObject({ data: "That is not an email address" });
    await expect(
      asParent.mutation(api.members.add, { name: "x".repeat(81), email: "robin@example.org", role: "child" }),
    ).rejects.toMatchObject({ data: "A name is at most 80 characters" });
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
    ).rejects.toMatchObject({ data: "A Member with that email address already exists" });
  });
});

describe("members.viewer", () => {
  it("is the signed-in Member, or null for a sign-in that is no Member", async () => {
    const t = newTest();
    const { asChild, asStranger, childId } = await familyWithParentAndChild(t);
    expect(await asChild.query(api.members.viewer, {})).toMatchObject({ _id: childId, role: "child" });
    expect(await asStranger.query(api.members.viewer, {})).toBeNull();
    expect(await t.query(api.members.viewer, {})).toBeNull();
  });
});

describe("members.remove", () => {
  it("lets a Parent remove a Child and records it", async () => {
    const t = newTest();
    const { asParent, childId, parentId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.members.remove, { memberId: childId });
    expect(await t.run(async (ctx) => ctx.db.get("members", childId))).toBeNull();
    const activity = await t.run(async (ctx) => ctx.db.query("activity").collect());
    expect(activity).toEqual([
      expect.objectContaining({ action: "member.removed", actorId: parentId, subjectId: childId, subjectName: "Sam" }),
    ]);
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
    expect(linked).toEqual({ status: "linked", memberId: id });
    expect(await t.run(async (ctx) => ctx.db.get("members", id))).toMatchObject({ workosUserId: "user_robin" });
  });

  it("refuses to relink a Member linked to another sign-in, and says so", async () => {
    const t = newTest();
    const { childId } = await familyWithParentAndChild(t);
    const linked = await t.mutation(internal.members.linkSignIn, { workosUserId: "user_other", email: "sam@example.org" });
    expect(linked).toEqual({ status: "linkedToAnotherSignIn" });
    expect(await t.run(async (ctx) => ctx.db.get("members", childId))).toMatchObject({ workosUserId: "user_child" });
  });

  it("says no Member has an address no Member has", async () => {
    const t = newTest();
    expect(await t.mutation(internal.members.linkSignIn, { workosUserId: "u", email: "x@example.org" })).toEqual({
      status: "notMember",
    });
  });
});

describe("members.resetSignIn", () => {
  it("lets a Parent reset a Member's sign-in, records it, and the next sign-in links", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await t.run(async (ctx) => ctx.db.patch("members", childId, { firstSignedInAt: 1 }));

    await asParent.mutation(api.members.resetSignIn, { memberId: childId });

    const sam = await t.run(async (ctx) => ctx.db.get("members", childId));
    expect(sam?.workosUserId).toBeUndefined();
    expect((await asParent.query(api.members.list, {}))[1]).toMatchObject({
      name: "Sam",
      signedIn: false,
      signedInBefore: true,
    });
    const recent = await asParent.query(api.activity.recent, {});
    expect(recent[0]).toMatchObject({ action: "member.signInReset", actorName: "Pat", subjectName: "Sam" });

    const linked = await t.mutation(internal.members.linkSignIn, { workosUserId: "user_sam_new", email: "sam@example.org" });
    expect(linked).toEqual({ status: "linked", memberId: childId });
    // A Parent sees which sign-in took the link after the reset.
    const after = await asParent.query(api.activity.recent, {});
    expect(after[0]).toMatchObject({ action: "member.signedInAgain", subjectName: "Sam" });
  });

  it("tells a Parent when the sign-in is already reset", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await t.run(async (ctx) => ctx.db.patch("members", childId, { firstSignedInAt: 1 }));
    await asParent.mutation(api.members.resetSignIn, { memberId: childId });
    await expect(asParent.mutation(api.members.resetSignIn, { memberId: childId })).rejects.toMatchObject({
      data: "The sign-in of Sam is already reset",
    });
  });

  it("refuses a Child", async () => {
    const t = newTest();
    const { asChild, parentId } = await familyWithParentAndChild(t);
    await expect(asChild.mutation(api.members.resetSignIn, { memberId: parentId })).rejects.toThrow("Only a Parent");
  });

  it("refuses a Parent's own sign-in, which they are using", async () => {
    const t = newTest();
    const { asParent, parentId } = await familyWithParentAndChild(t);
    await expect(asParent.mutation(api.members.resetSignIn, { memberId: parentId })).rejects.toMatchObject({
      data: "A Parent cannot reset their own sign-in",
    });
  });

  it("refuses a Member who has not signed in, and records nothing", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const robin = await t.run(async (ctx) =>
      ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }),
    );
    await expect(asParent.mutation(api.members.resetSignIn, { memberId: robin })).rejects.toMatchObject({
      data: "Robin has not signed in yet",
    });
    expect(await t.run(async (ctx) => ctx.db.query("activity").collect())).toEqual([]);
  });

  it("from the CLI, refuses a Member with no sign-in, and records nothing", async () => {
    const t = newTest();
    await familyWithParentAndChild(t);
    await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }));
    await expect(t.mutation(internal.members.resetSignInByEmail, { email: "robin@example.org" })).rejects.toThrow(
      "has not signed in",
    );
    expect(await t.run(async (ctx) => ctx.db.query("activity").collect())).toEqual([]);
  });
});

describe("members.linkCurrentMember", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  // Robin is a Member who has not signed in yet; WorkOS answers with `user`.
  async function robinSignsIn(user: object | Response) {
    const t = newTest();
    const id = await t.run(async (ctx) =>
      ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }),
    );
    vi.stubEnv("WORKOS_API_KEY", "sk_test_fake");
    vi.stubGlobal("fetch", vi.fn(async () => (user instanceof Response ? user : new Response(JSON.stringify(user)))));
    const result = t.withIdentity({ subject: "user_robin" }).action(api.members.linkCurrentMember, {});
    const robin = async () => await t.run(async (ctx) => ctx.db.get("members", id));
    return { id, result, robin };
  }

  it("links a verified email address", async () => {
    const { id, result, robin } = await robinSignsIn({ email: "Robin@example.org", email_verified: true });
    expect(await result).toEqual({ status: "linked", memberId: id });
    expect(await robin()).toMatchObject({ workosUserId: "user_robin" });
  });

  it("links nothing for an unverified email address", async () => {
    const { result, robin } = await robinSignsIn({ email: "robin@example.org", email_verified: false });
    expect(await result).toEqual({ status: "notMember" });
    expect((await robin())?.workosUserId).toBeUndefined();
  });

  it("links nothing for a user without an email address", async () => {
    const { result, robin } = await robinSignsIn({ email_verified: true });
    expect(await result).toEqual({ status: "notMember" });
    expect((await robin())?.workosUserId).toBeUndefined();
  });

  it("fails, rather than calling the sign-in no Member, when WorkOS fails", async () => {
    const { result, robin } = await robinSignsIn(new Response("unavailable", { status: 503 }));
    await expect(result).rejects.toThrow("503");
    expect((await robin())?.workosUserId).toBeUndefined();
  });
});
