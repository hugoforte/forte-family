import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { AppShell } from "./design/AppShell";
import { Loading } from "./design/Loading";
import { KeepMenu } from "./design/notices";
import { loadAnew, useSignedOutSince } from "./lib/signedOut";
import { SignIn } from "./pages/SignIn";
import { NotAMember } from "./pages/NotAMember";
import { PastDoses } from "./pages/PastDoses";
import { LinkFailed } from "./pages/LinkFailed";
import { Home } from "./pages/Home";
import { Family } from "./pages/Family";
import { Chores } from "./pages/Chores";
import { Rewards } from "./pages/Rewards";
import { Training } from "./pages/Training";
import { Connections } from "./pages/Connections";
import { TrainingImport } from "./pages/TrainingImport";
import { Health } from "./pages/Health";
import { HealthAdd } from "./pages/HealthAdd";
import { HealthMedications } from "./pages/HealthMedications";
import { HealthReports } from "./pages/HealthReports";
import { HealthShare } from "./pages/HealthShare";
import { HealthShared } from "./pages/HealthShared";
import { HealthSharing } from "./pages/HealthSharing";
import { HealthSummary } from "./pages/HealthSummary";
import { HealthTrends } from "./pages/HealthTrends";
import { HealthVisits } from "./pages/HealthVisits";
import { Calendar } from "./pages/Calendar";
import { CalendarEvent } from "./pages/CalendarEvent";
import { OpenForms } from "./pages/openForms";
import { LostWithSession } from "./pages/UnsavedForms";
import { MealPage } from "./pages/MealPage";
import { MealPlan } from "./pages/MealPlan";
import { MeetingDay } from "./pages/MeetingDay";
import { MeetingNow } from "./pages/MeetingNow";
import { MeetingParts } from "./pages/MeetingParts";
import { Meetings } from "./pages/Meetings";
import { MeetingToday } from "./pages/MeetingToday";
import { ParentsMeeting } from "./pages/ParentsMeeting";
import { PastMeeting } from "./pages/PastMeeting";
import { NotePage } from "./pages/Note";
import { Notes } from "./pages/Notes";
import { Notifications } from "./pages/Notifications";
import { More } from "./pages/More";
import { Activity } from "./pages/Activity";
import { Access } from "./pages/Access";
import { PlanToList } from "./pages/PlanToList";
import { PlanWeek } from "./pages/PlanWeek";
import { Proposals } from "./pages/Proposals";
import { ProjectPage } from "./pages/Project";
import { Projects } from "./pages/Projects";
import { RecipePage } from "./pages/Recipe";
import { Recipes } from "./pages/Recipes";
import { RecipeToList } from "./pages/RecipeToList";
import { Reminder } from "./pages/Reminder";
import { Shopping } from "./pages/Shopping";
import { ShoppingPaste } from "./pages/ShoppingPaste";
import { TaskPage } from "./pages/Task";
import { TemplatePage } from "./pages/Template";
import { Tasks } from "./pages/Tasks";
import { TasksImport } from "./pages/TasksImport";
import { Theme } from "./pages/Theme";
import { YourAgent } from "./pages/YourAgent";
import { NotFound } from "./pages/NotFound";

export default function App() {
  const signedOut = useSignedOutSince();
  useEffect(() => {
    if (signedOut) loadAnew();
  }, [signedOut]);
  if (signedOut) return <Loading />;
  return <SignInGate />;
}

function SignInGate() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  // Still true after the pages went, when the session ended before a save. A
  // sign-out settles it first, or loads all of this anew.
  const [unsaved, setUnsaved] = useState(false);
  if (isLoading) return <Loading />;
  if (!isAuthenticated) {
    return (
      <>
        {unsaved && <LostWithSession />}
        <SignIn />
      </>
    );
  }
  // Inside of the gate, so a session that ends still leads to the sign-in.
  return (
    <KeepMenu isApp>
      <MemberGate onUnsaved={setUnsaved} />
    </KeepMenu>
  );
}

// Shows the app to a sign-in linked to its Member. A sign-in not linked yet
// is linked once (which asks WorkOS for its verified email address), and
// shows the not-a-Member screen when it matches no Member, or when its
// address is a Member's but linked to another sign-in. A Member already
// linked never waits on WorkOS.
type LinkState = "idle" | "linking" | "linked" | "notMember" | "linkedToAnotherSignIn" | "failed";

