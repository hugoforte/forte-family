import { Link, matchPath, useLocation } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { useRail } from "../lib/wide";
import { MEETING_NOW_PATH } from "../pages/meetingRoom";
import { areaOf } from "./area";
import { AREA_WAYS, useAreas } from "./areas";
import { Icon, type IconName } from "./Icon";
import { ShowNothingOnError } from "./notices";

// A tab also stands for the pages under its own, for those in `also`, and for
// an Area without a tab.
type Tab = { to: string; label: string; icon: IconName; also?: string[] };

const TABS: Tab[] = [
  { to: "/", label: "Home", icon: "home" },
  { to: "/chores", label: "Chores", icon: "chores" },
  { to: "/training", label: "Training", icon: "training" },
  { to: "/proposals", label: "Proposals", icon: "proposals" },
  { to: "/more", label: "More", icon: "more", also: ["/family", "/access", "/activity", "/notifications", "/theme", "/agent"] },
];

const isUnder = (page: string, path: string) => matchPath({ path: page, end: page === "/" }, path) !== null;
const holds = (tab: Tab, path: string) => [tab.to, ...(tab.also ?? [])].some((page) => isUnder(page, path));

// One nav for every width. Below 1024px it is the tab bar at the bottom,
// within thumb reach; from there up it is the side rail beside the page, and
// stays in view as the page scrolls. Every link is at least 44px tall. The
// rail also lists the Areas that have no tab; on a phone they are under More.
export function MainNav({ viewer }: { viewer: Doc<"members"> }) {
  const { pathname } = useLocation();
  const rail = useRail();
  const more = !rail && AREA_WAYS.some(({ to }) => isUnder(to, pathname));
  const current = TABS.find((tab) => holds(tab, pathname) || (more && tab.to === "/more"));
  return (
    <nav aria-label="Main" className="tabbar">
      <ul>
        {TABS.map((tab) => (
          <li key={tab.to}>
            <Link to={tab.to} data-area={areaOf(tab.to)} aria-current={tab === current ? "page" : undefined}>
              <span className="tab-icon">
                <Icon name={tab.icon} />
              </span>
              <span className="tab-label">{tab.label}</span>
              {/* During a Family Meeting a Parent's phone may lie on the table, and the
                  number could be of something that a Child wrote for the Parents. */}
              {tab.to === "/proposals" && viewer.role === "parent" && !matchPath(MEETING_NOW_PATH, pathname) && (
                <ShowNothingOnError what="count of waiting Proposals">
                  <WaitingCount />
                </ShowNothingOnError>
              )}
            </Link>
          </li>
        ))}
      </ul>
      {rail && (
        <ShowNothingOnError what="list of Areas">
          <RailAreas path={pathname} />
        </ShowNothingOnError>
      )}
    </nav>
  );
}

function RailAreas({ path }: { path: string }) {
  const areas = useAreas();
  if (areas.length === 0) return null;
  return (
    <div className="rail-areas">
      <p id="rail-areas" className="rail-head">
        Areas
      </p>
      <ul aria-labelledby="rail-areas">
        {areas.map((area) => (
          <li key={area.to}>
            <Link to={area.to} data-area={areaOf(area.to)} aria-current={isUnder(area.to, path) ? "page" : undefined}>
              <span className="tab-icon">
                <Icon name={area.icon} />
              </span>
              <span className="tab-label">{area.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

// How many Proposals wait for a Parent. Only Parents may ask.
function WaitingCount() {
  const pending = useQuery(api.proposals.pending, {});
  if (!pending || pending.entries.length === 0) return null;
  const count = `${pending.entries.length}${pending.more ? "+" : ""}`;
  return (
    <>
      <span aria-hidden="true" className="dot">
        {count}
      </span>
      <span className="sr-only">, {count} waiting</span>
    </>
  );
}
