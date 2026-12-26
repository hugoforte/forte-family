import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
const LEFT_OUT =
  '(scripts/ci/deploy.mjs left out what the row holds, because that can be a Member\'s health. Look the row up by its ID in the Convex dashboard, and read "Taking a change back" in docs/guides/ci-and-deploy.md.)';
const LEFT_OUT_NO_ID =
  '(scripts/ci/deploy.mjs left out what the row holds, because that can be a Member\'s health. Convex gave no ID, so look for the row in the Convex dashboard by the table and the field, where they are named here, and read "Taking a change back" in docs/guides/ci-and-deploy.md.)';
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

  it("sends nobody to an ID that is not there, for a row that was written while the deploy ran", () => {
    const sentence = 'New document in table "visits" does not match the schema: Object is missing the required field `at`. Consider wrapping the field validator in `v.optional(...)` if this is expected.';
    expect(shown(refused(sentence, "", 'Object: {note: "All well."}', VALIDATOR)).slice(3)).toEqual([sentence, "", LEFT_OUT_NO_ID, VALIDATOR, ""]);
  });

  it("leaves the value out of the sentence that starts with it", () => {
    const sentence = (value) => `Document with ID "mn74a0" in table "observations" does not match the schema: \`${value}\` does not match literal validator \`v.literal("negative")\`.Path: .result`;
    expect(shown(refused(sentence('"positive"'))).slice(3)).toEqual([`${sentence("…")}\n${LEFT_OUT}`, ""]);
    expect(shown(refused(sentence('"a ` does not match literal validator `v.literal("b")`.Path: .c"'))).slice(3)).toEqual([`${sentence("…")}\n${LEFT_OUT}`, ""]);
  });

  it("names the table of an ID that is another table's", () => {
    const sentence = 'Document with ID "kh707y" in table "visits" does not match the schema: Found ID "mn74a0" from table `chores`, which does not match the table name in validator `v.id("members")`.Path: .memberId';
    expect(shown(refused(sentence)).slice(3)).toEqual([sentence, ""]);
  });

  it("leaves out words that it does not know, and says so once", () => {
    expect(shown(refused("The row {note: 'All well.'}", "is not as it should be")).slice(3)).toEqual([LEFT_OUT_NO_ID, ""]);
    const sentence = 'Document with ID "mn74a0" in table "visits" does not match the schema: ';
    expect(shown(refused(`${sentence}note is "All well."`, VALIDATOR)).slice(3)).toEqual([`${sentence}…\n${LEFT_OUT}`, VALIDATOR, ""]);
    expect(shown([`✖ Schema validation failed: ${sentence}{note: "All well."}`])).toEqual([`✖ Schema validation failed: ${sentence}…\n${LEFT_OUT}`]);
  });

  it("leaves out a row that comes after what it has to be", () => {
    expect(shown(refused(VALIDATOR, 'Object: {note: "All well."}')).slice(3)).toEqual([VALIDATOR, LEFT_OUT_NO_ID, ""]);
  });
});

it("leaves the row out of a staged schema's status, and shows the rest of that deploy", () => {
  const status = [
    "Staged schema validation status:",
    '  visits: failed: Document with ID "mn74a0" in table "visits" does not match the schema: Object contains extra field `note` that is not in the validator.',
    "",
    'Object: {note: "All well."}',
    `${VALIDATOR} (fix the offending documents and redeploy to revalidate)`,
    '  observations: failed: Document with ID "kh707y" in table "observations" does not match the schema: `"positive"` does not match literal validator `v.literal("negative")`.Path: .result (fix the offending documents and redeploy to revalidate)',
    "",
    "Uploading functions to Convex...",
    "✖ Another error",
    "Value: 1",
  ];
  expect(shown(status)).toEqual([...status.slice(0, 3), LEFT_OUT, status[4], `${status[5].replace('"positive"', "…")}\n${LEFT_OUT}`, ...status.slice(6)]);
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
    expect((await run('console.error("✖ Schema validation failed.\\nObject: {note: 1}\\nValidator: v.any()"); process.exit(1)')).lines).toEqual(["✖ Schema validation failed.", LEFT_OUT_NO_ID, "Validator: v.any()"]);
  });

  it("does not pass for done when it was stopped, or never ran", async () => {
    expect((await run("process.kill(process.pid)")).code).not.toBe(0);
    await expect(runWithoutRows("no-such-command-here", [], () => {})).rejects.toThrow("ENOENT");
  });

  it("is done when the command is, also when something that it started is not", async () => {
    const start = Date.now();
    const holdsStderr = 'spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"], { detached: true, stdio: ["ignore", "ignore", "inherit"] }).unref()';
    const runHeld = (script) => run(`const { spawn } = require("node:child_process"); ${holdsStderr}; ${script}`);
    // The last line has no end, and goes through the filter like any other.
    const [done, refusal] = await Promise.all([runHeld('process.stderr.write("one\\ndone ✖"); process.exitCode = 3'), runHeld('process.stderr.write("✖ Schema validation failed.\\nObject: {note: 1}")')]);
    expect(done).toEqual({ code: 3, lines: ["one", "done ✖"] });
    expect(refusal).toEqual({ code: 0, lines: ["✖ Schema validation failed.", LEFT_OUT_NO_ID] });
    expect(Date.now() - start).toBeLessThan(12_000);
  }, 20_000);
});

