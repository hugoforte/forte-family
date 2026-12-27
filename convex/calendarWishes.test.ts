// What a Child does with an Event alone, and what waits for a Parent as a Proposal: who
// decides which of the two it is, what each Parent and the Child read of it, and what
// comes of a yes. All against the made-up Google, with a calendar that the app may write
// to. All Members, calendars and Events are made up. calendar.test.ts asks who may call
// what, and calendarEdits.test.ts is about the writes themselves.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { CALENDAR_CONNECTORS } from "./connectors";
import { googleCalendar } from "./connectors/googleCalendar";
import { answer, MadeUpGoogle, type Fields } from "./connectors/googleCalendar/test.google";
import { PROPOSAL_ANSWERED } from "./lib/accessRules";
import { CHANGED_SINCE } from "./lib/calendarAccess";
import { MAX_A_DAY, MAX_AN_HOUR, NO_SUCH_CHANGE, TOO_MANY, TOO_MANY_OF_CHILDREN } from "./lib/calendarChanges";
import { addCalendar, dropCalendar, keepWritten } from "./lib/calendarCopy";
import { KEPT_FOR_DAYS } from "./lib/calendarRules";
import { ASK_FIRST, ASKED_ALREADY, NO_SUCH_WISH, NOBODY_TO_ASK } from "./lib/calendarWishes";
import { MAX_WAITING_PER_PROPOSER, TOO_LATE } from "./lib/proposals";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation">;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NY = "America/New_York";
// Monday, January 4, 2027, at 7:00 AM in New York.
const NOW = Date.UTC(2027, 0, 4, 12);
const TODAY = Date.UTC(2027, 0, 4) / DAY;
const ADDRESS = "secret-address@calendar.example.com";
const SECRET = /Title|Place|Notes|example\.com|secret|ya29/;

const isFor = (...ids: string[]) => ({ extendedProperties: { private: { forteFamilyFor: ids.join(",") } } });
const dentist: Fields = {
  summary: "Title of dentist",
  location: "Place of dentist",
  description: "Notes of dentist",
  start: { dateTime: "2027-01-05T16:00:00-05:00", timeZone: NY },
  end: { dateTime: "2027-01-05T17:00:00-05:00", timeZone: NY },
};

