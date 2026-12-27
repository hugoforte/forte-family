// Every public Calendar function, called by every kind of caller about a calendar
// shown in every way there is. A new function is added to FUNCTIONS, or the first
// test here fails. That no tool of the MCP server gives an Event is in mcp.test.ts,
// and that no other file can reach one in lib/calendarAccess.test.ts. All Members,
// calendars and Events are made up.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { CALENDAR_CONNECTORS } from "./connectors";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS, type AccessLevel } from "./lib/accessRules";
import { hasCalendar, MAX_WEEK_ROWS, NO_SUCH_CALENDAR, NO_SUCH_EVENT, NOT_TO_CHANGE, openEvent, readAddTo, readCopies, readWeek, startingFor } from "./lib/calendarAccess";
import { askAgain, NO_SUCH_CHANGE, readChange } from "./lib/calendarChanges";
import { FORGOTTEN_AT_ONCE } from "./lib/calendarCopy";
import { readChanges, takeBack } from "./lib/calendarHistory";
import { addEvent, ASKED_ALREADY, changeEvent, deleteEvent, NO_SUCH_WISH, NOBODY_TO_ASK, readProposed, readWishes, takeWishBack } from "./lib/calendarWishes";
import { chooseReminder, readReminder } from "./lib/eventReminders";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation" | "action">;

const DAY = 24 * 60 * 60_000;
// Monday, January 4, 2027.
const FIRST = Date.UTC(2027, 0, 4) / DAY;
const at = (day: number, hour: number) => (FIRST + day) * DAY + hour * 60 * 60_000;

// What a calendar that somebody may not see must never show: its words, and the
// times that belong to it alone.
const words = (key: string) => ({ calendar: `Name-of-${key}`, title: `Title-on-${key}`, place: `Place-on-${key}`, notes: `Notes-on-${key}` });

type Fields = Omit<Doc<"calendars">, "_id" | "_creationTime">;
type EventFields = Omit<Doc<"events">, "_id" | "_creationTime">;

const calendarRow = (key: string, over: Partial<Fields> = {}): Fields => ({
  connectorId: "fake",
  externalId: `${key}@calendar.example.com`,
  name: words(key).calendar,
  color: "teal",
  timeZone: "America/New_York",
  right: "read",
  shownTo: "everyone",
  mayWrite: false,
  readFrom: FIRST - 35,
  readTo: FIRST + 400,
  ...over,
});

const eventRow = (calendarId: Id<"calendars">, key: string, over: Partial<EventFields> = {}): EventFields => {
  const { title, place, notes } = words(key);
  const times = { firstDay: FIRST + 1, lastDay: FIRST + 1 };
  const row = { calendarId, externalId: `event-${key}`, version: "1", updatedAt: 1, isBusy: false, allDay: false, isLong: false, startAt: at(1, 15), endAt: at(1, 16), title, place, notes, link: `https://calendar.example.com/${key}`, memberIds: [], changeable: true, ...times, ...over };
  return { ...row, isLong: row.lastDay - row.firstDay >= 7 };
};

type Over = Partial<Fields> & { reads?: Partial<Doc<"calendarReads">> };
const add = async (t: T, key: string, { reads, ...over }: Over = {}, ...events: Partial<EventFields>[]) =>
  await t.run(async (ctx) => {
    const calendarId = await ctx.db.insert("calendars", calendarRow(key, over));
    await ctx.db.insert("calendarReads", { calendarId, connectorId: "fake", held: 1, nextReadAt: 0, failures: 0, lastReadAt: at(0, 9), ...reads });
    const eventIds = [];
    for (const [i, e] of (events.length > 0 ? events : [{}]).entries()) eventIds.push(await ctx.db.insert("events", eventRow(calendarId, key, { externalId: `event-${key}-${i}`, ...e })));
    return { calendarId, eventId: eventIds[0], eventIds };
  });

const PEOPLE = ["pat", "alex", "sam", "robin"] as const;
type Person = (typeof PEOPLE)[number];
const NOBODY = ["removedParent", "removedChild", "stranger", "signedOut"] as const;

// Who may see each of the calendars that family() makes, by how it is shown.
const SEEN_BY = {
  everyone: ["pat", "alex", "sam", "robin"],
  parents: ["pat", "alex"],
  pat: ["pat"],
  sam: ["sam"],
  alexAndRobin: ["alex", "robin"],
  removed: [],
  nobody: [],
  unknown: [],
  // Everyone's, but the service stopped sharing it: the calendar is named, and
  // none of its Events opens.
  notShared: [],
} satisfies Record<string, Person[]>;
type Key = keyof typeof SEEN_BY;
const KEYS = Object.keys(SEEN_BY) as Key[];
const mayOpen = (person: Person, key: Key) => (SEEN_BY[key] as Person[]).includes(person);

// Pat and Alex are Parents, Sam and Robin Children; one more of each was removed.
async function members(t: T) {
  const { parentId: pat, childId: sam, asParent, asChild, asStranger } = await familyWithParentAndChild(t);
  const ids = await t.run(async (ctx) => {
    const member = async (name: string, role: "parent" | "child") =>
      await ctx.db.insert("members", { name, email: `${name.toLowerCase()}@example.org`, role, workosUserId: `user_${name.toLowerCase()}` });
    return { alex: await member("Alex", "parent"), robin: await member("Robin", "child"), max: await member("Max", "parent"), kim: await member("Kim", "child") };
  });
  await asParent.mutation(api.members.remove, { memberId: ids.max });
  await asParent.mutation(api.members.remove, { memberId: ids.kim });
  const as: Record<Person | (typeof NOBODY)[number], As> = {
    pat: asParent,
    alex: t.withIdentity({ subject: "user_alex" }),
    sam: asChild,
    robin: t.withIdentity({ subject: "user_robin" }),
    removedParent: t.withIdentity({ subject: "user_max" }),
    removedChild: t.withIdentity({ subject: "user_kim" }),
    stranger: asStranger,
    signedOut: t,
  };
  return { as, ids: { pat, sam, ...ids } };
}

