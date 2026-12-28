// Which files reach the Shopping List and the Recipes. healthAccess.test.ts keeps
// every file from reading a table that it does not name in place, so the name of the
// table is enough to look for here.
import { describe, expect, it } from "vitest";

// Every backend file but the tests, what they share and Convex's generated code,
// by its path from convex/.
const sources = Object.fromEntries(
  Object.entries(import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../test.*.ts", "!../_generated/**"], { query: "?raw", import: "default", eager: true })).map(
    ([path, text]) => [path.replace("../", "").replace("./", "lib/"), text],
  ),
);
const files = (pattern: RegExp) => Object.keys(sources).filter((path) => pattern.test(sources[path])).sort();

describe("the way to the Recipes", () => {
  it("is lib/recipes.ts: no other file names their tables", () => {
    expect(files(/["'`]recipes["'`]/)).toEqual(["lib/recipes.ts", "schema.ts"]);
    expect(files(/recipe(Texts|Sources|Reads)/)).toEqual(["lib/recipes.ts", "schema.ts"]);
  });

  it("is asked for by these files only", () => {
    expect(files(/from "(\.\/|\.\.\/)*(lib\/)?recipes"/)).toEqual(["lib/meals.ts", "lib/proposals.ts", "mcpFood.ts", "members.ts", "recipes.ts", "seed.ts"]);
    expect(files(/\b(api|internal)\s*\.\s*recipes\b/)).toEqual(["recipePages.ts"]);
  });
});

// ADR-0017: a page of the open web is read when a Member asks for it in the app, and by
// nothing that an Agent, the Worker or the clock starts.
describe("the way to a page of the open web", () => {
  it("is asked for by these files only", () => {
    expect(files(/\/readPage"/)).toEqual(["recipePages.ts"]);
    expect(files(/\b(api|internal)\s*\.\s*recipePages\b|\/recipePages"/)).toEqual([]);
  });

  it("is the only one that a stranger names", () => {
    expect(files(/from "node:(https?|http2|net|tls|dgram|dns(\/promises)?)"/)).toEqual(["lib/readPage.ts", "pushNode.ts"]);
  });
});

describe("the way to the Meal Plan", () => {
  it("is lib/meals.ts: no other file names its tables", () => {
    // A part of the Family Meeting has the same name. meetingAccess.test.ts says which tables
    // its file reads, and the rules read none.
    expect(files(/["'`]meals["'`]/)).toEqual(["lib/familyMeetingRules.ts", "lib/meals.ts", "lib/meetingParts.ts", "schema.ts"]);
    expect(files(/mealWishes|mealsListed/)).toEqual(["lib/meals.ts", "schema.ts"]);
  });

  it("is asked for by these files only", () => {
    expect(files(/from "(\.\/|\.\.\/)*(lib\/)?meals"/)).toEqual(["lib/meetingParts.ts", "lib/proposals.ts", "lib/recipes.ts", "lib/shopping.ts", "mcpFood.ts", "meals.ts", "members.ts", "seed.ts"]);
    expect(files(/\b(api|internal)\s*\.\s*meals\b/)).toEqual([]);
  });
});

describe("the way to the Shopping List", () => {
  it("is lib/shopping.ts: no other file names its tables", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["shopping.ts", "mcp.ts", "worker.ts", "seed.ts", "lib/shoppingRules.ts"]));
    expect(files(/shoppingItems/)).toEqual(["lib/shopping.ts", "schema.ts"]);
    expect(files(/foodSettings/)).toEqual(["lib/shopping.ts", "schema.ts"]);
  });

  // What an Agent, the Worker or the Activity would import to get at an Item. A new
  // file here is looked at.
  it("is asked for by these files only", () => {
    expect(files(/from "(\.\/|\.\.\/)*(lib\/)?shopping"/)).toEqual(["lib/meetingParts.ts", "lib/proposals.ts", "mcpFood.ts", "members.ts", "seed.ts", "shopping.ts"]);
    // The Family Meeting says how many there are, and no name of one.
    expect(sources["lib/meetingParts.ts"]).toContain('import { countToBuy } from "./shopping";');
    expect(files(/\b(api|internal)\s*\.\s*shopping\b/)).toEqual([]);
  });

  it("writes nothing into a log, and no word of an Item or a Recipe into a refusal", () => {
    const own = ["mcpDoor.ts", "mcpFood.ts", "lib/agentUse.ts", "meals.ts", "lib/meals.ts", "lib/mealRules.ts", "shopping.ts", "recipes.ts", "recipePages.ts", "lib/pageLink.ts", "lib/readPage.ts", "lib/recipePage.ts", "lib/shopping.ts", "lib/recipes.ts", "lib/foodCaller.ts", "lib/shoppingRules.ts", "lib/recipeRules.ts", "lib/aisles.ts", "lib/aisleWords.ts"];
    for (const path of own) {
      expect([path, /\bconsole\b/.test(sources[path])]).toEqual([path, false]);
      // Each is a text, or the name of one in this file, with nothing in it but a limit and
      // when that ends.
      const texts = [...sources[path].matchAll(/^(?:export )?const ([A-Z_]+) = "[^"$]*";$/gm)].map(([, name]) => `${name})`);
      for (const [, said] of sources[path].matchAll(/new (?:Convex)?Error\((.*\))/g)) {
        if (![...texts, ...(SAID_AGAIN[path] ?? [])].some((text) => said.startsWith(text))) expect([path, said.replace(LIMIT, "")]).toEqual([path, expect.stringMatching(/^("[^"]*"|`[^`$]*`)\)/)]);
      }
    }
    const [, refusals] = /function refusalOf\((.*?)^}/ms.exec(sources["lib/agentUse.ts"])!;
    for (const [, said] of refusals.matchAll(/return (`.*`);$/gm)) expect(said.replace(LIMIT, "")).toMatch(/^`[^`$]*`$/);
    expect(refusals.match(/return `/g)).toHaveLength(3);
  });
  const LIMIT = /\$\{(MAX_\w+|untilTomorrow\(now\))\}/g;
  // The texts of refusalOf, and what was refused in one of these words already.
  const SAID_AGAIN: Record<string, string[]> = { "lib/agentUse.ts": ["refusal)"], "mcpDoor.ts": ["refusal)", "now.refused)", "ran.refused)", "`The tool ${tool.name} broke: ${ran.broke}`)"] };
});
