import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";

const state = vi.hoisted(() => ({
  config: undefined as { publicKey: string | null } | undefined,
  renew: vi.fn(),
  sync: vi.fn(async (_memberId: string, _key: string, _renew: unknown) => {}),
}));

vi.mock("convex/react", () => ({
  useQuery: () => state.config,
  useMutation: () => state.renew,
}));
vi.mock("../lib/push", () => ({ syncDevice: (memberId: string, key: string, renew: unknown) => state.sync(memberId, key, renew) }));

import { DeviceSync } from "./DeviceSync";

const ME = "member-me" as Id<"members">;

afterEach(() => {
  cleanup();
  state.sync.mockClear();
  vi.restoreAllMocks();
});

describe("DeviceSync", () => {
  it("tells the server this device's subscription, for the signed-in Member, once push is set up", async () => {
    state.config = { publicKey: "KEY" };
    render(<DeviceSync memberId={ME} />);
    await waitFor(() => expect(state.sync).toHaveBeenCalledWith(ME, "KEY", state.renew));
  });

  it("does nothing while push is not set up or still loading", () => {
    for (const config of [undefined, { publicKey: null }]) {
      state.config = config;
      render(<DeviceSync memberId={ME} />);
      cleanup();
    }
    expect(state.sync).not.toHaveBeenCalled();
  });

  it("logs a failure rather than breaking the page", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.config = { publicKey: "KEY" };
    state.sync.mockRejectedValueOnce(new Error("push service down"));
    render(<DeviceSync memberId={ME} />);
    await waitFor(() => expect(logged).toHaveBeenCalledWith("Could not update this device's notifications", expect.any(Error)));
  });
});
