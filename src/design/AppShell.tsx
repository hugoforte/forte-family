import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link, matchPath, useLocation, useNavigationType } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { themeFor } from "../../convex/lib/themes";
import { showThemeFromNowOn } from "../lib/look";
import { forgetDeviceOnSignOut } from "../lib/push";
import { areaOf } from "./area";
import { BackupWarning } from "./BackupWarning";
import { DeviceSync } from "./DeviceSync";
import { Icon } from "./Icon";
import { MainNav } from "./MainNav";
import { SignInSetupWarning } from "./SignInSetupWarning";
import { ThemeSync } from "./ThemeSync";
import { WorkerWarning } from "./WorkerWarning";

// The page a page without a tab was reached from.
const BACK = [
  { from: "/family", to: "/more", label: "More" },
  { from: "/activity", to: "/more", label: "More" },
  { from: "/notifications", to: "/more", label: "More" },
  { from: "/theme", to: "/more", label: "More" },
  { from: "/access", to: "/family", label: "Family" },
  { from: "/training/import", to: "/training", label: "Training" },
];

// Phone first: one column, with the navigation as a tab bar at the bottom.
// From 1024px the navigation is a rail beside the page (MainNav). It comes
// first in the page, so a keyboard and a screen reader meet it before the
// content, after a link that skips it.
export function AppShell({ viewer, children }: { viewer: Doc<"members">; children: ReactNode }) {
  const family = useQuery(api.family.get, {});
  const { signOut } = useAuth();
  const forgetDevice = useMutation(api.push.unsubscribe);
  const { pathname } = useLocation();
  const back = BACK.find((page) => matchPath(page.from, pathname));
  const main = useRef<HTMLElement>(null);

  // A page opens at its top, not as far down as the one before it was. A step
  // back or forward, or a reload, is the browser's to place.
  const arrived = useNavigationType();
  useLayoutEffect(() => {
    if (arrived !== "POP") window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="shell" data-area={areaOf(pathname)}>
      <a
        href="#content"
        onClick={(e) => {
          // Moves the focus itself: following the link would add #content to
          // the address, and a step to the browser's history.
          e.preventDefault();
          main.current?.focus();
        }}
        className="skip-link"
      >
        Skip to content
      </a>
      <MainNav viewer={viewer} />
      <div className="shell-page">
        <header className="topbar">
          {back ? (
            <Link to={back.to} className="back">
              <span aria-hidden="true">‹</span>
              <span>
                <span className="sr-only">Back to</span> {back.label}
              </span>
            </Link>
          ) : (
            <span className="brand">
              <span className="family-mark">
                <Icon name="home" />
              </span>
              <span className="family">{family?.name ?? "ForteFamily"}</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              // Sign out even when the device cannot be forgotten, say offline:
              // forgetDeviceOnSignOut then gives up after a few seconds.
              void forgetDeviceOnSignOut(forgetDevice)
                .catch((err: unknown) => console.error("Could not turn this device's notifications off before signing out", err))
                .finally(() => {
                  // The next to use this device finds the Family's theme, not this Member's.
                  showThemeFromNowOn(themeFor(undefined, family?.theme));
                  void signOut();
                });
            }}
            className="btn btn-quiet btn-neutral shrink-0"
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
        <ThemeSync own={viewer.theme} family={family} />
        <main ref={main} id="content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
