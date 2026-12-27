// Who has the app read a page, how often, and what comes back. The pages are made up:
// how one is read is in lib/readPage.test.ts, and no test here reaches a network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ACCESS_LEVELS, type AccessLevel } from "./lib/accessRules";
import { MAX_READS } from "./lib/recipeRules";
import { countRead, ONLY_A_MEMBER_READS } from "./lib/recipes";
import { everybody, NOBODY, NOW, PEOPLE, refusal, type Family, type Person } from "./test.tasks";

type Read = typeof import("./lib/readPage").readPage;
const net = vi.hoisted(() => ({ read: undefined as unknown as Read, asked: [] as string[] }));
vi.mock("./lib/readPage", () => ({ readPage: (async (link) => (net.asked.push(link), await net.read(link))) satisfies Read }));

const ENOUGH_READ = "You had 20 pages read today, which is the most. Paste the Recipe, or try again tomorrow";
const LINK = "https://www.example.com/secret-pie";
const PIE = { "@type": "Recipe", name: "Secret pie", recipeYield: "4", totalTime: "PT1H", recipeIngredient: ["2 secret leeks"], recipeInstructions: "Bake it.", image: "https://example.com/secret.jpg" };
const FOUND = { name: "Secret pie", servings: "4", time: "1 h", ingredients: "2 secret leeks", steps: "Bake it.", link: LINK };
const html = `<title>Secret pie</title><script type="application/ld+json">${JSON.stringify(PIE)}</script>`;

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  net.asked = [];
  net.read = async (link) => ({ page: new URL(link), html });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Neither the link nor the page is in a log, whatever a test did.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/secret|example\.com/i);
  vi.useRealTimers();
});

const read = async (f: Family, who: Person | (typeof NOBODY)[number], link: unknown = LINK) => await f.as[who].action(api.recipePages.read, { link } as { link: string });
const setAccess = async (f: Family, subject: { kind: "member" | "agent"; memberId: Id<"members"> } | { kind: "familyAgent" }, level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject, area: "food", level });
const counts = async (f: Family) => await f.t.run(async (ctx) => (await ctx.db.query("recipeReads").collect()).map(({ memberId, day, count }) => ({ memberId, day, count })));
const kept = async (f: Family) => await f.t.run(async (ctx) => JSON.stringify([await ctx.db.query("recipes").collect(), await ctx.db.query("recipeSources").collect(), await ctx.db.query("proposals").collect(), await ctx.db.query("activity").collect()]));

describe("a page that is read", () => {
  it("fills the form for each Member at Act, and nothing of it is kept", async () => {
    const f = await everybody();
    const before = await kept(f);
    for (const who of PEOPLE) expect([who, await read(f, who)]).toEqual([who, { recipe: FOUND }]);
    expect(await kept(f)).toBe(before);
    expect((await counts(f)).map(({ count }) => count)).toEqual([1, 1, 1, 1]);
    expect(net.asked).toEqual([LINK, LINK, LINK, LINK]);
  });

  it("is asked for, and kept, without what follows people, and as the page where the redirects end", async () => {
    const f = await everybody();
    net.read = async () => ({ page: new URL("https://example.com/pie?id=7&utm_source=a#steps"), html });
    expect((await read(f, "pat", ` ${LINK}?fbclid=1 `)).recipe?.link).toBe("https://example.com/pie?id=7");
    expect(net.asked).toEqual([LINK]);
    net.read = async () => ({ page: new URL(`https://example.com/${"a".repeat(2_000)}`), html });
    expect((await read(f, "pat")).recipe?.link).toBe(LINK);
  });

  it("without a Recipe says its title, and one that was not read says nothing of why", async () => {
    const f = await everybody();
    net.read = async (link) => ({ page: new URL(link), html: "<title>Secret pie</title>" });
    expect(await read(f, "pat")).toEqual({ recipe: null, title: "Secret pie" });
    net.read = async () => {
      throw new Error(`no way to ${LINK}`);
    };
    expect(await read(f, "pat")).toEqual({ recipe: null, title: "" });
  });
});

