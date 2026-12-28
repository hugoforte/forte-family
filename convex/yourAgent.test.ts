// The page "Your Agent" says only what is so: the tool of each sentence runs here at every
// level of Access, for the Agent of a Parent and of a Child, and does what the page says of
// it. All of it is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { ACCESS_LEVELS, AREAS, type Area } from "./lib/accessRules";
import { ABOUT_THE_FAMILY, IN_AREAS, WHO_ARE_YOU, type Role, type Sentence } from "./lib/agentTalk";
import { changePoints } from "./lib/points";
import { TOOLS } from "./mcpDoor";
import { endpointOf, useTool } from "./test.setup";
import { everybody, NOW, refusal, TODAY, type Family } from "./test.tasks";

const MINUTE = 60_000;
const SIGN_IN = { parent: "user_parent", child: "user_child" };
const NAME = { parent: "pat", child: "sam" } as const;
const ROLES = ["parent", "child"] as const;
const SQUAT = "lib:Barbell_Squat";
const legDay = { at: NOW - 24 * 60 * MINUTE, title: "Leg day", timeZone: "UTC", exercises: [{ exerciseId: SQUAT, sets: [{ kind: "normal" as const, reps: 5, weightKg: 40, done: true }] }] };
const HAVE_TOOLS = AREAS.filter((area) => IN_AREAS[area]);
const SAID: { area?: Area; say: Sentence }[] = [...[WHO_ARE_YOU, ...ABOUT_THE_FAMILY].map((say) => ({ say })), ...HAVE_TOOLS.flatMap((area) => IN_AREAS[area]!.map((say) => ({ area, say })))];

// Something to do for each tool. Dinner is planned for today, and nothing for tomorrow.
async function family() {
  const f = await everybody();
  await f.as.pat.mutation(api.chores.add, { title: "Dishes", points: 3, repeats: "never", timeZone: "UTC", assigneeId: f.ids.sam });
  await f.as.pat.mutation(api.rewards.add, { title: "Movie night", points: 5 });
  await f.as.pat.mutation(api.meals.plan, { day: TODAY, slot: "dinner", food: { kind: "words", words: "Stew" } });
  const { recipeId } = await f.as.pat.mutation(api.recipes.add, { name: "Pie", servings: "4", ingredients: "4 apples", steps: "Bake it." });
  const workouts: Partial<Record<keyof typeof f.ids, string>> = {};
  for (const who of ["pat", "sam", "alex"] as const) await f.as.pat.mutation(api.workouts.add, { ...legDay, memberId: f.ids[who] });
  const rows = await f.t.run(async (ctx) => {
    await changePoints(ctx, f.ids.sam, 20, "Dishes");
    for (const workout of await ctx.db.query("workouts").collect()) for (const who of ["pat", "sam", "alex"] as const) if (workout.memberId === f.ids[who]) workouts[who] = workout._id;
    return { choreId: (await ctx.db.query("chores").first())!._id, rewardId: (await ctx.db.query("rewards").first())!._id };
  });
  return { ...f, ...rows, recipeId: recipeId!, workouts };
}
type World = Awaited<ReturnType<typeof family>>;

