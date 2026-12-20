#!/usr/bin/env node
// Waits for Vercel's deployment of one commit and writes
// `deployment_url=<url>` to $GITHUB_OUTPUT. Fails at once when that build
// failed. --target=preview or --target=production picks which kind.
//
// It reads the GitHub Deployments that Vercel's git integration creates
// (project setting "Create Deployments in GitHub"), with the job's own
// GITHUB_TOKEN, so jobs that run pull request code never hold a Vercel token.
// Needs GITHUB_TOKEN (permission deployments: read) and GITHUB_REPOSITORY.

const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;
// TARGET_SHA, not GITHUB_SHA: on a `pull_request` event GITHUB_SHA is a
// synthetic merge commit (PR head merged into base) that Vercel never builds,
// so matching on it polls forever. The workflow passes the PR head SHA here.
const sha = process.env.TARGET_SHA || process.env.GITHUB_SHA;
const outFile = process.env.GITHUB_OUTPUT;

const targetArg = process.argv.find((arg) => arg.startsWith("--target="));
const target = targetArg?.split("=")[1];

if (!token || !repo) {
  throw new Error("Missing GITHUB_TOKEN or GITHUB_REPOSITORY");
}
if (target !== "preview" && target !== "production") {
  throw new Error(`--target must be "preview" or "production", got: ${target}`);
}
if (!sha) {
  throw new Error("Missing TARGET_SHA / GITHUB_SHA");
}

// Vercel names the environments "Preview" and "Production", with the project
// name after them when several projects deploy one repository.
const environmentPrefix = target === "production" ? "Production" : "Preview";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function github(path) {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) {
    throw new Error(`GET ${path} failed: ${res.status} ${await res.text()}`);
  }
  return res.json();
}

/** The newest status of the newest matching deployment, or undefined. */
async function latestStatus() {
  const deployments = (await github(`/deployments?sha=${encodeURIComponent(sha)}&per_page=100`))
    .filter((d) => d.creator?.login === "vercel[bot]" && d.environment?.startsWith(environmentPrefix))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (deployments.length === 0) return undefined;
  const [status] = await github(`/deployments/${deployments[0].id}/statuses?per_page=1`);
  return { environment: deployments[0].environment, state: status?.state ?? "pending", status };
}

async function findReadyDeploymentUrl() {
  const maxAttempts = 40;
  const delayMs = 15000;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const found = await latestStatus();

    if (found?.state === "success" && found.status.environment_url) {
      return found.status.environment_url.replace(/\/$/, "");
    }
    if (found?.state === "failure" || found?.state === "error") {
      throw new Error(`The ${target} deployment of ${sha} ended ${found.state}: ${found.status.log_url || found.status.target_url || ""}`);
    }

    console.log(`Attempt ${attempt}/${maxAttempts}: no successful ${target} deployment yet for ${sha} (${found?.state ?? "none"})`);
    if (attempt < maxAttempts) {
      await sleep(delayMs);
    }
  }

  throw new Error(`No successful ${target} deployment found for commit ${sha} after waiting 10 minutes`);
}

const deploymentUrl = await findReadyDeploymentUrl();
console.log(`Resolved ${target} URL: ${deploymentUrl}`);
if (outFile) {
  const fs = await import("node:fs");
  fs.appendFileSync(outFile, `deployment_url=${deploymentUrl}\n`);
}