async function family(t: T) {
  const { as, ids } = await members(t);
  const shownTo: Record<Key, Fields["shownTo"]> = {
    everyone: "everyone",
    parents: "parents",
    pat: [ids.pat],
    sam: [ids.sam],
    alexAndRobin: [ids.alex, ids.robin],
    removed: [ids.max, ids.kim],
    nobody: [],
    unknown: "neighbors",
    notShared: "everyone",
  };
  const made = {} as Record<Key, Awaited<ReturnType<typeof add>> & { changeId: Id<"eventChanges">; sentId: Id<"eventChanges">; proposalId: Id<"proposals"> }>;
  for (const key of KEYS) {
    const own = await add(t, key, { shownTo: shownTo[key], right: "write", ...(key === "notShared" && { notSharedSince: at(0, 9), reads: { error: "notShared" } }) });
    // The app may write to each, and Pat asked it to: to add an Event, and nobody
    // knows what came of it; and to change the title of the one that is there, which
    // it did. Robin asked for another title for that one, back when each calendar was
    // shown to them.
    const asked = await t.run(async (ctx) => {
      const { calendarId, eventId } = own;
      const writeJobId = await ctx.scheduler.runAfter(20 * DAY, internal.calendarWrites.renewSwitch, { calendarId, due: 0 });
      await ctx.db.patch("calendars", calendarId, { mayWrite: true, writeJobId });
      const byPat = { calendarId, byId: ids.pat, at: at(0, 9) };
      const before = { title: `Before-on-${key}`, notes: words(key).notes, allDay: false, firstDay: FIRST + 1, lastDay: FIRST + 1, startAt: at(1, 15), endAt: at(1, 16), memberIds: [] };
      return {
        changeId: await ctx.db.insert("eventChanges", { ...byPat, externalId: `change-${key}`, mark: `change-${key}`, kind: "add", asked: { ...EVENT, title: words(key).title }, status: "notKnown" }),
        sentId: await ctx.db.insert("eventChanges", { ...byPat, externalId: `event-${key}-0`, mark: `mark-${key}`, kind: "change", version: "0", before, fields: { title: words(key).title }, status: "sent", newVersion: "1" }),
        proposalId: await ctx.db.insert("proposals", {
          area: "calendar",
          kind: "event.change",
          args: JSON.stringify({ eventId, version: "1", event: { title: `Wanted-on-${key}`, memberIds: [] } }),
          calendarId,
          summary: "Change an Event for the whole Family",
          proposerKind: "member",
          proposerId: ids.robin,
          proposerName: "Robin",
          status: "pending",
        }),
      };
    });
    made[key] = { ...own, ...asked };
  }
  return { as, ids, made };
}

const EVENT = { title: "Dentist", when: { firstDay: FIRST + 1, lastDay: FIRST + 1 }, memberIds: [] };
// Who sees what the app wrote to a calendar, takes it back, and answers a Child: a Parent
// who sees it.
const isParent = (person: Person) => person === "pat" || person === "alex";
const isParentOf = (person: Person, key: Key) => isParent(person) && mayOpen(person, key);
const NOT_A_PARENT = "Only a Parent sees what the app changed";
const NOT_TO_DECIDE = "Only a Parent decides what a Child asks for";

type About = { eventId: string; calendarId: string; changeId: string; sentId: string; proposalId: string };
type CalendarFunction = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, about: About) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, about: About) => Promise<unknown>;
  // One that opens one Event refuses the rest; one that lists leaves them out;
  // one tells of the calendars alone, by their ids; one says yes or no, and
  // nothing else. One lists the calendars to add to, one adds, two change an Event,
  // two are about what the caller asked for before, and two about what any Parent did.
  // Of the three about what a Child asks a Parent for, one lists the caller's own, one
  // takes one of them back, and one shows it to the Parent who decides. Two are about
  // the Reminder that the caller chose, and of no calendar.
  opens: "one" | "all" | "ids" | "yes" | "chosen" | "addTo" | "adds" | "edits" | "own" | "ownAdds" | "history" | "takesBack" | "wishes" | "takesWish" | "proposed";
};
// Those that put a write on its way, or refuse, with the refusal of each.
const WRITES: Partial<Record<CalendarFunction["opens"], (person: Person) => string>> = {
  adds: () => NO_SUCH_CALENDAR,
  edits: () => NOT_TO_CHANGE,
  ownAdds: (person) => (person === "pat" ? NO_SUCH_CALENDAR : NO_SUCH_CHANGE),
  takesBack: (person) => (isParent(person) ? NO_SUCH_CHANGE : NOT_A_PARENT),
};

