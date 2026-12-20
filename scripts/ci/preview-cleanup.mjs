// @ts-check
// Which Vercel preview deployments the cleanup deletes. Free of side effects,
// so it is tested without Vercel or GitHub (preview-cleanup.test.mjs).

/**
 * @typedef {{ uid: string, url?: string, target?: string | null, createdAt: number, meta?: { githubCommitRef?: string } }} VercelDeployment
 */

/** A branch's previews are kept this long after its last PR closes or before its first opens. */
export const SWEEP_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * The preview deployments of one branch. Production deployments are never
 * returned.
 * @param {VercelDeployment[]} deployments
 * @param {string} branch
 */
export function previewsOfBranch(deployments, branch) {
  return deployments.filter((d) => d.target !== "production" && d.meta?.githubCommitRef === branch);
}

/**
 * The preview deployments the daily sweep deletes: those of a branch with no
 * open pull request, older than the grace period, so a branch pushed a
 * moment before its pull request opens keeps its preview. Production
 * deployments, and deployments with no branch, are never returned.
 * @param {VercelDeployment[]} deployments
 * @param {Set<string>} openPrBranches
 * @param {number} now
 */
export function previewsToSweep(deployments, openPrBranches, now) {
  return deployments.filter((d) => {
    const branch = d.meta?.githubCommitRef;
    return (
      d.target !== "production" &&
      Boolean(branch) &&
      branch !== "main" &&
      !openPrBranches.has(/** @type {string} */ (branch)) &&
      now - d.createdAt > SWEEP_GRACE_MS
    );
  });
}
