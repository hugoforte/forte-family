import { describe, expect, it } from "vitest";
import { backupWarning } from "./backup";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const HOUR = 60 * 60 * 1000;
// The 36 hours GLOSSARY.md and the guide promise, written out here so that a
// change in the code fails this test.
const STALE_AFTER_HOURS = 36;

describe("backupWarning", () => {
  it("says nothing where Backups are not tracked, or while the newest is recent", () => {
    expect(backupWarning(undefined, NOW)).toBeNull();
    expect(backupWarning(null, NOW)).toBeNull();
    expect(backupWarning({ lastBackupAt: NOW - 2 * HOUR }, NOW)).toBeNull();
    expect(backupWarning({ lastBackupAt: NOW - STALE_AFTER_HOURS * HOUR + 1 }, NOW)).toBeNull();
  });

  it("warns when no Backup has been recorded", () => {
    expect(backupWarning({ lastBackupAt: null }, NOW)).toEqual({ since: null });
  });

  it("warns once the newest Backup is more than 36 hours old", () => {
    const at = NOW - STALE_AFTER_HOURS * HOUR - 1;
    expect(backupWarning({ lastBackupAt: at }, NOW)).toEqual({ since: at });
  });
});
