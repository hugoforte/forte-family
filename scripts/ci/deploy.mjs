// @ts-check
// Vercel's buildCommand (vercel.json): deploys the Convex functions, and builds
// the app against that deployment.
//
// Every push of a branch makes its preview's backend anew. Convex runs
// seed:preview only on a new one, so one that is kept would keep the made-up
// Family as the branch's first push had it, while the tests move on with main.
//
// Convex refuses a schema that a row does not fit, and writes the whole row.
// Everyone in the Vercel team can read the build log, so the row is left out.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/**
 * What npx runs. Only where Vercel says that it builds a preview does it ask
 * for a new backend; Convex refuses that with production's deploy key.
 * @param {Record<string, string | undefined>} env
 */
export function deployArgs({ VERCEL_ENV: target, VERCEL_GIT_COMMIT_REF: branch }) {
  const args = ["convex", "deploy", "--cmd", "npm run build", "--preview-run", "seed:preview"];
  if (target !== "preview") return args;
  if (!branch) throw new Error("Vercel builds a preview but named no branch (VERCEL_GIT_COMMIT_REF)");
  return [...args, "--preview-create", branch];
}

const REFUSED = "Schema validation failed";
// Of what follows, only what names the table, the field and what it has to be.
// Words that a later version of Convex adds are left out too.
const HOLDS_NO_ROW = /^(Document with ID "[^"]*" in table "[^"]*" does not match the schema: |Path: |Validator: |$)/;
const LEFT_OUT = "(The row is left out here, because it can hold a Member's health: scripts/ci/deploy.mjs.)";

/**
 * What the log shows for each line that Convex writes, one after the other:
 * null for nothing. What a row has to be is the last line of a refusal, and all
 * that comes after it is shown.
 * @returns {(line: string) => string | null}
 */
export function withoutRows() {
  let isRefused = false;
  let isLeftOut = false;
  return (line) => {
    const words = line.replaceAll(/\x1b\[[\d;]*m/g, "");
    if (!isRefused || HOLDS_NO_ROW.test(words)) {
      isRefused = !words.startsWith("Validator: ") && (isRefused || words.includes(REFUSED));
      isLeftOut = false;
      return line;
    }
    if (isLeftOut) return null;
    isLeftOut = true;
    return LEFT_OUT;
  };
}

/**
 * Runs the command, and hands on what it writes to stderr, where Convex writes
 * its errors, line by line without the rows. Its exit code, 1 when it was
 * stopped.
 * @param {string} command
 * @param {string[]} args
 * @param {(line: string) => void} write
 * @returns {Promise<number>}
 */
export async function runWithoutRows(command, args, write) {
  const child = spawn(command, args, { stdio: ["inherit", "inherit", "pipe"] });
  const show = withoutRows();
  createInterface({ input: child.stderr, crlfDelay: Infinity }).on("line", (line) => {
    const shown = show(line);
    if (shown !== null) write(shown);
  });
  return await new Promise((resolve, reject) => child.on("error", reject).on("close", (code) => resolve(code ?? 1)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runWithoutRows("npx", deployArgs(process.env), (line) => process.stderr.write(`${line}\n`));
}