const FUNCTIONS: Record<string, CalendarFunction> = {
  "calendar:isShown": {
    call: (as) => as.query(api.calendar.isShown, {}),
    core: (ctx, caller) => hasCalendar(ctx, caller),
    opens: "yes",
  },
  "calendar:week": {
    call: (as) => as.query(api.calendar.week, { first: FIRST }),
    core: (ctx, caller) => readWeek(ctx, caller, FIRST),
    opens: "all",
  },
  "calendar:copies": {
    call: (as) => as.query(api.calendar.copies, {}),
    core: (ctx, caller) => readCopies(ctx, caller),
    opens: "ids",
  },
  "calendar:event": {
    call: (as, { eventId }) => as.query(api.calendar.event, { eventId }),
    core: (ctx, caller, { eventId }) => openEvent(ctx, caller, eventId),
    opens: "one",
  },
  "calendar:addTo": {
    call: (as) => as.query(api.calendar.addTo, {}),
    core: (ctx, caller) => readAddTo(ctx, caller),
    opens: "addTo",
  },
  "calendar:reminder": {
    call: (as) => as.query(api.calendar.reminder, {}),
    core: (ctx, caller) => readReminder(ctx, caller),
    opens: "chosen",
  },
  "calendar:setReminder": {
    call: (as) => as.mutation(api.calendar.setReminder, { minutes: 30, titles: true }),
    core: (ctx, caller) => chooseReminder(ctx, caller, { minutes: 30, titles: true }),
    opens: "chosen",
  },
  "calendar:add": {
    call: (as, { calendarId }) => as.mutation(api.calendar.add, { calendarId, event: EVENT, ask: true }),
    core: (ctx, caller, { calendarId }) => addEvent(ctx, caller, { calendarId, event: EVENT, ask: true }),
    opens: "adds",
  },
  "calendar:change": {
    call: (as, { changeId }) => as.query(api.calendar.change, { changeId }),
    core: (ctx, caller, { changeId }) => readChange(ctx, caller, changeId),
    opens: "own",
  },
  "calendar:tryAgain": {
    call: (as, { changeId }) => as.mutation(api.calendar.tryAgain, { changeId }),
    core: (ctx, caller, { changeId }) => askAgain(ctx, caller, changeId),
    opens: "ownAdds",
  },
  "calendar:edit": {
    call: (as, { eventId }) => as.mutation(api.calendar.edit, { eventId, version: "1", event: EVENT, ask: true }),
    core: (ctx, caller, { eventId }) => changeEvent(ctx, caller, { eventId, version: "1", event: EVENT, ask: true }),
    opens: "edits",
  },
  "calendar:remove": {
    call: (as, { eventId }) => as.mutation(api.calendar.remove, { eventId, version: "1", ask: true }),
    core: (ctx, caller, { eventId }) => deleteEvent(ctx, caller, { eventId, version: "1", ask: true }),
    opens: "edits",
  },
  "calendar:wishes": {
    call: (as) => as.query(api.calendar.wishes, {}),
    core: (ctx, caller) => readWishes(ctx, caller),
    opens: "wishes",
  },
  "calendar:takeWish": {
    call: (as, { proposalId }) => as.mutation(api.calendar.takeWish, { proposalId }),
    core: (ctx, caller, { proposalId }) => takeWishBack(ctx, caller, proposalId),
    opens: "takesWish",
  },
  "calendar:proposed": {
    call: (as, { proposalId }) => as.query(api.calendar.proposed, { proposalId }),
    core: (ctx, caller, { proposalId }) => readProposed(ctx, caller, proposalId),
    opens: "proposed",
  },
  "calendar:changes": {
    call: (as) => as.query(api.calendar.changes, {}),
    core: (ctx, caller) => readChanges(ctx, caller),
    opens: "history",
  },
  "calendar:takeBack": {
    call: (as, { sentId }) => as.mutation(api.calendar.takeBack, { changeId: sentId }),
    core: (ctx, caller, { sentId }) => takeBack(ctx, caller, sentId),
    opens: "takesBack",
  },
};

// Those that run by themselves. No caller reaches them.
const INTERNAL = [
  ...["begin", "believe", "drop", "fail", "finish", "forget", "keep", "read"].map((name) => `calendarSync:${name}`),
  ...["begin", "forgetOld", "renewSwitch", "send", "settle"].map((name) => `calendarWrites:${name}`),
  ...["remind", "toTell"].map((name) => `eventReminders:${name}`),
];

const refusedOr = (run: Promise<unknown>) => run.catch((err: ConvexError<string>) => ({ refused: err.data }));

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    return err instanceof ConvexError ? err.data : (err as Error).message;
  }
  return "no refusal";
}