function MemberGate({ onUnsaved }: { onUnsaved: (unsaved: boolean) => void }) {
  const link = useAction(api.members.linkCurrentMember);
  const viewer = useQuery(api.members.viewer, {});
  const [linkState, setLinkState] = useState<LinkState>("idle");

  // Once linked, forget how linking went: if a Parent later resets this
  // sign-in, the viewer turns null again and linking starts over.
  useEffect(() => {
    if (viewer && linkState !== "idle") setLinkState("idle");
  }, [viewer, linkState]);

  useEffect(() => {
    if (viewer !== null || linkState !== "idle") return;
    setLinkState("linking");
    link({})
      .then((result) => setLinkState(result.status))
      .catch((e: unknown) => {
        console.error("Linking this sign-in to its Member failed", e);
        setLinkState("failed");
      });
  }, [viewer, linkState, link]);

  if (viewer === undefined) return <Loading />;
  if (viewer === null) {
    if (linkState === "failed") return <LinkFailed onRetry={() => setLinkState("idle")} />;
    // "linked" waits for the viewer query to catch up with the new link.
    if (linkState === "notMember" || linkState === "linkedToAnotherSignIn") return <NotAMember reason={linkState} />;
    return <Loading />;
  }

  return (
    <OpenForms key={viewer._id} onUnsaved={onUnsaved}>
      <AppShell viewer={viewer}>
        <Routes>
          <Route path="/" element={<Home viewer={viewer} />} />
          <Route path="/chores" element={<Chores viewer={viewer} />} />
          <Route path="/chores/rewards" element={<Rewards viewer={viewer} />} />
          <Route path="/training" element={<Training viewer={viewer} />} />
          <Route path="/training/connections" element={<Connections viewer={viewer} />} />
          <Route path="/training/import" element={<TrainingImport viewer={viewer} />} />
          <Route path="/health" element={<Health viewer={viewer} />} />
          <Route path="/health/add" element={<HealthAdd viewer={viewer} />} />
          <Route path="/health/trends" element={<HealthTrends viewer={viewer} />} />
          <Route path="/health/visits" element={<HealthVisits viewer={viewer} />} />
          <Route path="/health/medications" element={<HealthMedications viewer={viewer} />} />
          <Route path="/health/medications/past" element={<PastDoses viewer={viewer} />} />
          <Route path="/health/reports" element={<HealthReports viewer={viewer} />} />
          <Route path="/health/summary" element={<HealthSummary viewer={viewer} />} />
          <Route path="/health/share" element={<HealthShare viewer={viewer} />} />
          <Route path="/health/sharing" element={<HealthSharing viewer={viewer} />} />
          <Route path="/health/shared" element={<HealthShared viewer={viewer} />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/calendar/event/:id" element={<CalendarEvent />} />
          <Route path="/tasks" element={<Tasks viewer={viewer} />} />
          <Route path="/tasks/task/:id" element={<TaskPage viewer={viewer} />} />
          <Route path="/tasks/import" element={<TasksImport viewer={viewer} />} />
          <Route path="/tasks/projects" element={<Projects viewer={viewer} />} />
          <Route path="/tasks/project/:id" element={<ProjectPage viewer={viewer} />} />
          <Route path="/tasks/template/:id" element={<TemplatePage viewer={viewer} />} />
          <Route path="/food" element={<Navigate to="/food/shopping" replace />} />
          <Route path="/food/shopping" element={<Shopping viewer={viewer} />} />
          <Route path="/food/paste" element={<ShoppingPaste />} />
          <Route path="/food/plan" element={<MealPlan viewer={viewer} />} />
          <Route path="/food/plan/week" element={<PlanWeek />} />
          <Route path="/food/plan/list" element={<PlanToList />} />
          <Route path="/food/plan/:day/:slot" element={<MealPage viewer={viewer} />} />
          <Route path="/food/recipes" element={<Recipes />} />
          <Route path="/food/recipe/:id" element={<RecipePage viewer={viewer} />} />
          <Route path="/food/recipe/:id/list" element={<RecipeToList />} />
          <Route path="/meetings" element={<Meetings viewer={viewer} />} />
          <Route path="/meetings/day" element={<MeetingDay viewer={viewer} />} />
          <Route path="/meetings/parts" element={<MeetingParts viewer={viewer} />} />
          <Route path="/meetings/now" element={<MeetingNow viewer={viewer} />} />
          <Route path="/meetings/today" element={<MeetingToday />} />
          <Route path="/meetings/past/:id" element={<PastMeeting />} />
          <Route path="/meetings/parents" element={<ParentsMeeting viewer={viewer} />} />
          <Route path="/notes" element={<Notes viewer={viewer} />} />
          <Route path="/notes/:id" element={<NotePage viewer={viewer} />} />
          <Route path="/reminder" element={<Reminder />} />
          <Route path="/notifications" element={<Notifications viewer={viewer} />} />
          <Route path="/theme" element={<Theme viewer={viewer} />} />
          <Route path="/agent" element={<YourAgent viewer={viewer} />} />
          <Route path="/more" element={<More viewer={viewer} />} />
          <Route path="/family" element={<Family viewer={viewer} />} />
          <Route path="/activity" element={<Activity viewer={viewer} />} />
          <Route path="/access" element={<Access viewer={viewer} />} />
          <Route path="/proposals" element={<Proposals viewer={viewer} />} />
          <Route path="/callback" element={<Navigate to="/" replace />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </AppShell>
    </OpenForms>
  );
}
