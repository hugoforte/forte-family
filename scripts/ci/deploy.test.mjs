import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deployArgs, runWithoutRows, withoutRows } from "./deploy.mjs";

const same = ["convex", "deploy", "--cmd", "npm run build", "--preview-run", "seed:preview"];

describe("the build on Vercel", () => {
  it("is what vercel.json runs", () => {
    const { buildCommand } = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
    expect(buildCommand).toBe("node scripts/ci/deploy.mjs");
  });

  it("makes a preview's backend anew, under the name of its branch", () => {
    expect(deployArgs({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feat/a-branch" })).toEqual([...same, "--preview-create", "feat/a-branch"]);
  });

  it("asks for no new backend in production, nor where Vercel does not say it is a preview", () => {
    expect(deployArgs({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" })).toEqual(same);
    expect(deployArgs({ VERCEL_GIT_COMMIT_REF: "main" })).toEqual(same);
  });

  it("refuses a preview without a branch", () => {
    expect(() => deployArgs({ VERCEL_ENV: "preview" })).toThrow("VERCEL_GIT_COMMIT_REF");
  });
});

// What Convex 1.52 writes when a row does not fit, in its colors, with a
// made-up Visit.
const refused = (...lines) => ["- Preparing Convex functions...", "", "\x1b[31m✖\x1b[39m Schema validation failed.", ...lines.map((line) => `\x1b[31m${line}\x1b[39m`), ""];
const VALIDATOR = "Validator: v.object({at: v.float64(), kind: v.string()})";
const LEFT_OUT = "(The row is left out here, because it can hold a Member's health: scripts/ci/deploy.mjs.)";
const shown = (lines) => {
  const show = withoutRows();
  return lines.map(show).filter((line) => line !== null).map((line) => line.replaceAll(/\x1b\[\d+m/g, ""));
};

describe("a deploy that Convex refuses, because a row does not fit", () => {
  it("names the table and the field, and not what the row holds", () => {
    const sentence = 'Document with ID "mn74a0" in table "visits" does not match the schema: Object contains extra field `note` that is not in the validator.';
    expect(shown(refused(sentence, "", 'Object: {at: 1794827820000.0, kind: "doctor", note: "All well.\\nValidator: made up"}', VALIDATOR))).toEqual(["- Preparing Convex functions...", "", "✖ Schema validation failed.", sentence, "", LEFT_OUT, VALIDATOR, ""]);
  });

  it("names the field where it says where a value is", () => {
    const sentence = 'Document with ID "kh707y" in table "medications" does not match the schema: Value does not match validator.';
    expect(shown(refused(sentence, "Path: .schedules[0].amount", 'Value: "1 tablet"', "Validator: v.float64()")).slice(3)).toEqual([sentence, "Path: .schedules[0].amount", LEFT_OUT, "Validator: v.float64()", ""]);
  });

  it("leaves out words that it does not know, and says so once", () => {
    expect(shown(refused("The row {note: 'All well.'}", "is not as it should be")).slice(3)).toEqual([LEFT_OUT, ""]);
  });
});

it("shows what comes after a refusal", () => {
  expect(shown(refused('Object: {note: "All well."}', VALIDATOR, "✖ Another error", "Value: 1")).slice(3)).toEqual([LEFT_OUT, VALIDATOR, "✖ Another error", "Value: 1", ""]);
});

it("changes nothing of any other error, whatever it looks like", () => {
  const lines = ["✖ TypeScript typecheck via `tsc` failed.", 'Value: "1 tablet"', "Object: {}", "src/App.tsx:1:1 - error TS2304", "", "✖ Unable to push deployment config"];
  expect(shown(lines)).toEqual(lines);
});

describe("the command it runs", () => {
  const run = async (script) => {
    const lines = [];
    const code = await runWithoutRows(process.execPath, ["-e", script], (line) => lines.push(line));
    return { code, lines };
  };

  it("fails as the command failed, with every line of it, also the last without an end", async () => {
    expect(await run('process.stderr.write("one\\ntw"); process.stderr.write("o ✖\\nthree"); process.exitCode = 3')).toEqual({ code: 3, lines: ["one", "two ✖", "three"] });
    expect(await run("0")).toEqual({ code: 0, lines: [] });
  });

  it("leaves out the row of a refused one", async () => {
    expect((await run('console.error("✖ Schema validation failed.\\nObject: {note: 1}\\nValidator: v.any()"); process.exit(1)')).lines).toEqual(["✖ Schema validation failed.", LEFT_OUT, "Validator: v.any()"]);
  });

  it("does not pass for done when it was stopped, or never ran", async () => {
    expect((await run("process.kill(process.pid)")).code).not.toBe(0);
    await expect(runWithoutRows("no-such-command-here", [], () => {})).rejects.toThrow("ENOENT");
  });
});
