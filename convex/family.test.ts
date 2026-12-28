import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { normalizeEmail } from "./lib/email";
import { worksOut } from "./lib/healthRules";
import { dayOf } from "./lib/repeat";
import { readAgain } from "./lib/shopping";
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

describe("activity after a Member leaves", () => {
  it("still names a removed Parent as the one who made a change", async () => {
    const t = newTest();
    const { asParent, parentId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.members.add, { name: "Alex", email: "alex@example.org", role: "parent" });
    await asParent.mutation(api.members.add, { name: "Robin", email: "robin@example.org", role: "child" });
    await t.run(async (ctx) => {
      const alex = await ctx.db.query("members").withIndex("by_email", (q) => q.eq("email", "alex@example.org")).unique();
      await ctx.db.patch("members", alex!._id, { workosUserId: "user_alex" });
    });
    await t.withIdentity({ subject: "user_alex" }).mutation(api.members.remove, { memberId: parentId });
    const recent = await t.withIdentity({ subject: "user_alex" }).query(api.activity.recent, {});
    expect(recent.find((e) => e.subjectName === "Robin")).toMatchObject({ action: "member.added", actorName: "Pat" });
  });
});

describe("members.resetSignInByEmail", () => {
  it("does not record a second first sign-in when the Member links again", async () => {
    const t = newTest();
    const { childId } = await familyWithParentAndChild(t);
    await t.run(async (ctx) => ctx.db.patch("members", childId, { firstSignedInAt: 1 }));
    await t.mutation(internal.members.resetSignInByEmail, { email: "sam@example.org" });
    await t.mutation(internal.members.linkSignIn, { workosUserId: "user_sam_new", email: "sam@example.org" });
    const sam = await t.run(async (ctx) => ctx.db.get("members", childId));
    expect(sam).toMatchObject({ workosUserId: "user_sam_new", firstSignedInAt: 1 });
    const signIns = await t.run(async (ctx) => ctx.db.query("activity").collect());
    expect(signIns.filter((e) => e.action === "member.signedIn")).toEqual([]);
    // A reset from the CLI has no acting Member, but the Activity still shows it.
    expect(signIns.filter((e) => e.action === "member.signInReset")).toMatchObject([{ subjectName: "Sam" }]);
  });
});