// The Convex functions of every file about the Calendar.
// lib/calendarAccess.test.ts keeps any other file from reaching an Event.
const modules = import.meta.glob<Record<string, unknown>>(["./**/calendar*.ts", "./**/event*.ts", "./connectors/*Calendar/**/*.ts", "!./**/*.test.ts"], { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(modules).flatMap(([path, exports]) =>
  Object.entries(exports)
    .filter(([, f]) => (f as Registered).isPublic === true || (f as Registered).isInternal === true)
    .map(([name, f]) => ({ name: `${path.slice(2, -3)}:${name}`, f: f as Registered })),
);

beforeEach(() => {
  vi.useFakeTimers({ now: at(0, 12) });
  vi.stubEnv("CONNECTORS", "fake");
  const nothing = () => Promise.reject(new Error("No test here asks the service"));
  const writes = { add: nothing, change: nothing, remove: nothing, restore: nothing, addSeries: nothing, removeSeries: nothing };
  CALENDAR_CONNECTORS.fake = { id: "fake", name: "Fake Calendar", area: "calendar", arrives: { kind: "poll", everyMinutes: 15 }, read: nothing, writes };
});
afterEach(() => {
  delete CALENDAR_CONNECTORS.fake;
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("every Calendar function", () => {
  it("is in the table above, or runs by itself", () => {
    expect(functions.filter(({ f }) => f.isPublic).map((p) => p.name).sort()).toEqual(Object.keys(FUNCTIONS).sort());
    expect(functions.filter(({ f }) => !f.isPublic).map((p) => p.name).sort()).toEqual([...INTERNAL].sort());
  });

  // Convex puts the whole value in the log when a validator refuses it: all the
  // arguments together, when one of them is missing or has another name.
  it("gives Convex no title, place or address to check, going in or out", () => {
    for (const { name, f } of functions.filter(({ f }) => f.isPublic)) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      if (["calendar:add", "calendar:edit"].includes(name)) {
        expect([name, f.exportArgs()]).toEqual([name, '{"type":"any"}']);
        continue;
      }
      const args = Object.keys((JSON.parse(f.exportArgs()) as { value: object }).value);
      expect([name, args.filter((arg) => !["first", "eventId", "changeId", "proposalId", "version", "before", "ask", "minutes", "titles"].includes(arg))]).toEqual([name, []]);
    }
    for (const { name, f } of functions.filter(({ f }) => !f.isPublic)) {
      expect([name, f.exportArgs()]).toEqual([name, expect.not.stringMatching(/"type":"(string|record|bytes)"/)]);
      expect([name, f.exportReturns()]).toEqual([name, expect.not.stringMatching(/"type":"(string|any|record|bytes|object)"/)]);
    }
  });

  for (const [name, fn] of Object.entries(FUNCTIONS)) {
    describe(name, () => {
      for (const person of PEOPLE) {
        // A Child who may add asks a Parent, and a Parent does not have to.
        const isForParents = ["ownAdds", "history", "takesBack", "proposed"].includes(fn.opens);
        // What Robin asked for about a calendar that is no longer shared is theirs still.
        const isRobins = (key: Key) => person === "robin" && (mayOpen(person, key) || key === "notShared");
        const mine = KEYS.filter((key) => (["wishes", "takesWish"].includes(fn.opens) ? isRobins(key) : (isForParents ? isParentOf : mayOpen)(person, key)));
        it(`gives ${person} ${mine.join(", ") || "none"}, and nothing of the rest`, async () => {
          const t = newTest();
          const { as, made } = await family(t);
          for (const key of KEYS) {
            const result = JSON.stringify(await refusedOr(fn.call(as[person], made[key])));
            if (fn.opens === "yes") {
              expect(result).toBe("true");
              continue;
            }
            if (fn.opens === "chosen") {
              expect(JSON.parse(result)).toEqual(name === "calendar:reminder" ? { isSetUp: false, hasDevice: false, minutes: null, titles: false } : null);
              continue;
            }
            if (fn.opens === "addTo") {
              const { calendar } = words(key);
              expect([key, result.includes(calendar), result.includes(made[key].calendarId)]).toEqual([key, mayOpen(person, key), mayOpen(person, key)]);
              expect(result).not.toMatch(/Title|Place|Notes|example\.com/);
              continue;
            }
            const wanted = `Wanted-on-${key}`;
            if (fn.opens === "wishes") {
              const { calendar, title } = words(key);
              const hasWords = isRobins(key) && key !== "notShared";
              expect([key, result.includes(calendar), result.includes(made[key].proposalId), result.includes(title), result.includes(wanted)]).toEqual([key, isRobins(key), isRobins(key), hasWords, hasWords]);
              expect(JSON.parse(result)).toHaveLength(mine.length);
              continue;
            }
            if (fn.opens === "takesWish") {
              const left = await t.run(async (ctx) => await ctx.db.get("proposals", made[key].proposalId));
              expect([key, result, left === null]).toEqual([key, isRobins(key) ? "null" : JSON.stringify({ refused: NO_SUCH_WISH }), isRobins(key)]);
              continue;
            }
            if (fn.opens === "proposed") {
              if (isParentOf(person, key)) for (const word of [...Object.values(words(key)), wanted]) expect(result).toContain(word);
              // Whoever sees the calendar hears that the Event is gone, and no word of it.
              else if (isParent(person) && key === "notShared") expect(JSON.parse(result)).toEqual({ isAnswered: false, ask: "change", calendar: expect.objectContaining({ name: words(key).calendar }), stands: "gone" });
              else expect([key, result]).toEqual([key, JSON.stringify({ refused: isParent(person) ? NO_SUCH_WISH : NOT_TO_DECIDE })]);
              continue;
            }
            if (fn.opens === "own") {
              expect([key, result]).toEqual([key, JSON.stringify(person === "pat" ? { status: "notKnown" } : { refused: NO_SUCH_CHANGE })]);
              continue;
            }
            const refusedWith = WRITES[fn.opens]?.(person);
            if (refusedWith) {
              const isDone = isParentOf(person, key) && (fn.opens !== "ownAdds" || person === "pat");
              // Of the calendar that Sam alone sees, there is no Parent to ask.
              const isOpenToAsk = !isParent(person) && !isForParents && mayOpen(person, key);
              // Robin has asked about each Event already.
              const isAskedBefore = person === "robin" && fn.opens === "edits";
              const isAsked = isOpenToAsk && key !== "sam" && !isAskedBefore;
              const no = isOpenToAsk ? (isAskedBefore ? ASKED_ALREADY : NOBODY_TO_ASK) : refusedWith;
              const answer = isDone || isAsked ? expect.stringMatching(isDone ? /^\{"changeId":"[^"]+"\}$/ : /^\{"proposalId":"[^"]+"\}$/) : JSON.stringify({ refused: no });
              expect([key, result]).toEqual([key, answer]);
              const { calendarId } = made[key];
              const kept = await t.run(async (ctx) => [
                (await ctx.db.query("eventChanges").withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId)).collect()).length,
                (await ctx.db.query("proposals").collect()).filter((one) => one.calendarId === calendarId).length,
              ]);
              expect([key, kept]).toEqual([key, [isDone ? 3 : 2, isAsked ? 2 : 1]]);
              continue;
            }
            if (fn.opens === "history") {
              if (!isParent(person)) expect(result).toBe(JSON.stringify({ refused: NOT_A_PARENT }));
              const { calendar, title, notes } = words(key);
              for (const word of [calendar, title, notes, `Before-on-${key}`, made[key].calendarId, made[key].eventId, made[key].sentId]) expect([key, word, result.includes(word)]).toEqual([key, word, isParentOf(person, key)]);
              // As many as there are for them to see, and no word of the rest.
              if (isParent(person)) expect((JSON.parse(result) as { changes: unknown[] }).changes).toHaveLength(2 * mine.length);
              expect(result).not.toMatch(/example\.com/);
              continue;
            }
            if (fn.opens === "one") {
              if (mayOpen(person, key)) for (const word of Object.values(words(key))) expect(result).toContain(word);
              else expect([key, result]).toEqual([key, JSON.stringify({ refused: NO_SUCH_EVENT })]);
              continue;
            }
            if (fn.opens === "ids") {
              for (const word of Object.values(words(key))) expect(result).not.toContain(word);
              expect([key, result.includes(made[key].calendarId)]).toEqual([key, mayOpen(person, key) || key === "notShared"]);
              continue;
            }
            const { calendar, title, place, notes } = words(key);
            expect([key, result.includes(place), result.includes(notes)]).toEqual([key, false, false]);
            expect([key, result.includes(title), result.includes(made[key].eventId)]).toEqual([key, mayOpen(person, key), mayOpen(person, key)]);
            // Of the one that is no longer shared, the calendar alone.
            expect([key, result.includes(calendar), result.includes(made[key].calendarId)]).toEqual([key, mayOpen(person, key) || key === "notShared", mayOpen(person, key) || key === "notShared"]);
          }
        });
      }

      it("shows nothing to a removed Member, a stranger or someone signed out", async () => {
        const t = newTest();
        const { as, made } = await family(t);
        for (const who of NOBODY) {
          for (const key of KEYS) expect([who, key, await refusal(fn.call(as[who], made[key]))]).toEqual([who, key, "Not signed in, or not a Member of this Family"]);
        }
      });

      it("shows nothing to any Agent, whatever its Access, and says so alike for every Event", async () => {
        const t = newTest();
        const { as, ids, made } = await family(t);
        for (const level of ACCESS_LEVELS) {
          for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
            const memberId = kind === "parentsAgent" ? ids.pat : ids.sam;
            await as.pat.mutation(api.access.set, { subject: kind === "familyAgent" ? { kind } : { kind: "agent", memberId }, area: "calendar", level });
            for (const about of [...KEYS.map((key) => made[key]), { eventId: "no such id", calendarId: "no such id", changeId: "no such id", sentId: "no such id", proposalId: "no such id" }]) {
              const asked = t.run(async (ctx) => fn.core(ctx, kind === "familyAgent" ? { kind } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }, about));
              expect([kind, level, await refusal(asked)]).toEqual([kind, level, "No Agent has Access to the Calendar yet"]);
            }
          }
        }
      });

      it("shows a Child with See, Suggest or Act the same, but nothing to change at See, and nothing at all at Off", async () => {
        const all = async (level: AccessLevel) => {
          const t = newTest();
          const { as, ids, made } = await family(t);
          await as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: ids.robin }, area: "calendar", level });
          const given = await Promise.all(KEYS.map(async (key) => await fn.call(as.robin, made[key]).catch((err: ConvexError<string>) => err.data)));
          return fn.opens === "adds" ? given.map((one) => (typeof one === "string" ? one : Object.keys(one as object))) : given;
        };
        const usual = await all("act");
        const atOff = fn.opens === "yes" ? false : fn.opens === "addTo" ? [] : "No Access to Calendar";
        expect(await all("off")).toEqual(KEYS.map(() => atOff));
        // Every Event of these is one that a Child asks a Parent about at Act too.
        const waits = (calendar: object, waits: string) => expect.objectContaining({ ...calendar, waits });
        expect(await all("suggest")).toEqual(fn.opens === "addTo" ? usual.map((list) => (list as object[]).map((c) => waits(c, "everything"))) : usual);
        if (fn.opens === "addTo") expect(usual).toEqual(usual.map((list) => (list as object[]).map((c) => waits(c, "forOthers"))));
        const seen = (given: unknown) => {
          if (fn.opens === "addTo") return [];
          if (fn.opens === "adds" || fn.opens === "edits") return WRITES[fn.opens]!("robin");
          // A yes could do nothing for them now.
          if (fn.opens === "wishes") return (given as object[]).map((one) => ({ ...one, stands: "gone" }));
          return fn.opens === "one" && typeof given === "object" ? { ...given, edit: undefined } : given;
        };
        expect(await all("see")).toEqual(usual.map(seen));
      });
    });
  }
});

