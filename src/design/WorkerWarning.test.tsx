import { cleanup, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ status: undefined as unknown }));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    if (name !== "aiWork:status") throw new Error(`Unexpected query ${name}`);
    if (state.status instanceof Error) throw state.status;
    return state.status;
  },
}));

import { MAX_AI_WORK_COUNTED } from "../../convex/lib/aiWorkRules";
import { WorkerWarning } from "./WorkerWarning";

const NOW = Date.parse("2026-12-20T12:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  state.status = undefined;
});

describe("WorkerWarning", () => {
  it("says AI Work waits for a Worker that has never been seen", () => {
    state.status = { workerSetUp: true, waiting: 2, workerSeenAt: null, lastCheck: null };
    render(<WorkerWarning />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "2 pieces of AI Work are waiting, and no Worker has ever asked for any. Tell whoever looks after the Family's Worker.",
    );
  });

  it("says when the Worker was last seen", () => {
    state.status = { workerSetUp: true, waiting: 1, workerSeenAt: NOW - 60 * 60 * 1000, lastCheck: null };
    render(<WorkerWarning />);
    expect(screen.getByRole("alert")).toHaveTextContent("1 piece of AI Work is waiting: the Worker was last seen");
  });

  it("says when it stopped counting", () => {
    state.status = { workerSetUp: true, waiting: MAX_AI_WORK_COUNTED, workerSeenAt: null, lastCheck: null };
    render(<WorkerWarning />);
    expect(screen.getByRole("alert")).toHaveTextContent(`${MAX_AI_WORK_COUNTED} or more pieces of AI Work are waiting`);
  });

  it("shows nothing when nothing waits, and keeps the page when the status cannot load", () => {
    state.status = { workerSetUp: true, waiting: 0, workerSeenAt: null, lastCheck: null };
    const { unmount } = render(<WorkerWarning />);
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.status = new Error("Could not find public function for 'aiWork:status'");
    render(<WorkerWarning />);
    expect(screen.queryByRole("alert")).toBeNull();
    logged.mockRestore();
  });
});
