import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: undefined as { publicKey: string | null } | undefined,
  subscribe: vi.fn(),
  sync: vi.fn(async (_key: string, _report: unknown) => {}),
}));

vi.mock("convex/react", () => ({
  useQuery: () => state.config,
  useMutation: () => state.subscribe,
}));
vi.mock("../lib/push", () => ({ syncDevice: (key: string, report: unknown) => state.sync(key, report) }));

import { DeviceSync } from "./DeviceSync";

afterEach(() => {
  cleanup();
  state.sync.mockClear();
  vi.restoreAllMocks();
});

describe("DeviceSync", () => {
  it("tells the server this device's subscription once push is set up", async () => {
    state.config = { publicKey: "KEY" };
    render(<DeviceSync />);
    await waitFor(() => expect(state.sync).toHaveBeenCalledWith("KEY", state.subscribe));
  });

  it("does nothing while push is not set up or still loading", () => {
    for (const config of [undefined, { publicKey: null }]) {
      state.config = config;
      render(<DeviceSync />);
      cleanup();
    }
    expect(state.sync).not.toHaveBeenCalled();
  });

  it("logs a failure rather than breaking the page", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.config = { publicKey: "KEY" };
    state.sync.mockRejectedValueOnce(new Error("push service down"));
    render(<DeviceSync />);
    await waitFor(() => expect(logged).toHaveBeenCalledWith("Could not update this device's notifications", expect.any(Error)));
  });
});
