import { useRef, type ReactNode } from "react";
import { Link, matchPath, useLocation } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { forgetDeviceOnSignOut } from "../lib/push";
import { BackupWarning } from "./BackupWarning";
import { DeviceSync } from "./DeviceSync";
import { MainNav } from "./MainNav";
import { SignInSetupWarning } from "./SignInSetupWarning";
import { WorkerWarning } from "./WorkerWarning";

// The page a page without a tab was reached from.
const BACK = [
  { from: "/family", to: "/more", label: "More" },
  { from: "/activity", to: "/more", label: "More" },
  { from: "/notifications", to: "/more", label: "More" },
  { from: "/access", to: "/family", label: "Family" },
  { from: "/training/import", to: "/training", label: "Training" },
];

// Phone first: one column, with the navigation as a tab bar at the bottom.
// From 1024px the navigation is a rail beside the column (MainNav). It comes
// first in the page, so a keyboard and a screen reader meet it before the
// content, after a link that skips it.
export function AppShell({ viewer, children }: { viewer: Doc<"members">; children: ReactNode }) {
  const family = useQuery(api.family.get, {});
  const { signOut } = useAuth();
  const forgetDevice = useMutation(api.push.unsubscribe);
  const { pathname } = useLocation();
  const back = BACK.find((page) => matchPath(page.from, pathname));
  const main = useRef<HTMLElement>(null);

  return (
    <div className="mx-auto max-w-xl min-[700px]:max-w-3xl lg:flex lg:max-w-5xl lg:gap-4">
      <a
        href="#content"
        onClick={(e) => {
          // Moves the focus itself: following the link would add #content to
          // the address, and a step to the browser's history.
          e.preventDefault();
          main.current?.focus();
        }}
        className="fixed left-2 top-2 z-20 inline-flex min-h-11 -translate-y-20 items-center rounded-lg bg-stone-900 px-4 font-medium text-white focus:translate-y-0"
      >
        Skip to content
      </a>
      <MainNav viewer={viewer} />
      <div className="flex min-h-dvh min-w-0 flex-col lg:flex-1">
        <header className="flex items-center justify-between gap-3 px-4 py-3">
          {back ? (
            <Link to={back.to} className="inline-flex min-h-11 items-center gap-1.5 pr-2 font-medium text-brand-800">
              <span aria-hidden="true" className="text-2xl leading-none">
                ‹
              </span>
              <span>
                <span className="sr-only">Back to</span> {back.label}
              </span>
            </Link>
          ) : (
            <span className="min-w-0 truncate text-lg font-semibold text-brand-800">{family?.name ?? "ForteFamily"}</span>
          )}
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
        {/* The bottom padding keeps the last line clear of the tab bar. */}
        <main
          ref={main}
          id="content"
          tabIndex={-1}
          className="flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] focus:outline-none lg:pb-12"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
