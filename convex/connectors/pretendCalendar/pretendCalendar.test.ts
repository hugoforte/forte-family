// The made-up Family's calendars, as a preview has them: put in the app by the
// seed, and filled by the pretend Connector through the same core as any other.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { DEMO_MEMBERS } from "../../seedData";
import { newTest } from "../../test.setup";
import { CalendarRefusal } from "../types";
import { PRETEND_CALENDARS, pretendCalendar } from ".";

type T = ReturnType<typeof newTest>;
const DAY = 24 * 60 * 60_000;
// Monday, January 4, 2027, in the morning.
const NOW = Date.UTC(2027, 0, 4, 15);
const MONDAY = Date.UTC(2027, 0, 4) / DAY;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("ALLOW_DEMO_SEED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const settle = (t: T) => t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));

async function seeded() {
  const t = newTest();
  await t.mutation(internal.seed.preview, {});
  await settle(t);
  const ids = await t.run(async (ctx) => {
    const members = await ctx.db.query("members").collect();
    for (const m of members) await ctx.db.patch("members", m._id, { workosUserId: `user_${m.email}` });
    return Object.fromEntries(members.map((m) => [m.name.split(" ")[0], m._id])) as Record<string, Id<"members">>;
  });
  const [pat, alex, sam, robin] = DEMO_MEMBERS.map((m) => t.withIdentity({ subject: `user_${m.email}` }));
  return { t, ids, as: { pat, alex, sam, robin } };
}

describe("the made-up Family's calendars", () => {
  it("are three, each shown in another way, and once however often the seed runs", async () => {
    const { t, ids } = await seeded();
    const calendars = async () => await t.run(async (ctx) => (await ctx.db.query("calendars").collect()).map(({ name, shownTo, ownerId, mayWrite }) => ({ name, shownTo, ownerId, mayWrite })));
    const troubles = async () => (await t.run(async (ctx) => await ctx.db.query("calendarReads").collect())).map((r) => r.error);
    const expected = [
      { name: "Family", shownTo: "everyone", mayWrite: true },
      { name: "Parents", shownTo: "parents", mayWrite: true },
      { name: "Robin's band", shownTo: [ids.Pat, ids.Robin], ownerId: ids.Robin, mayWrite: true },
    ];
    expect(await calendars()).toEqual(expected);
    await t.mutation(internal.seed.preview, {});
    expect([await calendars(), await troubles()]).toEqual([expected, [undefined, undefined, undefined]]);
  });

  it("have something of every kind within four weeks, whichever week it is", async () => {
    const { as } = await seeded();
    for (const start of [0, 1, 2, 3, 30]) {
      const seen = [];
      for (let week = start; week < start + 4; week++) seen.push(...(await as.pat.query(api.calendar.week, { first: MONDAY + week * 7 })).events);
      const has = {
        allDay: seen.some((e) => e.allDay && e.firstDay === e.lastDay),
        overMidnight: seen.some((e) => !e.allDay && e.lastDay === e.firstDay + 1),
        trip: seen.some((e) => e.lastDay - e.firstDay >= 7),
        weekend: seen.some((e) => e.allDay && e.lastDay === e.firstDay + 1),
        busy: seen.some((e) => e.isBusy && e.title === undefined),
        onTwo: seen.some((e) => e.calendarIds.length === 2),
        otherZone: seen.some((e) => e.startZone !== e.endZone),
        forSomeone: seen.some((e) => e.who.length === 2),
        moved: seen.some((e) => e.title === "Soccer practice" && (e.firstDay - MONDAY) % 7 === 2),
        // A week is given with some days around it, which are those of others.
        weekWithout: new Set(seen.filter((e) => e.title === "Soccer practice").map((e) => Math.floor((e.firstDay - MONDAY) / 7)).filter((week) => week < start + 4)).size < 4,
      };
      expect([start, has]).toEqual([start, Object.fromEntries(Object.keys(has).map((key) => [key, true]))]);
    }
  });

  it("show each Member theirs, and the private Event's words to nobody", async () => {
    const { t, as } = await seeded();
    const names = async (who: keyof typeof as) => (await as[who].query(api.calendar.week, { first: MONDAY })).calendars.map((c) => c.name);
    expect([await names("pat"), await names("alex"), await names("sam"), await names("robin")]).toEqual([["Family", "Parents", "Robin's band"], ["Family", "Parents"], ["Family"], ["Family", "Robin's band"]]);
    const rows = JSON.stringify(await t.run(async (ctx) => await ctx.db.query("events").collect()));
    expect(rows).not.toContain("Nobody may read this");
    expect(rows).not.toContain("Nor this");
    // Neither has a guest's address, and long notes are cut.
    expect(rows).not.toContain("example.org");
    expect(rows).toContain('"isCut":true');
  });

  it("take an Event from whoever sees them, but for the band's, which shows what a refusal is", async () => {
    const { t, ids, as } = await seeded();
    const open = async (who: keyof typeof as) => (await as[who].query(api.calendar.addTo, {})).map((c) => c.name);
    expect([await open("pat"), await open("alex"), await open("sam"), await open("robin")]).toEqual([["Family", "Parents", "Robin's band"], ["Family", "Parents"], ["Family"], ["Family", "Robin's band"]]);
    const time = { start: { day: MONDAY + 1, minutes: 9 * 60 }, end: { day: MONDAY + 1, minutes: 10 * 60 }, timeZone: "America/New_York" };
    const outcomes = [];
    for (const { _id: calendarId, name } of await as.pat.query(api.calendar.addTo, {})) {
      for (const when of [time, { firstDay: MONDAY + 1, lastDay: MONDAY + 2 }]) {
        const changeId = (await as.pat.mutation(api.calendar.add, { calendarId, event: { title: `New on ${name}`, when, memberIds: [ids.Sam] } })).changeId!;
        await settle(t);
        const { status, reason } = await as.pat.query(api.calendar.change, { changeId });
        outcomes.push([name, status, reason]);
      }
    }
    expect(outcomes).toEqual([...Array(4).keys()].map((i) => [i < 2 ? "Family" : "Parents", "sent", undefined]).concat(Array(2).fill(["Robin's band", "failed", "notAllowed"])));
    const { events } = await as.pat.query(api.calendar.week, { first: MONDAY });
    expect(events.filter((e) => e.title?.startsWith("New on")).map((e) => [e.title, e.firstDay - MONDAY, e.lastDay - MONDAY, e.startAt, e.who.map((m) => m._id)]).sort()).toEqual([
      ["New on Family", 1, 1, Date.UTC(2027, 0, 5, 14), [ids.Sam]],
      ["New on Family", 1, 2, undefined, [ids.Sam]],
      ["New on Parents", 1, 1, Date.UTC(2027, 0, 5, 14), [ids.Sam]],
      ["New on Parents", 1, 2, undefined, [ids.Sam]],
    ]);
  });

  it("let a Parent change, delete and take back, and somebody is always first at the recycling", async () => {
    const { t, as } = await seeded();
    const inWeek = async () => (await as.pat.query(api.calendar.week, { first: MONDAY })).events;
    const open = async (title: string) => await as.pat.query(api.calendar.event, { eventId: (await inWeek()).find((e) => e.title === title)!._id });
    const rename = async (from: string, to: string) => {
      const { _id: eventId, place, notes, edit } = await open(from);
      const changeId = (await as.pat.mutation(api.calendar.edit, { eventId, version: edit!.version, event: { title: to, place, notes, memberIds: edit!.memberIds } })).changeId!;
      await settle(t);
      return { changeId, ...(await as.pat.query(api.calendar.change, { changeId })) };
    };
    const titles = async () => (await inWeek()).map((e) => e.title);
    const usual = await titles();
    const { changeId, status } = await rename("Budget evening", "Budget morning");
    expect([status, (await titles()).includes("Budget morning")]).toEqual(["sent", true]);
    await as.pat.mutation(api.calendar.takeBack, { changeId });
    await settle(t);
    expect(await titles()).toEqual(usual);

    expect(await rename("Recycling goes out", "Trash goes out")).toMatchObject({ status: "failed", reason: "changed" });
    expect(await rename("Recycling and glass go out", "Trash goes out")).toMatchObject({ status: "sent" });
    const { _id: eventId, edit } = await open("Trash goes out");
    const deleted = await as.pat.mutation(api.calendar.remove, { eventId, version: edit!.version });
    await settle(t);
    expect(await titles()).not.toContain("Trash goes out");
    await as.alex.mutation(api.calendar.takeBack, { changeId: deleted.changeId! });
    await settle(t);
    expect(await titles()).toContain("Trash goes out");
  });

  it("take an Event that repeats, one occurrence changed alone, and all of it back, but for the band's", async () => {
    const { t, ids, as } = await seeded();
    const [family, , band] = await as.pat.query(api.calendar.addTo, {});
    const add = async (calendarId: Id<"calendars">, title: string) => {
      const event = { title, when: { firstDay: MONDAY + 1, lastDay: MONDAY + 1 }, repeats: { every: "week" as const, times: 3 }, memberIds: [ids.Sam] };
      const changeId = (await as.pat.mutation(api.calendar.add, { calendarId, event } as never)).changeId!;
      await settle(t);
      return changeId;
    };
    const seen = async (title: string) => {
      const weeks = await Promise.all([0, 1, 2, 3].map((week) => as.pat.query(api.calendar.week, { first: MONDAY + 7 * week })));
      return [...new Set(weeks.flatMap(({ events }) => events.filter((e) => e.title === title).map((e) => e.firstDay - MONDAY)))];
    };
    const onBand = await add(band._id, "Trash goes out");
    expect([(await as.pat.query(api.calendar.change, { changeId: onBand })).status, await seen("Trash goes out")]).toEqual(["failed", []]);
    const trash = await add(family._id, "Trash goes out");
    expect(await seen("Trash goes out")).toEqual([1, 8, 15]);
    await as.pat.mutation(api.calendar.takeBack, { changeId: trash });
    await settle(t);
    expect(await seen("Trash goes out")).toEqual([]);

    const glass = await add(family._id, "Glass goes out");
    const { events } = await as.pat.query(api.calendar.week, { first: MONDAY });
    const { _id: eventId, edit } = await as.pat.query(api.calendar.event, { eventId: events.find((e) => e.title === "Glass goes out")!._id });
    await as.pat.mutation(api.calendar.edit, { eventId, version: edit!.version, event: { title: "Paper goes out", memberIds: edit!.memberIds } });
    await settle(t);
    expect([await seen("Paper goes out"), await seen("Glass goes out")]).toEqual([[1], [8, 15]]);
    await expect(as.pat.mutation(api.calendar.takeBack, { changeId: glass })).rejects.toThrow("Somebody changed one of these Events");
  });

  it("are read whole once a week, and asked for changes on the days between", async () => {
    const { t } = await seeded();
    const read = vi.spyOn(pretendCalendar, "read");
    const asked = [];
    for (let day = 1; day <= 7; day++) {
      vi.setSystemTime(NOW + day * DAY + 60_000);
      read.mockClear();
      await t.mutation(internal.connections.pollDue, {});
      await settle(t);
      asked.push(new Set(read.mock.calls.map(([, from]) => "token" in from)));
    }
    read.mockRestore();
    expect(asked.map((kinds) => [...kinds])).toEqual([[true], [true], [true], [true], [true], [true], [false]]);
  });

  it("are not there, nor anything that reads one, where the made-up Family may not be", async () => {
    vi.stubEnv("ALLOW_DEMO_SEED", "");
    vi.stubEnv("CONNECTORS", "tonal,pretend-calendar");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = newTest();
    await expect(t.mutation(internal.seed.preview, {})).rejects.toThrow("ALLOW_DEMO_SEED");
    await t.mutation(internal.connections.pollDue, {});
    expect(await t.run(async (ctx) => [await ctx.db.query("calendars").collect(), await ctx.db.system.query("_scheduled_functions").collect()])).toEqual([[], []]);
    expect(errors.mock.calls.join()).toContain("CONNECTORS names pretend-calendar, which is no Connector");
    errors.mockRestore();
  });
});

describe("the pretend service", () => {
  it("refuses as a real one does: a calendar it does not have, and a token of another", async () => {
    const refusal = async (externalId: string, token: string) =>
      await pretendCalendar.read({ externalId, timeZone: "America/New_York" }, { token }, undefined).catch((err: unknown) => (err instanceof CalendarRefusal ? err.kind : err));
    expect(await refusal("nobody@calendar.example.com", "x")).toBe("notShared");
    expect(await refusal(PRETEND_CALENDARS.family, "x")).toBe("tokenEnded");
  });

  it("gives more than one page, so previews read as production does", async () => {
    const window = { startAt: NOW - 35 * DAY, endAt: NOW + 400 * DAY };
    const calendar = { externalId: PRETEND_CALENDARS.family, timeZone: "America/New_York" };
    const first = await pretendCalendar.read(calendar, window, undefined);
    expect([first.changes.length, first.nextPage, first.token]).toEqual([100, "100", undefined]);
  });
});
