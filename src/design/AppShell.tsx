import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { forgetDeviceOnSignOut } from "../lib/push";
import { BackupWarning } from "./BackupWarning";
import { DeviceSync } from "./DeviceSync";
import { SignInSetupWarning } from "./SignInSetupWarning";
import { WorkerWarning } from "./WorkerWarning";

// Phone first: the Family's name on top, the content, and a tab bar at the
// bottom within thumb reach. Every tab is at least 44px tall.
export function AppShell({ viewer, children }: { viewer: Doc<"members">; children: ReactNode }) {
  const family = useQuery(api.family.get, {});
  const { signOut } = useAuth();
  const forgetDevice = useMutation(api.push.unsubscribe);
  const tabs = [
    { to: "/", label: "Home" },
    { to: "/chores", label: "Chores" },
    { to: "/training", label: "Training" },
    { to: "/family", label: "Family" },
    { to: "/proposals", label: "Proposals" },
    ...(viewer.role === "parent" ? [{ to: "/activity", label: "Activity" }] : []),
  ];

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col">
      <header className="flex items-center justify-between gap-3 px-4 py-3">
        <span className="min-w-0 truncate text-lg font-semibold text-brand-800">{family?.name ?? "ForteFamily"}</span>
        <button
          type="button"
          onClick={() => {
            // Sign out even when the device cannot be forgotten, say offline:
            // forgetDeviceOnSignOut then gives up after a few seconds.
            void forgetDeviceOnSignOut(forgetDevice)
              .catch((err: unknown) => console.error("Could not turn this device's notifications off before signing out", err))
              .finally(() => signOut());
          }}
          className="min-h-11 shrink-0 px-2 text-sm text-stone-600"
        >
          Sign out
        </button>
      </header>
      {viewer.role === "parent" && (
        <>
          <BackupWarning />
          <WorkerWarning />
          <SignInSetupWarning />
        </>
      )}
      <DeviceSync memberId={viewer._id} />
      <main className="flex-1 px-4 pb-24">{children}</main>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="mx-auto flex max-w-xl">
          {tabs.map((tab) => (
            <li key={tab.to} className="flex-1">
              <NavLink
                to={tab.to}
                end={tab.to === "/"}
                className={({ isActive }) =>
                  `flex min-h-14 items-center justify-center text-sm font-medium ${
                    isActive ? "text-brand-700" : "text-stone-500"
                  }`
                }
              >
                {tab.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
