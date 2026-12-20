#!/usr/bin/env node
// Waits for Vercel's deployment of one commit and writes
// `deployment_url=<url>` to $GITHUB_OUTPUT. Fails at once when that build
// failed. --target=preview or --target=production picks which kind.
//
// It reads the GitHub Deployments that Vercel's git integration creates
// (project setting "Create Deployments in GitHub"), with the job's own
// GITHUB_TOKEN, so the jobs that run pull request code hold no Vercel token.
// Needs GITHUB_TOKEN (permission deployments: read) and GITHUB_REPOSITORY.
// VERCEL_PROJECT_NAME is needed only when several Vercel projects deploy this
// repository, which makes Vercel add the project to the environment name.
import { environmentName, newestDeployment, verdict } from "./deployment-status.mjs";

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

const environment = environmentName(target, process.env.VERCEL_PROJECT_NAME);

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

// Without Vercel's GitHub Deployments the wait below could only time out, so
// a repository that has none at all fails at once and says why.
async function requireVercelDeployments() {
  const recent = await github("/deployments?per_page=100");
  if (!recent.some((d) => d.creator?.login === "vercel[bot]")) {
    throw new Error(
      `${repo} has no GitHub Deployments from Vercel. Turn on "Create Deployments in GitHub" in the Vercel project's Git settings (docs/guides/ci-and-deploy.md).`,
    );
  }
}

async function findReadyDeploymentUrl() {
  const maxAttempts = 40;
  const delayMs = 15000;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const deployment = newestDeployment(await github(`/deployments?sha=${encodeURIComponent(sha)}&per_page=100`), environment);
    if (!deployment && attempt === 1) await requireVercelDeployments();
    const v = deployment
      ? verdict(await github(`/deployments/${deployment.id}/statuses?per_page=100`))
      : { kind: "waiting", detail: "no deployment yet" };

    if (v.kind === "ready") return v.url;
    if (v.kind === "failed") throw new Error(`The ${environment} deployment of ${sha} (GitHub deployment ${deployment.id}) ${v.reason}`);

    console.log(`Attempt ${attempt}/${maxAttempts}: the ${environment} deployment of ${sha} is not ready (${v.detail})`);
    if (attempt < maxAttempts) {
      await sleep(delayMs);
    }
  }

  throw new Error(`No ready ${environment} deployment of ${sha} after waiting 10 minutes`);
}

const deploymentUrl = await findReadyDeploymentUrl();
console.log(`Resolved ${target} URL: ${deploymentUrl}`);
if (outFile) {
  const fs = await import("node:fs");
  fs.appendFileSync(outFile, `deployment_url=${deploymentUrl}\n`);
}
