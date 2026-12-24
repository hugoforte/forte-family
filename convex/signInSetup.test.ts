import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ensureWorkosUser } from "./lib/workosUsers";
import { GIVE_UP_AFTER_MS } from "./signInSetup";
import { familyWithParentAndChild, newTest } from "./test.setup";

type Call = { method: string; url: URL; body: Record<string, unknown> | undefined; signal: AbortSignal | null | undefined };

// WorkOS's users, in memory, as its API reference describes them: GET lists
// the users with an address, POST makes one and refuses an address in use.
// `before` answers a call instead of WorkOS, or throws; `after` runs once
// WorkOS has done what it was asked, so throwing there loses the answer.
function fakeWorkos(emails: string[] = []) {
  const workos = {
    emails: [...emails],
    calls: [] as Call[],
    before: undefined as ((call: Call) => Response | undefined | Promise<Response | undefined>) | undefined,
    after: undefined as ((call: Call) => void) | undefined,
    posts: () => workos.calls.filter((c) => c.method === "POST"),
  };
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const call: Call = {
      method: init.method ?? "GET",
      url: new URL(input),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      signal: init.signal,
    };
    workos.calls.push(call);
    if (`${call.url.origin}${call.url.pathname}` !== "https://api.workos.com/user_management/users") throw new Error("Not WorkOS's users");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer sk_made_up");
    const instead = await workos.before?.(call);
    if (instead) return instead;
    let response: Response;
    if (call.method === "GET") {
      const email = call.url.searchParams.get("email");
      response = answer(200, { object: "list", data: workos.emails.filter((e) => e === email).map((e) => ({ object: "user", id: `user_${e}`, email: e })) });
    } else if (call.method === "POST") {
      const email = String(call.body?.email).trim().toLowerCase();
      if (workos.emails.includes(email)) response = answer(400, { code: "user_creation_error", message: `${email} is in use` });
      else {
        workos.emails.push(email);
        response = answer(201, { object: "user", id: `user_${email}`, email, email_verified: false });
      }
    } else throw new Error(`Unexpected ${call.method}`);
    workos.after?.(call);
    return response;
  });
  return workos;
}

const down = () => new Response("robin@example.org is unavailable", { status: 503 });
const robin = { name: "Robin", email: "robin@example.org", role: "child" } as const;
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-20T12:00:00Z") });
  vi.stubEnv("WORKOS_API_KEY", "sk_made_up");
  logged = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  // Whatever went wrong, no log names the person.
  for (const args of logged.mock.calls) expect(args.join(" ")).not.toMatch(/robin|example\.org/i);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

type Test = ReturnType<typeof newTest>;
type AsMember = Awaited<ReturnType<typeof familyWithParentAndChild>>["asParent"];

// Runs what is scheduled for now, and not the job that ends a try.
async function settle(t: Test) {
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
}

async function setupOf(as: AsMember, memberId: Id<"members">) {
  return (await as.query(api.members.list, {})).find((m) => m._id === memberId)?.signInSetup;
}

const membersNamed = async (t: Test, name: string) => (await t.run(async (ctx) => ctx.db.query("members").collect())).filter((m) => m.name === name);