describe("a page is not read", () => {
  it("for a removed Member, a stranger or someone signed out", async () => {
    const f = await everybody();
    for (const who of NOBODY) expect([who, await refusal(read(f, who))]).toEqual([who, "Not signed in, or not a Member of this Family"]);
    expect([net.asked, await counts(f)]).toEqual([[], []]);
  });

  it("for a Child who may not add a Recipe without a Parent", async () => {
    const f = await everybody();
    for (const [level, expected] of [["off", "No Access to Food"], ["see", "Access to Food is See: no changes"], ["suggest", ONLY_A_MEMBER_READS]] as const) {
      await setAccess(f, { kind: "member", memberId: f.ids.sam }, level);
      expect([level, await refusal(read(f, "sam"))]).toEqual([level, expected]);
    }
    expect([net.asked, await counts(f)]).toEqual([[], []]);
  });

  it("for an Agent, whatever Access it has", async () => {
    const f = await everybody();
    for (const level of ACCESS_LEVELS) {
      for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
        const memberId = kind === "parentsAgent" ? f.ids.pat : f.ids.sam;
        await setAccess(f, kind === "familyAgent" ? { kind } : { kind: "agent", memberId }, level);
        const asked = f.t.run(async (ctx) => await countRead(ctx, kind === "familyAgent" ? { kind } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }));
        expect([kind, level, await refusal(asked)]).toEqual([kind, level, { off: "No Access to Food", see: "Access to Food is See: no changes", suggest: ONLY_A_MEMBER_READS, act: ONLY_A_MEMBER_READS }[level]]);
      }
    }
    expect(await counts(f)).toEqual([]);
  });

  it("from what is no link, and that counts for nothing", async () => {
    const f = await everybody();
    for (const link of ["", " ", null]) expect(await refusal(read(f, "pat", link))).toBe("Paste a link first");
    for (const link of ["secret","http://example.com/secret", "https://127.0.0.1/secret", "https://secret@example.com/", 7, { secret: 1 }]) {
      const said = await refusal(read(f, "pat", link));
      expect(said).toMatch(/^A link (?:begins with|must be text)/);
      expect(said).not.toMatch(/secret/);
    }
    expect([net.asked, await counts(f)]).toEqual([[], []]);
  });

  it(`after ${MAX_READS} on one day, found or not, until the next day begins`, async () => {
    const f = await everybody();
    net.read = async () => {
      throw new Error("no");
    };
    for (let i = 0; i < MAX_READS; i++) await read(f, "sam");
    expect(await refusal(read(f, "sam"))).toBe(ENOUGH_READ);
    expect(net.asked).toHaveLength(MAX_READS);
    expect(await counts(f)).toEqual([{ memberId: f.ids.sam, day: "2027-01-04", count: MAX_READS }]);
    // Each Member has their own.
    await read(f, "robin");
    vi.setSystemTime(Date.UTC(2027, 0, 4, 23, 59, 59));
    expect(await refusal(read(f, "sam"))).toBe(ENOUGH_READ);
    vi.setSystemTime(Date.UTC(2027, 0, 5));
    await read(f, "sam");
    expect(await counts(f)).toEqual([{ memberId: f.ids.sam, day: "2027-01-05", count: 1 }, { memberId: f.ids.robin, day: "2027-01-04", count: 1 }]);
  });

  it("more than that when many are asked for at once", async () => {
    const f = await everybody();
    const answers = await Promise.all(Array.from({ length: MAX_READS + 5 }, async () => await refusal(read(f, "pat"))));
    expect(answers.filter((said) => said === ENOUGH_READ)).toHaveLength(5);
    expect(net.asked).toHaveLength(MAX_READS);
  });
});

describe("the functions", () => {
  const modules = import.meta.glob<Record<string, { isPublic?: boolean; exportArgs?: () => string; exportReturns?: () => string }>>("./recipePages.ts", { eager: true });

  it("are the one that a person calls, and Convex gets nothing of a link to check", () => {
    const functions = Object.entries(modules["./recipePages.ts"]);
    expect(functions.map(([name, f]) => [name, f.isPublic, JSON.parse(f.exportArgs!()), f.exportReturns!()])).toEqual([["read", true, { type: "any" }, "null"]]);
  });

  it("count for nobody who is not signed in", async () => {
    const f = await everybody();
    expect(await refusal(f.t.mutation(internal.recipes.countRead, {}))).toBe("Not signed in, or not a Member of this Family");
  });
});

it("a Member who leaves leaves no count behind", async () => {
  const f = await everybody();
  for (const who of ["sam", "robin"] as const) await read(f, who);
  await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
  expect((await counts(f)).map(({ memberId }) => memberId)).toEqual([f.ids.robin]);
});
