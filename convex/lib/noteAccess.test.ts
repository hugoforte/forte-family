// Which files reach the Notes. healthAccess.test.ts keeps every file from reading a table
// that it does not name in place, so the name of the table is enough to look for here.
import { describe, expect, it } from "vitest";

// Every backend file but the tests, what they share and Convex's generated code, by its
// path from convex/.
const sources = Object.fromEntries(
  Object.entries(import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../test.*.ts", "!../_generated/**"], { query: "?raw", import: "default", eager: true })).map(
    ([path, text]) => [path.replace("../", "").replace("./", "lib/"), text],
  ),
);
const files = (pattern: RegExp) => Object.keys(sources).filter((path) => pattern.test(sources[path])).sort();

describe("the way to the Notes", () => {
  it("is lib/notes.ts alone: no other file reads or writes their tables", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["notes.ts", "mcp.ts", "mcpFood.ts", "seed.ts", "lib/noteRules.ts"]));
    expect(files(/"noteTexts"/)).toEqual(["lib/notes.ts"]);
    // The name of this one is that of the Area too.
    expect(files(/(query|get|insert|patch|replace|delete|normalizeId)\(\s*"notes"/)).toEqual(["lib/notes.ts"]);
  });

  // What an Agent, a notification, the Family Meeting or the Activity would import to get at
  // one. A new file here is looked at.
  it("is asked for by these files only", () => {
    expect(files(/from "(\.\/|\.\.\/)*(lib\/)?notes"/)).toEqual(["lib/proposals.ts", "members.ts", "notes.ts", "seed.ts"]);
    // The timers call the one that forgets, with nothing to say to it.
    expect(files(/\b(api|internal)\s*(\.\s*|\[\s*["'`])notes\b/)).toEqual(["crons.ts", "lib/notes.ts"]);
    expect(sources["crons.ts"].match(/internal\.notes\.[^)]*/g)).toEqual(["internal.notes.forgetOld, {}"]);
  });

  it("writes nothing into a log, and no word of a Note into a refusal", () => {
    for (const path of ["notes.ts", "lib/notes.ts", "lib/noteRules.ts"]) {
      expect([path, /\bconsole\b/.test(sources[path])]).toEqual([path, false]);
      const refusals = [...sources[path].matchAll(/new (?:Convex)?Error\((.*?)\);?$/gm)].map(([, said]) => said.replace(/\$\{MAX_\w+\}/g, ""));
      if (path !== "notes.ts") expect(refusals.length).toBeGreaterThan(4);
      // Each is the name of a text in this file, or a text with nothing in it but a limit.
      for (const said of refusals) expect([path, said]).toEqual([path, expect.stringMatching(/^(N[OT_A-Z]+|ADDED_BEFORE|"[^"]*"|`[^`$]*`)$/)]);
    }
    const texts = [...sources["lib/notes.ts"].matchAll(/^export const (?:N[A-Z_]+|ADDED_BEFORE) = (.*);$/gm)];
    expect(texts).toHaveLength(8);
    for (const [, text] of texts) expect(text).toMatch(/^"[^"]*"$/);
  });
});