let log: MockInstance[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("CONNECTORS", "google-calendar");
  for (const key of ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"]) vi.stubEnv(key, "made-up");
  vi.stubEnv("VAPID_SUBJECT", "https://family.example.org");
  CALENDAR_CONNECTORS["google-calendar"] = googleCalendar(async () => "ya29.made-up-token");
  log = (["error", "warn", "log", "info", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => {
  // Whatever a test did: no log holds a word of an Event, or an address.
  expect(JSON.stringify(log.flatMap((l) => l.mock.calls))).not.toMatch(SECRET);
  vi.restoreAllMocks();
  delete CALENDAR_CONNECTORS["google-calendar"];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// Pat and Alex are Parents, Sam and Robin Children.
async function setup(events: Record<string, Fields> = { dentist }) {
  const google = new MadeUpGoogle({ id: ADDRESS, timeZone: NY, role: "writer" });
  for (const [id, fields] of Object.entries(events)) google.put(id, fields);
  const t = newTest();
  const { parentId: pat, childId: sam, asParent: asPat, asChild: asSam } = await familyWithParentAndChild(t);
  const member = (name: string, role: "parent" | "child") => t.run(async (ctx) => await ctx.db.insert("members", { name, email: `${name.toLowerCase()}@example.org`, role, workosUserId: `user_${name}` }));
  const [alex, robin] = [await member("Alex", "parent"), await member("Robin", "child")];
  const calendarId = await t.run(async (ctx) => await addCalendar(ctx, { connectorId: "google-calendar", externalId: ADDRESS, name: "Family", color: "teal", timeZone: NY, right: "write", shownTo: "everyone" }));
  const s = { t, google, pat, sam, alex, robin, asPat, asSam, asAlex: t.withIdentity({ subject: "user_Alex" }), asRobin: t.withIdentity({ subject: "user_Robin" }), calendarId };
  await settle(s);
  // As a Parent's yes would leave it.
  await t.run(async (ctx) => {
    const writeJobId = await ctx.scheduler.runAfter(20 * DAY, internal.calendarWrites.renewSwitch, { calendarId, due: 0 });
    await ctx.db.patch("calendars", calendarId, { mayWrite: true, writeJobId });
  });
  return s;
}
type Setup = Awaited<ReturnType<typeof setup>>;

// Lets everything run that is due within some seconds. The job of the switch is due in
// weeks.
async function settle({ t }: { t: T }, seconds = 10): Promise<void> {
  for (const _ of [1, 2]) {
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(seconds * 25);
    await t.finishInProgressScheduledFunctions();
  }
}
const readNow = async (s: Setup) => {
  vi.setSystemTime(Date.now() + 16 * MINUTE);
  await s.t.mutation(internal.connections.pollDue, {});
  await settle(s);
};

const refusal = async (run: Promise<unknown>): Promise<unknown> =>
  await run.then(
    () => "no refusal",
    (err: unknown) => (err instanceof ConvexError ? err.data : `an error: ${(err as Error).message}`),
  );
const patchCalendar = (s: Setup, over: Partial<Doc<"calendars">>) => s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, over));
const rowOf = async (s: Setup, externalId: string) => (await s.t.run(async (ctx) => await ctx.db.query("events").collect())).find((e) => e.externalId === externalId);
const open = async (s: Setup, externalId: string, as: As = s.asSam) => await as.query(api.calendar.event, { eventId: (await rowOf(s, externalId))!._id });
const written = (s: Setup) => s.t.run(async (ctx) => await ctx.db.query("eventChanges").collect());
const proposals = (s: Setup) => s.t.run(async (ctx) => await ctx.db.query("proposals").collect());
const atGoogle = (s: Setup, id: string) => s.google.all().find((e) => e.id === id);
const activity = async (s: Setup, as: As = s.asAlex) => (await as.query(api.activity.recent, {})).map((e) => [e.action, e.actorName, e.summary]).reverse();
const pushes = async (s: Setup) =>
  (await s.t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect()))
    .filter((job) => job.name === "pushNode:send")
    .map((job) => job.args[0] as { memberIds: string[]; message: { title: string; body: string; url: string } })
    .map(({ memberIds, message }) => [memberIds, message.body, message.url]);

const PARTY = { title: "Title of party", place: "Place of party", notes: "Notes of party", when: { firstDay: TODAY + 3, lastDay: TODAY + 3 } };
type Over = Partial<{ title: string; place: string; notes: string; memberIds: string[]; when: object }>;
type Asks = { as?: As; ask?: true };
const add = async (s: Setup, memberIds: string[], { as = s.asSam, ask }: Asks = {}) => await as.mutation(api.calendar.add, { calendarId: s.calendarId, event: { ...PARTY, memberIds }, ask });
// What the form sends for an Event that was opened, with what somebody typed over it.
async function change(s: Setup, externalId: string, over: Over, { as = s.asSam, ask }: Asks = {}) {
  const { _id, title, place, notes, edit } = await open(s, externalId, as);
  return await as.mutation(api.calendar.edit, { eventId: _id, version: edit!.version, event: { title, place, notes, memberIds: edit!.memberIds, ...over }, ask } as never);
}
async function remove(s: Setup, externalId: string, { as = s.asSam, ask }: Asks = {}) {
  const { _id, edit } = await open(s, externalId, as);
  return await as.mutation(api.calendar.remove, { eventId: _id, version: edit!.version, ask });
}
const decide = (s: Setup, proposalId: Id<"proposals">, approve: boolean, as: As = s.asPat) => as.mutation(api.proposals.decide, { proposalId, approve, recordSeen: true });
const wishes = async (s: Setup, as: As = s.asSam) => await as.query(api.calendar.wishes, {});
const proposed = async (s: Setup, proposalId: string, as: As = s.asPat) => await as.query(api.calendar.proposed, { proposalId });

// An Event that Sam added alone, as Google and the copy have it.
async function samsOwn(s: Setup): Promise<string> {
  const { changeId } = await add(s, [s.sam]);
  await settle(s);
  const change = (await written(s)).find(({ _id }) => _id === changeId)!;
  expect(change.status).toBe("sent");
  return change.externalId;
}
// One about the dentist's Event, that waits.
const asked = async (s: Setup, over: Over = { place: "Place of hygienist" }) => (await change(s, "dentist", over, { ask: true })).proposalId!;

describe("an Event of a Child's own", () => {
  it("is added, changed and deleted at once, as often as they like, and nobody is asked", async () => {
    const s = await setup();
    const id = await samsOwn(s);
    expect(atGoogle(s, id)).toMatchObject({ summary: "Title of party", start: { date: "2027-01-07" } });
    for (const title of ["Title of games", "Title of movie"]) {
      expect(Object.keys(await change(s, id, { title }))).toEqual(["changeId"]);
      await settle(s);
      expect(atGoogle(s, id)?.summary).toBe(title);
      // Neither does a read take it from them.
      await readNow(s);
    }
    await remove(s, id);
    await settle(s);
    expect([atGoogle(s, id), await proposals(s), await pushes(s)]).toEqual([undefined, [], []]);
    expect(await activity(s)).toEqual([
      ["event.changed", "Sam", "added an Event for Sam"],
      ["event.changed", "Sam", "changed an Event for Sam"],
      ["event.changed", "Sam", "changed an Event for Sam"],
      ["event.changed", "Sam", "deleted an Event for Sam"],
    ]);
  });

  it("is so on a calendar too that no Parent sees, and never on one that the Child does not", async () => {
    const s = await setup();
    await patchCalendar(s, { shownTo: [s.sam] });
    const id = await samsOwn(s);
    expect(await refusal(add(s, [], { ask: true }))).toBe(NOBODY_TO_ASK);
    await patchCalendar(s, { shownTo: [s.pat] });
    const { _id, version } = (await rowOf(s, id))!;
    const none = "zz".repeat(16);
    for (const ask of [undefined, true] as const) {
      const [real, madeUp] = await Promise.all(
        [{ calendarId: s.calendarId as string, eventId: _id as string }, { calendarId: none, eventId: none }].map(async ({ calendarId, eventId }) => [
          await refusal(s.asSam.mutation(api.calendar.add, { calendarId, event: { ...PARTY, memberIds: [s.sam] }, ask })),
          await refusal(s.asSam.mutation(api.calendar.edit, { eventId, version, event: { title: "Title", memberIds: [s.sam] }, ask })),
          await refusal(s.asSam.mutation(api.calendar.remove, { eventId, version, ask })),
        ]),
      );
      expect(real).toEqual(madeUp);
      expect(real).not.toContain("no refusal");
    }
    expect([(await written(s)).length, await proposals(s)]).toEqual([1, []]);
  });

  // What the app keeps decides it, and nothing that came from a browser.
  it("is not one that somebody else had a hand in, or that is for others: then a Parent is asked", async () => {
    const cases: Record<string, (s: Setup) => Promise<string>> = {
      "a Parent added it for them": async (s) => {
        await add(s, [s.sam], { as: s.asPat });
        await settle(s);
        return (await written(s))[0].externalId;
      },
      "it came from Google, for them": async (s) => {
        s.google.put("swim", { ...dentist, ...isFor(s.sam) });
        await readNow(s);
        return "swim";
      },
      "a Parent changed it": async (s) => {
        const id = await samsOwn(s);
        await change(s, id, { place: "Place of Pat" }, { as: s.asPat });
        await settle(s);
        return id;
      },
      "somebody changed it in Google": async (s) => {
        const id = await samsOwn(s);
        s.google.put(id, { location: "Place of theirs" });
        await readNow(s);
        return id;
      },
      "a Parent made it for Robin too, and then for them alone again": async (s) => {
        const id = await samsOwn(s);
        for (const memberIds of [[s.sam, s.robin], [s.sam]]) {
          await change(s, id, { memberIds }, { as: s.asPat });
          await settle(s);
        }
        return id;
      },
      "they deleted it, and a Parent brought it back": async (s) => {
        const id = await samsOwn(s);
        const { changeId } = await remove(s, id);
        await settle(s);
        await s.asPat.mutation(api.calendar.takeBack, { changeId: changeId! });
        await settle(s);
        return id;
      },
    };
    for (const [name, make] of Object.entries(cases)) {
      const s = await setup();
      const id = await make(s);
      const event = await open(s, id);
      expect([name, event.edit!.memberIds, event.edit!.calendar.waits]).toEqual([name, [s.sam], "everything"]);
      const before = (await written(s)).length;
      // Whatever the browser says of it.
      const claims = { addedBy: { memberId: s.sam, version: event.edit!.version }, isTheirs: true, byId: s.sam, proposalId: "yes" };
      const lie = { eventId: event._id, version: event.edit!.version, event: { title: "Title of mine", memberIds: [s.sam], ...claims }, ...claims };
      expect([name, await refusal(s.asSam.mutation(api.calendar.edit, lie as never)), await refusal(remove(s, id))]).toEqual([name, ASK_FIRST, ASK_FIRST]);
      expect([name, (await written(s)).length, await proposals(s)]).toEqual([name, before, []]);
      expect([name, Object.keys(await remove(s, id, { ask: true }))]).toEqual([name, ["proposalId"]]);
    }
  });

  it("says before the tap what waits, as the backend then has it", async () => {
    const s = await setup();
    const id = await samsOwn(s);
    const waits = async () => [(await s.asSam.query(api.calendar.addTo, {}))[0].waits, (await open(s, id)).edit!.calendar.waits, (await open(s, "dentist")).edit!.calendar.waits];
    expect(await waits()).toEqual(["forOthers", "forOthers", "everything"]);
    expect([(await s.asPat.query(api.calendar.addTo, {}))[0].waits, (await open(s, id, s.asPat)).edit!.calendar.waits]).toEqual(["nothing", "nothing"]);
    // Robin's own Access is as Sam's, and the Event is not theirs.
    expect((await open(s, id, s.asRobin)).edit!.calendar.waits).toBe("everything");
    await s.asPat.mutation(api.access.set, { subject: { kind: "member", memberId: s.sam }, area: "calendar", level: "suggest" });
    expect(await waits()).toEqual(["everything", "everything", "everything"]);
    expect([await refusal(add(s, [s.sam])), await refusal(remove(s, id))]).toEqual([ASK_FIRST, ASK_FIRST]);
    expect(Object.keys(await add(s, [s.sam], { ask: true }))).toEqual(["proposalId"]);
  });

  it("is done at once also when the button said that it asks, because the page was old", async () => {
    const s = await setup();
    expect([Object.keys(await add(s, [s.sam], { ask: true })), await proposals(s)]).toEqual([["changeId"], []]);
  });

  it("stays theirs through a change that a Parent said yes to, and another's Event does not become theirs by one", async () => {
    const s = await setup();
    const id = await samsOwn(s);
    const both = await change(s, id, { memberIds: [s.sam, s.robin] }, { ask: true });
    await decide(s, both.proposalId!, true);
    await settle(s);
    // For two now, so each change waits.
    expect([await refusal(change(s, id, { title: "Title of games" })), await refusal(change(s, id, { memberIds: [s.sam] }))]).toEqual([ASK_FIRST, ASK_FIRST]);
    const alone = await change(s, id, { memberIds: [s.sam] }, { ask: true });
    await decide(s, alone.proposalId!, true);
    await settle(s);
    expect(Object.keys(await change(s, id, { title: "Title of games" }))).toEqual(["changeId"]);

    const taken = await change(s, "dentist", { memberIds: [s.sam] }, { ask: true });
    await decide(s, taken.proposalId!, true);
    await settle(s);
    expect([(await open(s, "dentist")).edit!.memberIds, await refusal(remove(s, "dentist"))]).toEqual([[s.sam], ASK_FIRST]);
  });

  it("stays theirs when an answer was lost and they tried again", async () => {
    const s = await setup();
    const id = await samsOwn(s);
    s.google.onTheWay = (request, own) => (request.method === "PATCH" || !request.url.pathname.endsWith("/events") ? answer(500, "secret Title") : own);
    const { changeId } = await change(s, id, { title: "Title of games" });
    await settle(s, 180);
    expect((await written(s)).at(-1)!.status).toBe("notKnown");
    s.google.onTheWay = undefined;
    await s.asSam.mutation(api.calendar.tryAgain, { changeId: changeId! });
    await settle(s, 60);
    expect([(await written(s)).at(-1)!.status, Object.keys(await remove(s, id))]).toEqual(["sent", ["changeId"]]);
  });

  it("is not theirs any more when somebody changed it while their own change was on its way", async () => {
    const s = await setup();
    const id = await samsOwn(s);
    // Its answer is lost, and the look after it finds what somebody else made of it.
    s.google.onTheWay = (request, own) => (request.method === "PATCH" ? (s.google.put(id, { location: "Place of theirs" }), answer(500, "secret Title")) : own);
    await change(s, id, { title: "Title of games" });
    await settle(s, 60);
    expect([(await written(s)).at(-1)!.status, (await rowOf(s, id))!.place, await refusal(remove(s, id))]).toEqual(["sent", "Place of theirs", ASK_FIRST]);
  });

  it("is not theirs either when a read brought somebody else's change before the answer to their own", async () => {
    const s = await setup();
    const id = await samsOwn(s);
    const { _id, _creationTime, calendarId, externalId, memberIds, addedBy, ...before } = (await rowOf(s, id))!;
    s.google.put(id, { location: "Place of theirs" });
    await readNow(s);
    await s.t.run(async (ctx) => await keepWritten(ctx, calendarId, [{ externalId, updatedAt: before.updatedAt, isFor: [s.sam], event: before }], s.sam));
    expect([(await rowOf(s, id))!.place, await refusal(remove(s, id))]).toEqual(["Place of theirs", ASK_FIRST]);
  });

  it("does not go out when they may not do so any more by the time it is sent", async () => {
    const levels = ["off", "see", "suggest"] as const;
    for (const level of levels) {
      const s = await setup();
      await add(s, [s.sam]);
      await s.asPat.mutation(api.access.set, { subject: { kind: "member", memberId: s.sam }, area: "calendar", level });
      await settle(s);
      expect([level, (await written(s)).map((row) => [row.status, row.reason]), s.google.all().length]).toEqual([level, [["failed", "notAllowed"]], 1]);
    }
  });

  // The form says it too, but the Child may have closed the app by then, and has no list of
  // what the app wrote.
  it("is told to the Child alone when it did not get there, and to nobody who does not see the calendar", async () => {
    const s = await setup();
    s.google.onTheWay = (request, own) => (request.method === "POST" || !request.url.pathname.endsWith("/events") ? answer(500, "secret Title") : own);
    await add(s, [s.sam]);
    await settle(s, 180);
    s.google.onTheWay = undefined;
    await add(s, [s.sam]);
    // A Parent has the list of what the app changed.
    await add(s, [], { as: s.asPat });
    await patchCalendar(s, { mayWrite: false });
    await settle(s);
    const told = [
      [[s.sam], "Nobody knows if what you did in the Calendar got there. Look in the Calendar.", "/calendar"],
      [[s.sam], "What you did in the Calendar did not get there. Look in the Calendar.", "/calendar"],
    ];
    expect([(await written(s)).map((row) => row.status), await pushes(s)]).toEqual([["notKnown", "failed", "failed"], told]);
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { mayWrite: true }));
    await add(s, [s.sam]);
    await patchCalendar(s, { shownTo: "parents" });
    await settle(s);
    expect([(await written(s)).at(-1)!.status, await pushes(s)]).toEqual(["failed", told]);
  });

  it("leaves room for the Parents: what Children do alone takes up half of the limits at most", async () => {
    const s = await setup();
    const proposalId = await asked(s);
    const { changeId } = await add(s, [s.sam]);
    await settle(s);
    for (let i = 1; i < MAX_AN_HOUR / 2; i++) await add(s, i % 2 ? [s.robin] : [s.sam], { as: i % 2 ? s.asRobin : s.asSam });
    expect([await refusal(add(s, [s.sam])), await refusal(add(s, [s.robin], { as: s.asRobin })), (await written(s)).length]).toEqual([TOO_MANY_OF_CHILDREN, TOO_MANY_OF_CHILDREN, MAX_AN_HOUR / 2]);
    // A Parent takes one back, says yes, and adds, up to the limit of all.
    await s.asPat.mutation(api.calendar.takeBack, { changeId: changeId! });
    await decide(s, proposalId, true);
    for (let i = 2; i < MAX_AN_HOUR / 2; i++) await add(s, [], { as: s.asPat });
    expect([await refusal(add(s, [], { as: s.asPat })), (await written(s)).length]).toEqual([TOO_MANY, MAX_AN_HOUR]);
    // What a Parent said yes to is not of that half.
    vi.setSystemTime(Date.now() + 61 * MINUTE);
    for (let i = 0; i < 5; i++) await decide(s, (await add(s, [], { ask: true })).proposalId!, true);
    for (let i = 0; i < MAX_AN_HOUR / 2; i++) await add(s, [s.sam]);
    expect(await refusal(add(s, [s.sam]))).toBe(TOO_MANY_OF_CHILDREN);
    // Ten and ten are twenty, and five more are half of a day's.
    vi.setSystemTime(Date.now() + 61 * MINUTE);
    for (let i = 0; i < MAX_A_DAY / 2 - MAX_AN_HOUR; i++) await add(s, [s.sam]);
    expect([await refusal(add(s, [s.sam])), await refusal(add(s, [], { as: s.asPat }))]).toEqual([TOO_MANY_OF_CHILDREN, "no refusal"]);
  });

  it("is a Parent's to take back, and not the Child's", async () => {
    const s = await setup();
    const id = await samsOwn(s);
    const [{ _id: changeId }] = await written(s);
    expect(await refusal(s.asSam.mutation(api.calendar.takeBack, { changeId }))).toBe("Only a Parent sees what the app changed");
    expect((await s.asAlex.query(api.calendar.changes, {})).changes.map((c) => [c.by, c.approvedBy, c.kind, c.mayTakeBack])).toEqual([["Sam", undefined, "add", true]]);
    await s.asAlex.mutation(api.calendar.takeBack, { changeId });
    await settle(s);
    expect([atGoogle(s, id), await rowOf(s, id)]).toEqual([undefined, undefined]);
  });
});

