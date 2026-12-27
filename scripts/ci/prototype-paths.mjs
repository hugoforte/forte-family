// @ts-check
// Which changed files belong to the clickable prototype alone: prototype/ and
// the workflow that publishes it to GitHub Pages. A change made only of these
// needs no Vercel build and no end-to-end run, since the app does not change.
// vercel-ignore-build.mjs decides Vercel's build with it, and
// the paths-ignore of preview-playwright.yml and of twin.yml list the same paths
// (prototype-paths.test.mjs keeps them equal).

/** The paths, as a workflow's paths-ignore writes them. */
export const PROTOTYPE_PATHS = ["prototype/**", ".github/workflows/prototype-pages.yml"];

/** @param {string} file A path from `git diff --name-only`, relative to the repository root. */
export function isPrototypeFile(file) {
  return file.startsWith("prototype/") || file === ".github/workflows/prototype-pages.yml";
}

/**
 * True when there is at least one change and every change is the
 * prototype's. No changes at all builds, so a deployment is never skipped by
 * mistake.
 * @param {string[]} files
 */
export function onlyPrototype(files) {
  return files.length > 0 && files.every(isPrototypeFile);
}
