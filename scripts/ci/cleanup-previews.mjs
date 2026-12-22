#!/usr/bin/env node
// Deletes Vercel preview deployments, in one of three modes
// (preview-cleanup.mjs decides which go):
//   BRANCH set: that branch's.
//   --merged (with COMMIT_SHA, and BEFORE_SHA when known): those of the
//     branches whose pull requests a push to main merged, built before the
//     merge.
//   --sweep: those of every branch with no open pull request, past a grace.
// Then, when CONVEX_CLEANUP_TOKEN (a Convex team access token) and
// CONVEX_PROJECT_ID are set, the Convex preview deployments of the same
// branches that no Vercel preview still uses (convexPreviewsToDelete). Both
// or neither: one alone fails before anything is deleted.
// --dry-run lists them and deletes nothing. Run by cleanup-preview.yml.
// Needs VERCEL_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID; --merged, --sweep
// and the Convex step also need GITHUB_TOKEN (contents and pull-requests:
// read) and GITHUB_REPOSITORY.
import {
  convexPreviewsToDelete,
  mergedBranches,
  newestPreviewByBranch,
  previewsBeforeMerge,
  previewsOfBranch,
  previewsToSweep,
  prsMergedByPush,
} from "./preview-cleanup.mjs";

const { VERCEL_TOKEN: token, VERCEL_PROJECT_ID: projectId, VERCEL_TEAM_ID: teamId, BRANCH: branch } = process.env;
const { CONVEX_CLEANUP_TOKEN: convexToken, CONVEX_PROJECT_ID: convexProject } = process.env;
const sweep = process.argv.includes("--sweep");
const merged = process.argv.includes("--merged");
const dryRun = process.argv.includes("--dry-run");
if (!token || !projectId || !teamId) throw new Error("Missing VERCEL_TOKEN, VERCEL_PROJECT_ID or VERCEL_TEAM_ID");
if (!sweep && !merged && !branch) throw new Error("Give BRANCH, --merged or --sweep");
if (Boolean(convexToken) !== Boolean(convexProject)) {
  throw new Error("Set both CONVEX_CLEANUP_TOKEN and CONVEX_PROJECT_ID, or neither; one alone means a secret was lost");
}

const vercelHeaders = { Authorization: `Bearer ${token}` };

/**
 * A request, tried up to 3 times while the server answers 5xx or the network
 * fails. Every request here (GET, and the deletes, whose 404 counts as done)
 * is safe to repeat.
 * @param {string} url
 * @param {RequestInit} init
 */
async function requestWithRetry(url, init) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await fetch(url, init);
      if (res.status < 500 || attempt === 3) return res;
      await res.body?.cancel();
    } catch (error) {
      if (attempt === 3) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
  }
}

/** Every deployment of the project, newest first; one branch's when given. */
async function listDeployments(onlyBranch) {
  const all = [];
  let until;
  do {
    const query = new URLSearchParams({ projectId, teamId, limit: "100" });
    if (onlyBranch) query.set("branch", onlyBranch);
    if (until) query.set("until", String(until));
    const res = await requestWithRetry(`https://api.vercel.com/v7/deployments?${query}`, { headers: vercelHeaders });
    if (!res.ok) {
      const of = onlyBranch ? ` of "${onlyBranch}"` : "";
      throw new Error(`Listing deployments${of} failed (${res.status}): ${await res.text()}`);
    }
    const page = await res.json();
    all.push(...page.deployments);
    until = page.pagination?.next;
  } while (until);
  return all;
}

function github() {
  const { GITHUB_TOKEN: gh, GITHUB_REPOSITORY: repo } = process.env;
  if (!gh || !repo) throw new Error("Missing GITHUB_TOKEN or GITHUB_REPOSITORY");
  /**
   * The parsed JSON of a GET under the repository; null for a 404 when
   * notFoundIsNull.
   * @param {string} path
   */
  const get = async (path, { notFoundIsNull = false } = {}) => {
    const res = await requestWithRetry(`https://api.github.com/repos/${repo}${path}`, {
      headers: { Authorization: `Bearer ${gh}`, Accept: "application/vnd.github+json" },
    });
    if (res.status === 404 && notFoundIsNull) return null;
    if (!res.ok) throw new Error(`GitHub GET ${repo}${path} failed (${res.status}): ${await res.text()}`);
    return res.json();
  };
  return { repo, get };
}

async function openPrBranches() {
  const { get } = github();
  const branches = new Set();
  for (let page = 1; ; page += 1) {
    const prs = await get(`/pulls?state=open&per_page=100&page=${page}`);
    for (const pr of prs) branches.add(pr.head.ref);
    if (prs.length < 100) return branches;
  }
}

/**
 * The commits a push to main carried, each with its parents: the head alone
 * when before is unknown or GitHub cannot compare (a warning says so).
 */
async function pushedCommits(sha, before) {
  /** @type {{ sha: string, parents: { sha: string }[] }[]} */
  const commits = [];
  if (before && !/^0+$/.test(before)) {
    for (let page = 1; ; page += 1) {
      const comparison = await github().get(`/compare/${before}...${sha}?per_page=100&page=${page}`, {
        notFoundIsNull: true,
      });
      if (!comparison) {
        console.log(`::warning title=Cleanup looked at the head commit only::GitHub cannot compare ${before}...${sha}; merges before the head wait for the nightly sweep.`);
        break;
      }
      commits.push(...comparison.commits);
      if (comparison.commits.length < 100) break;
    }
  }
  if (!commits.some((c) => c.sha === sha)) commits.push({ sha, parents: [] });
  return commits;
}