// What an Agent sends for each sentence. It goes by the words alone, because they are all that
// an AI assistant hears: what lib/agentTalk.ts says the sentence does has to come out of it.
const squats = { at: "2027-01-04T07:30:00Z", title: "Squats", exercises: [{ exerciseId: SQUAT, sets: Array.from({ length: 5 }, () => ({ reps: 5, weightKg: 40 })) }] };
const SENDS: Record<string, (f: World, role: Role) => Record<string, unknown>> = {
  "Whose Agent are you in ForteFamily, and what may you do there?": () => ({}),
  "Who is in our Family?": () => ({}),
  "What did you ask a Parent for, and what was the answer?": () => ({}),
  "Which Chores are there to do?": () => ({}),
  "I did my Chore. Mark it done.": (f) => ({ choreId: f.choreId }),
  "Add a Chore that any of the children may do: water the plants, 5 Points.": () => ({ title: "Water the plants", points: 5 }),
  "How many Points does each of the children have?": () => ({}),
  "How many Points do I have, and what for?": () => ({ child: "Sam" }),
  "Which Rewards are there, and what do they cost?": () => ({}),
  "Which Reward do my Points buy? Buy it once I say yes.": (f) => ({ rewardId: f.rewardId, version: 1 }),
  "Give one of the children a Chore: tidy the bookshelf, 10 Points.": () => ({ title: "Tidy the bookshelf", points: 10, for: "Sam" }),
  "Ask for a Chore for me: tidy the bookshelf, 10 Points.": () => ({ title: "Tidy the bookshelf", points: 10, for: "Sam" }),
  "Ask for a new Reward: choose the movie, 30 Points.": () => ({ title: "Choose the movie", points: 30 }),
  "Ask for one of the Rewards to cost less.": (f) => ({ rewardId: f.rewardId, points: 4 }),
  "What is on the Shopping List?": () => ({}),
  "Put milk and two lemons on the Shopping List.": () => ({ items: [{ name: "Milk" }, { name: "Lemons", amount: "2" }] }),
  "What is for dinner this week?": () => ({ from: "2027-01-04" }),
  "Plan tacos for the next evening that has no dinner yet.": () => ({ date: "2027-01-05", food: "Tacos" }),
  "Which of our Recipes have chicken in them?": () => ({ words: "chicken" }),
  "Read me one of our Recipes, step by step.": (f) => ({ recipeId: f.recipeId }),
  "Save the text that I paste here as a Recipe.": () => ({ name: "Soup", ingredients: ["1 leek"] }),
  "Plan tacos for tonight instead of what is planned.": () => ({ date: "2027-01-04", food: "Tacos", insteadOf: "Stew" }),
  "What did I train in the last two weeks?": (_, role) => ({ member: { parent: "Pat", child: "Sam" }[role] }),
  "Log my Workout of this morning: squats, 5 sets of 5 with 40 kilograms.": () => squats,
  "What is the next workout of my Program?": () => ({}),
  "Change my last Workout: it took 45 minutes.": (f, role) => ({ workoutId: f.workouts[NAME[role]], version: 1, durationMin: 45 }),
  "Which kinds of squats can I log?": () => ({ query: "squat" }),
  "Log a Workout for somebody else in the Family.": () => ({ member: "Alex", ...squats }),
  "Correct the last Workout of somebody else in the Family.": (f) => ({ workoutId: f.workouts.alex, version: 1, durationMin: 45 }),
  "Add an Exercise that is not in the list yet: sandbag carry.": () => ({ name: "Sandbag carry", type: "weightDistance" }),
  "Delete my last Workout.": (f, role) => ({ workoutId: f.workouts[NAME[role]], version: 1 }),
  "Put the summer holiday on the agenda of the Family Meeting.": () => ({ text: "The summer holiday" }),
};
const argsFor = ({ words }: Sentence, f: World, role: Role) => {
  const sends = SENDS[words];
  if (!sends) throw new Error(`Say in SENDS of this test what an Agent sends for “${words}”`);
  return sends(f, role);
};

const setAgent = async (f: Family, role: Role, area: Area, level: (typeof ACCESS_LEVELS)[number]) =>
  await f.as.pat.mutation(api.access.set, { subject: { kind: "agent", memberId: f.ids[NAME[role]] }, area, level });
const waiting = async (f: Family) => await f.t.run(async (ctx) => (await ctx.db.query("proposals").collect()).length);

// What becomes of a call: refused, a Parent is asked, or it works.
async function becomes(f: World, role: Role, say: Sentence): Promise<string> {
  const before = await waiting(f);
  // Another minute for each, as an Agent does not call more often.
  vi.setSystemTime(Date.now() + MINUTE);
  let refused: unknown;
  let answer: unknown;
  try {
    answer = await useTool(endpointOf(f.t), SIGN_IN[role], say.tool, argsFor(say, f, role));
  } catch (err) {
    refused = await refusal(Promise.reject(err));
  }
  if (refused !== undefined) {
    // Refused for Access or for who asks, and not for what this test sent.
    expect(refused).toMatch(/^(No Access to |Access to .* is See|A Parent has not given|Only (the|a) Child)/);
    return "refused";
  }
  const asked = (await waiting(f)) - before === 1;
  // A change that changed nothing would prove nothing.
  if (say.does !== "read") expect(answer).toMatchObject({ status: asked ? "proposed" : say.tool === "add_agenda_item" ? "added" : "done" });
  return asked ? "a Parent is asked" : "works";
}