describe("a question to a Parent", () => {
  it("is made only by a button that asks, and changes nothing yet", async () => {
    const s = await setup();
    for (const memberIds of [[], [s.pat], [s.robin], [s.sam, s.robin]]) expect([memberIds, await refusal(add(s, memberIds))]).toEqual([memberIds, ASK_FIRST]);
    for (const ask of ["true", 1, {}]) expect(await refusal(s.asSam.mutation(api.calendar.add, { calendarId: s.calendarId, event: { ...PARTY, memberIds: [] }, ask } as never))).toBe(ASK_FIRST);
    expect(await proposals(s)).toEqual([]);
    s.google.asked.length = 0;
    await add(s, [s.sam, s.robin], { ask: true });
    await asked(s);
    await settle(s);
    expect([(await proposals(s)).length, await written(s), s.google.asked]).toEqual([2, [], []]);
  });

  it("keeps the parts of an Event and nothing else that the browser sent", async () => {
    const s = await setup();
    const more = { more: "Title of more" };
    await s.asSam.mutation(api.calendar.add, { calendarId: s.calendarId, event: { ...PARTY, when: { ...PARTY.when, ...more }, memberIds: [], ...more }, ask: true, ...more } as never);
    await change(s, "dentist", { when: { ...PARTY.when, ...more }, ...more } as never, { ask: true });
    expect((await proposals(s)).map(({ args }) => /more/.test(args))).toEqual([false, false]);
  });

  it("says to every Parent and in the Activity only what kind it is and for whom, and Sam reads their own words", async () => {
    const s = await setup({ dentist, camp: { ...dentist, ...isFor("nobody"), summary: "Title of camp" } });
    await add(s, [], { ask: true });
    await add(s, [s.robin, s.sam], { ask: true });
    await change(s, "dentist", { title: "Title of hygienist", memberIds: [s.robin] }, { ask: true });
    await remove(s, "camp", { ask: true });
    const summaries = ["Add an Event for the whole Family", "Add an Event for Sam and Robin", "Change an Event for the whole Family", "Delete an Event for the whole Family"];
    const { entries, more } = await s.asAlex.query(api.proposals.pending, {});
    expect([entries.map((e) => e.summary), more]).toEqual([summaries, false]);
    expect((await activity(s)).map(([action, who, summary]) => [action, who, summary])).toEqual(summaries.map((summary) => ["proposal.made", "Sam", summary]));
    for (const heard of [entries, await activity(s), await s.asSam.query(api.proposals.mine, {})]) expect(JSON.stringify(heard)).not.toMatch(SECRET);
    // Robin hears nothing of what Sam asks.
    expect([await wishes(s, s.asRobin), await s.asRobin.query(api.proposals.mine, {})]).toEqual([[], []]);
    expect((await wishes(s)).map((w) => [w.ask, w.status, w.stands, w.now?.title, w.then?.title])).toEqual([
      ["delete", "pending", "open", "Title of camp", undefined],
      ["change", "pending", "open", "Title of dentist", "Title of hygienist"],
      ["add", "pending", "open", undefined, "Title of party"],
      ["add", "pending", "open", undefined, "Title of party"],
    ]);
  });

  it("shows a Parent the Event as it is beside what the Child wants, and Approve works only from there", async () => {
    const s = await setup();
    const proposalId = await asked(s, { title: "Title of hygienist", notes: undefined, memberIds: [s.robin] });
    const times = { allDay: false, firstDay: TODAY + 1, lastDay: TODAY + 1, startAt: Date.UTC(2027, 0, 5, 21), endAt: Date.UTC(2027, 0, 5, 22), startZone: NY, endZone: NY };
    expect(await proposed(s, proposalId)).toEqual({
      isAnswered: false,
      ask: "change",
      calendar: { _id: s.calendarId, name: "Family", color: "teal", seenBy: "everyone" },
      stands: "open",
      eventId: (await rowOf(s, "dentist"))!._id,
      now: { title: "Title of dentist", place: "Place of dentist", notes: "Notes of dentist", ...times, who: [] },
      then: { title: "Title of hygienist", place: "Place of dentist", notes: undefined, ...times, who: [{ _id: s.robin, name: "Robin" }] },
      isOccurrence: false,
    });
    // An app that was opened before it could show an Event has the summary alone.
    expect(await refusal(s.asPat.mutation(api.proposals.decide, { proposalId, approve: true }))).toBe('Look at the Event first: close the app, open it again, and choose "See the Event"');
    expect(await refusal(s.asPat.mutation(api.proposals.decide, { proposalId, approve: false }))).toBe("no refusal");
  });

  it("becomes the write with a yes, by the Child, with the Parent's name beside it, and its words are gone", async () => {
    const s = await setup({ dentist, camp: { ...dentist, summary: "Title of camp" } });
    const [added, changed, deleted] = [(await add(s, [], { ask: true })).proposalId!, await asked(s), (await remove(s, "camp", { ask: true })).proposalId!];
    for (const proposalId of [added, changed, deleted]) await decide(s, proposalId, true);
    expect((await proposals(s)).map((p) => [p.status, p.args, p.decidedByName])).toEqual(Array(3).fill(["approved", "{}", "Pat"]));
    await settle(s);
    expect(s.google.all().map((e) => [e.summary, e.location])).toEqual([
      ["Title of dentist", "Place of hygienist"],
      ["Title of party", "Place of party"],
    ]);
    expect((await written(s)).map((row) => [row.kind, row.byId, row.proposalId, row.status])).toEqual([
      ["add", s.sam, added, "sent"],
      ["change", s.sam, changed, "sent"],
      ["delete", s.sam, deleted, "sent"],
    ]);
    const { changes } = await s.asAlex.query(api.calendar.changes, {});
    expect(changes.map((c) => [c.kind, c.by, c.approvedBy, c.mayTakeBack])).toEqual([
      ["delete", "Sam", "Pat", true],
      ["change", "Sam", "Pat", true],
      ["add", "Sam", "Pat", true],
    ]);
    // Sam reads what came of each, from what was written.
    expect((await wishes(s)).map((w) => [w.ask, w.status, w.decidedByName, w.now?.title, w.then?.place, w.write?.status])).toEqual([
      ["delete", "approved", "Pat", "Title of camp", undefined, "sent"],
      ["change", "approved", "Pat", "Title of dentist", "Place of hygienist", "sent"],
      ["add", "approved", "Pat", undefined, "Place of party", "sent"],
    ]);
    expect(await proposed(s, changed)).toEqual({ isAnswered: true, write: { changeId: expect.any(String), status: "sent", reason: undefined, mayTryAgain: true } });
    expect(await activity(s)).toEqual([
      ...["Add an Event for the whole Family", "Change an Event for the whole Family", "Delete an Event for the whole Family"].map((summary) => ["proposal.made", "Sam", summary]),
      ...["Add an Event for the whole Family", "Change an Event for the whole Family", "Delete an Event for the whole Family"].map((summary) => ["proposal.approved", "Pat", summary]),
      ...["added", "changed", "deleted"].map((did) => ["event.changed", "Sam", `${did} an Event`]),
    ]);
    expect(await pushes(s)).toEqual([]);
    // Any Parent takes one back, as every other write.
    await s.asAlex.mutation(api.calendar.takeBack, { changeId: changes[1]._id });
    await settle(s);
    expect(atGoogle(s, "dentist")?.location).toBe("Place of dentist");
  });

  it("changes nothing with a no, and its words are gone too", async () => {
    const s = await setup();
    const proposalId = await asked(s);
    await decide(s, proposalId, false);
    await settle(s);
    expect([(await proposals(s)).map((p) => [p.status, p.args]), await written(s), atGoogle(s, "dentist")?.location]).toEqual([[["declined", "{}"]], [], "Place of dentist"]);
    expect(await wishes(s)).toEqual([{ _id: proposalId, at: expect.any(Number), status: "declined", summary: "Change an Event for the whole Family", ask: "change", decidedByName: "Pat", calendar: expect.objectContaining({ name: "Family" }), isOccurrence: false }]);
    expect(await proposed(s, proposalId)).toEqual({ isAnswered: true, write: undefined });
  });

  it("is about one occurrence of a series alone", async () => {
    const s = await setup({ swim: { ...dentist, summary: "Title of swim", recurrence: ["RRULE:FREQ=WEEKLY;COUNT=3"] } });
    const second = s.google.occurrence("swim", 1);
    const { proposalId } = await remove(s, second, { ask: true });
    expect(await proposed(s, proposalId!)).toMatchObject({ isOccurrence: true, now: { firstDay: TODAY + 8 } });
    await decide(s, proposalId!, true);
    await settle(s);
    await readNow(s);
    expect((await s.t.run(async (ctx) => await ctx.db.query("events").collect())).map((e) => e.firstDay - TODAY).sort()).toEqual([1, 15]);
  });

  it("is one at a time about each Event from each Child, and so many at most", async () => {
    const s = await setup();
    const first = await asked(s);
    expect([await refusal(asked(s)), await refusal(remove(s, "dentist", { ask: true }))]).toEqual([ASKED_ALREADY, ASKED_ALREADY]);
    // Robin hears nothing of Sam's.
    const robins = (await remove(s, "dentist", { as: s.asRobin, ask: true })).proposalId!;
    await decide(s, first, false);
    await asked(s);
    for (let i = 1; i < MAX_WAITING_PER_PROPOSER; i++) await add(s, [], { ask: true });
    expect(await refusal(add(s, [], { ask: true }))).toContain(`${MAX_WAITING_PER_PROPOSER} Proposals of Sam already wait`);
    expect((await wishes(s)).filter((w) => w.status === "pending")).toHaveLength(MAX_WAITING_PER_PROPOSER);
    await decide(s, robins, true);
    await settle(s);
    expect(await rowOf(s, "dentist")).toBeUndefined();
  });

  it("can be taken back by the Child who asked while nobody answered, and by nobody else", async () => {
    const s = await setup();
    const [one, other] = [await asked(s), (await add(s, [], { ask: true })).proposalId!];
    const take = (proposalId: string, as: As = s.asSam) => refusal(as.mutation(api.calendar.takeWish, { proposalId }));
    const health = await s.t.run(async (ctx) => await ctx.db.insert("proposals", { area: "health", kind: "visit.add", args: "{}", summary: "Add a visit", proposerKind: "member", proposerId: s.sam, status: "pending" }));
    expect([await take(one, s.asRobin), await take(one, s.asPat), await take(health), await take(s.calendarId), await take("no such id")]).toEqual(Array(5).fill(NO_SUCH_WISH));
    expect(await take(one)).toBe("no refusal");
    expect([(await wishes(s)).map((w) => w._id), await refusal(decide(s, one, true)), (await activity(s)).at(-1)]).toEqual([[other], "That Proposal is gone", ["event.changed", "Sam", "took back what they asked for in the Calendar"]]);
    await decide(s, other, true);
    expect(await take(other)).toBe(PROPOSAL_ANSWERED);
  });

  it(`is told for ${KEPT_FOR_DAYS} days after the answer, and while it waits for as long as that takes`, async () => {
    const s = await setup();
    const [answered, waiting] = [await asked(s), (await add(s, [], { ask: true })).proposalId!];
    await decide(s, answered, false);
    vi.setSystemTime(Date.now() + KEPT_FOR_DAYS * DAY - MINUTE);
    expect((await wishes(s)).map((w) => w._id)).toEqual([waiting, answered]);
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    expect((await wishes(s)).map((w) => w._id)).toEqual([waiting]);
  });
});