/**
 * The Vercel previews of the branches a push to main merged, built before
 * the merge; with each branch's merge time and newest preview, for the
 * Convex step.
 */
async function previewsOfMergedBranches() {
  const { COMMIT_SHA: sha, BEFORE_SHA: before } = process.env;
  if (!sha) throw new Error("Missing COMMIT_SHA for --merged");
  const { repo, get } = github();
  const commits = await pushedCommits(sha, before);
  // GitHub links a pull request to its merge commit; ask for the head and
  // every merge commit the push carried.
  const prsOfCommits = [];
  for (const c of commits.filter((c) => c.sha === sha || c.parents.length > 1)) {
    prsOfCommits.push(...(await get(`/commits/${c.sha}/pulls?per_page=100`)));
  }
  const prs = prsMergedByPush(
    prsOfCommits,
    await get(`/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100`),
    new Set(commits.map((c) => c.sha)),
  );
  const branches = mergedBranches(prs, repo, await openPrBranches());
  if (branches.length === 0) console.log(`The push to ${sha} merged no pull request of ${repo}.`);
  const previews = [];
  const ofBranches = [];
  for (const { branch: b, mergedAt } of branches) {
    const deployments = await listDeployments(b);
    ofBranches.push(...deployments);
    previews.push(...previewsBeforeMerge(deployments, b, mergedAt));
  }
  return {
    previews,
    cutoffs: new Map(branches.map((b) => [b.branch, b.mergedAt])),
    newestVercel: newestPreviewByBranch(ofBranches),
  };
}

/**
 * The project's Convex deployments, read before anything is deleted so a bad
 * token, project or answer stops the run while nothing is half done. Null
 * when the Convex step is not set up.
 */
async function convexDeployments() {
  if (!convexToken) {
    console.log("::notice title=Convex previews kept::No CONVEX_CLEANUP_TOKEN or CONVEX_PROJECT_ID; Convex previews expire on their own after 5 days.");
    return null;
  }
  github();
  const res = await requestWithRetry(`https://api.convex.dev/v1/projects/${convexProject}/list_deployments`, {
    headers: convexHeaders,
  });
  if (!res.ok) throw new Error(`Listing Convex deployments failed (${res.status}): ${await res.text()}`);
  const list = await res.json();
  if (!Array.isArray(list)) throw new Error(`Listing Convex deployments gave no list: ${JSON.stringify(list).slice(0, 300)}`);
  return list;
}

const convexHeaders = { Authorization: `Bearer ${convexToken}` };
const convex = await convexDeployments();

let doomed;
/** Each branch whose Convex preview may go, with its cutoff time; null for the sweep. */
let cutoffs = null;
/** @type {Map<string, number>} */
let newestVercel;
if (sweep) {
  const all = await listDeployments();
  doomed = previewsToSweep(all, await openPrBranches(), Date.now());
  newestVercel = newestPreviewByBranch(all);
} else if (merged) {
  ({ previews: doomed, cutoffs, newestVercel } = await previewsOfMergedBranches());
} else {
  const ofBranch = await listDeployments(branch);
  doomed = previewsOfBranch(ofBranch, branch);
  cutoffs = new Map([[branch, Infinity]]);
  newestVercel = newestPreviewByBranch(ofBranch);
}

if (doomed.length === 0) {
  console.log(branch ? `No preview deployments for "${branch}".` : "No previews to delete.");
}
for (const d of doomed) {
  const what = `${d.uid} (${d.url}) of ${d.meta?.githubCommitRef}`;
  if (dryRun) {
    console.log(`Would delete ${what}.`);
    continue;
  }
  const res = await requestWithRetry(`https://api.vercel.com/v13/deployments/${d.uid}?teamId=${teamId}`, {
    method: "DELETE",
    headers: vercelHeaders,
  });
  if (res.status === 404) {
    console.log(`Already gone: ${what}.`);
    continue;
  }
  if (!res.ok) throw new Error(`Deleting ${what} failed (${res.status}): ${await res.text()}`);
  console.log(`Deleted ${what}.`);
}

if (convex) {
  const openBranches = await openPrBranches();
  if (branch && openBranches.has(branch)) {
    console.log(`Kept the Convex preview of "${branch}": it has an open pull request.`);
  }
  const gone = convexPreviewsToDelete(convex, { openPrBranches: openBranches, newestVercel, cutoffs, now: Date.now() });
  if (gone.length === 0) console.log("No Convex previews to delete.");
  for (const d of gone) {
    const what = `Convex preview ${d.name} of ${d.previewIdentifier}`;
    if (dryRun) {
      console.log(`Would delete ${what}.`);
      continue;
    }
    const del = await requestWithRetry(`https://api.convex.dev/v1/deployments/${d.name}/delete`, {
      method: "POST",
      headers: convexHeaders,
    });
    if (del.status === 404) {
      console.log(`Already gone: ${what}.`);
      continue;
    }
    if (!del.ok) throw new Error(`Deleting ${what} failed (${del.status}): ${await del.text()}`);
    console.log(`Deleted ${what}.`);
  }
}
