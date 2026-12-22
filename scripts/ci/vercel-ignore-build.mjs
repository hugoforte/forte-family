// @ts-check
// Vercel's ignoreCommand (vercel.json): exits 0 to skip the build when the
// change holds nothing but the prototype (prototype-paths.mjs), 1 to build.
// Anything it cannot work out builds.
//
// What counts as the change matches what preview-playwright.yml's
// paths-ignore sees, so a skipped preview never leaves an end-to-end job
// waiting for it:
//   - a preview: the whole branch against main, as for a pull request;
//   - production: everything since the last production deployment; when
//     Vercel does not say which that was, or it cannot be fetched, it builds,
//     since a push may carry more than its newest commit.
import { execFileSync } from "node:child_process";
import { onlyPrototype } from "./prototype-paths.mjs";

/** @param {string[]} args */
function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** @param {string} sha */
function hasCommit(sha) {
  try {
    git(["cat-file", "-e", `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

function base() {
  if (process.env.VERCEL_ENV === "production") {
    const previous = process.env.VERCEL_GIT_PREVIOUS_SHA;
    if (!previous) throw new Error("Vercel gave no previous production deployment (VERCEL_GIT_PREVIOUS_SHA)");
    // Vercel's clone is shallow and may not reach it.
    if (!hasCommit(previous)) git(["fetch", "--no-tags", "--depth=500", "origin", previous]);
    return previous;
  }
  // Vercel clones only the newest commits of the branch: deepen it, then
  // fetch main, so the merge base is there to find.
  const branch = process.env.VERCEL_GIT_COMMIT_REF;
  if (branch) {
    try {
      git(["fetch", "--no-tags", "--deepen=500", "origin", branch]);
    } catch (err) {
      console.log(`Could not deepen ${branch}; going on with what was cloned: ${err instanceof Error ? err.message : err}`);
    }
  }
  git(["fetch", "--no-tags", "--depth=500", "origin", "main"]);
  return git(["merge-base", "HEAD", "FETCH_HEAD"]);
}

try {
  const from = base();
  // --no-renames lists both sides of a rename, so moving an app file into
  // prototype/ still counts as an app change.
  const files = git(["diff", "--name-only", "--no-renames", from, "HEAD"]).split("\n").filter(Boolean);
  if (onlyPrototype(files)) {
    console.log(`Only the prototype changed since ${from} (${files.length} files): skipping the build.`);
    process.exit(0);
  }
  console.log(`The app may have changed since ${from} (${files.length} files): building.`);
  process.exit(1);
} catch (err) {
  console.log(`Could not tell what changed, so building: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
