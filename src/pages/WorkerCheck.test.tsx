import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ status: undefined as unknown, check: vi.fn(async () => "w1") }));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    if (name !== "aiWork:status") throw new Error(`Unexpected query ${name}`);
    if (state.status instanceof Error) throw state.status;
    return state.status;
  },
  useMutation: () => state.check,
}));

import { WorkerCheck } from "./WorkerCheck";

const status = (lastCheck: unknown) => ({ workerSetUp: true, waiting: 0, workerSeenAt: null, lastCheck });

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
      [{ status: "failed", at: 0, error: "The model answered 401" }, "the check failed: The model answered 401"],
    ];
    for (const [lastCheck, text] of cases) {
      state.status = status(lastCheck);
      const { unmount } = render(<WorkerCheck />);
      const line = screen.getByText(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      expect(line.getAttribute("aria-live")).toBe("polite");
      unmount();
    }
  });

  it("says when a check failed", () => {
    state.status = status({ status: "failed", at: Date.parse("2026-12-20T12:00:00Z"), error: "timeout" });
    render(<WorkerCheck />);
    expect(screen.getByText(/the check failed: timeout/).textContent).toContain(
      new Date(Date.parse("2026-12-20T12:00:00Z")).toLocaleString(),
    );
  });

  it("says so, and offers no check, while no Worker is set up", () => {
    state.status = { workerSetUp: false, waiting: 0, workerSeenAt: null, lastCheck: null };
    render(<WorkerCheck />);
    expect(screen.getByText("No Worker is set up for this Family yet. docs/guides/worker.md says how.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check the Worker" })).toBeNull();
  });

  it("keeps the page when the status cannot load", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.status = new Error("Could not find public function for 'aiWork:status'");
    render(<WorkerCheck />);
    expect(screen.queryByRole("button", { name: "Check the Worker" })).toBeNull();
    logged.mockRestore();
    state.status = undefined;
  });
});
