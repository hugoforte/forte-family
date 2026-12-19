#!/usr/bin/env node
// Polls Vercel's deployments API for the READY deployment of this commit SHA,
// and writes `deployment_url=<url>` to $GITHUB_OUTPUT. Fails at once when
// that commit's build failed or was canceled.
// --target=preview or --target=production picks which kind to wait for.

const token = process.env.VERCEL_TOKEN;
const projectId = process.env.VERCEL_PROJECT_ID;
const teamId = process.env.VERCEL_TEAM_ID;
// TARGET_SHA, not GITHUB_SHA: on a `pull_request` event GITHUB_SHA is a
// synthetic merge commit (PR head merged into base) that Vercel never builds,
// so matching on it polls forever. The workflow passes the PR head SHA here.
const sha = process.env.TARGET_SHA || process.env.GITHUB_SHA;
const outFile = process.env.GITHUB_OUTPUT;

const targetArg = process.argv.find((arg) => arg.startsWith("--target="));
const target = targetArg?.split("=")[1];

if (!token || !projectId || !teamId) {
  throw new Error("Missing VERCEL_TOKEN, VERCEL_PROJECT_ID, or VERCEL_TEAM_ID");
}
if (target !== "preview" && target !== "production") {
  throw new Error(`--target must be "preview" or "production", got: ${target}`);
}
if (!sha) {
  throw new Error("Missing TARGET_SHA / GITHUB_SHA");
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function findReadyDeploymentUrl() {
  const maxAttempts = 40;
  const delayMs = 15000;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    // Filtered by SHA on Vercel's side, so older deployments never push this
    // commit's out of the page.
    const url = `https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(projectId)}&teamId=${encodeURIComponent(teamId)}&sha=${encodeURIComponent(sha)}&limit=20`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) {
      throw new Error(`Failed to fetch deployments: ${res.status} ${await res.text()}`);
    }

    const json = await res.json();
    const newest = (json.deployments || [])
      .filter(
        (d) =>
          d?.meta?.githubCommitSha === sha && (target === "production" ? d?.target === "production" : !d?.target),
      )
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];

    if (newest?.state === "READY" && newest.url) {
      return `https://${newest.url}`;
    }
    if (newest?.state === "ERROR" || newest?.state === "CANCELED") {
      throw new Error(`The ${target} deployment of ${sha} ended ${newest.state}: https://${newest.url}`);
    }

    console.log(`Attempt ${attempt}/${maxAttempts}: no READY ${target} deployment yet for ${sha} (${newest?.state ?? "none"})`);
    if (attempt < maxAttempts) {
      await sleep(delayMs);
    }
  }

  throw new Error(`No READY ${target} deployment found for commit ${sha} after waiting 10 minutes`);
}

const deploymentUrl = await findReadyDeploymentUrl();
console.log(`Resolved ${target} URL: ${deploymentUrl}`);
if (outFile) {
  const fs = await import("node:fs");
  fs.appendFileSync(outFile, `deployment_url=${deploymentUrl}\n`);
}
