import { describe, expect, it } from "vitest";
import { environmentName, newestDeployment, verdict } from "./deployment-status.mjs";

const vercel = { login: "vercel[bot]" };
const at = (minute) => `2026-12-20T10:${String(minute).padStart(2, "0")}:00Z`;
const URL = "https://forte-family-abc-team.vercel.app";

describe("environmentName", () => {
  it("is Vercel's name for the target, with the project when one is given", () => {
    expect(environmentName("preview", undefined)).toBe("Preview");
    expect(environmentName("production", "")).toBe("Production");
    expect(environmentName("preview", "forte-family")).toBe("Preview – forte-family");
  });
});

describe("newestDeployment", () => {
  const deployments = [
    { id: 1, environment: "Preview", created_at: at(1), creator: vercel },
    { id: 2, environment: "Preview", created_at: at(5), creator: vercel },
    { id: 3, environment: "Preview – other-app", created_at: at(9), creator: vercel },
    { id: 4, environment: "Preview", created_at: at(9), creator: { login: "someone" } },
    { id: 5, environment: "Production", created_at: at(9), creator: vercel },
  ];

  it("takes Vercel's newest deployment in exactly that environment", () => {
    expect(newestDeployment(deployments, "Preview")?.id).toBe(2);
    expect(newestDeployment(deployments, "Production")?.id).toBe(5);
  });

  it("finds nothing where Vercel deployed nothing", () => {
    expect(newestDeployment(deployments, "Preview – forte-family")).toBeUndefined();
    expect(newestDeployment([], "Preview")).toBeUndefined();
  });
});

describe("verdict", () => {
  it("is ready once the deployment succeeded", () => {
    expect(verdict([{ id: 1, state: "success", created_at: at(2), environment_url: `${URL}/` }])).toEqual({
      kind: "ready",
      url: URL,
    });
  });

  it("is still ready after GitHub marks the deployment inactive", () => {
    const statuses = [
      { id: 3, state: "inactive", created_at: at(9) },
      { id: 2, state: "success", created_at: at(4), environment_url: URL },
      { id: 1, state: "in_progress", created_at: at(1) },
    ];
    expect(verdict(statuses)).toEqual({ kind: "ready", url: URL });
    expect(verdict([...statuses].reverse())).toEqual({ kind: "ready", url: URL });
  });

  it("fails at once when the build failed", () => {
    const v = verdict([
      { id: 2, state: "failure", created_at: at(5), log_url: "https://vercel.com/logs" },
      { id: 1, state: "pending", created_at: at(1) },
    ]);
    expect(v).toEqual({ kind: "failed", reason: "ended failure: https://vercel.com/logs" });
    expect(verdict([{ id: 1, state: "error", created_at: at(1) }]).kind).toBe("failed");
  });

  it("fails rather than waits on a success without a URL", () => {
    expect(verdict([{ id: 7, state: "success", created_at: at(1) }])).toMatchObject({ kind: "failed" });
  });

  it("waits while the build runs, and before any status", () => {
    expect(verdict([{ id: 1, state: "in_progress", created_at: at(1) }])).toEqual({ kind: "waiting", detail: "in_progress" });
    expect(verdict([])).toEqual({ kind: "waiting", detail: "no status yet" });
    expect(verdict([{ id: 1, state: "inactive", created_at: at(1) }])).toMatchObject({ kind: "waiting" });
  });
});