describe("seed.preview", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("refuses to run where ALLOW_DEMO_SEED is not true", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "");
    await expect(t.mutation(internal.seed.preview, {})).rejects.toThrow("ALLOW_DEMO_SEED");
    expect(await t.run(async (ctx) => ctx.db.query("members").collect())).toEqual([]);
    expect(await t.run(async (ctx) => ctx.db.query("observations").collect())).toEqual([]);
  });

  it("seeds a made-up Family once, each Member with made-up Observations", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    const members = await t.run(async (ctx) => ctx.db.query("members").collect());
    expect(members).toHaveLength(4);
    const observations = await t.run(async (ctx) => ctx.db.query("observations").collect());
    expect(members.map((m) => observations.filter((o) => o.memberId === m._id).length)).toEqual([71, 30, 21, 55]);
    // One Baseline with an Alert to look at, and one without.
    const theirs = (m: (typeof members)[number], kind: string) => observations.flatMap(({ value, ...o }) => (o.memberId === m._id && o.kind === kind && value !== undefined ? [{ ...o, value }] : []));
    const [pat, , , robin] = members;
    const isNow = { timeZone: "UTC", now: Math.max(...observations.map((o) => o.at)) };
    expect(worksOut({ kind: "pulse", isChild: false, ...isNow }, theirs(pat, "pulse")).alerts).toMatchObject([{ side: "above" }]);
    expect(worksOut({ kind: "sleep", isChild: true, ...isNow }, theirs(robin, "sleep"))).toMatchObject({ baseline: {}, alerts: [] });
    // A Visit to come for the Overview, and one that it asks about.
    const visits = await t.run(async (ctx) => ctx.db.query("visits").collect());
    expect(members.map((m) => visits.filter((v) => v.memberId === m._id).length)).toEqual([3, 1, 2, 1]);
    expect(visits.filter((v) => v.memberId === pat._id).map((v) => [v.at > isNow.now, v.note !== undefined])).toEqual([[true, true], [false, false], [false, true]]);
    // Medications with a time and one without, taken for long enough that a
    // Dose is due at any time of the day.
    const medications = await t.run(async (ctx) => ctx.db.query("medications").collect());
    expect(members.map((m) => medications.filter((x) => x.memberId === m._id).map((x) => x.schedules[0].times.length))).toEqual([[2, 0, 1], [], [3], []]);
    // One is taken every other day, today among them.
    expect(medications.filter((x) => x.schedules[0].every).map((x) => x.schedules[0])).toMatchObject([{ days: [], every: { days: 2, first: dayOf(isNow.now, "America/New_York") } }]);
    expect(medications.every((x) => x.schedules[0].from < isNow.now - 7 * 24 * 60 * 60 * 1000)).toBe(true);
    // Something shared each way, once, and a Child's with a Parent's yes.
    const names = new Map(members.map((m) => [m._id, m.name]));
    const shares = await t.run(async (ctx) => ctx.db.query("healthShares").collect());
    expect(shares.map((s) => [s.ownerId, s.withId, s.byId].map((id) => names.get(id)))).toEqual([
      ["Pat Example", "Alex Example", "Pat Example"],
      ["Alex Example", "Pat Example", "Alex Example"],
      ["Sam Example", "Robin Example", "Pat Example"],
    ]);
    // The Activity names who joined, and nothing of anyone's Health.
    const actions = await t.run(async (ctx) => (await ctx.db.query("activity").collect()).map((e) => e.action));
    expect(actions).toEqual(["family.started", "member.added", "member.added", "member.added"]);
  });

  it("gives a made-up Family from before Health its Observations, and no more than once", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.seed.preview, {});
    // As an older preview is: no Observation yet. Someone turned Health Off
    // for Robin there, removed Alex, and added a Member of their own.
    const kept = await t.run(async (ctx) => {
      for (const o of await ctx.db.query("observations").collect()) await ctx.db.delete("observations", o._id);
      const members = await ctx.db.query("members").collect();
      const id = (email: string) => members.find((m) => m.email === email)!._id;
      await ctx.db.insert("access", { subjectKind: "member", memberId: id("robin@example.org"), area: "health", level: "off" });
      await ctx.db.delete("members", id("alex@example.org"));
      await ctx.db.insert("members", { name: "Dana", email: "dana@example.org", role: "parent" });
      return { pat: id("e2e-parent@example.org"), sam: id("e2e-child@example.org") };
    });
    const whose = async () => await t.run(async (ctx) => (await ctx.db.query("observations").collect()).map((o) => o.memberId));
    await t.mutation(internal.seed.preview, {});
    const seeded = await whose();
    expect([...new Set(seeded)].sort()).toEqual([kept.pat, kept.sam].sort());
    expect(seeded).toHaveLength(85);
    // Its Visits and Medications come on their own, so a preview from before
    // them gets them too.
    const visits = async () => (await t.run(async (ctx) => ctx.db.query("visits").collect())).length;
    const medications = async () => (await t.run(async (ctx) => ctx.db.query("medications").collect())).length;
    expect([await visits(), await medications()]).toEqual([7, 4]);
    await t.run(async (ctx) => {
      for (const v of await ctx.db.query("visits").collect()) await ctx.db.delete("visits", v._id);
      for (const m of await ctx.db.query("medications").collect()) await ctx.db.delete("medications", m._id);
    });
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    expect([await visits(), await medications()]).toEqual([5, 4]);
    expect(await whose()).toEqual(seeded);
    // None with a Member who is gone or has no Access to Health.
    await t.run(async (ctx) => {
      for (const s of await ctx.db.query("healthShares").collect()) await ctx.db.delete("healthShares", s._id);
    });
    await t.mutation(internal.seed.preview, {});
    expect(await t.run(async (ctx) => ctx.db.query("healthShares").collect())).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.db.query("activity").collect()).length)).toBe(4);
  });

  it("seeds made-up Tasks once, one shown in each way, for the Members who are there and use Tasks", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    // Still this day where the Family lives, and the next one by UTC.
    vi.useFakeTimers({ now: Date.parse("2027-01-04T23:00:00-05:00") });
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    const tasks = async () => await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((task) => task.projectId === undefined));
    expect((await tasks()).map((task) => task.shownTo)).toEqual(["parents", "owner", "everyone", "everyone", "everyone", "parents", "everyone", "owner", "everyone"]);
    const today = dayOf(Date.now(), "America/New_York");
    expect((await tasks()).map((task) => task.dueDay && task.dueDay - today)).toEqual([-2, 20, 0, 3, 1, 0, 1, undefined, undefined]);
    const trash = (await tasks()).find((task) => task.title === "Put the trash out")!;
    expect(await t.run(async (ctx) => await ctx.db.query("taskRepeats").collect())).toMatchObject([{ taskId: trash._id, every: "week", from: "due", firstDay: today + 1 }]);
    // As a preview from before Tasks is, where someone removed Alex and turned
    // Tasks Off for Sam.
    await t.run(async (ctx) => {
      for (const task of await ctx.db.query("tasks").collect()) await ctx.db.delete("tasks", task._id);
      const members = await ctx.db.query("members").collect();
      const id = (email: string) => members.find((m) => m.email === email)!._id;
      await ctx.db.delete("members", id("alex@example.org"));
      await ctx.db.insert("access", { subjectKind: "member", memberId: id("e2e-child@example.org"), area: "tasks", level: "off" });
    });
    await t.mutation(internal.seed.preview, {});
    expect((await tasks()).map((task) => task.title)).toEqual(["Renew the car insurance", "Birthday present for Alex", "Water the plants", "Fix the bike light"]);
  });

  it("seeds made-up Projects once, a Private one too, also where there are Tasks already", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.seed.preview, {});
    const seeded = async () =>
      await t.run(async (ctx) =>
        Promise.all(
          (await ctx.db.query("projects").collect()).map(async ({ _id, name, shownTo, sections, openCount }) => {
            const tasks = await ctx.db.query("tasks").withIndex("by_project_status_sort", (q) => q.eq("projectId", _id)).collect();
            return [name, shownTo, openCount, ...tasks.map((task) => [task.title, sections.find((s) => s.id === task.sectionId)?.name ?? null])];
          }),
        ),
      );
    const expected = [
      ["Paint the shed", "everyone", 4, ["Buy green paint", "Buy"], ["Sand the door", "Do"], ["Pick a color for the shelf", "Do"], ["Ask to borrow a ladder", null]],
      ["Alex's birthday", "owner", 1, ["Book the boat", null]],
    ];
    expect(await seeded()).toEqual(expected);
    await t.mutation(internal.seed.preview, {});
    expect(await seeded()).toEqual(expected);
    // As a preview from before Projects is, where someone turned Tasks Off for Sam.
    await t.run(async (ctx) => {
      for (const task of await ctx.db.query("tasks").collect()) if (task.projectId) await ctx.db.delete("tasks", task._id);
      for (const project of await ctx.db.query("projects").collect()) await ctx.db.delete("projects", project._id);
      const sam = (await ctx.db.query("members").collect()).find((m) => m.email === "e2e-child@example.org")!;
      await ctx.db.insert("access", { subjectKind: "member", memberId: sam._id, area: "tasks", level: "off" });
    });
    await t.mutation(internal.seed.preview, {});
    expect((await seeded()).map((project) => project.length - 3)).toEqual([2, 1]);
  });

  it("seeds a made-up Shopping List once, by the Members who are there and may add to it", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    const items = async () => await t.run(async (ctx) => (await ctx.db.query("shoppingItems").collect()).map(({ name, status }) => [name, status]));
    expect(await items()).toEqual([["Coffee", "away"], ["Oranges", "open"], ["Strawberry jam", "open"], ["Rice", "open"], ["Dish soap", "open"], ["Matches", "got"]]);
    expect(await t.run(async (ctx) => (await ctx.db.query("shoppingItems").collect()).map(({ timesBought }) => timesBought))).toEqual([3, 0, 0, 0, 0, 1]);
    const pat = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.email === "e2e-parent@example.org")!);
    expect(await t.run(async (ctx) => await readAgain(ctx, { kind: "member", member: pat }))).toEqual({ often: [expect.objectContaining({ name: "Coffee", amount: "a bag" })], leftOut: [] });
    // As the twin is, whose Family started before Coffee was in the seed, and where
    // a test put another Item on the list since.
    await t.run(async (ctx) => {
      const [coffee] = await ctx.db.query("shoppingItems").collect();
      const { _id, _creationTime, ...oranges } = (await ctx.db.query("shoppingItems").collect())[1];
      await ctx.db.delete("shoppingItems", coffee._id);
      await ctx.db.insert("shoppingItems", { ...oranges, name: "Plums", words: "plums" });
    });
    await t.mutation(internal.seed.preview, {});
    expect(await items()).toEqual([["Oranges", "open"], ["Strawberry jam", "open"], ["Rice", "open"], ["Dish soap", "open"], ["Matches", "got"], ["Plums", "open"], ["Coffee", "away"]]);
    expect((await t.run(async (ctx) => await readAgain(ctx, { kind: "member", member: pat }))).often).toEqual([expect.objectContaining({ name: "Coffee" })]);
    // As a preview from before Food is, where Sam may only see it.
    await t.run(async (ctx) => {
      for (const item of await ctx.db.query("shoppingItems").collect()) await ctx.db.delete("shoppingItems", item._id);
      const sam = (await ctx.db.query("members").collect()).find((m) => m.email === "e2e-child@example.org")!;
      await ctx.db.insert("access", { subjectKind: "member", memberId: sam._id, area: "food", level: "see" });
    });
    await t.mutation(internal.seed.preview, {});
    expect((await items()).map(([name]) => name)).toEqual(["Coffee", "Oranges", "Rice", "Dish soap", "Matches"]);
  });

  it("seeds made-up Recipes once, by the Members who are there and may add one", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    const recipes = async () => await t.run(async (ctx) => (await ctx.db.query("recipes").collect()).map(({ name }) => name));
    expect(await recipes()).toEqual(["Red lentil soup", "Banana pancakes", "Sheet-pan chicken"]);
    // As a preview from before the Recipes is, where Sam may only see them.
    await t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("recipes").collect()) await ctx.db.delete("recipes", _id);
      const sam = (await ctx.db.query("members").collect()).find((m) => m.email === "e2e-child@example.org")!;
      await ctx.db.insert("access", { subjectKind: "member", memberId: sam._id, area: "food", level: "see" });
    });
    await t.mutation(internal.seed.preview, {});
    expect(await recipes()).toEqual(["Red lentil soup", "Sheet-pan chicken"]);
  });

  it("seeds made-up Notes once, of the Members who are there and may write one", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    const notes = async () => await t.run(async (ctx) => (await ctx.db.query("notes").collect()).map(({ title, shownTo }) => [title, shownTo]));
    const parents = [["Sizes", "everyone"], ["For the sitter", "everyone"], ["What the plumber said", "parents"], ["Ideas for presents", "owner"]];
    expect(await notes()).toEqual([...parents, ["Books I want to read", "owner"]]);
    // As a preview from before the Notes is, where Sam may only see them.
    await t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("notes").collect()) await ctx.db.delete("notes", _id);
      const sam = (await ctx.db.query("members").collect()).find((m) => m.email === "e2e-child@example.org")!;
      await ctx.db.insert("access", { subjectKind: "member", memberId: sam._id, area: "notes", level: "see" });
    });
    await t.mutation(internal.seed.preview, {});
    expect(await notes()).toEqual(parents);
  });

  it("seeds a made-up agenda and the day of the Meeting once, by the Members who are there and may add to it", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    const agenda = async () => await t.run(async (ctx) => (await ctx.db.query("agendaItems").collect()).map(({ text, shownTo }) => [text, shownTo]));
    const days = async () => await t.run(async (ctx) => (await ctx.db.query("meetingSettings").collect()).map(({ weekday, minutes }) => [weekday, minutes]));
    const [movie, trip, bed] = [["Whose turn is it to pick the movie?", "everyone"], ["Where do we go on the first warm Saturday?", "everyone"], ["I want to go to bed half an hour later on Fridays", "parents"]];
    expect(await agenda()).toEqual([movie, trip, bed]);
    expect(await days()).toEqual([[0, 1020]]);
    // As a preview from before Meetings is, where Sam may only see it.
    await t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("agendaItems").collect()) await ctx.db.delete("agendaItems", _id);
      for (const { _id } of await ctx.db.query("meetingSettings").collect()) await ctx.db.delete("meetingSettings", _id);
      const sam = (await ctx.db.query("members").collect()).find((m) => m.email === "e2e-child@example.org")!;
      await ctx.db.insert("access", { subjectKind: "member", memberId: sam._id, area: "meetings", level: "see" });
    });
    await t.mutation(internal.seed.preview, {});
    expect(await agenda()).toEqual([movie, trip]);
    expect(await days()).toEqual([[0, 1020]]);
  });

  it("seeds a made-up Meeting that is over once, also where a later one is under way", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    const kept = async () =>
      await t.run(async (ctx) => {
        const [meetings, items, lines] = [await ctx.db.query("meetings").collect(), await ctx.db.query("meetingItems").collect(), await ctx.db.query("meetingLines").collect()];
        return [meetings.map(({ kind, endedAt }) => [kind, endedAt !== undefined]), items.map(({ isWordless }) => isWordless === true), lines.map(({ kind }) => kind)];
      });
    await t.mutation(internal.seed.preview, {});
    const past = [["family", true], ["parents", true]];
    const once = [past, [false, true, false, false], ["minute", "decision", "decision", "minute", "minute", "decision", "minute"]];
    expect(await kept()).toEqual(once);
    await t.mutation(internal.seed.preview, {});
    expect(await kept()).toEqual(once);
    // As a preview is where a test left a Meeting under way.
    await t.run(async (ctx) => {
      for (const table of ["meetings", "meetingItems", "meetingLines"] as const) for (const { _id } of await ctx.db.query(table).collect()) await ctx.db.delete(_id);
      await ctx.db.insert("meetings", { kind: "family", startedAt: Date.now(), lastChangeAt: Date.now(), current: "=end", step: 1 });
    });
    await t.mutation(internal.seed.preview, {});
    expect(await kept()).toEqual([[["family", false], ...past], ...once.slice(1)]);
  });

  it("leaves a started Family alone", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.family.start, { familyName: "The Testers", parentName: "Pat", parentEmail: "pat@example.org" });
    await t.mutation(internal.seed.preview, {});
    const members = await t.run(async (ctx) => ctx.db.query("members").collect());
    expect(members.map((m) => m.email)).toEqual(["pat@example.org"]);
    expect(await t.run(async (ctx) => ctx.db.query("observations").collect())).toEqual([]);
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
