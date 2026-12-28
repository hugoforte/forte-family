import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, matchPath, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { themeFor } from "../../convex/lib/themes";
import { showThemeFromNowOn } from "../lib/look";
import { PLAN_LIST_PATH, PLAN_PATH } from "../lib/mealPlan";
import { forgetDeviceOnSignOut } from "../lib/push";
import { agentIn } from "../lib/agentLink";
import { leaveUnasked, loadAnew, rememberSignOut } from "../lib/signedOut";
import { weekSearch } from "../lib/week";
import { areaOf } from "./area";
import { BackupWarning } from "./BackupWarning";
import { DeviceSync } from "./DeviceSync";
import { Icon } from "./Icon";
import { Loading } from "./Loading";
import { MainNav } from "./MainNav";
import { KeepMenu, ShowNothingOnError } from "./notices";
import { SignInSetupWarning } from "./SignInSetupWarning";
import { ThemeSync } from "./ThemeSync";
import { WorkerWarning } from "./WorkerWarning";
import type { Place } from "../pages/doseChanges";
import { backToPlan, meetingOf, PARENTS_PATH, parentsPageOf } from "../pages/meetingRoom";
import { useUnsavedForms } from "../pages/openForms";
import { UnsavedForms } from "../pages/UnsavedForms";

// The page a page without a tab was reached from.
const BACK = [
  { from: "/family", to: "/more", label: "More" },
  { from: "/activity", to: "/more", label: "More" },
  { from: "/notifications", to: "/more", label: "More" },
  { from: "/theme", to: "/more", label: "More" },
  { from: "/agent", to: "/more", label: "More" },
  { from: "/health", to: "/more", label: "More" },
  { from: "/calendar", to: "/more", label: "More" },
  { from: "/calendar/event/:id", to: "/calendar", label: "Calendar" },
  { from: "/tasks", to: "/more", label: "More" },
  { from: "/tasks/task/:id", to: "/tasks", label: "Tasks" },
  { from: "/tasks/projects", to: "/more", label: "More" },
  { from: "/tasks/project/:id", to: "/tasks/projects", label: "Projects" },
  { from: "/tasks/template/:id", to: "/tasks/projects", label: "Projects" },
  { from: "/food/shopping", to: "/more", label: "More" },
  { from: "/food/paste", to: "/food/shopping", label: "Shopping List" },
  { from: "/food/plan", to: "/more", label: "More" },
  { from: "/food/plan/week", to: "/food/plan", label: "Meal Plan" },
  { from: "/food/plan/list", to: "/food/plan", label: "Meal Plan" },
  { from: "/food/plan/:day/:slot", to: "/food/plan", label: "Meal Plan" },
  { from: "/food/recipes", to: "/more", label: "More" },
  { from: "/food/recipe/:id", to: "/food/recipes", label: "Recipes" },
  { from: "/meetings", to: "/more", label: "More" },
  { from: "/meetings/day", to: "/meetings", label: "Meetings" },
  { from: "/meetings/parts", to: "/meetings", label: "Meetings" },
  { from: "/meetings/now", to: "/meetings", label: "Meetings" },
  { from: "/meetings/past/:id", to: "/meetings", label: "Meetings" },
  { from: "/notes", to: "/more", label: "More" },
  { from: "/notes/:id", to: "/notes", label: "Notes" },
  { from: "/health/add", to: "/health", label: "Health" },
  { from: "/health/trends", to: "/health", label: "Health" },
  { from: "/health/visits", to: "/health", label: "Health" },
  { from: "/health/medications", to: "/health", label: "Health" },
  { from: "/health/reports", to: "/health", label: "Health" },
  { from: "/health/summary", to: "/health", label: "Health" },
  { from: "/health/share", to: "/health", label: "Health" },
  { from: "/health/sharing", to: "/health", label: "Health" },
  { from: "/health/shared", to: "/health/sharing", label: "Sharing" },
  { from: "/health/medications/past", to: "/health/medications", label: "Medications" },
  { from: "/access", to: "/family", label: "Family" },
  { from: "/training/import", to: "/training", label: "Training" },
];

// The Member whose Health a page shows, from the state of its address.
const whoseOf = (state: unknown): unknown => (state as { whose?: string } | null | undefined)?.whose;

// The pages that show a week: back to the one that an Event or a Meal was opened from.
const OF_WEEKS = ["/calendar", PLAN_PATH];

// What a Family Meeting leads to, and back from: a Task, and where its Standing Items are.
const FROM_A_MEETING = ["/tasks/task/:id", "/tasks", "/chores", "/chores/rewards", "/food/shopping", PLAN_PATH, PLAN_LIST_PATH, `${PLAN_PATH}/:day/:slot`];

