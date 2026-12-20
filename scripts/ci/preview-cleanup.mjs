// @ts-check
// Which Vercel preview deployments the cleanup deletes. Free of side effects,
// so it is tested without Vercel or GitHub (preview-cleanup.test.mjs).

/**
 * @typedef {{ uid: string, url?: string, target?: string | null, createdAt: number, meta?: { githubCommitRef?: string } }} VercelDeployment
 */

/**
 * The sweep spares a branch with no open pull request until its newest
 * deployment is this old, so a branch pushed days before its pull request
 * opens keeps its preview for the merge gate.
 */
export const SWEEP_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * @param {VercelDeployment} d
 * @returns {d is VercelDeployment & { meta: { githubCommitRef: string } }}
 */
function isBranchPreview(d) {
  return d.target !== "production" && Boolean(d.meta?.githubCommitRef);
}

/**
 * The preview deployments of one branch. Production deployments are never
 * returned.
 * @param {VercelDeployment[]} deployments
 * @param {string} branch
 */
export function previewsOfBranch(deployments, branch) {
  return deployments.filter((d) => isBranchPreview(d) && d.meta.githubCommitRef === branch);
}

/**
 * @typedef {{ merged_at: string | null, head: { ref: string, repo: { full_name: string } | null } }} PullRequest
 */

/**
 * The branches whose previews to delete after a push to main: the head
 * branches of the pull requests the pushed commit merged, from this
 * repository, except main and any branch that has an open pull request again.
 * @param {PullRequest[]} prsOfCommit GitHub's pull requests associated with the commit
 * @param {string} repository owner/name
 * @param {Set<string>} openPrBranches
 */
export function mergedBranches(prsOfCommit, repository, openPrBranches) {
  const branches = prsOfCommit
    .filter((pr) => pr.merged_at && pr.head.repo?.full_name === repository)
    .map((pr) => pr.head.ref)
    .filter((branch) => branch !== "main" && !openPrBranches.has(branch));
  return [...new Set(branches)];
}

/**
 * The preview deployments the nightly sweep deletes: every preview of each
 * branch other than main that has no open pull request and whose newest
 * preview is older than SWEEP_GRACE_MS. Production deployments, and
 * deployments with no branch, are never returned.
 * @param {VercelDeployment[]} deployments
 * @param {Set<string>} openPrBranches
 * @param {number} now
 */
export function previewsToSweep(deployments, openPrBranches, now) {
  /** @type {Map<string, VercelDeployment[]>} */
  const byBranch = new Map();
  for (const d of deployments) {
    if (!isBranchPreview(d)) continue;
    const branch = d.meta.githubCommitRef;
    if (branch === "main" || openPrBranches.has(branch)) continue;
    byBranch.set(branch, [...(byBranch.get(branch) ?? []), d]);
  }
  return [...byBranch.values()].flatMap((previews) => {
    const newest = Math.max(...previews.map((d) => d.createdAt));
    return now - newest > SWEEP_GRACE_MS ? previews : [];
  });
}
