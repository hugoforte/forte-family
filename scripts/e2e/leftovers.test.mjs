import { describe, expect, it } from "vitest";
import { leftovers } from "./leftovers.mjs";
import { TEST_ACCOUNTS } from "../../convex/seedData";

const now = Date.parse("2026-01-15T12:00:00.000Z");
const hoursAgo = (hours) => new Date(now - hours * 60 * 60 * 1000).toISOString();
const own = "e2e-form-0b9a1c52-6c1e-4a53-9f0e-2f6d3b7c8a10@example.org";

describe("leftovers", () => {
  it("are the accounts of tests that were stopped", () => {
    // As e2e/auth.ts makes them.
    const made = Array.from({ length: 50 }, () => `e2e-form-${crypto.randomUUID()}@example.org`);
    expect(leftovers([own, ...made].map((email) => ({ email, created_at: hoursAgo(2) })), now)).toHaveLength(51);
  });

  it("are not the accounts of a run that may still go on", () => {
    expect(leftovers([{ email: own, created_at: hoursAgo(0.5) }], now)).toEqual([]);
  });

  it("are never anyone else's", () => {
    const others = [...Object.values(TEST_ACCOUNTS).map(({ email }) => email), "sam.marlowe@example.org", "e2e-form-sam@example.org", own.replace("example.org", "example.com"), `x${own}`, "e2e-form-00000000-0000-0000-0000-000000000000@example.org"];
    expect(leftovers(others.map((email) => ({ email, created_at: hoursAgo(1000) })), now)).toEqual([]);
  });
});
