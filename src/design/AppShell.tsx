import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useQuery } from "convex/react";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { backupWarning } from "../lib/backup";

// Shown to Parents on every page while the nightly Backups have stopped.
function BackupWarning() {
  const warning = backupWarning(useQuery(api.backups.status, {}), Date.now());
  if (!warning) return null;
  return (
    <p role="alert" className="mx-4 mb-2 rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-900">
      {warning.since === null
        ? "No Backup of the Family's data has been taken yet."
        : `The newest Backup is from ${new Date(warning.since).toLocaleString()}: the nightly Backups have stopped.`}{" "}
      Check the backups repository's issues and runs.
    </p>
  );
}

// Phone first: the Family's name on top, the content, and a tab bar at the
// bottom within thumb reach. Every tab is at least 44px tall.
export function AppShell({ viewer, children }: { viewer: Doc<"members">; children: ReactNode }) {
  const family = useQuery(api.family.get, {});
  const { signOut } = useAuth();
  const tabs = [
    { to: "/", label: "Home" },
    { to: "/family", label: "Family" },
    ...(viewer.role === "parent" ? [{ to: "/activity", label: "Activity" }] : []),
  ];

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col">
      <header className="flex items-center justify-between gap-3 px-4 py-3">
        <span className="min-w-0 truncate text-lg font-semibold text-brand-800">{family?.name ?? "ForteFamily"}</span>
        <button type="button" onClick={() => signOut()} className="min-h-11 shrink-0 px-2 text-sm text-stone-600">
          Sign out
        </button>
      </header>
      {viewer.role === "parent" && <BackupWarning />}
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
                end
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
