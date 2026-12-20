#!/usr/bin/env node
// Deletes Vercel preview deployments, in one of three modes
// (preview-cleanup.mjs decides which go):
//   BRANCH set: that branch's.
//   --merged (with COMMIT_SHA): those of the branches whose pull requests
//     that commit on main merged.
//   --sweep: those of every branch with no open pull request, past a grace.
// --dry-run lists them and deletes nothing. Run by cleanup-preview.yml.
// Needs VERCEL_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID; --merged and --sweep
// also need GITHUB_TOKEN (pull-requests: read) and GITHUB_REPOSITORY.
import { mergedBranches, previewsOfBranch, previewsToSweep } from "./preview-cleanup.mjs";

const { VERCEL_TOKEN: token, VERCEL_PROJECT_ID: projectId, VERCEL_TEAM_ID: teamId, BRANCH: branch } = process.env;
const sweep = process.argv.includes("--sweep");
const merged = process.argv.includes("--merged");
const dryRun = process.argv.includes("--dry-run");
if (!token || !projectId || !teamId) throw new Error("Missing VERCEL_TOKEN, VERCEL_PROJECT_ID or VERCEL_TEAM_ID");
if (!sweep && !merged && !branch) throw new Error("Give BRANCH, --merged or --sweep");

const vercelHeaders = { Authorization: `Bearer ${token}` };

/** A GET, tried up to 3 times while the server answers 5xx. */
async function getWithRetry(url, headers) {
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(url, { headers });
    if (res.status < 500 || attempt === 3) return res;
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
    const res = await getWithRetry(`https://api.vercel.com/v7/deployments?${query}`, vercelHeaders);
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
  /** @param {string} path */
  const get = async (path) => {
    const res = await getWithRetry(`https://api.github.com/repos/${repo}${path}`, {
      Authorization: `Bearer ${gh}`,
      Accept: "application/vnd.github+json",
    });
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

async function previewsOfMergedBranches() {
  const { COMMIT_SHA: sha } = process.env;
  if (!sha) throw new Error("Missing COMMIT_SHA for --merged");
  const { repo, get } = github();
  const branches = mergedBranches(await get(`/commits/${sha}/pulls?per_page=100`), repo, await openPrBranches());
  if (branches.length === 0) console.log(`Commit ${sha} merged no pull request of ${repo}.`);
  const previews = [];
  for (const b of branches) previews.push(...previewsOfBranch(await listDeployments(b), b));
  return previews;
}

let doomed;
if (sweep) doomed = previewsToSweep(await listDeployments(), await openPrBranches(), Date.now());
else if (merged) doomed = await previewsOfMergedBranches();
else doomed = previewsOfBranch(await listDeployments(branch), branch);

if (doomed.length === 0) {
  console.log(branch ? `No preview deployments for "${branch}".` : "No previews to delete.");
}
for (const d of doomed) {
  const what = `${d.uid} (${d.url}) of ${d.meta?.githubCommitRef}`;
  if (dryRun) {
    console.log(`Would delete ${what}.`);
    continue;
  }
  const res = await fetch(`https://api.vercel.com/v13/deployments/${d.uid}?teamId=${teamId}`, {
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
