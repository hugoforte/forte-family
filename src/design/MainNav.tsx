import { Link, matchPath, useLocation } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { Icon, type IconName } from "./Icon";
import { ShowNothingOnError } from "./notices";

// A tab also stands for the pages under its own, and for those in `also`.
type Tab = { to: string; label: string; icon: IconName; also?: string[] };

const TABS: Tab[] = [
  { to: "/", label: "Home", icon: "home" },
  { to: "/chores", label: "Chores", icon: "chores" },
  { to: "/training", label: "Training", icon: "training" },
  { to: "/proposals", label: "Proposals", icon: "proposals" },
  { to: "/more", label: "More", icon: "more", also: ["/family", "/access", "/activity", "/notifications"] },
];

const holds = (tab: Tab, path: string) =>
  [tab.to, ...(tab.also ?? [])].some((page) => matchPath({ path: page, end: page === "/" }, path) !== null);

// One nav for every width. Below 1024px it is the tab bar at the bottom,
// within thumb reach; from there up it is the side rail beside the page, and
// stays in view as the page scrolls. Every link is at least 44px tall.
export function MainNav({ viewer }: { viewer: Doc<"members"> }) {
  const { pathname } = useLocation();
  const current = TABS.find((tab) => holds(tab, pathname));
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)] print:hidden lg:sticky lg:inset-x-auto lg:bottom-auto lg:top-0 lg:max-h-dvh lg:w-56 lg:shrink-0 lg:self-start lg:overflow-y-auto lg:border-0 lg:bg-transparent lg:p-4"
    >
      <ul className="mx-auto flex max-w-xl min-[700px]:max-w-3xl lg:max-w-none lg:flex-col lg:gap-1">
        {TABS.map((tab) => (
          <li key={tab.to} className="min-w-0 flex-1 lg:flex-none">
            <Link
              to={tab.to}
              aria-current={tab === current ? "page" : undefined}
              className={`group relative flex min-h-[3.75rem] flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium lg:min-h-12 lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:text-base ${
                tab === current ? "text-brand-700 lg:bg-white lg:shadow-sm" : "text-stone-600 lg:hover:bg-stone-200/60"
              }`}
            >
              <span className="rounded-full px-3 py-0.5 group-aria-[current=page]:bg-brand-50 lg:p-0 lg:group-aria-[current=page]:bg-transparent">
                <Icon name={tab.icon} />
              </span>
              {/* Large text breaks a long name over two lines, clear of the next tab's. */}
              <span className="max-w-full break-words text-center">{tab.label}</span>
              {tab.to === "/proposals" && viewer.role === "parent" && (
                <ShowNothingOnError what="count of waiting Proposals">
                  <WaitingCount />
                </ShowNothingOnError>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// How many Proposals wait for a Parent. Only Parents may ask.
function WaitingCount() {
  const pending = useQuery(api.proposals.pending, {});
  if (!pending || pending.entries.length === 0) return null;
  const count = `${pending.entries.length}${pending.more ? "+" : ""}`;
  return (
    <>
      <span
        aria-hidden="true"
        className="absolute left-[calc(50%+0.375rem)] top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-700 px-1.5 text-xs font-semibold text-white lg:static lg:ml-auto"
      >
        {count}
      </span>
      <span className="sr-only">, {count} waiting</span>
    </>
  );
}