// Asked by no caller, but by the look for what starts soon (lib/eventReminders.ts).
describe("what starts soon", () => {
  it("is for each Member what they may open, and nothing of the rest", async () => {
    const t = newTest();
    const { ids } = await family(t);
    const found = await t.run(async (ctx) => {
      const members = await Promise.all(PEOPLE.map(async (person) => (await ctx.db.get("members", ids[person]))!));
      return await startingFor(ctx, members, { after: at(1, 14), until: at(1, 15) });
    });
    const titles = found.map(({ events }) => events.map((e) => e.title).sort());
    expect(titles).toEqual(PEOPLE.map((person) => KEYS.filter((key) => mayOpen(person, key)).map((key) => words(key).title).sort()));
  });
});

describe("one answer for no", () => {
  it("is the same for an Event that is not theirs, is gone, never was, or whose calendar went", async () => {
    const t = newTest();
    const { as, ids, made } = await family(t);
    const [gone, orphan] = [await add(t, "gone"), await add(t, "orphan")];
    await t.run(async (ctx) => {
      await ctx.db.delete("events", gone.eventId);
      await ctx.db.delete("calendars", orphan.calendarId);
    });
    for (const eventId of [made.pat.eventId, made.notShared.eventId, gone.eventId, orphan.eventId, made.everyone.calendarId, ids.sam, "", "no such id", "x".repeat(5000)]) {
      expect(await refusal(as.sam.query(api.calendar.event, { eventId }))).toBe(NO_SUCH_EVENT);
    }
  });

  it("is no calendar at all: the same week as where none is connected", async () => {
    const [none, hidden] = [newTest(), newTest()];
    const { as: asNone } = await members(none);
    const { as } = await members(hidden);
    await add(hidden, "parents", { shownTo: "parents" });
    await add(hidden, "nobody", { shownTo: [] });
    const empty = { calendars: [], events: [], more: false };
    expect(await asNone.sam.query(api.calendar.week, { first: FIRST })).toEqual(empty);
    expect(await as.sam.query(api.calendar.week, { first: FIRST })).toEqual(empty);
    expect([await asNone.sam.query(api.calendar.copies, {}), await as.sam.query(api.calendar.copies, {})]).toEqual([[], []]);
    const isShown = async (who: As) => await who.query(api.calendar.isShown, {});
    expect([await isShown(asNone.pat), await isShown(asNone.sam), await isShown(as.sam), await isShown(as.pat)]).toEqual([false, false, false, true]);
    expect((await as.pat.query(api.calendar.week, { first: FIRST })).calendars).toHaveLength(1);
  });

  it("holds in counts, colors and times: a calendar full of Events changes nothing for who may not see it", async () => {
    const t = newTest();
    const { as, ids } = await members(t);
    await add(t, "shared", { color: "teal" }, { uid: "same" }, {});
    const before = await as.sam.query(api.calendar.week, { first: FIRST });
    const copies = await as.sam.query(api.calendar.copies, {});
    // The same Event is on the one he may not see, which was read later, failed
    // since, and holds more than one week may give.
    const { calendarId } = await add(t, "hidden", { shownTo: [ids.pat], color: "red", reads: { lastReadAt: at(0, 11), error: "unavailable", failures: 3 } }, { uid: "same" });
    await t.run(async (ctx) => {
      for (let i = 0; i <= MAX_WEEK_ROWS; i++) await ctx.db.insert("events", eventRow(calendarId, "hidden", { externalId: `many-${i}` }));
    });
    expect(await as.sam.query(api.calendar.week, { first: FIRST })).toEqual(before);
    expect(await as.sam.query(api.calendar.copies, {})).toEqual(copies);
    expect(before.events[0].calendarIds).toHaveLength(1);
    const pats = await as.pat.query(api.calendar.week, { first: FIRST });
    expect([pats.more, pats.events[0].calendarIds.length]).toEqual([true, 2]);
  });

  it("refuses a week that starts on no day, without repeating it", async () => {
    const t = newTest();
    const { as } = await members(t);
    for (const first of [-5, 0.5, 61_237_000, Number.NaN]) expect(await refusal(as.pat.query(api.calendar.week, { first }))).toBe("A week starts on a day, by its number");
  });
});

