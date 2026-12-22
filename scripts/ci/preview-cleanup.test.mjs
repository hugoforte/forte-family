import { describe, expect, it } from "vitest";
import {
  convexPreviewsToDelete,
  mergedBranches,
  newestPreviewByBranch,
  previewsBeforeMerge,
  previewsOfBranch,
  previewsToSweep,
  prsMergedByPush,
  SWEEP_GRACE_MS,
} from "./preview-cleanup.mjs";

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

  const T = "2026-12-20T23:25:34Z";

  it("returns the head branch of each merged pull request of this repository, with when it merged", () => {
    const prs = [pr("feat/a", T), pr("feat/b", T)];
    expect(mergedBranches(prs, REPO, new Set())).toEqual([
      { branch: "feat/a", mergedAt: Date.parse(T) },
      { branch: "feat/b", mergedAt: Date.parse(T) },
    ]);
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

  it("returns a branch once, with its latest merge", () => {
    const prs = [pr("feat/a", T), pr("feat/a", "2026-12-19T10:00:00Z")];
    expect(mergedBranches(prs, REPO, new Set())).toEqual([{ branch: "feat/a", mergedAt: Date.parse(T) }]);
  });
});

describe("prsMergedByPush", () => {
  const pr = (ref, sha) => ({ merged_at: "2026-12-20T23:25:34Z", merge_commit_sha: sha, head: { ref, repo: null } });

  it("adds the closed pull requests whose merge commit the push carried, as when a stack lands in one push", () => {
    const head = [pr("feat/top", "sha-top")];
    const closed = [pr("feat/top", "sha-top"), pr("feat/bottom", "sha-bottom"), pr("feat/earlier", "sha-earlier")];
    const prs = prsMergedByPush(head, closed, new Set(["sha-bottom", "sha-top"]));
    expect(prs.map((p) => p.head.ref)).toEqual(["feat/top", "feat/top", "feat/bottom"]);
  });

  it("skips closed pull requests with no merge commit", () => {
    expect(prsMergedByPush([], [pr("feat/x", null)], new Set(["sha"]))).toEqual([]);
  });
});

describe("previewsBeforeMerge", () => {
  it("keeps a preview of the same branch name built after the merge", () => {
    const merged = NOW - 1000;
    const previews = [dep("before", "feat/a", merged - 1), dep("at", "feat/a", merged), dep("after", "feat/a", merged + 1)];
    expect(previewsBeforeMerge(previews, "feat/a", merged).map((d) => d.uid)).toEqual(["before", "at"]);
  });
});

describe("convexPreviewsToDelete", () => {
  const convex = (name, previewIdentifier, createTime, deploymentType = "preview") => ({
    name,
    deploymentType,
    previewIdentifier,
    createTime,
  });
  const merged = NOW - 60 * 60 * 1000;
  const all = [
    convex("prod", null, old, "prod"),
    convex("dev", null, old, "dev"),
    convex("done", "feat/done", old),
    convex("repushed", "feat/repushed", old),
    convex("open", "feat/open", old),
    convex("old-orphan", "feat/orphan", old),
    convex("busy", "feat/busy", old),
    convex("at-grace", "feat/at-grace", old),
    convex("by-hand", "sandbox", old),
    convex("prefix", "feat/done-more", old),
  ];
  // Each branch's newest Vercel preview: a Convex preview is first made at a
  // branch's first push and reused, so its own createTime says nothing.
  const newestVercel = new Map([
    ["feat/done", merged - 1],
    ["feat/repushed", merged + 1],
    ["feat/open", old],
    ["feat/orphan", old],
    ["feat/busy", fresh],
    ["feat/at-grace", atGrace],
    ["feat/done-more", fresh],
    ["main", old],
  ]);
  const open = new Set(["feat/open"]);
  const names = (list) => list.map((d) => d.name);
  const run = (cutoffs, deployments = all, openPrBranches = open) =>
    names(convexPreviewsToDelete(deployments, { openPrBranches, newestVercel, cutoffs, now: NOW }));

  it("deletes a merged branch's Convex preview unless the branch was pushed again after the merge", () => {
    const cutoffs = new Map([
      ["feat/done", merged],
      ["feat/repushed", merged],
    ]);
    expect(run(cutoffs)).toEqual(["done"]);
  });

  it("deletes a branch cleaned by hand, never an open pull request's", () => {
    expect(run(new Map([["feat/open", Infinity], ["feat/busy", Infinity]]))).toEqual(["busy"]);
  });

  it("matches branch names exactly, so a longer name sharing the prefix is kept", () => {
    expect(run(new Map([["feat/done", merged]]))).not.toContain("prefix");
  });

  it("sweeps the previews of branches whose newest Vercel preview is past the grace, keeping those it does not know", () => {
    // busy and at-grace were pushed within the grace; by-hand has no Vercel preview.
    expect(run(null)).toEqual(["old-orphan"]);
  });

  it("never returns production, dev, main's or a deployment with no branch", () => {
    const odd = [...all, convex("nameless", null, old), convex("main-preview", "main", old)];
    const swept = run(null, odd, new Set());
    for (const kept of ["prod", "dev", "nameless", "main-preview"]) expect(swept).not.toContain(kept);
    expect(run(new Map([["main", Infinity]]), odd, new Set())).toEqual([]);
  });
});

describe("newestPreviewByBranch", () => {
  it("is each branch's newest preview, ignoring production and deployments with no branch", () => {
    expect(newestPreviewByBranch(deployments)).toEqual(
      new Map([
        ["feat/closed", old],
        ["feat/open", old],
        ["main", old],
      ]),
    );
  });
});
