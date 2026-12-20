import { describe, expect, test, vi } from "vitest";
import { backupFileNames } from "./lib.mjs";
import { publishBackup } from "./steps.mjs";

const REPO = "example/forte-family-backups";
const TAG = "backup-2026-12-20-022300";
const { fileName, manifestName } = backupFileNames(TAG);

/** A release as the listing step returns it, one JSON object per line. @param {string} tag */
const listed = (tag) => JSON.stringify({ tag, assets: Object.values(backupFileNames(tag)) });

/**
 * A fake `gh` that records each call and answers from `answers`, keyed by
 * the subcommand ("release create", "release view", "api", "release delete").
 * @param {Record<string, string | Error>} answers
 */
function fakeRunner(answers) {
  /** @type {string[]} */
  const calls = [];
  const runner = vi.fn((/** @type {string} */ _cmd, /** @type {string[]} */ args) => {
    const key = args[0] === "api" ? "api" : `${args[0]} ${args[1]}`;
    calls.push(key === "release delete" ? `release delete ${args[2]}` : key);
    const answer = answers[key] ?? "";
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { runner, calls };
}

const base = {
  repo: REPO,
  tag: TAG,
  title: "Backup",
  notes: "notes",
  encryptedPath: "/tmp/x.zip.age",
  encryptedSize: 100,
  manifestPath: "/tmp/x.manifest.json",
  manifestSize: 10,
  keep: 2,
};
const wholeAssets = JSON.stringify([
  { name: fileName, size: 100 },
  { name: manifestName, size: 10 },
]);

describe("publishBackup", () => {
  test("uploads, checks the upload, then prunes beyond keep", () => {
    const { runner, calls } = fakeRunner({
      "release view": wholeAssets,
      api: [listed(TAG), listed("backup-2026-12-19-022300"), listed("backup-2026-12-18-022300")].join("\n"),
    });
    publishBackup({ ...base, runner });
    expect(calls).toEqual(["release create", "release view", "api", "release delete backup-2026-12-18-022300"]);
  });

  test("runs afterUpload once the upload is whole, before pruning", () => {
    const { runner, calls } = fakeRunner({
      "release view": wholeAssets,
      api: [listed(TAG), listed("backup-2026-12-19-022300"), listed("backup-2026-12-18-022300")].join("\n"),
    });
    publishBackup({ ...base, runner, afterUpload: () => calls.push("after upload") });
    expect(calls).toEqual(["release create", "release view", "after upload", "api", "release delete backup-2026-12-18-022300"]);
  });

  test("keeps the whole release and prunes nothing when afterUpload fails", () => {
    const { runner, calls } = fakeRunner({ "release view": wholeAssets });
    expect(() =>
      publishBackup({
        ...base,
        runner,
        afterUpload: () => {
          throw new Error("record failed");
        },
      }),
    ).toThrow(`Release ${TAG} is uploaded and whole, but the step after the upload failed, so nothing was pruned: record failed`);
    expect(calls).toEqual(["release create", "release view"]);
  });

  test("runs no afterUpload when the upload is not whole", () => {
    const { runner } = fakeRunner({ "release view": JSON.stringify([{ name: fileName, size: 50 }]) });
    const afterUpload = vi.fn();
    expect(() => publishBackup({ ...base, runner, afterUpload })).toThrow("full size");
    expect(afterUpload).not.toHaveBeenCalled();
  });

  test("deletes a release that did not upload whole, prunes nothing, and fails", () => {
    const { runner, calls } = fakeRunner({ "release view": JSON.stringify([{ name: fileName, size: 50 }]) });
    expect(() => publishBackup({ ...base, runner })).toThrow("full size");
    expect(calls).toEqual(["release create", "release view", `release delete ${TAG}`]);
  });

  test("deletes the release when the upload itself fails", () => {
    const { runner, calls } = fakeRunner({ "release create": new Error("network") });
    expect(() => publishBackup({ ...base, runner })).toThrow("network");
    expect(calls).toEqual(["release create", `release delete ${TAG}`]);
  });

  test("prunes nothing when the listing does not show the new backup as the newest complete one", () => {
    const { runner, calls } = fakeRunner({
      "release view": wholeAssets,
      api: [listed("backup-2026-12-19-022300"), listed("backup-2026-12-18-022300"), listed("backup-2026-12-17-022300")].join("\n"),
    });
    expect(() => publishBackup({ ...base, runner })).toThrow("not pruning");
    expect(calls).toEqual(["release create", "release view", "api"]);
  });
});
