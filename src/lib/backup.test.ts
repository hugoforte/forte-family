import { describe, expect, it } from "vitest";
import { backupWarning, STALE_AFTER_HOURS } from "./backup";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const HOUR = 60 * 60 * 1000;

describe("backupWarning", () => {
  it("says nothing where Backups are not tracked, or while the newest is recent", () => {
    expect(backupWarning(undefined, NOW)).toBeNull();
    expect(backupWarning(null, NOW)).toBeNull();
    expect(backupWarning({ lastBackupAt: NOW - 2 * HOUR }, NOW)).toBeNull();
    expect(backupWarning({ lastBackupAt: NOW - STALE_AFTER_HOURS * HOUR + 1 }, NOW)).toBeNull();
  });

  it("warns when no Backup has been taken", () => {
    expect(backupWarning({ lastBackupAt: null }, NOW)).toEqual({ since: null });
  });

  it(`warns once the newest Backup is more than ${STALE_AFTER_HOURS} hours old`, () => {
    const at = NOW - STALE_AFTER_HOURS * HOUR - 1;
    expect(backupWarning({ lastBackupAt: at }, NOW)).toEqual({ since: at });
  });
});