// The filter knows Convex's words. This runs the installed version of its CLI
// against a stand-in for the backend, so an upgrade that words or orders a
// refusal another way fails here and not in the build log.
describe("the installed Convex", () => {
  const ROW = "Made-up value";
  const error = `Document with ID "mn74a0" in table "visits" does not match the schema: Object contains extra field \`note\` that is not in the validator.\n\nObject: {note: "${ROW}"}\n${VALIDATOR}`;
  const deploy = async ({ schema = { type: "complete" }, staged }) => {
    const table = { name: "visits", outcome: "notValidated", numDocs: 1, sizeBytes: 1, staged };
    const answers = {
      "/api/get_config_hashes": { config: { functions: "convex/" }, moduleHashes: [], udfServerVersion: "1.52.0", nodeVersion: null },
      "/api/deploy2/evaluate_schema": { componentSchemaEvaluations: { "": { definitionPath: "", schemaValidation: true, tables: [table], indexes: [] } }, newComponentDefinitions: [] },
      "/api/deploy2/start_push": {
        environmentVariables: {},
        externalDepsId: null,
        componentDefinitionPackages: {},
        appAuth: [],
        analysis: {},
        app: { definitionPath: "", componentPath: "", httpPrefix: null, args: {}, env: {}, childComponents: {}, httpRoutes: { httpModuleRoutes: null, mounts: [] }, exports: {} },
        schemaChange: { allocatedComponentIds: {}, schemaIds: {}, indexDiffs: {} },
      },
      "/api/deploy2/wait_for_schema": schema,
      "/api/deploy2/finish_push": { authDiff: { added: [], removed: [] }, definitionDiffs: {}, componentDiffs: {} },
    };
    const backend = createServer((request, response) => {
      const answer = answers[request.url];
      request.resume().on("end", () => response.writeHead(answer ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(answer ?? { code: "NoStandIn", message: request.url })));
    });
    await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
    const folder = mkdtempSync(join(tmpdir(), "forte-deploy-"));
    const modules = join(folder, "node_modules");
    symlinkSync(fileURLToPath(new URL("../../node_modules", import.meta.url)), modules, "junction");
    try {
      mkdirSync(join(folder, "convex"));
      writeFileSync(join(folder, "package.json"), '{ "dependencies": { "convex": "*" } }');
      const cli = fileURLToPath(new URL("../../node_modules/convex/bin/main.js", import.meta.url));
      const args = [cli, "deploy", "--yes", "--typecheck", "disable", "--codegen", "disable"];
      const script = `import { runWithoutRows } from ${JSON.stringify(new URL("./deploy.mjs", import.meta.url).href)};
        process.exitCode = await runWithoutRows(process.execPath, ${JSON.stringify(args)}, (line) => process.stderr.write(line + "\\n"));`;
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CONVEX|VERCEL)/.test(name)));
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        cwd: folder,
        env: { ...env, CONVEX_SELF_HOSTED_URL: `http://127.0.0.1:${backend.address().port}`, CONVEX_SELF_HOSTED_ADMIN_KEY: "stand-in|key" },
      });
      let log = "";
      for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => (log += text));
      const code = await new Promise((resolve) => child.on("close", resolve));
      return { code, log };
    } finally {
      backend.close();
      unlinkSync(modules);
      rmSync(folder, { recursive: true, force: true });
    }
  };

  it("prints no row when it refuses a deploy", async () => {
    const { code, log } = await deploy({ schema: { type: "failed", error, componentPath: "", tableName: "visits" } });
    expect(log).toContain(`✖ Schema validation failed.\n${error.split("\n")[0]}\n\n${LEFT_OUT}\n${VALIDATOR}\n`);
    expect(log).not.toContain(ROW);
    expect(code).toBe(1);
  }, 30_000);

  it("prints no row in a staged schema's status, and the deploy goes through", async () => {
    const { code, log } = await deploy({ staged: { state: "failed", error } });
    expect(log).toContain(`visits: failed: ${error.split("\n")[0]}\n\n${LEFT_OUT}\n${VALIDATOR} (fix`);
    expect(log).not.toContain(ROW);
    expect(log).toContain("Deployed Convex functions");
    expect(code).toBe(0);
  }, 30_000);
});
