import { describe, expect, it } from "vitest";
import { previewsOfBranch, previewsToSweep, SWEEP_GRACE_MS } from "./preview-cleanup.mjs";

const NOW = Date.parse("2026-12-21T03:00:00Z");
const old = NOW - SWEEP_GRACE_MS - 1;
const fresh = NOW - 60_000;
const dep = (uid, branch, createdAt, target = null) => ({ uid, target, createdAt, meta: { githubCommitRef: branch } });

const deployments = [
  dep("prod", "main", old, "production"),
  dep("closed-old", "feat/closed", old),
  dep("closed-fresh", "feat/closed", fresh),
  dep("open-old", "feat/open", old),
  dep("main-preview", "main", old),
  { uid: "no-branch", target: null, createdAt: old, meta: {} },
];

describe("previewsOfBranch", () => {
  it("returns the branch's previews and never a production deployment", () => {
    expect(previewsOfBranch(deployments, "feat/closed").map((d) => d.uid)).toEqual(["closed-old", "closed-fresh"]);
    expect(previewsOfBranch(deployments, "main").map((d) => d.uid)).toEqual(["main-preview"]);
    expect(previewsOfBranch(deployments, "feat/none")).toEqual([]);
  });
});

describe("previewsToSweep", () => {
  it("deletes old previews of branches with no open pull request", () => {
    expect(previewsToSweep(deployments, new Set(["feat/open"]), NOW).map((d) => d.uid)).toEqual(["closed-old"]);
  });

  it("keeps a preview younger than the grace period, such as a branch whose PR is not open yet", () => {
    expect(previewsToSweep([dep("new", "feat/new", fresh)], new Set(), NOW)).toEqual([]);
  });

  it("never deletes production, main, or a deployment with no branch", () => {
    const swept = previewsToSweep(deployments, new Set(), NOW).map((d) => d.uid);
    expect(swept).not.toContain("prod");
    expect(swept).not.toContain("main-preview");
    expect(swept).not.toContain("no-branch");
  });
});
