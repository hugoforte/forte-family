import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

// A nightly Backup that is a day and a half old has missed at least one night.
export const STALE_AFTER_HOURS = 36;

type Status = FunctionReturnType<typeof api.backups.status>;

// Whether Parents should be warned that Backups have stopped: `since` is the
// newest Backup's time, or null when none has been recorded. Null when there is
// nothing to warn about, or nothing known yet (`undefined` while loading).
export function backupWarning(status: Status | undefined, now: number): { since: number | null } | null {
  if (!status) return null;
  if (status.lastBackupAt === null) return { since: null };
  return now - status.lastBackupAt > STALE_AFTER_HOURS * 60 * 60 * 1000 ? { since: status.lastBackupAt } : null;
}
