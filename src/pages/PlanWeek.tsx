import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { MAX_DAYS_AHEAD, mayPlanOn, PLAN_DAYS } from "../../convex/lib/mealRules";
import { dayOf } from "../../convex/lib/repeat";
import { ShowErrorMessage } from "../design/notices";
import { dinnerAfter, mealIn, nextDinner, openDinners, PLAN_LIST_PATH, PLAN_PATH, RUN_PATH, withOnItsWay } from "../lib/mealPlan";
import { deviceTimeZone, fromDateInput } from "../lib/time";
import { fullDayName, WEEK_DAYS, weekSearch } from "../lib/week";
import { ChooseFood } from "./ChooseFood";
import { backToPlan } from "./meetingRoom";
import { usePlanChanges, type NamedFood } from "./planChanges";
import { PlanSaid } from "./PlanSaid";

// One dinner after the other, with one press each: a choice goes on to the next empty day
// at once and is saved behind it. A day that is planned already is not asked about.
export function PlanWeek() {
  return (
    <section className="page">
      <div className="page-head">
        <h1>Plan the week</h1>
      </div>
      <ShowErrorMessage>
        <Content />
      </ShowErrorMessage>
    </section>
  );
}

// The second tap of two in a hurry is not meant for the next day.
const REST_MS = 700;

// The first and the last day there can be, which stay while the page is open.
function useDays(): { today: number; start: number; end: number } {
  const [params] = useSearchParams();
  const [days] = useState(() => {
    const [now, zone] = [Date.now(), deviceTimeZone()];
    const today = dayOf(now, zone);
    const from = fromDateInput(params.get("from") ?? "");
    const start = Math.max(nextDinner(now, zone).day, from !== undefined && Number.isInteger(from) && mayPlanOn(from, today) ? from : 0);
    return { today, start, end: Math.min(start + PLAN_DAYS - 1, today + MAX_DAYS_AHEAD) };
  });
  return days;
}

function Content() {
  const { today, start, end } = useDays();
  const { state } = useLocation();
  const plan = useQuery(api.meals.days, { first: start });
  const { onItsWay, plan: send } = usePlanChanges();
  const [last, setLast] = useState(Math.min(start + WEEK_DAYS - 1, end));
  // Null before the first one, and after the last.
  const [chosen, setDay] = useState<number | null>(null);
  const [skipped, setSkipped] = useState<number[]>([]);
  const [isResting, setResting] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);

  const meals = plan && withOnItsWay(plan.meals, onItsWay);
  const open = meals ? openDinners(meals, start, last, skipped) : [];
  const day = chosen ?? open[0] ?? null;
  // The day stays while somebody else plans it: the page says so, and does not change
  // under the finger.
  useEffect(() => setDay(day), [day]);

  useEffect(() => {
    if (!isResting) return;
    const timer = setTimeout(() => setResting(false), REST_MS);
    return () => clearTimeout(timer);
  }, [isResting, day]);

  // The next day begins at the top of the page. Whoever types goes on typing.
  const wasDay = useRef(day);
  useLayoutEffect(() => {
    if (wasDay.current === day) return;
    const isFirst = wasDay.current === null;
    wasDay.current = day;
    if (isFirst || document.activeElement instanceof HTMLInputElement) return;
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, [day]);

  function goOn(from: number) {
    setDay(dinnerAfter(open, from));
    setResting(true);
  }
  function choose(on: number, dish: NamedFood) {
    send({ day: on, slot: "dinner" }, dish, "allow");
    goOn(on);
  }

  if (!meals) return <p role="status" className="meta">Loading…</p>;
  if (plan.plan !== "allow") return <p role="alert" className="refusal">You cannot plan here. You can wish for a Meal on the page of the Meal Plan.</p>;
  const there = day === null ? undefined : mealIn(meals, { day, slot: "dinner" });
  const planned = Array.from({ length: last - start + 1 }, (_, i) => start + i).filter((one) => mealIn(meals, { day: one, slot: "dinner" })).length;
  return (
    <>
      <PlanSaid
        onUndo={(place) => {
          setDay(place.day);
          setResting(true);
        }}
      />
      <div className="section-head">
        <h2 ref={title} tabIndex={-1}>
          {day === null ? "That is all" : fullDayName(day)}
        </h2>
        {day !== null && (
          <button
            type="button"
            aria-disabled={isResting}
            onClick={() => {
              if (isResting) return;
              if (!there) setSkipped([...skipped, day]);
              goOn(day);
            }}
            className="btn btn-quiet btn-accent"
          >
            {there ? "Go on" : "Skip this day"}
          </button>
        )}
      </div>
      {day === null ? (
        <>
          <p className="lede">
            {planned} of {last - start + 1} dinners are planned, from {fullDayName(start)} to {fullDayName(last)}.
          </p>
          <Link to={`${PLAN_PATH}${weekSearch(state)}`} state={backToPlan(state)} className="btn btn-primary btn-lg">
            See the Meal Plan
          </Link>
          {/* Whoever plans may put Items on the list as well, for the two weeks from today. */}
          {meals.some(({ day: on, recipeId }) => recipeId !== undefined && on < today + PLAN_DAYS) && (
            <Link to={PLAN_LIST_PATH} state={state} className="btn btn-secondary btn-lg">
              Add what we need to the list
            </Link>
          )}
          {last < end && (
            <button type="button" onClick={() => setLast(end)} className="btn btn-secondary btn-lg">
              Go on with the days after that
            </button>
          )}
        </>
      ) : there ? (
        <p className="meta">
          {there.plannedBy?.name ?? "Somebody"} planned this day meanwhile: <span dir="auto">{there.name}</span>.
        </p>
      ) : (
        <ChooseFood at={RUN_PATH} label={`Dinner on ${fullDayName(day)}`} meals={meals} isResting={isResting} onChoose={(dish) => choose(day, dish)} />
      )}
    </>
  );
}