// What the page says of it.
async function pageSays(f: World, role: Role, { area, say }: (typeof SAID)[number]): Promise<string> {
  const page = await f.as[NAME[role]].query(api.yourAgent.mine, {});
  const found = (area ? page.areas.find((one) => one.area === area)!.say : page.anywhere).find(({ words }) => words === say.words);
  return !found ? "refused" : found.asks ? "a Parent is asked" : "works";
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the sentences for an Agent", () => {
  it("has one for each tool, in the Area of the tool, and none for a tool that is gone", () => {
    const missing = TOOLS.filter(({ name }) => !SAID.some(({ say }) => say.tool === name)).map(({ name }) => name);
    expect(missing, "These tools have no sentence in lib/agentTalk.ts, so nobody is told of them").toEqual([]);
    for (const { area, say } of SAID) expect([say.tool, TOOLS.find(({ name }) => name === say.tool)?.area]).toEqual([say.tool, area]);
    // A sentence is the name of its row on the page.
    for (const role of ROLES) {
      const words = SAID.filter(({ say }) => !say.from || say.from === role).map(({ say }) => say.words);
      expect(new Set(words).size).toBe(words.length);
    }
  });

  // Each on a Family of its own where it changes something, so that none is in the way of
  // the next one.
  describe.each(ROLES)("does for the Agent of a %s what the page says", (role) => {
    const states = ["nothing chosen", ...ACCESS_LEVELS] as const;
    it.each(states.flatMap((state) => [...HAVE_TOOLS, undefined].map((area) => [state, area ?? "no Area"] as const)))("at %s in %s", async (state, name) => {
      const inArea = SAID.filter(({ area }) => (area ?? "no Area") === name).filter(({ say }) => !say.from || say.from === role);
      const start = async () => {
        const f = await family();
        if (state !== "nothing chosen") await setAgent(f, role, name === "no Area" ? "food" : (name as Area), state);
        return f;
      };
      let f = await start();
      const said: Record<string, string> = {};
      const does: Record<string, string> = {};
      for (const one of inArea) {
        said[one.say.words] = await pageSays(f, role, one);
        does[one.say.words] = await becomes(f, role, one.say);
        if (one.say.does !== "read" && does[one.say.words] !== "refused") f = await start();
      }
      expect(said).toEqual(does);
      if (name !== "no Area" && (state === "nothing chosen" || state === "off")) expect(new Set(Object.values(said))).toEqual(new Set(["refused"]));
      if (state === "act") expect(Object.values(said)).not.toContain("refused");
    });
  });

  // Else the page would keep quiet about something that works.
  it("leaves a tool out for a Parent or a Child only when their Agent is refused at Act too", async () => {
    const left = ROLES.flatMap((role) => TOOLS.filter(({ name }) => !SAID.some(({ say }) => say.tool === name && (!say.from || say.from === role))).map(({ name }) => [role, name] as const));
    expect(left).toEqual([["parent", "mark_chore_done"], ["parent", "buy_reward"]]);
    const f = await family();
    for (const [role, name] of left) {
      const { area, say } = SAID.find(({ say }) => say.tool === name)!;
      await setAgent(f, role, area!, "act");
      expect(await becomes(f, role, say)).toBe("refused");
    }
  });
});