describe("adding a Member", () => {
  it("makes a WorkOS user with their email address, and nothing else about them", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.members.add, { ...robin, email: " Robin@Example.org " });
    expect(await setupOf(asParent, id)).toEqual({ status: "running" });
    // The mutation itself calls no one: nothing is asked of WorkOS for an add that did not commit.
    expect(workos.calls).toEqual([]);

    await settle(t);
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(workos.emails).toEqual(["robin@example.org"]);
    // No name, and not marked verified: the person proves the address when they sign in.
    expect(workos.posts().map((c) => c.body)).toEqual([{ email: "robin@example.org" }]);
    expect(workos.calls.every((c) => c.signal instanceof AbortSignal)).toBe(true);

    // The job that ends a try leaves a finished one alone.
    vi.advanceTimersByTime(GIVE_UP_AFTER_MS);
    await t.finishInProgressScheduledFunctions();
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
  });

  it("uses the WorkOS user who has the address already", async () => {
    const workos = fakeWorkos(["robin@example.org"]);
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.members.add, robin);
    await settle(t);
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(workos.posts()).toEqual([]);
    expect(workos.emails).toEqual(["robin@example.org"]);
  });

  it("finds an address with a plus sign as it is", async () => {
    const workos = fakeWorkos(["robin+family@example.org"]);
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.members.add, { ...robin, email: "robin+family@example.org" });
    await settle(t);
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(workos.posts()).toEqual([]);
  });

  it("does not take someone else's WorkOS user for theirs", async () => {
    const workos = fakeWorkos();
    // As if WorkOS ignored the filter.
    workos.before = (c) => (c.method === "GET" ? Response.json({ data: [{ email: "pat@example.org" }] }) : undefined);
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    await asParent.mutation(api.members.add, robin);
    await settle(t);
    expect(workos.emails).toEqual(["robin@example.org"]);
  });

  it("adds one Member and one user when both Parents add the same person, or one taps twice", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    await t.run(async (ctx) => ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent", workosUserId: "user_alex" }));
    const asAlex = t.withIdentity({ subject: "user_alex" });
    const added = await Promise.allSettled([
      asParent.mutation(api.members.add, robin),
      asAlex.mutation(api.members.add, robin),
      asParent.mutation(api.members.add, robin),
    ]);
    expect(added.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of added) if (r.status === "rejected") expect(r.reason).toMatchObject({ data: "A Member with that email address already exists" });
    await settle(t);
    expect(await membersNamed(t, "Robin")).toHaveLength(1);
    expect(workos.emails).toEqual(["robin@example.org"]);
    expect(workos.posts()).toHaveLength(1);
  });

  it("makes no user for an add that is refused", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent, asChild } = await familyWithParentAndChild(t);
    await expect(asChild.mutation(api.members.add, robin)).rejects.toThrow("Only a Parent");
    // Every Member needs an address, a Child too (ADR-0003), so there is none without one.
    await expect(asParent.mutation(api.members.add, { ...robin, email: " " })).rejects.toMatchObject({ data: "That is not an email address" });
    await settle(t);
    expect(workos.calls).toEqual([]);
  });

  it("covers the first Parent, whom family:start adds", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    await t.mutation(internal.family.start, { familyName: "The Testers", parentName: "Robin", parentEmail: "robin@example.org" });
    await settle(t);
    expect(workos.emails).toEqual(["robin@example.org"]);
    expect(await membersNamed(t, "Robin")).toMatchObject([{ signInSetup: { status: "done" } }]);
  });
});