describe("a yes that comes too late", () => {
  const untouched = async (s: Setup, proposalId: string) => {
    await settle(s);
    return [(await proposals(s)).find((p) => p._id === proposalId)?.status, await written(s)];
  };

  it("does nothing when the Event was changed since: the Parent sees it as it is now, and may say no", async () => {
    const s = await setup();
    const proposalId = await asked(s);
    s.google.put("dentist", { summary: "Title of surgeon" });
    await readNow(s);
    expect(await proposed(s, proposalId)).toMatchObject({ stands: "changed", now: { title: "Title of surgeon", place: "Place of dentist" }, then: { title: "Title of dentist", place: "Place of hygienist" } });
    expect((await wishes(s))[0]).toMatchObject({ stands: "changed", now: { title: "Title of surgeon" } });
    expect([await refusal(decide(s, proposalId, true)), ...(await untouched(s, proposalId))]).toEqual([CHANGED_SINCE, "pending", []]);
    expect(await refusal(decide(s, proposalId, false))).toBe("no refusal");
  });

  it("does nothing when a yes to another Child came first", async () => {
    const s = await setup();
    const [sams, robins] = [await asked(s), (await change(s, "dentist", { title: "Title of robin" }, { as: s.asRobin, ask: true })).proposalId!];
    await decide(s, robins, true);
    await settle(s);
    expect([await refusal(decide(s, sams, true)), atGoogle(s, "dentist")]).toMatchObject([CHANGED_SINCE, { summary: "Title of robin", location: "Place of dentist" }]);
  });

  it.each<[string, (s: Setup) => Promise<unknown>]>([
    ["is gone", async (s) => (s.google.remove("dentist"), await readNow(s))],
    ["is private now", async (s) => (s.google.put("dentist", { visibility: "private" }), await readNow(s))],
  ])("does nothing when the Event %s, and no word of the wish is left", async (_, close) => {
    const s = await setup();
    const proposalId = await asked(s, { title: "Title of hygienist" });
    await close(s);
    expect((await proposals(s))[0].args).toBe("{}");
    const gone = { ask: "change", calendar: expect.objectContaining({ name: "Family" }), stands: "gone" };
    expect([await proposed(s, proposalId), (await wishes(s))[0]]).toEqual([{ isAnswered: false, ...gone }, { _id: proposalId, at: expect.any(Number), status: "pending", summary: expect.any(String), ...gone }]);
    expect([await refusal(decide(s, proposalId, true)), ...(await untouched(s, proposalId))]).toEqual([TOO_LATE, "pending", []]);
    expect(await refusal(decide(s, proposalId, false))).toBe("no refusal");
  });

  it("leaves what waits about another Event as it was", async () => {
    const s = await setup({ dentist, camp: { ...dentist, summary: "Title of camp" } });
    const [gone, stays] = [await asked(s), (await change(s, "camp", { title: "Title of hike" }, { ask: true })).proposalId!];
    s.google.remove("dentist");
    await readNow(s);
    expect((await wishes(s)).map((w) => [w._id, w.stands, w.then?.title])).toEqual([
      [stays, "open", "Title of hike"],
      [gone, "gone", undefined],
    ]);
  });

  it("has no word left either once the Event is older than the days that the app keeps", async () => {
    const s = await setup();
    await asked(s);
    vi.setSystemTime(Date.now() + 60 * DAY);
    await readNow(s);
    expect([await rowOf(s, "dentist"), (await proposals(s))[0].args]).toEqual([undefined, "{}"]);
  });

  it("shows no words of an Event, waiting or answered, once the calendar gives only times", async () => {
    const s = await setup({ dentist, camp: { ...dentist, summary: "Title of camp" } });
    const answered = await asked(s);
    await decide(s, answered, true);
    await settle(s);
    const waiting = (await remove(s, "camp", { ask: true })).proposalId!;
    expect((await wishes(s)).map((w) => [w._id, w.now?.title])).toEqual([
      [waiting, "Title of camp"],
      [answered, "Title of dentist"],
    ]);
    await patchCalendar(s, { right: "busy" });
    expect([JSON.stringify(await wishes(s)), JSON.stringify(await proposed(s, waiting))].join()).not.toMatch(SECRET);
    expect((await wishes(s)).map((w) => [w._id, w.stands, w.write?.status])).toEqual([
      [waiting, "gone", undefined],
      [answered, undefined, "sent"],
    ]);
  });

  it.each<[string, (s: Setup) => Promise<unknown>, string]>([
    ["the app may not change the calendar any more", (s) => patchCalendar(s, { mayWrite: false }), TOO_LATE],
    ["the service only shows it", (s) => patchCalendar(s, { right: "read" }), TOO_LATE],
    ["the Child does not see the calendar any more", (s) => patchCalendar(s, { shownTo: "parents" }), TOO_LATE],
    ["the Child may only see now", (s) => s.asPat.mutation(api.access.set, { subject: { kind: "member", memberId: s.sam }, area: "calendar", level: "see" }), "Sam now has See in Calendar; decline it instead"],
  ])("does nothing when %s", async (_, close, no) => {
    const s = await setup();
    for (const proposalId of [await asked(s), (await add(s, [], { ask: true })).proposalId!]) {
      const calendar = await s.t.run(async (ctx) => (await ctx.db.get("calendars", s.calendarId))!);
      await close(s);
      expect([(await proposed(s, proposalId)).isAnswered || (await proposed(s, proposalId)), await refusal(decide(s, proposalId, true)), ...(await untouched(s, proposalId))]).toMatchObject([{ stands: "gone" }, no, "pending", []]);
      await patchCalendar(s, { mayWrite: true, right: "write", shownTo: "everyone", writeJobId: calendar.writeJobId });
      await s.asPat.mutation(api.access.set, { subject: { kind: "member", memberId: s.sam }, area: "calendar", level: "act" });
    }
  });

  it("goes with the calendar when that leaves the app, and with the Child when they leave the Family", async () => {
    const s = await setup();
    await asked(s);
    await s.asPat.mutation(api.members.remove, { memberId: s.sam });
    expect((await proposals(s)).map((p) => [p.status, p.args])).toEqual([["declined", "{}"]]);
    await remove(s, "dentist", { as: s.asRobin, ask: true });
    // Robin asks about another calendar too, and that stays.
    const other = await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...calendar } = (await ctx.db.get("calendars", s.calendarId))!;
      return await ctx.db.insert("calendars", { ...calendar, externalId: "other@calendar.example.com", name: "Club" });
    });
    const stays = (await s.asRobin.mutation(api.calendar.add, { calendarId: other, event: { ...PARTY, memberIds: [] }, ask: true })).proposalId;
    await s.t.run(async (ctx) => await dropCalendar(ctx, s.calendarId));
    expect((await proposals(s)).map((p) => p.status)).toEqual(["declined", "pending"]);
    expect((await s.asPat.query(api.proposals.pending, {})).entries.map((e) => e._id)).toEqual([stays]);
  });
});