// A Task that was opened from the page of its Project or of a Meeting goes back to that
// one. The state has its id alone, and no name. The Ingredients on their way to the
// Shopping List go back to their Recipe.
//
// The pages of the Parents' Meeting have one address, and its state says which one it is
// (meetingRoom.ts). For a Child this address is like any other that is not there.
type Back = Pick<(typeof BACK)[number], "to" | "label"> & { state?: { at: string } };
function backFrom(pathname: string, state: unknown, isParent: boolean): Back | undefined {
  const recipe = matchPath("/food/recipe/:id/list", pathname)?.params.id;
  if (recipe) return { to: `/food/recipe/${recipe}`, label: "Recipe" };
  if (matchPath("/tasks/task/:id", pathname)) {
    const { project, meeting } = (state ?? {}) as { project?: unknown; meeting?: unknown };
    if (typeof project === "string" && /^\w+$/.test(project)) return { to: `/tasks/project/${project}`, label: "Project" };
    if (isParent && meeting === PARENTS_PATH) return toParents(parentsPageOf(state));
  }
  if (FROM_A_MEETING.some((page) => matchPath(page, pathname))) {
    const meeting = meetingOf(state);
    if (meeting) return { to: meeting, label: meeting === "/meetings" ? "Meetings" : "Family Meeting" };
  }
  if (matchPath("/access", pathname) && agentIn(state)) return { to: "/agent", label: "Your Agent" };
  if (isParent && matchPath(PARENTS_PATH, pathname)) return parentsPageOf(state) ? toParents() : { to: "/meetings", label: "Meetings" };
  return BACK.find((page) => matchPath(page.from, pathname));
}
const toParents = (at?: string): Back => ({ to: PARENTS_PATH, label: "Meetings", ...(at && { state: { at } }) });

// The Family as it last came, which stays when it fails later: a sign-out needs its theme.
// Not useQuery, which throws: the menu, the page and what is typed would go for want of a name.
const FAMILY: RequestForQueries = { family: { query: api.family.get, args: {} } };
type Family = FunctionReturnType<typeof api.family.get>;
function useFamily(): Family | undefined {
  const family = useQueries(FAMILY).family as Family | Error | undefined;
  const last = useRef<Family>(undefined);
  if (family !== undefined && !(family instanceof Error)) last.current = family;
  return last.current;
}

// Phone first: one column, with the navigation as a tab bar at the bottom.
// From 1024px the navigation is a rail beside the page (MainNav). It comes
// first in the page, so a keyboard and a screen reader meet it before the
// content, after a link that skips it.
export function AppShell({ viewer, children }: { viewer: Doc<"members">; children: ReactNode }) {
  const family = useFamily();
  const { signOut } = useAuth();
  const forgetDevice = useMutation(api.push.unsubscribe);
  const { pathname, state } = useLocation();
  const back = backFrom(pathname, state, viewer.role === "parent");
  const main = useRef<HTMLElement>(null);

  // A page opens at its top, not as far down as the one before it was. A step
  // back or forward, or a reload, is the browser's to place.
  const arrived = useNavigationType();
  useLayoutEffect(() => {
    if (arrived !== "POP") window.scrollTo(0, 0);
  }, [pathname]);

  // From the tap on, nothing of this Member is on the page: the next one may
  // already be looking, and the back button could bring the page back as it was.
  const [leaving, setLeaving] = useState(false);
  function leave() {
    setLeaving(true);
    // Sign out even when the device cannot be forgotten, say offline:
    // forgetDeviceOnSignOut then gives up after a few seconds.
    void forgetDeviceOnSignOut(forgetDevice)
      .catch((err: unknown) => console.error("Could not turn this device's notifications off before signing out", err))
      .finally(() => {
        // The next to use this device finds the Family's theme, not this Member's.
        showThemeFromNowOn(themeFor(undefined, family?.theme));
        if (asking) leaveUnasked();
        try {
          void signOut();
        } catch (err) {
          // Without a session there is nowhere to go: the sign-in page is here.
          console.error("Could not end the session, so the app loads anew", err);
          loadAnew();
        }
        rememberSignOut();
      });
  }

  // A sign-out that would lose something asks first, with the page hidden.
  const { unsaved, what, places, close } = useUnsavedForms();
  const [asking, setAsking] = useState(false);
  const signOutButton = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  function goBack() {
    flushSync(() => setAsking(false));
    signOutButton.current?.focus();
    // A form waits on its page whoever that shows, a Dose on that of its Member, and what is
    // of a Parents' Meeting on the page of that one.
    const isSame = (at: unknown) => whoseOf(at) === whoseOf(state) && parentsPageOf(at) === parentsPageOf(state);
    const isHere = (place: Place) => matchPath(place.pathname, pathname) !== null && (!("state" in place) || isSame(place.state));
    const [{ pathname: to, state: at }] = places;
    if (!places.some(isHere)) void navigate(to, { state: at });
  }
  // Leaves whatever comes: a mark that fails at this moment is unsaved again.
  function lose() {
    close();
    leave();
  }
  if (leaving) return <Loading doing="Signing out…" />;

  const page = (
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
            // Back to the same Member's Health, whose id the pages of Health hand on, and to a
            // Meal Plan that still leads to the Meeting it was opened from.
            <Link to={`${back.to}${OF_WEEKS.includes(back.to) ? weekSearch(state) : ""}`} state={back.to.startsWith("/health") ? state : back.to === PLAN_PATH ? backToPlan(state) : back.state} replace={false} className="back">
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
          <button ref={signOutButton} type="button" onClick={() => (unsaved ? setAsking(true) : leave())} className="btn btn-quiet btn-neutral shrink-0">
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
        <ShowNothingOnError what="setting of this device's notifications">
          <DeviceSync memberId={viewer._id} />
        </ShowNothingOnError>
        <ThemeSync own={viewer.theme} family={family} />
        <main ref={main} id="content" tabIndex={-1}>
          <KeepMenu>{children}</KeepMenu>
        </main>
      </div>
    </div>
  );
  return (
    <>
      {asking && <UnsavedForms unsaved={unsaved} what={what} onBack={goBack} onLose={lose} onSignOut={leave} />}
      {/* Around .shell, which has a display of its own on a laptop. */}
      <div hidden={asking}>{page}</div>
    </>
  );
}
