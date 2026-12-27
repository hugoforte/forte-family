import { describe, expect, it, vi } from "vitest";

describe("the kinds of change", () => {
  // lib/notify imports members, which imports lib/proposals, which imports
  // lib/chores, which imports lib/notify: loading from there once left the
  // kinds empty, and every change failed with "No kind of change".
  it("are all found whichever module loads first", async () => {
    for (const first of ["./notify", "../members", "./chores", "./rewards", "../mcp", "../health", "./observations", "./visits", "./medications", "./healthAccess", "./tasks", "./taskAccess", "../tasks", "./shopping", "../shopping"]) {
      vi.resetModules();
      await import(first);
      const { proposalKinds } = await import("./proposals");
      expect(Object.keys(proposalKinds())).toEqual(expect.arrayContaining(["chore.add", "chore.markDone", "reward.add", "reward.buy", "observation.delete", "visit.add", "medication.stop", "task.add", "task.delete", "item.add"]));
    }
  });
});