describe("when WorkOS fails", () => {
  // Robin is added while WorkOS answers as `before` or `after` has it.
  async function addRobin(workos: ReturnType<typeof fakeWorkos>) {
    const t = newTest();
    const family = await familyWithParentAndChild(t);
    const id = await family.asParent.mutation(api.members.add, robin);
    await settle(t);
    const retry = async () => {
      await family.asParent.mutation(api.signInSetup.start, { memberId: id });
      await settle(t);
    };
    return { t, ...family, id, retry, workos };
  }

  it("keeps the Member, says so to Parents, and a retry sets the sign-in up", async () => {
    const workos = fakeWorkos();
    workos.before = down;
    const { t, asParent, asChild, id, retry } = await addRobin(workos);
    expect(await setupOf(asParent, id)).toEqual({ status: "failed", reason: "unavailable" });
    // How it stands is a Parent's to see.
    expect(await setupOf(asChild, id)).toBeUndefined();
    expect(logged).toHaveBeenCalledWith(`Setting up the sign-in of Member ${id} failed: WorkOS answered a GET of users with HTTP 503`);

    await retry();
    expect(await setupOf(asParent, id)).toEqual({ status: "failed", reason: "unavailable" });
    workos.before = undefined;
    await retry();
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(await membersNamed(t, "Robin")).toHaveLength(1);
    expect(workos.emails).toEqual(["robin@example.org"]);
    // The Activity says a Parent added them, once, and nothing of the tries.
    expect((await asParent.query(api.activity.recent, {})).map((e) => e.action)).toEqual(["member.added"]);
  });

  it.each([
    ["is unreachable", () => { throw new TypeError("fetch failed for robin@example.org"); }, "unavailable"],
    ["takes too long", () => { throw new DOMException("robin@example.org timed out", "TimeoutError"); }, "unavailable"],
    ["is asked too often", () => new Response("slow down", { status: 429 }), "unavailable"],
    ["answers with something else than users", () => Response.json({ message: "hello" }), "unavailable"],
    ["answers with something else than JSON", () => new Response("<html>"), "unavailable"],
    ["refuses the key", () => new Response("no", { status: 401 }), "keyRefused"],
    ["does not let the key do this", () => new Response("no", { status: 403 }), "keyRefused"],
  ])("fails, rather than calling it done, when WorkOS %s", async (_what, before, reason) => {
    const workos = fakeWorkos();
    workos.before = before;
    const { asParent, id } = await addRobin(workos);
    expect(await setupOf(asParent, id)).toEqual({ status: "failed", reason });
    expect(workos.emails).toEqual([]);
  });

  it("tells an address WorkOS refuses from one it has a user for", async () => {
    const workos = fakeWorkos();
    workos.before = (c) => (c.method === "POST" ? new Response("robin@example.org is no good", { status: 422 }) : undefined);
    const { asParent, id } = await addRobin(workos);
    expect(await setupOf(asParent, id)).toEqual({ status: "failed", reason: "addressRefused" });
  });

  it("finds the user it made when only the answer was lost", async () => {
    const workos = fakeWorkos();
    workos.after = (c) => {
      if (c.method === "POST") throw new TypeError("connection reset");
    };
    const { asParent, id } = await addRobin(workos);
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(workos.emails).toEqual(["robin@example.org"]);
  });

  it("makes no second user on a retry after the answer was lost and WorkOS went down", async () => {
    const workos = fakeWorkos();
    workos.after = (c) => {
      if (c.method !== "POST") return;
      workos.before = down;
      throw new TypeError("connection reset");
    };
    const { t, asParent, id, retry } = await addRobin(workos);
    expect(await setupOf(asParent, id)).toEqual({ status: "failed", reason: "unavailable" });
    workos.before = undefined;
    await retry();
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(workos.posts()).toHaveLength(1);
    expect(workos.emails).toEqual(["robin@example.org"]);
    expect(await membersNamed(t, "Robin")).toHaveLength(1);
  });

  it("takes the user another try made between looking and making", async () => {
    const workos = fakeWorkos();
    workos.before = (c) => {
      if (c.method === "POST") workos.emails.push("robin@example.org");
      return undefined;
    };
    const { asParent, id } = await addRobin(workos);
    expect(workos.posts()).toHaveLength(1);
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(workos.emails).toEqual(["robin@example.org"]);
  });

  it("gives up on a try that never ends, so a Parent can start another", async () => {
    const workos = fakeWorkos();
    workos.before = () => new Promise(() => {});
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.members.add, robin);
    vi.advanceTimersByTime(1);
    await vi.waitFor(() => expect(workos.calls).toHaveLength(1));
    expect(await setupOf(asParent, id)).toEqual({ status: "running" });
    vi.advanceTimersByTime(GIVE_UP_AFTER_MS);
    await vi.waitFor(async () => expect(await setupOf(asParent, id)).toEqual({ status: "failed", reason: "unavailable" }));
    // Kept on the Member too, not only read off the job.
    expect(await membersNamed(t, "Robin")).toMatchObject([{ signInSetup: { status: "failed", attempt: 1 } }]);
  });
});

