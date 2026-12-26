// @ts-check
// Vercel's buildCommand (vercel.json): deploys the Convex functions, and builds
// the app against that deployment.
//
// Every push of a branch makes its preview's backend anew. Convex runs
// seed:preview only on a new one, so one that is kept would keep the made-up
// Family as the branch's first push had it, while the tests move on with main.
import { spawnSync } from "node:child_process";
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { status, error } = spawnSync("npx", deployArgs(process.env), { stdio: "inherit" });
  if (error) throw error;
  process.exit(status ?? 1);
}
