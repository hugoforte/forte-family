import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ status: undefined as unknown, check: vi.fn(async () => "w1") }));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    if (name !== "aiWork:status") throw new Error(`Unexpected query ${name}`);
    return state.status;
  },
  useMutation: () => state.check,
}));

import { WorkerCheck } from "./WorkerCheck";

const status = (lastCheck: unknown) => ({ waiting: 0, workerSeenAt: null, lastCheck });

afterEach(() => {
  cleanup();
  state.check.mockClear();
});

describe("WorkerCheck", () => {
  it("asks the Worker for a check", () => {
    state.status = status(null);
    render(<WorkerCheck />);
    expect(screen.getByText("The Worker has not been checked yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check the Worker" }));
    expect(state.check).toHaveBeenCalledWith({});
  });

  it("says how the newest check stands", () => {
    const cases: [unknown, string][] = [
      [{ status: "waiting", at: 0 }, "Waiting for the Worker to take the check."],
      [{ status: "running", at: 0 }, "The Worker is running the check."],
      [{ status: "done", at: 0, result: { model: "small-model", reply: "OK", ms: 812 } }, "small-model answered “OK” in 812 ms"],
      [{ status: "failed", at: 0, error: "The model answered 401" }, "The check failed: The model answered 401"],
    ];
    for (const [lastCheck, text] of cases) {
      state.status = status(lastCheck);
      const { unmount } = render(<WorkerCheck />);
      expect(screen.getByText(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeTruthy();
      unmount();
    }
  });
});
