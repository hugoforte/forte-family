#!/usr/bin/env node
// Deletes Vercel preview deployments: one branch's (BRANCH set), or, with
// --sweep, those of every branch with no open pull request
// (preview-cleanup.mjs decides which). --dry-run lists them and deletes
// nothing. Run by cleanup-preview.yml.
// Needs VERCEL_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID; --sweep also needs
// GITHUB_TOKEN (pull-requests: read) and GITHUB_REPOSITORY.
import { previewsOfBranch, previewsToSweep } from "./preview-cleanup.mjs";

const { VERCEL_TOKEN: token, VERCEL_PROJECT_ID: projectId, VERCEL_TEAM_ID: teamId, BRANCH: branch } = process.env;
const sweep = process.argv.includes("--sweep");
const dryRun = process.argv.includes("--dry-run");
if (!token || !projectId || !teamId) throw new Error("Missing VERCEL_TOKEN, VERCEL_PROJECT_ID or VERCEL_TEAM_ID");
if (!sweep && !branch) throw new Error("Give BRANCH, or --sweep");

const vercelHeaders = { Authorization: `Bearer ${token}` };

/** Every deployment of the project, newest first; one branch's when given. */
async function listDeployments(onlyBranch) {
  const all = [];
  let until;
  do {
    const query = new URLSearchParams({ projectId, teamId, limit: "100" });
    if (onlyBranch) query.set("branch", onlyBranch);
    if (until) query.set("until", String(until));
    const res = await fetch(`https://api.vercel.com/v7/deployments?${query}`, { headers: vercelHeaders });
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

async function openPrBranches() {
  const { GITHUB_TOKEN: gh, GITHUB_REPOSITORY: repo } = process.env;
  if (!gh || !repo) throw new Error("Missing GITHUB_TOKEN or GITHUB_REPOSITORY for --sweep");
  const branches = new Set();
  for (let page = 1; ; page += 1) {
    const res = await fetch(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=100&page=${page}`, {
      headers: { Authorization: `Bearer ${gh}`, Accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error(`Listing open pull requests of ${repo} failed (${res.status}): ${await res.text()}`);
    const prs = await res.json();
    for (const pr of prs) branches.add(pr.head.ref);
    if (prs.length < 100) return branches;
  }
}

const doomed = sweep
  ? previewsToSweep(await listDeployments(), await openPrBranches(), Date.now())
  : previewsOfBranch(await listDeployments(branch), branch);

if (doomed.length === 0) {
  console.log(sweep ? "No previews to sweep." : `No preview deployments for "${branch}".`);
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