describe("calendar.week", () => {
  const titles = async (as: As, first = FIRST) => (await as.query(api.calendar.week, { first })).events.map((e) => e.title);

  it("gives the Events of its days and of two more on each side, in their order", async () => {
    const t = newTest();
    const { as } = await members(t);
    const allDay = (title: string, firstDay: number, lastDay = firstDay) => ({ title, allDay: true, startAt: undefined, endAt: undefined, firstDay: FIRST + firstDay, lastDay: FIRST + lastDay });
    const timed = (title: string, day: number, hour: number, lastDay = day) => ({ title, firstDay: FIRST + day, lastDay: FIRST + lastDay, startAt: at(day, hour), endAt: at(lastDay, hour + 1) });
    await add(
      t,
      "shared",
      {},
      timed("the evening", 2, 23),
      timed("the morning", 2, 9),
      allDay("all day", 2),
      timed("over midnight, into its first day", -3, 23, -2),
      allDay("a week, to its first day", -8, -2),
      allDay("a week that ended before that", -9, -3),
      allDay("a trip of months", -100, 60),
      allDay("a long one from its last day", 8, 30),
      allDay("a long one from the day after that", 9, 30),
      allDay("a long one that ended on its first day", -30, -2),
      allDay("a long one that ended before that", -30, -3),
      timed("two days before", -2, 9),
      timed("two days after", 8, 9),
      timed("three days before", -3, 9),
      timed("three days after", 9, 9),
    );
    expect(await titles(as.sam)).toEqual([
      "a trip of months",
      "a long one that ended on its first day",
      "a week, to its first day",
      "over midnight, into its first day",
      "two days before",
      "all day",
      "the morning",
      "the evening",
      "a long one from its last day",
      "two days after",
    ]);
  });

  it("gives an Event of any length in each week that it touches, and in no other", async () => {
    const t = newTest();
    const { as } = await members(t);
    for (const days of [1, 6, 7, 8, 9, 20]) {
      const [firstDay, lastDay] = [FIRST + 14, FIRST + 14 + days - 1];
      const { calendarId, eventId } = await add(t, `${days} days`, {}, { firstDay, lastDay });
      for (let first = FIRST; first < FIRST + 50; first++) {
        const isThere = (await titles(as.sam, first)).length > 0;
        expect([days, first - FIRST, isThere]).toEqual([days, first - FIRST, firstDay <= first + 8 && lastDay >= first - 2]);
      }
      await t.run(async (ctx) => {
        await ctx.db.delete("events", eventId);
        await ctx.db.delete("calendars", calendarId);
      });
    }
  });

  it("shows the same Event on two calendars once, with both and with everyone it is for", async () => {
    const t = newTest();
    const { as, ids } = await members(t);
    const one = await add(t, "one", { color: "blue" }, { uid: "same", memberIds: [ids.sam] });
    const two = await add(t, "two", { color: "pink", shownTo: "parents" }, { uid: "same", memberIds: [ids.robin, ids.sam] });
    const pats = await as.pat.query(api.calendar.week, { first: FIRST });
    expect(pats.events).toMatchObject([{ _id: one.eventId, calendarIds: [one.calendarId, two.calendarId], who: [{ name: "Sam" }, { name: "Robin" }] }]);
    expect(pats.events[0].who).toHaveLength(2);
    // Robin may not see the second one: neither that it is there, nor whom it is for.
    expect((await as.robin.query(api.calendar.week, { first: FIRST })).events).toEqual([expect.objectContaining({ calendarIds: [one.calendarId], who: [{ _id: ids.sam, name: "Sam" }] })]);
  });

  it("gives of a Busy one its times, and of each no more than the list shows", async () => {
    const t = newTest();
    const { as, ids } = await members(t);
    await add(t, "own", { ownerId: ids.alex, right: "busy" }, { isBusy: true, title: undefined, place: undefined, notes: undefined, link: undefined, memberIds: [ids.alex] });
    const { events, calendars } = await as.sam.query(api.calendar.week, { first: FIRST });
    const times = { allDay: false, firstDay: FIRST + 1, lastDay: FIRST + 1, startAt: at(1, 15), endAt: at(1, 16), startZone: undefined, endZone: undefined };
    expect(events).toEqual([{ _id: expect.any(String), calendarIds: [calendars[0]._id], isBusy: true, title: undefined, ...times, who: [{ _id: ids.alex, name: "Alex" }] }]);
    // Neither its address at the service, nor who it belongs to or is shown to.
    expect(calendars).toEqual([{ _id: expect.any(String), name: words("own").calendar, color: "teal", readFrom: FIRST - 35, readTo: FIRST + 400 }]);
  });

  // Convex runs a query again when a row it read is written, and each read of a
  // calendar writes calendarReads.
  it("reads nothing that every read of a calendar writes", async () => {
    const t = newTest();
    const { ids } = await members(t);
    await add(t, "one");
    const asked = await t.run(async (ctx) => {
      const tables: string[] = [];
      const query = (table: "calendars") => {
        tables.push(table);
        return ctx.db.query(table);
      };
      const db = new Proxy(ctx.db, { get: (own, name) => (name === "query" ? query : Reflect.get(own, name)) });
      await readWeek({ ...ctx, db }, { kind: "member", member: (await ctx.db.get("members", ids.pat))! }, FIRST);
      return tables;
    });
    expect(asked).toEqual(expect.arrayContaining(["calendars", "events"]));
    expect(asked).not.toContain("calendarReads");
  });
});

