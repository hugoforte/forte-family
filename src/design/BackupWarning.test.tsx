import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

// What backups:status answers, or an Error it throws.
const backups = vi.hoisted(() => ({ status: undefined as unknown }));

vi.mock("convex/react", async () => {
  const { queriesFrom } = await import("../test/queriesFrom");
  const useQuery = (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    if (name === "backups:status") {
      if (backups.status instanceof Error) throw backups.status;
      return backups.status;
    }
    if (name === "family:get") return { name: "The Testers" };
    if (name === "push:config") return { publicKey: null };
    if (name === "aiWork:status") {
      if (backups.status instanceof Error) throw backups.status;
      return { workerSetUp: false, waiting: 0, workerSeenAt: null, lastCheck: null };
    }
    throw new Error(`Unexpected query ${name}`);
  };
  return { useQuery, useQueries: queriesFrom(useQuery), useMutation: () => async () => false };
});
vi.mock("@workos-inc/authkit-react", () => ({
  useAuth: () => ({ signOut: () => {} }),
}));

import { AppShell } from "./AppShell";
import { BackupWarning } from "./BackupWarning";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-20T12:00:00Z");

function member(role: "parent" | "child"): Doc<"members"> {
  return {
    _id: "m" as Id<"members">,
    _creationTime: 0,
    role,
  } as Doc<"members">;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

// Vitest runs without globals here, so Testing Library cannot clean up itself.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  backups.status = undefined;
});

describe("BackupWarning", () => {
  it("shows nothing while loading, where Backups are not tracked, or while the newest is recent", () => {
    for (const status of [undefined, null, { lastBackupAt: NOW - 2 * HOUR }]) {
      backups.status = status;
      const { unmount } = render(<BackupWarning />);
      expect(screen.queryByRole("alert")).toBeNull();
      unmount();
    }
  });

  it("says when no Backup has been recorded", () => {
    backups.status = { lastBackupAt: null };
    render(<BackupWarning />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No Backup of the Family's data has been recorded yet.",
    );
  });

  it("says when the Backups have stopped", () => {
    backups.status = { lastBackupAt: NOW - 40 * HOUR };
    render(<BackupWarning />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "the nightly Backups have stopped",
    );
  });

  it("appears in a tab left open once the newest Backup passes 36 hours", () => {
    backups.status = { lastBackupAt: NOW - 35 * HOUR };
    render(<BackupWarning />);
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => vi.advanceTimersByTime(HOUR + 60_000));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "the nightly Backups have stopped",
    );
  });

  it("appears when a tab comes back into view after the clock moved on", () => {
    backups.status = { lastBackupAt: NOW - 35 * HOUR };
    render(<BackupWarning />);
    vi.setSystemTime(NOW + 2 * HOUR);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("shows nothing, and keeps the page, when the status cannot load", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    backups.status = new Error(
      "Could not find public function for 'backups:status'",
    );
    render(
      <>
        <BackupWarning />
        <p>The page</p>
      </>,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("The page")).toBeInTheDocument();
    logged.mockRestore();
  });
});

describe("AppShell", () => {
  it("warns Parents and never asks for a Child's", () => {
    backups.status = { lastBackupAt: null };
    const { unmount } = render(
      <MemoryRouter>
        <AppShell viewer={member("parent")}>content</AppShell>
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    unmount();

    // A Child's backups:status would throw "Only a Parent can do this".
    backups.status = new Error("Only a Parent can do this");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <MemoryRouter>
        <AppShell viewer={member("child")}>content</AppShell>
      </MemoryRouter>,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });
});