describe("a yes whose write does not get there", () => {
  it("is held up by the limits of the whole Family, and waits on", async () => {
    const s = await setup();
    const proposalId = await asked(s);
    for (let i = 0; i < MAX_AN_HOUR; i++) await add(s, [], { as: s.asPat });
    expect([await refusal(decide(s, proposalId, true)), await refusal(add(s, [s.sam])), (await proposals(s))[0].status]).toEqual([TOO_MANY, TOO_MANY, "pending"]);
    vi.setSystemTime(Date.now() + 61 * MINUTE);
    expect(await refusal(decide(s, proposalId, true))).toBe("no refusal");
  });

  it("is told to the Child and to the Parent who said yes, when somebody in Google was first", async () => {
    const s = await setup();
    const proposalId = await asked(s);
    s.google.put("dentist", { summary: "Title of surgeon" });
    await decide(s, proposalId, true);
    await settle(s);
    expect((await wishes(s))[0]).toMatchObject({ status: "approved", write: { status: "failed", reason: "changed" } });
    expect(await proposed(s, proposalId)).toMatchObject({ isAnswered: true, write: { status: "failed", reason: "changed" } });
    expect((await s.asAlex.query(api.calendar.changes, {})).changes).toMatchObject([{ by: "Sam", approvedBy: "Pat", status: "failed", reason: "changed" }]);
    expect(await pushes(s)).toEqual([
      [[s.sam], "A Parent said yes to what you asked for, but it did not get to the calendar. Look in the Calendar.", "/calendar/asked"],
      [[s.pat], "You said yes to what Sam asked for, but it did not get to the calendar.", "/calendar/changes"],
    ]);
    expect((await activity(s)).at(-1)).toEqual(["event.changed", "Sam", "asked for something in the Calendar, a Parent said yes, but it did not get to the calendar"]);
  });

  it("is told when the Event became private between the yes and the write", async () => {
    const s = await setup();
    await decide(s, await asked(s), true);
    const [{ _id }] = await written(s);
    // As the copy leaves it then.
    await s.t.run(async (ctx) => await ctx.db.patch("eventChanges", _id, { before: undefined, fields: undefined }));
    await settle(s);
    expect([(await written(s))[0].status, (await pushes(s)).map(([ids]) => ids), atGoogle(s, "dentist")?.location]).toEqual(["failed", [[s.sam], [s.pat]], "Place of dentist"]);
  });

  it("is told when the calendar was closed between the yes and the write", async () => {
    const s = await setup();
    await decide(s, await asked(s), true);
    await patchCalendar(s, { shownTo: "parents" });
    await settle(s);
    // Sam does not see the calendar any more, and so hears nothing of it.
    expect([(await written(s))[0].reason, (await pushes(s)).map(([ids]) => ids), await wishes(s)]).toEqual(["notAllowed", [[s.pat]], []]);
  });

  it("is tried again by the Child alone when nobody knows, and is there once", async () => {
    const s = await setup();
    const { proposalId } = await add(s, [], { ask: true });
    // The Event arrives, and no answer does.
    s.google.onTheWay = (request, own) => (request.method === "POST" || !request.url.pathname.endsWith("/events") ? answer(500, "secret Title") : own);
    await decide(s, proposalId!, true);
    await settle(s, 180);
    const [wish] = await wishes(s);
    const { changeId } = wish.write!;
    expect(wish).toMatchObject({ status: "approved", write: { status: "notKnown", mayTryAgain: true } });
    expect((await pushes(s)).map(([ids, body]) => [ids, String(body).includes("nobody knows if it got to the calendar")])).toEqual([
      [[s.sam], true],
      [[s.pat], true],
    ]);
    expect((await s.asPat.query(api.calendar.changes, {})).changes).toMatchObject([{ status: "notKnown", mayTryAgain: false }]);
    s.google.onTheWay = undefined;
    expect(await refusal(s.asPat.mutation(api.calendar.tryAgain, { changeId }))).toBe(NO_SUCH_CHANGE);
    await s.asSam.mutation(api.calendar.tryAgain, { changeId });
    await settle(s, 60);
    expect((await wishes(s))[0]).toMatchObject({ status: "approved", then: { title: "Title of party" }, write: { status: "sent" } });
    expect([s.google.all().map((e) => e.summary), (await written(s)).map((row) => row.proposalId)]).toEqual([["Title of dentist", "Title of party"], [proposalId, proposalId]]);
  });
});

