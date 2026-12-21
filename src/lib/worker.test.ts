import { describe, expect, it } from "vitest";
import { workerWarning, SEEN_WITHIN_MINUTES } from "./worker";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const MINUTE = 60 * 1000;

describe("workerWarning", () => {
  it("warns while AI Work waits and the Worker has not been seen lately, or ever", () => {
    expect(workerWarning({ waiting: 2, workerSeenAt: null, lastCheck: null }, NOW)).toEqual({ waiting: 2, since: null });
    const stale = NOW - (SEEN_WITHIN_MINUTES + 1) * MINUTE;
    expect(workerWarning({ waiting: 1, workerSeenAt: stale, lastCheck: null }, NOW)).toEqual({ waiting: 1, since: stale });
  });

  it("says nothing while nothing waits, while the Worker is about, or while loading", () => {
    expect(workerWarning({ waiting: 0, workerSeenAt: null, lastCheck: null }, NOW)).toBeNull();
    expect(workerWarning({ waiting: 3, workerSeenAt: NOW - MINUTE, lastCheck: null }, NOW)).toBeNull();
    expect(workerWarning(undefined, NOW)).toBeNull();
  });
});
