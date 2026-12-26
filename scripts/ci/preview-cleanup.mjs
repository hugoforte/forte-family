// @ts-check
// Which Vercel and Convex preview deployments the cleanup deletes. Free of
// side effects, so it is tested without Vercel, Convex or GitHub
// (preview-cleanup.test.mjs).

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
 * @typedef {{ merged_at: string | null, merge_commit_sha?: string | null, head: { ref: string, repo: { full_name: string } | null } }} PullRequest
 */

/**
 * The pull requests a push to main merged: those GitHub associates with the
 * pushed head commit and merge commits, and the recently closed ones whose
 * merge commit is one of the pushed commits (a push can carry several
 * merges, as a stack's does; a squash or rebase merge makes no merge commit).
 * @param {PullRequest[]} prsOfHeadCommit
 * @param {PullRequest[]} recentlyClosedPrs
 * @param {Set<string>} pushedShas
 */
export function prsMergedByPush(prsOfHeadCommit, recentlyClosedPrs, pushedShas) {
  return [
    ...prsOfHeadCommit,
    ...recentlyClosedPrs.filter((pr) => pr.merge_commit_sha && pushedShas.has(pr.merge_commit_sha)),
  ];
}

/**
 * The branches whose previews to delete after a push to main, each with the
 * time its pull request merged: the head branches of the merged pull
 * requests from this repository, except main and any branch that has an
 * open pull request again.
 * @param {PullRequest[]} prs
 * @param {string} repository owner/name
 * @param {Set<string>} openPrBranches
 * @returns {{ branch: string, mergedAt: number }[]}
 */
export function mergedBranches(prs, repository, openPrBranches) {
  /** @type {Map<string, number>} */
  const latest = new Map();
  for (const pr of prs) {
    const branch = pr.head.ref;
    if (!pr.merged_at || pr.head.repo?.full_name !== repository) continue;
    if (branch === "main" || openPrBranches.has(branch)) continue;
    latest.set(branch, Math.max(latest.get(branch) ?? 0, Date.parse(pr.merged_at)));
  }
  return [...latest].map(([branch, mergedAt]) => ({ branch, mergedAt }));
}

/**
 * The previews of a merged branch built before it merged, so a preview of
 * the same branch name pushed again afterwards is kept.
 * @param {VercelDeployment[]} deployments
 * @param {string} branch
 * @param {number} mergedAt
 */
export function previewsBeforeMerge(deployments, branch, mergedAt) {
  return previewsOfBranch(deployments, branch).filter((d) => d.createdAt <= mergedAt);
}

/**
 * @typedef {{ name: string, deploymentType: string, previewIdentifier: string | null, createTime: number }} ConvexDeployment
 */

/**
 * The newest preview time of each branch.
 * @param {VercelDeployment[]} deployments
 * @returns {Map<string, number>}
 */
export function newestPreviewByBranch(deployments) {
  /** @type {Map<string, number>} */
  const newest = new Map();
  for (const d of deployments) {
    if (!isBranchPreview(d)) continue;
    const branch = d.meta.githubCommitRef;
    newest.set(branch, Math.max(newest.get(branch) ?? 0, d.createdAt));
  }
  return newest;
}

/**
 * The Convex preview deployments to delete. Convex keeps one preview per
 * branch (previewIdentifier, the branch name) and every push of the branch
 * puts a new one in its place (deploy.mjs), so the branch's Vercel previews
 * say whether it is still in use:
 * - with cutoffs (a branch and the time its pull request merged, or Infinity
 *   for a branch cleaned by hand), the previews of exactly those branches
 *   whose newest Vercel preview is not after the cutoff, so a branch pushed
 *   again after its merge keeps its backend;
 * - with none (the sweep), the previews of branches whose newest Vercel
 *   preview is older than SWEEP_GRACE_MS. A preview no Vercel preview of
 *   this project knows (one made by hand, or another project's) is left to
 *   expire on its own.
 * Never production, dev, main's or an open pull request's.
 * @param {ConvexDeployment[]} deployments
 * @param {{ openPrBranches: Set<string>, newestVercel: Map<string, number>, cutoffs: Map<string, number> | null, now: number }} context
 */
export function convexPreviewsToDelete(deployments, { openPrBranches, newestVercel, cutoffs, now }) {
  return deployments.filter((d) => {
    const branch = d.previewIdentifier;
    if (d.deploymentType !== "preview" || !branch || branch === "main" || openPrBranches.has(branch)) return false;
    const newest = newestVercel.get(branch);
    if (cutoffs) return cutoffs.has(branch) && (newest ?? -Infinity) <= /** @type {number} */ (cutoffs.get(branch));
    return newest !== undefined && now - newest > SWEEP_GRACE_MS;
  });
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