describe("a calendar that is hidden from one Parent", () => {
  const hidden = async () => {
    const s = await setup();
    await patchCalendar(s, { shownTo: [s.pat, s.sam] });
    return s;
  };

  it("has Proposals that this Parent hears nothing of, whatever becomes of them", async () => {
    const s = await hidden();
    const [first, second, third] = [await asked(s), (await add(s, [], { ask: true })).proposalId!, (await add(s, [s.pat], { ask: true })).proposalId!];
    const silent = async () => {
      expect(await s.asAlex.query(api.proposals.pending, {})).toEqual({ entries: [], more: false });
      expect([await activity(s), (await s.asAlex.query(api.calendar.changes, {})).changes]).toEqual([[], []]);
      expect((await pushes(s)).filter(([ids]) => (ids as string[]).includes(s.alex))).toEqual([]);
    };
    await silent();
    expect((await s.asPat.query(api.proposals.pending, {})).entries.map((e) => e._id)).toEqual([first, second, third]);
    // The answers are those for one that never was.
    const never = await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get("proposals", first))!;
      const id = await ctx.db.insert("proposals", row);
      await ctx.db.delete("proposals", id);
      return id;
    });
    for (const approve of [true, false]) expect([await refusal(decide(s, first, approve, s.asAlex)), await refusal(decide(s, never, approve, s.asAlex))]).toEqual(["That Proposal is gone", "That Proposal is gone"]);
    expect([await refusal(proposed(s, first, s.asAlex)), await refusal(proposed(s, never, s.asAlex))]).toEqual([NO_SUCH_WISH, NO_SUCH_WISH]);
    // One that fails, one that is declined and one that is taken back.
    s.google.put("dentist", { summary: "Title of surgeon" });
    await decide(s, first, true);
    await decide(s, second, false);
    await s.asSam.mutation(api.calendar.takeWish, { proposalId: third });
    await settle(s);
    await silent();
    for (const id of [first, second]) expect([await refusal(decide(s, id, true, s.asAlex)), await refusal(proposed(s, id, s.asAlex))]).toEqual(["That Proposal is gone", NO_SUCH_WISH]);
    expect((await pushes(s)).map(([ids]) => ids)).toEqual([[s.sam], [s.pat]]);
  });

  it("leaves no gap in this Parent's list of the others", async () => {
    const s = await hidden();
    const exercise = (n: number) => ({ area: "training" as const, kind: "exercise.add", args: "{}", summary: `Add ${n}`, proposerKind: "member" as const, proposerId: s.robin, status: "pending" as const });
    for (let i = 0; i < 5; i++) await add(s, [], { ask: true });
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 200; i++) await ctx.db.insert("proposals", exercise(i));
    });
    const lists = async (as: As) => {
      const { entries, more } = await as.query(api.proposals.pending, {});
      return [entries.length, entries[0].summary, more];
    };
    expect([await lists(s.asAlex), await lists(s.asPat)]).toEqual([
      [200, "Add 0", false],
      [200, "Add an Event for the whole Family", true],
    ]);
  });

  it("is hidden from the Child who asked, once it is not shown to them any more", async () => {
    const s = await setup();
    const proposalId = await asked(s);
    await patchCalendar(s, { shownTo: "parents" });
    expect([await wishes(s), await s.asSam.query(api.proposals.mine, {}), await refusal(s.asSam.mutation(api.calendar.takeWish, { proposalId }))]).toEqual([[], [], NO_SUCH_WISH]);
  });
});