describe("calendar.copies", () => {
  // The page says that a copy is old, also when no read is tried or none ends.
  it.each([
    [15, 60],
    [60, 180],
  ])("says when each was read, and until when that holds good: read every %d minutes, for %d", async (everyMinutes, minutes) => {
    CALENDAR_CONNECTORS.fake = { id: "fake", name: "Fake Calendar", area: "calendar", arrives: { kind: "poll", everyMinutes }, read: async () => ({ changes: [] }) };
    try {
      vi.stubEnv("CONNECTORS", "fake");
      const t = newTest();
      const { as } = await members(t);
      const read = await add(t, "read");
      const never = await add(t, "never", { readFrom: undefined, readTo: undefined, reads: { lastReadAt: undefined } });
      expect(await as.sam.query(api.calendar.copies, {})).toEqual([
        { _id: read.calendarId, lastReadAt: at(0, 9), freshUntil: at(0, 9) + minutes * 60_000, trouble: undefined },
        { _id: never.calendarId, lastReadAt: undefined, freshUntil: undefined, trouble: undefined },
      ]);
    } finally {
      delete CALENDAR_CONNECTORS.fake;
    }
  });

  it("says that a calendar could not be read, or is no longer shared, and in no other words", async () => {
    const t = newTest();
    const { as } = await members(t);
    await add(t, "one", { reads: { error: "Dentist at 5" } });
    await add(t, "two", { notSharedSince: at(0, 9), reads: { error: "notShared" } });
    const copies = await as.sam.query(api.calendar.copies, {});
    expect(copies.map((c) => c.trouble)).toEqual(["notRead", "notShared"]);
    expect(JSON.stringify(copies)).not.toContain("Dentist");
    expect((await as.sam.query(api.calendar.week, { first: FIRST })).events.map((e) => e.title)).toEqual([words("one").title]);
  });
});

describe("a week with very many Events", () => {
  it("gives at most so many, and says that there are more", async () => {
    const t = newTest();
    const { as } = await members(t);
    const { calendarId } = await add(t, "full");
    await t.run(async (ctx) => {
      for (let i = 1; i < MAX_WEEK_ROWS; i++) await ctx.db.insert("events", eventRow(calendarId, "full", { externalId: `many-${i}` }));
    });
    const week = async () => await as.sam.query(api.calendar.week, { first: FIRST });
    expect([(await week()).events.length, (await week()).more]).toEqual([MAX_WEEK_ROWS, false]);
    await t.run(async (ctx) => void (await ctx.db.insert("events", eventRow(calendarId, "full", { externalId: "one more" }))));
    expect([(await week()).events.length, (await week()).more]).toEqual([MAX_WEEK_ROWS, true]);
  });
});

