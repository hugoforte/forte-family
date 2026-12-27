// Which files reach the agenda of the Family Meeting. healthAccess.test.ts keeps every
// file from reading a table that it does not name in place, so the name of the table is
// enough to look for here.
import { describe, expect, it } from "vitest";

// Every backend file but the tests, what they share and Convex's generated code, by its
// path from convex/.
const sources = Object.fromEntries(
  Object.entries(import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../test.*.ts", "!../_generated/**"], { query: "?raw", import: "default", eager: true })).map(
    ([path, text]) => [path.replace("../", "").replace("./", "lib/"), text],
  ),
);
const files = (pattern: RegExp) => Object.keys(sources).filter((path) => pattern.test(sources[path])).sort();

describe("the way to the Family Meeting", () => {
  it("is lib/meetings.ts: no other file names its tables", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["meetings.ts", "mcp.ts", "worker.ts", "seed.ts", "lib/meetingRules.ts"]));
    expect(files(/agendaItems/)).toEqual(["lib/meetings.ts", "schema.ts"]);
    expect(files(/meetingSettings/)).toEqual(["lib/meetings.ts", "schema.ts"]);
  });

  // What an Agent, the Worker or the Activity would import to get at an Agenda Item. A new
  // file here is looked at.
  it("is asked for by these files only", () => {
    expect(files(/from "(\.\/|\.\.\/)*(lib\/)?meetings"/)).toEqual(["lib/proposals.ts", "meetings.ts", "members.ts", "seed.ts"]);
    expect(files(/\b(api|internal)\s*\.\s*meetings\b/)).toEqual([]);
  });

  it("writes nothing into a log, and no word of an Agenda Item into a refusal", () => {
    for (const path of ["meetings.ts", "lib/meetings.ts", "lib/meetingRules.ts"]) {
      expect([path, /\bconsole\b/.test(sources[path])]).toEqual([path, false]);
      // Each is a text, or the name of one in this file, with nothing in it but a limit.
      const names = ["PROPOSAL_ANSWERED", ...[...sources[path].matchAll(/^(?:export )?const ([A-Z_]+) = "[^"$]*";$/gm)].map(([, name]) => name)];
      for (const [, said] of sources[path].matchAll(/new (?:Convex)?Error\((.*?)\);?$/gm)) {
        const plain = names.reduce((text, name) => text.replace(new RegExp(`\\b${name}\\b`, "g"), '"x"'), said.replace(/\$\{MAX_\w+\}/g, ""));
        expect([path, plain]).toEqual([path, expect.stringMatching(/^(viewer\.level === "suggest" \? )?("[^"]*"|`[^`$]*`)( : "[^"]*")?$/)]);
      }
    }
  });
});