describe("signInSetup.start", () => {
  it("is for a Parent only", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent, asChild, asStranger } = await familyWithParentAndChild(t);
    const id = await t.run(async (ctx) => ctx.db.insert("members", robin));
    await expect(asChild.mutation(api.signInSetup.start, { memberId: id })).rejects.toThrow("Only a Parent");
    await expect(asStranger.mutation(api.signInSetup.start, { memberId: id })).rejects.toThrow("not a Member");
    await expect(t.mutation(api.signInSetup.start, { memberId: id })).rejects.toThrow("Not signed in");
    await settle(t);
    expect(workos.calls).toEqual([]);
    expect(await setupOf(asParent, id)).toBeUndefined();
  });

  it("sets up a Member who was here before the app did", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await t.run(async (ctx) => ctx.db.insert("members", robin));
    expect(await setupOf(asParent, id)).toBeUndefined();
    await asParent.mutation(api.signInSetup.start, { memberId: id });
    await settle(t);
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(workos.emails).toEqual(["robin@example.org"]);
  });

  it("starts one try, however often it is tapped", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await t.run(async (ctx) => ctx.db.insert("members", robin));
    await Promise.all([1, 2, 3].map(() => asParent.mutation(api.signInSetup.start, { memberId: id })));
    await settle(t);
    expect(workos.posts()).toHaveLength(1);
    expect(await membersNamed(t, "Robin")).toMatchObject([{ signInSetup: { status: "done", attempt: 1 } }]);
  });

  it("uses the address the Member has now, and keeps only the newest try's outcome", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.members.add, robin);
    await settle(t);
    // The app has no way to change an address yet; one that comes starts the set-up again.
    await t.run(async (ctx) => ctx.db.patch("members", id, { email: "robin.new@example.org" }));
    await asParent.mutation(api.signInSetup.start, { memberId: id });
    // A try from before the change that runs only now asks WorkOS nothing.
    const callsBefore = workos.calls.length;
    await t.action(internal.signInSetup.run, { memberId: id, attempt: 1 });
    expect(workos.calls).toHaveLength(callsBefore);
    // Nor does one that ends late change what is kept.
    await t.mutation(internal.signInSetup.finish, { memberId: id, attempt: 1 });
    await t.mutation(internal.signInSetup.giveUp, { memberId: id, attempt: 1 });
    expect(await setupOf(asParent, id)).toEqual({ status: "running" });
    await settle(t);
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(workos.emails).toEqual(["robin@example.org", "robin.new@example.org"]);
  });

  it("starts again after a restore brought a running try back without its jobs", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await t.run(async (ctx) =>
      ctx.db.insert("members", { ...robin, signInSetup: { status: "running", attempt: 4, giveUpJobId: "a job of another deployment" } }),
    );
    expect(await setupOf(asParent, id)).toEqual({ status: "failed", reason: "unavailable" });
    await asParent.mutation(api.signInSetup.start, { memberId: id });
    await settle(t);
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(workos.emails).toEqual(["robin@example.org"]);
  });

  it("refuses a Member who signed in or was removed", async () => {
    fakeWorkos();
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await expect(asParent.mutation(api.signInSetup.start, { memberId: childId })).rejects.toMatchObject({ data: "Sam has signed in already" });
    await asParent.mutation(api.members.remove, { memberId: childId });
    await expect(asParent.mutation(api.signInSetup.start, { memberId: childId })).rejects.toMatchObject({ data: "That Member is no longer in the Family" });
  });
});

describe("a reset sign-in", () => {
  it("is set up again, for a Member whose WorkOS user is gone", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.members.resetSignIn, { memberId: childId });
    await settle(t);
    expect(await setupOf(asParent, childId)).toEqual({ status: "done" });
    expect(workos.emails).toEqual(["sam@example.org"]);
  });
});

describe("a removed Member", () => {
  it("does not get in with the WorkOS user they still have, and gets it back when added again", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.members.add, robin);
    await settle(t);
    await t.mutation(internal.members.linkSignIn, { workosUserId: "user_robin", email: "robin@example.org" });
    const asRobin = t.withIdentity({ subject: "user_robin" });
    expect(await asRobin.query(api.members.viewer, {})).toMatchObject({ name: "Robin" });

    await asParent.mutation(api.members.remove, { memberId: id });
    await settle(t);
    expect(workos.emails).toEqual(["robin@example.org"]);
    expect(await asRobin.query(api.members.viewer, {})).toBeNull();
    await expect(asRobin.query(api.members.list, {})).rejects.toThrow("not a Member");
    expect(await t.mutation(internal.members.linkSignIn, { workosUserId: "user_robin", email: "robin@example.org" })).toEqual({ status: "notMember" });

    const again = await asParent.mutation(api.members.add, robin);
    await settle(t);
    expect(await setupOf(asParent, again)).toEqual({ status: "done" });
    expect(workos.posts()).toHaveLength(1);
  });

  it("gets no WorkOS user when removed before the set-up ran", async () => {
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.members.add, robin);
    await asParent.mutation(api.members.remove, { memberId: id });
    await settle(t);
    vi.advanceTimersByTime(GIVE_UP_AFTER_MS);
    await t.finishInProgressScheduledFunctions();
    expect(workos.calls).toEqual([]);
    expect(await membersNamed(t, "Robin")).toEqual([]);
  });
});

describe("previews, dev and tests", () => {
  it("make no WorkOS user where ALLOW_DEMO_SEED is true, whatever key they hold", async () => {
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    const workos = fakeWorkos();
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.members.add, robin);
    await asParent.mutation(api.members.resetSignIn, { memberId: childId });
    await settle(t);
    expect(await setupOf(asParent, id)).toEqual({ status: "done" });
    expect(await setupOf(asParent, childId)).toEqual({ status: "done" });
    expect(workos.calls).toEqual([]);
  });

  it("reach no outside service from a backend test that fakes none", async () => {
    await expect(fetch("https://api.workos.com/user_management/users")).rejects.toThrow("A backend test tried to reach the network");
    await expect(ensureWorkosUser("robin@example.org")).rejects.toMatchObject({ reason: "unavailable" });
  });
});
