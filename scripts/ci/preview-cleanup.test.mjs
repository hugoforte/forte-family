import { describe, expect, it } from "vitest";
import { mergedBranches, previewsOfBranch, previewsToSweep, SWEEP_GRACE_MS } from "./preview-cleanup.mjs";

const NOW = Date.parse("2026-12-21T03:00:00Z");
const old = NOW - SWEEP_GRACE_MS - 1;
const atGrace = NOW - SWEEP_GRACE_MS;
const fresh = NOW - 60_000;
const dep = (uid, branch, createdAt, target = null) => ({ uid, target, createdAt, meta: { githubCommitRef: branch } });

const deployments = [
  dep("prod", "main", old, "production"),
  dep("closed-1", "feat/closed", old),
  dep("closed-2", "feat/closed", old - 1000),
  dep("open-old", "feat/open", old),
  dep("main-preview", "main", old),
  { uid: "no-branch", target: null, createdAt: old, meta: {} },
];

describe("previewsOfBranch", () => {
  it("returns the branch's previews and never a production deployment", () => {
    expect(previewsOfBranch(deployments, "feat/closed").map((d) => d.uid)).toEqual(["closed-1", "closed-2"]);
    expect(previewsOfBranch(deployments, "main").map((d) => d.uid)).toEqual(["main-preview"]);
    expect(previewsOfBranch(deployments, "feat/none")).toEqual([]);
  });
});

describe("previewsToSweep", () => {
  it("deletes every preview of a branch with no open pull request once its newest is past the grace period", () => {
    expect(previewsToSweep(deployments, new Set(["feat/open"]), NOW).map((d) => d.uid)).toEqual([
      "closed-1",
      "closed-2",
    ]);
  });

  it("keeps all of a branch's previews while its newest is within the grace period", () => {
    const branch = [dep("new", "feat/pushed", fresh), dep("older", "feat/pushed", old)];
    expect(previewsToSweep(branch, new Set(), NOW)).toEqual([]);
  });

  it("keeps a branch whose newest preview is exactly at the grace period", () => {
    expect(previewsToSweep([dep("edge", "feat/edge", atGrace)], new Set(), NOW)).toEqual([]);
  });

  it("never deletes production, main, a deployment with no branch, or a branch with an open pull request", () => {
    const swept = previewsToSweep(deployments, new Set(["feat/open"]), NOW).map((d) => d.uid);
    expect(swept).not.toContain("prod");
    expect(swept).not.toContain("main-preview");
    expect(swept).not.toContain("no-branch");
    expect(swept).not.toContain("open-old");
  });
});

describe("mergedBranches", () => {
  const REPO = "owner/repo";
  const pr = (ref, mergedAt, repo = REPO) => ({ merged_at: mergedAt, head: { ref, repo: { full_name: repo } } });

  it("returns the head branch of each merged pull request of this repository", () => {
    const prs = [pr("feat/a", "2026-12-20T23:25:34Z"), pr("feat/b", "2026-12-20T23:25:34Z")];
    expect(mergedBranches(prs, REPO, new Set())).toEqual(["feat/a", "feat/b"]);
  });

  it("skips unmerged pull requests, forks, deleted fork repos, main, and branches with an open pull request", () => {
    const prs = [
      pr("feat/open-closed", null),
      pr("feat/fork", "2026-12-20T23:25:34Z", "someone/repo"),
      { merged_at: "2026-12-20T23:25:34Z", head: { ref: "feat/gone", repo: null } },
      pr("main", "2026-12-20T23:25:34Z"),
      pr("feat/reopened", "2026-12-20T23:25:34Z"),
    ];
    expect(mergedBranches(prs, REPO, new Set(["feat/reopened"]))).toEqual([]);
  });

  it("returns a branch once", () => {
    const prs = [pr("feat/a", "2026-12-20T23:25:34Z"), pr("feat/a", "2026-12-19T10:00:00Z")];
    expect(mergedBranches(prs, REPO, new Set())).toEqual(["feat/a"]);
  });
});