describe("calendar.event", () => {
  it("gives the whole Event, its calendar, and who sees that", async () => {
    const t = newTest();
    const { as, ids } = await members(t);
    const notes = '<b>Bring</b> shoes\n<img src="https://example.com/x.png">';
    const { calendarId, eventId } = await add(t, "one", { color: "green", shownTo: [ids.sam, ids.pat] }, { notes, isCut: true, startZone: "Europe/Paris", endZone: "Europe/Paris", memberIds: [ids.sam] });
    expect(await as.sam.query(api.calendar.event, { eventId })).toEqual({
      _id: eventId,
      isBusy: false,
      title: words("one").title,
      allDay: false,
      firstDay: FIRST + 1,
      lastDay: FIRST + 1,
      startAt: at(1, 15),
      endAt: at(1, 16),
      startZone: "Europe/Paris",
      endZone: "Europe/Paris",
      place: words("one").place,
      // As it was typed: whoever shows it shows text.
      notes,
      isCut: true,
      link: "https://calendar.example.com/one",
      who: [{ _id: ids.sam, name: "Sam" }],
      calendars: [
        {
          _id: calendarId,
          name: words("one").calendar,
          color: "green",
          seenBy: [
            { _id: ids.pat, name: "Pat" },
            { _id: ids.sam, name: "Sam" },
          ],
        },
      ],
    });
    await t.run(async (ctx) => void (await ctx.db.patch("calendars", calendarId, { shownTo: "everyone" })));
    expect(await as.robin.query(api.calendar.event, { eventId })).toMatchObject({ calendars: [{ seenBy: "everyone" }], isCut: true });
  });

  it("names both calendars of the same Event, and to who may see one of them that one alone", async () => {
    const t = newTest();
    const { as, ids } = await members(t);
    const [{ calendarId: parents, eventId }, all] = [
      await add(t, "one", { shownTo: "parents" }, { uid: "same", memberIds: [ids.robin] }),
      await add(t, "two", {}, { uid: "same", memberIds: [ids.sam] }, { uid: "another" }),
    ];
    // Gone from the service, moved to another time, or Busy: no part of it.
    await add(t, "gone", { notSharedSince: at(0, 9) }, { uid: "same" });
    await add(t, "moved", {}, { uid: "same", startAt: at(1, 17) });
    await add(t, "busy", {}, { uid: "same", isBusy: true });
    for (const id of [eventId, all.eventId]) {
      const { calendars, who } = await as.pat.query(api.calendar.event, { eventId: id });
      expect(calendars.map((c) => [c._id, c.seenBy])).toEqual([
        [parents, "parents"],
        [all.calendarId, "everyone"],
      ]);
      expect(who.map(({ name }) => name).sort()).toEqual(["Robin", "Sam"]);
    }
    const sams = await as.sam.query(api.calendar.event, { eventId: all.eventId });
    expect([sams.calendars.map((c) => c._id), sams.who.map(({ name }) => name)]).toEqual([[all.calendarId], ["Sam"]]);
  });

  const namesBoth = async (as: As, made: Awaited<ReturnType<typeof add>>[]) => {
    const both = made.map((c) => c.calendarId);
    const { events } = await as.query(api.calendar.week, { first: FIRST });
    expect(events.filter((e) => e.calendarIds.length > 1).map((e) => e.calendarIds)).toEqual([both]);
    for (const { eventId } of made) expect((await as.query(api.calendar.event, { eventId })).calendars.map((c) => c._id)).toEqual(both);
  };

  it("names both where the calendars are in different time zones, and have it on different days", async () => {
    const t = newTest();
    const { as } = await members(t);
    // Midnight UTC: the evening before in New York, the morning in Tokyo. Seven
    // days in one time zone can be eight, a long Event, in the other.
    for (const [uid, hours] of [["short", 1], ["long", 7 * 24 - 1]] as const) {
      const times = { uid, startAt: at(1, 0), endAt: at(1, hours) };
      const last = Math.floor(hours / 24);
      const made = [
        await add(t, `${uid}-ny`, {}, { ...times, firstDay: FIRST, lastDay: FIRST + 7 * Number(uid === "long") }),
        await add(t, `${uid}-tokyo`, { timeZone: "Asia/Tokyo" }, { ...times, firstDay: FIRST + 1, lastDay: FIRST + 1 + last }),
      ];
      const rows = await t.run(async (ctx) => await Promise.all(made.map((c) => ctx.db.get("events", c.eventId))));
      expect(rows.map((e) => e?.isLong)).toEqual([uid === "long", false]);
      await namesBoth(as.pat, made);
      await t.run(async (ctx) => {
        for (const c of made) await ctx.db.delete("calendars", c.calendarId);
      });
    }
  });

  it("names both however many other Events a calendar has that day, and for one that lasts all day too", async () => {
    const t = newTest();
    const { as } = await members(t);
    const others = Array.from({ length: 120 }, (_, i) => ({ uid: `other-${i}` }));
    const allDay = { uid: "camp", allDay: true, startAt: undefined, endAt: undefined };
    for (const same of [{ uid: "same" }, allDay]) {
      const made = [await add(t, `${same.uid}-one`, {}, same), await add(t, `${same.uid}-two`, {}, ...others, same)].map((c) => ({ ...c, eventId: c.eventIds[c.eventIds.length - 1] }));
      await namesBoth(as.pat, made);
      await t.run(async (ctx) => {
        for (const c of made) await ctx.db.delete("calendars", c.calendarId);
      });
    }
  });
});

describe("a Member who leaves", () => {
  it("takes their own calendars along, is named on no other, and no Event is for them any more", async () => {
    const t = newTest();
    const { as, ids } = await members(t);
    const own = await add(t, "robins", { ownerId: ids.robin }, ...Array.from({ length: FORGOTTEN_AT_ONCE + 5 }, () => ({})));
    const named = await add(t, "named", { shownTo: [ids.robin, ids.sam], addedById: ids.robin }, { memberIds: [ids.robin, ids.sam] });
    const alone = await add(t, "alone", { shownTo: [ids.robin] });
    const parents = await add(t, "parents", { shownTo: "parents", ownerId: ids.pat });
    await as.pat.mutation(api.members.remove, { memberId: ids.robin });
    // Its Events open for nobody at once, though their rows go later: one
    // function cannot read those of many calendars.
    expect(await t.run(async (ctx) => (await ctx.db.query("events").withIndex("by_calendar_external", (q) => q.eq("calendarId", own.calendarId)).collect()).length)).toBe(FORGOTTEN_AT_ONCE + 5);
    expect(await refusal(as.pat.query(api.calendar.event, { eventId: own.eventIds[FORGOTTEN_AT_ONCE + 4] }))).toBe(NO_SUCH_EVENT);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const left = await t.run(async (ctx) => ({ calendars: await ctx.db.query("calendars").collect(), reads: await ctx.db.query("calendarReads").collect(), events: await ctx.db.query("events").collect() }));
    expect(left.reads.map((r) => r.calendarId)).toEqual(left.calendars.map((c) => c._id));
    expect(left.calendars.map((c) => [c._id, c.shownTo])).toEqual([
      [named.calendarId, [ids.sam]],
      [alone.calendarId, []],
      [parents.calendarId, "parents"],
    ]);
    expect(left.events.map((e) => e._id)).toEqual([named.eventId, alone.eventId, parents.eventId]);
    expect((await as.sam.query(api.calendar.event, { eventId: named.eventId })).who).toEqual([{ _id: ids.sam, name: "Sam" }]);
    // The Activity says who left, and nothing of a calendar.
    expect(JSON.stringify(await as.pat.query(api.activity.recent, {}))).not.toMatch(/calendar|-(of|on)-/i);
  });

  it("takes no Event of a calendar that is still there", async () => {
    const t = newTest();
    await members(t);
    const { calendarId } = await add(t, "one");
    await t.mutation(internal.calendarSync.forget, { calendarId });
    expect(await t.run(async (ctx) => (await ctx.db.query("events").collect()).length)).toBe(1);
  });
});
