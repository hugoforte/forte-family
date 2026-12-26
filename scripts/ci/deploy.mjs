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
import { once } from "node:events";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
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

// Convex ends a deploy with this heading and a refusal. A staged schema's
// refusal stands in a list without it, and that deploy goes on.
const HEADING = /^\W*Schema validation failed\b/;
// A refusal is this sentence with its reason, then for most reasons some lines,
// of which the one with "Validator: " is the last.
const SENTENCE = /(?:Document with ID "[^"]*"|New document) in table "[^"]*" does not match the schema: /;
// What is known to hold no row. All else in a refusal is left out, so that the
// words of a later version of Convex are too.
const BEFORE = /^[✖\w/:\s]*$/;
const REASON =
  /^(Value does not match validator\.|Object contains extra field `[^`]*` that is not in the validator\.|Object is missing the required field `[^`]*`\. Consider wrapping the field validator in `v\.optional\(\.\.\.\)` if this is expected\.|Found ID "[^"]*" from (table `[^`]*`|a system table), which does not match the table name in validator `v\.id\("[^"]*"\)`\.(Path: [^\s"{]*)?( \(fix [\w ]+\))?)$/;
const LINE = /^(\W*Schema validation failed( in component "[^"]*")?\.|Path: [^"{]*|Validator: .*|)$/;
// This reason starts with the value.
const LITERAL = /^`.*(` does not match literal validator `v\.literal\(.*\)`\.(Path: [^\s"{]*)?( \(fix [\w ]+\))?)$/;
/** @param {boolean} hasId */
const leftOut = (hasId) =>
  `(scripts/ci/deploy.mjs left out what the row holds, because that can be a Member's health. ${
    hasId ? "Look the row up by its ID in the Convex dashboard" : "Convex gave no ID, so look for the row in the Convex dashboard by the table and the field, where they are named here"
  }, and read "Taking a change back" in docs/guides/ci-and-deploy.md.)`;

/**
 * What the log shows for each line that Convex writes, one after the other:
 * null for nothing.
 * @returns {(line: string) => string | null}
 */
export function withoutRows() {
  let isEnd = false;
  let isRefusal = false;
  let isSaid = false;
  let hasId = false;
  /** @param {string[]} shown */
  const leaveOut = (...shown) => {
    if (!isSaid) shown.push(leftOut(hasId));
    isSaid = true;
    return shown.length ? shown.join("\n") : null;
  };
  return (line) => {
    const words = line.replaceAll(/\x1b\[[\d;]*m/g, "");
    if (HEADING.test(words)) isEnd = true;
    const sentence = SENTENCE.exec(words);
    if (sentence) {
      const before = words.slice(0, sentence.index);
      const reason = words.slice(sentence.index + sentence[0].length);
      const literal = LITERAL.exec(reason);
      isRefusal = !literal && !reason.startsWith("Found ID ");
      isSaid = false;
      hasId = sentence[0].startsWith("Document with ID ");
      if (BEFORE.test(before) && REASON.test(reason)) return line;
      return leaveOut(`${BEFORE.test(before) ? before : ""}${sentence[0]}${literal ? `\`…${literal[1]}` : "…"}`);
    }
    if (!isEnd && !isRefusal) return line;
    if (words.startsWith("Validator: ")) isRefusal = false;
    return LINE.test(words) ? line : leaveOut();
  };
}

// How long after the command's end something that it started may hold stderr.
const REST_MS = 2_000;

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
  // A stream of its own, because one that is destroyed never gives its last line
  // when that has no end.
  const text = child.stderr.pipe(new PassThrough());
  const lines = createInterface({ input: text, crlfDelay: Infinity }).on("line", (line) => {
    const shown = show(line);
    if (shown !== null) write(shown);
  });
  const isRead = once(lines, "close");
  child.on("exit", () => setTimeout(() => child.stderr.destroy(), REST_MS).unref());
  /** @type {number | null} */
  const code = await new Promise((resolve, reject) => child.on("error", reject).on("close", resolve));
  text.end();
  await isRead;
  return code ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runWithoutRows("npx", deployArgs(process.env), (line) => process.stderr.write(`${line}\n`));
}
