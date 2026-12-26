import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deployArgs } from "./deploy.mjs";

const same = ["convex", "deploy", "--cmd", "npm run build", "--preview-run", "seed:preview"];

describe("the build on Vercel", () => {
  it("is what vercel.json runs", () => {
    const { buildCommand } = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
    expect(buildCommand).toBe("node scripts/ci/deploy.mjs");
  });

  it("makes a preview's backend anew, under the name of its branch", () => {
    expect(deployArgs({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feat/a-branch" })).toEqual([...same, "--preview-create", "feat/a-branch"]);
  });

  it("asks for no new backend in production, nor where Vercel does not say it is a preview", () => {
    expect(deployArgs({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" })).toEqual(same);
    expect(deployArgs({ VERCEL_GIT_COMMIT_REF: "main" })).toEqual(same);
  });

  it("refuses a preview without a branch", () => {
    expect(() => deployArgs({ VERCEL_ENV: "preview" })).toThrow("VERCEL_GIT_COMMIT_REF");
  });
});
