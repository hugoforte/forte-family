import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { PARTS, type Part } from "../../convex/lib/familyMeetingRules";
import { dayOf } from "../../convex/lib/repeat";
import { useNow } from "../design/notices";
import { PART_NAMES } from "../lib/meetings";
import { dueInSentence, type Due } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import { MealsAtTable } from "./MealsAtTable";
import { useWayBack } from "./meetingRoom";
import { TaskLink } from "./MeetingTasks";
import type { LookedBack } from "./openMeeting";
import { usePlanChanges } from "./planChanges";
import { PlanSaid } from "./PlanSaid";

// The Standing Items of the Family Meeting: what the other Areas have for a Family at a table.
// The server gives each part for everyone, the same to a Parent as to a Child, so this page
// leaves out nothing for the sake of who may see it. No name is here, and no word that somebody
// is late with something (ADR-0021).

type Answers = { [P in Part]: FunctionReturnType<(typeof api.meetingParts)[P]> };
// Undefined while it is not here yet, null when there is nothing in it.
type Shown = { [P in Part]: Answers[P] | Error | undefined };
// "some" as soon as one part has something, and "none" once all are here with nothing.
export type Week = { parts: Shown; state: "loading" | "some" | "none" };

const isError = (answer: unknown): answer is Error => answer instanceof Error;

// `back` is what this Meeting looks back at: what the Family just talked about is not there a
// second time. A part that fails is a value here, and the others are there without it. When
// all of them do, the server does not know them.
export function useWeek(isAsked: boolean, back: LookedBack | null | undefined): Week {
  const timeZone = deviceTimeZone();
  const day = dayOf(useNow(), timeZone);
  const queries = useMemo((): RequestForQueries => {
    if (!isAsked) return {};
    const args = { day, timeZone };
    return {
      coming: { query: api.meetingParts.coming, args },
      late: { query: api.meetingParts.late, args },
      chores: { query: api.meetingParts.chores, args: {} },
      meals: { query: api.meetingParts.meals, args: { day } },
      shopping: { query: api.meetingParts.shopping, args: {} },
    };
  }, [isAsked, day, timeZone]);
  const { late, ...others } = useQueries(queries) as Shown;
  if (!isAsked) return { parts: { late, ...others }, state: "none" };
  const parts = { ...others, late: withoutTalked(late, back) };
  const answers = PARTS.map((part) => parts[part]);
  const failed = answers.filter(isError).length;
  const hasSome = answers.some((answer) => answer && !isError(answer)) || (failed > 0 && failed < PARTS.length);
  return { parts, state: hasSome ? "some" : answers.includes(undefined) ? "loading" : "none" };
}

function withoutTalked(late: Shown["late"], back: LookedBack | null | undefined): Shown["late"] {
  if (!late || isError(late)) return late;
  if (back === undefined) return undefined;
  const tasks = late.tasks.filter(({ id }) => !back?.tasks.some((task) => task.id === id));
  return tasks.length > 0 || late.more ? { ...late, tasks } : null;
}

// What came of a change of the Meal Plan stands with the Meals, beside the day that is planned
// next. Where the page has no Meals, or none any more, it is at the top. Not while they load:
// it would jump.
export function PlanSaidAbove({ week, isShown }: { week: Week; isShown: boolean }) {
  const { news, failures } = usePlanChanges();
  const { meals } = week.parts;
  if ((news === null && failures.length === 0) || (isShown && !isError(meals) && meals !== null)) return null;
  return <PlanSaid isAtTable />;
}

// A list of what is left would soon feel like a trial, so it is a short one.
const MOST_SHOWN = 5;

export function WeekAhead({ week: { parts, state } }: { week: Week }) {
  if (state === "none") return <p className="meta">{PARTS.some((part) => isError(parts[part])) ? "This could not be shown just now." : "Nothing waits here now. What is Off for you under Access is not here."}</p>;
  const show = <P extends Part>(part: P, Content: (props: { found: NonNullable<Answers[P]> }) => ReactNode) => {
    const found = parts[part];
    if (!found) return null;
    return (
      <div key={part} data-part={part} className="section mt-3">
        <h3 className="row-title">{PART_NAMES[part]}</h3>
        {isError(found) ? <p className="meta">This could not be shown just now. You find it in its own place in the app.</p> : <Content found={found as NonNullable<Answers[P]>} />}
      </div>
    );
  };
  return (
    <>
      {show("coming", Coming)}
      {show("late", Late)}
      {show("chores", ChoresAndRewards)}
      {show("meals", MealsAtTable)}
      {show("shopping", Shopping)}
      {PARTS.some((part) => parts[part] === undefined) && <p role="status" className="meta">Loading…</p>}
    </>
  );
}

type TasksFound = { found: NonNullable<Answers["coming"]> };

function Tasks({ part, tasks, when }: { part: Part; tasks: TasksFound["found"]["tasks"]; when: (task: Due) => string }) {
  return (
    <ul aria-label={PART_NAMES[part]} className="list lines">
      {tasks.map(({ id, title, ...due }) => (
        <li key={id} className="stack">
          <TaskLink id={id} title={title} />
          <span className="meta">{when(due)}</span>
        </li>
      ))}
    </ul>
  );
}

function Coming({ found: { tasks, more } }: TasksFound) {
  const now = useNow();
  return (
    <>
      <Tasks part="coming" tasks={tasks} when={(due) => `For ${dueInSentence(due, now, deviceTimeZone())}`} />
      {more && <PlaceLink to="/tasks">There is more under Tasks</PlaceLink>}
    </>
  );
}

function Late({ found: { tasks, more } }: TasksFound) {
  const now = useNow();
  return (
    <>
      {tasks.length > 0 && (
        <>
          <p className="meta">Does one need help or another day, or can we let go of it? A press on it opens the Task, which says whose it is.</p>
          <Tasks part="late" tasks={tasks.slice(0, MOST_SHOWN)} when={(due) => `It was for ${dueInSentence(due, now, deviceTimeZone())}`} />
        </>
      )}
      {(more || tasks.length > MOST_SHOWN) && <PlaceLink to="/tasks">There is more under Tasks</PlaceLink>}
    </>
  );
}

function ChoresAndRewards({ found: { toConfirm, toGive } }: { found: NonNullable<Answers["chores"]> }) {
  return (
    <>
      <p className="meta">A press opens a page with names and Points. Do that when this phone is not on the table.</p>
      {toConfirm && <PlaceLink to="/chores">A Parent has something to confirm under Chores</PlaceLink>}
      {toGive && <PlaceLink to="/chores/rewards">A Parent has something to give under Rewards</PlaceLink>}
    </>
  );
}

function Shopping({ found: { count, more } }: { found: NonNullable<Answers["shopping"]> }) {
  return (
    <>
      <p>{more ? `More than ${count} things are` : count === 1 ? "1 thing is" : `${count} things are`} on it. Is something missing?</p>
      <PlaceLink to="/food/shopping">Go to the Shopping List</PlaceLink>
    </>
  );
}

// The way back from there is to this page (AppShell.tsx): the Meeting goes on meanwhile.
function PlaceLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} state={useWayBack()} className="text-link">
      {children}
    </Link>
  );
}