describe("yourAgent.mine", () => {
  const areaOf = async (f: Family, who: "pat" | "sam" | "alex", area: Area) => (await f.as[who].query(api.yourAgent.mine, {})).areas.find((one) => one.area === area)!;

  it("says for a new Agent that it is Off everywhere, and offers only what works then", async () => {
    const f = await family();
    const { anywhere, areas } = await f.as.sam.query(api.yourAgent.mine, {});
    expect(anywhere).toEqual([{ words: WHO_ARE_YOU.words, asks: false }]);
    expect(areas.map(({ area }) => area)).toEqual([...AREAS]);
    for (const area of areas) expect(area).toMatchObject({ level: "off", asksAgain: false, reads: false, say: [] });
    expect(areas.filter(({ hasTools }) => !hasTools).map(({ area }) => area)).toEqual(["calendar", "tasks", "health", "notes"]);
  });

  it("follows what a Parent sets, for that Agent alone", async () => {
    const f = await family();
    await setAgent(f, "parent", "food", "see");
    expect(await areaOf(f, "pat", "food")).toMatchObject({ level: "see", reads: true });
    expect((await areaOf(f, "pat", "food")).say.map(({ asks }) => asks)).toEqual([false, false, false, false]);
    expect(await areaOf(f, "sam", "food")).toMatchObject({ level: "off", say: [] });
    expect(await areaOf(f, "alex", "food")).toMatchObject({ level: "off", say: [] });
    await setAgent(f, "parent", "food", "off");
    expect(await areaOf(f, "pat", "food")).toMatchObject({ level: "off", say: [] });
  });

  it("offers nothing in Meetings at See, where the one tool only writes", async () => {
    const f = await family();
    await setAgent(f, "parent", "meetings", "see");
    expect(await areaOf(f, "pat", "meetings")).toEqual({ area: "meetings", level: "see", asksAgain: false, hasTools: true, reads: false, say: [] });
  });

  it("gives an Agent no more than its Member has", async () => {
    const f = await family();
    await setAgent(f, "child", "food", "act");
    await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.sam }, area: "food", level: "see" });
    const food = await areaOf(f, "sam", "food");
    expect(food.level).toBe("see");
    const put = SAID.find(({ say }) => say.tool === "add_to_shopping_list")!;
    expect(food.say.map(({ words }) => words)).not.toContain(put.say.words);
    expect(await becomes(f, "child", put.say)).toBe("refused");
  });

  it("counts a level from before Agents had tools as Off, until a Parent sets it", async () => {
    const f = await family();
    await f.t.run(async (ctx) => {
      for (const area of ["food", "meetings", "training"] as const) await ctx.db.insert("access", { subjectKind: "agent", memberId: f.ids.pat, area, level: "act" });
    });
    for (const area of ["food", "meetings"] as const) expect(await areaOf(f, "pat", area)).toMatchObject({ level: "off", asksAgain: true, say: [] });
    expect(await areaOf(f, "pat", "training")).toMatchObject({ level: "act", asksAgain: false });
    await setAgent(f, "parent", "food", "act");
    expect(await areaOf(f, "pat", "food")).toMatchObject({ level: "act", asksAgain: false });
  });

  it.each(["stranger", "removedChild", "signedOut"] as const)("answers nothing to somebody who is no Member: %s", async (who) => {
    const f = await everybody();
    for (const query of [api.yourAgent.mine, api.yourAgent.address, api.yourAgent.lastUse]) await expect(f.as[who].query(query, {})).rejects.toThrow("not a Member");
  });
});

describe("yourAgent.address", () => {
  it("goes to no Child, whose page has no step to connect one", async () => {
    const f = await everybody();
    vi.stubEnv("WORKOS_AUTHKIT_DOMAIN", "example-family.authkit.app");
    await expect(f.as.sam.query(api.yourAgent.address, {})).rejects.toThrow("Only a Parent");
  });

  it("is where the endpoint says that it is, and nothing where no AI client can sign in", async () => {
    const f = await everybody();
    vi.stubEnv("CONVEX_SITE_URL", "https://example-family.convex.site");
    expect(await f.as.pat.query(api.yourAgent.address, {})).toBeNull();
    vi.stubEnv("WORKOS_AUTHKIT_DOMAIN", "example-family.authkit.app");
    expect(await f.as.pat.query(api.yourAgent.address, {})).toBe("https://example-family.convex.site/mcp");
    vi.stubEnv("MCP_PUBLIC_ORIGIN", "https://family.example.com");
    const address = await f.as.pat.query(api.yourAgent.address, {});
    expect(address).toBe("https://family.example.com/mcp");
    expect(((await (await f.t.fetch("/.well-known/oauth-protected-resource/mcp")).json()) as { resource: string }).resource).toBe(address);
  });

  it("breaks with a wrong setting, and what the Agent may do stays", async () => {
    const f = await everybody();
    vi.stubEnv("WORKOS_AUTHKIT_DOMAIN", "example-family.authkit.app");
    vi.stubEnv("MCP_PUBLIC_ORIGIN", "https://family.example.com/");
    await expect(f.as.pat.query(api.yourAgent.address, {})).rejects.toThrow("MCP_PUBLIC_ORIGIN");
    expect((await f.as.pat.query(api.yourAgent.mine, {})).areas).toHaveLength(AREAS.length);
  });
});

describe("yourAgent.lastUse", () => {
  it("is the minute of the last call of the Member's own Agent, and of nobody else's", async () => {
    const f = await family();
    const lastUse = async (who: "pat" | "alex") => await f.as[who].query(api.yourAgent.lastUse, {});
    expect(await lastUse("pat")).toBeNull();
    await setAgent(f, "parent", "food", "see");
    vi.setSystemTime(NOW + 90_000);
    await useTool(endpointOf(f.t), SIGN_IN.parent, "get_shopping_list");
    expect(await lastUse("pat")).toBe(NOW + MINUTE);
    expect(await lastUse("alex")).toBeNull();
  });
});
