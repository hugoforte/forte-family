// @ts-check
// Decides, from the GitHub Deployments Vercel created for one commit, whether
// that commit's deployment is ready, failed or still building. Free of side
// effects, so it is tested without GitHub (deployment-status.test.mjs).

/**
 * @typedef {{ id: number, environment: string, created_at: string, creator?: { login?: string } }} Deployment
 * @typedef {{ id: number, state: string, created_at: string, environment_url?: string, log_url?: string, target_url?: string }} Status
 * @typedef {{ kind: "ready", url: string } | { kind: "failed", reason: string } | { kind: "waiting", detail: string }} Verdict
 */

/**
 * The environment name Vercel gives a target: "Preview" or "Production",
 * followed by " – <project>" when several Vercel projects deploy one
 * repository. Matching the whole name keeps another project's deployment of
 * the same commit from being tested in this one's place.
 * @param {"preview" | "production"} target
 * @param {string | undefined} project
 */
export function environmentName(target, project) {
  const base = target === "production" ? "Production" : "Preview";
  return project ? `${base} – ${project}` : base;
}

/**
 * The newest of Vercel's deployments in that environment, or undefined.
 * @param {Deployment[]} deployments
 * @param {string} environment
 */
export function newestDeployment(deployments, environment) {
  return deployments
    .filter((d) => d.creator?.login === "vercel[bot]" && d.environment === environment)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)[0];
}

/**
 * What one deployment's statuses say. GitHub marks an earlier successful
 * deployment "inactive" once another one in the same environment succeeds,
 * which every other branch's preview does; Vercel keeps serving it, so an
 * inactive deployment that once succeeded is still ready.
 * @param {Status[]} statuses
 * @returns {Verdict}
 */
export function verdict(statuses) {
  const newestFirst = [...statuses].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  const latest = newestFirst.find((s) => s.state !== "inactive");
  if (!latest) return { kind: "waiting", detail: statuses.length === 0 ? "no status yet" : "inactive, never succeeded" };
  if (latest.state === "success") {
    const url = latest.environment_url || newestFirst.find((s) => s.environment_url)?.environment_url;
    if (!url) return { kind: "failed", reason: `status ${latest.id} is success but carries no environment_url` };
    return { kind: "ready", url: url.replace(/\/$/, "") };
  }
  if (latest.state === "failure" || latest.state === "error") {
    return { kind: "failed", reason: `ended ${latest.state}: ${latest.log_url || latest.target_url || "no log link"}` };
  }
  return { kind: "waiting", detail: latest.state };
}
