import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

// A running Worker asks for AI Work once a minute (POLL_SECONDS); one unseen for
// this long is off.
export const SEEN_WITHIN_MINUTES = 5;

type Status = FunctionReturnType<typeof api.aiWork.status>;

// Whether Parents should be told that AI Work waits for a Worker that is off:
// how many pieces wait, and when the Worker was last seen (null: never). Null
// when there is nothing to tell, nothing known yet (`undefined` while
// loading), or no Worker set up (a setup step, shown on the Family page).
export function workerWarning(status: Status | undefined, now: number): { waiting: number; since: number | null } | null {
  if (!status || !status.workerSetUp || status.waiting === 0) return null;
  if (status.workerSeenAt !== null && now - status.workerSeenAt <= SEEN_WITHIN_MINUTES * 60 * 1000) return null;
  return { waiting: status.waiting, since: status.workerSeenAt };
}
