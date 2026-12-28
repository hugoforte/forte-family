import { useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Decision } from "../../convex/lib/accessRules";
import { mayPlanOn } from "../../convex/lib/mealRules";
import { dayOf } from "../../convex/lib/repeat";
import { firstNames } from "../design/calendarUi";
import { FoodNav } from "../design/foodUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { DayLabel, WeekHead } from "../design/weekUi";
import { isStillAhead, mealsOn, nextDinner, openDinners, pathOfMeal, PLAN_LIST_PATH, PLAN_PATH, RUN_PATH, SLOT_NAMES, withOnItsWay, type ShownMeal } from "../lib/mealPlan";
import { deviceTimeZone, toDateInput } from "../lib/time";
import { fullDayName, WEEK_DAYS, weekFrom, weekName, weekStart } from "../lib/week";
import { throughPlan } from "./meetingRoom";
import { usePlanChanges } from "./planChanges";
import { PlanSaid } from "./PlanSaid";
import { Wishes } from "./Wishes";

// The Meal Plan: this week and the next one, so that a Sunday evening has the days that
// matter. A list of days on a phone and seven columns where there is room, as in the
// Calendar.
export function MealPlan({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-wide">
      <div className="page-head">
        <h1 tabIndex={-1}>Meal Plan</h1>
      </div>
      <FoodNav />
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const now = useNow();
  const zone = deviceTimeZone();
  const [params] = useSearchParams();
  const today = dayOf(now, zone);
  const first = weekFrom(params.get("week"), today);
  const plan = useQuery(api.meals.days, { first });
  const { onItsWay } = usePlanChanges();
  const meals = plan && withOnItsWay(plan.meals, onItsWay);
  const isThisWeek = first === weekStart(today);
  const next = first + WEEK_DAYS;
  const last = next + WEEK_DAYS - 1;
  const start = Math.max(first, nextDinner(now, zone).day);
  const isChild = viewer.role === "child";
  // What a page that is opened from here hands back.
  const back = { week: isThisWeek ? undefined : toDateInput(first), ...throughPlan(useLocation().state) };
  const weeks = { meals, today, may: plan?.plan, back };
  return (
    <>
      <PlanSaid />
      {/* What a Child does here is to wish. */}
      {isChild && <Wishes viewer={viewer} />}
      {meals && plan.plan === "allow" && openDinners(meals, start, last, []).some((day) => mayPlanOn(day, today)) && (
        <Link to={`${RUN_PATH}?from=${toDateInput(start)}`} state={back} className="btn btn-primary btn-lg">
          Plan the week
        </Link>
      )}
      {meals && isThisWeek && plan.mayList && meals.some((meal) => meal.recipeId !== undefined && isStillAhead(meal, now, zone)) && (
        <Link to={PLAN_LIST_PATH} state={back} className="btn btn-secondary btn-lg">
          Add what we need to the list
        </Link>
      )}
      <WeekHead page={PLAN_PATH} first={first} today={today} />
      <Week {...weeks} first={first} />
      <h2>
        {isThisWeek && "Next week, "}
        {weekName(next, today)}
      </h2>
      <Week {...weeks} first={next} />
      {!isChild && <Wishes viewer={viewer} />}
    </>
  );
}

type WeekProps = { first: number; today: number; meals: ShownMeal[] | undefined; may: Decision | undefined; back: object };
function Week({ first, today, meals, may, back }: WeekProps) {
  const [showsPast, setShowsPast] = useState(false);
  const days = Array.from({ length: WEEK_DAYS }, (_, i) => first + i);
  // The days that are over take no room on a phone, in the week that is running.
  const hasPast = first < today && today < first + WEEK_DAYS;
  return (
    <div className={hasPast && !showsPast ? "week-box folds-past" : "week-box"}>
      {hasPast && (
        <button type="button" aria-expanded={showsPast} onClick={() => setShowsPast(!showsPast)} className="btn btn-quiet btn-accent past-days">
          {showsPast ? "Hide the days that are over" : "Show the days that are over"}
        </button>
      )}
      <ol aria-label={`Meals, ${weekName(first, today)}`} className="week">
        {days.map((day) => (
          <li key={day} aria-current={day === today ? "date" : undefined} className={day < today ? "day day-past" : "day"}>
            <DayLabel day={day} today={today} />
            <div className="day-items">
              {meals ? <DayMeals day={day} today={today} meals={mealsOn(meals, day)} may={may} back={back} /> : <p className="meta-minor">Loading…</p>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function DayMeals({ day, today, meals, may, back }: { day: number; today: number; meals: ShownMeal[]; may: Decision | undefined; back: object }) {
  return (
    <>
      {meals.length > 0 && (
        <ul className="day-list">
          {meals.map((meal) => (
            <li key={meal.slot}>
              <Link to={pathOfMeal({ day, slot: meal.slot as keyof typeof SLOT_NAMES })} state={back} className="ev meal">
                <span dir="auto" className="ev-title">
                  {meal.name}
                </span>
                <Facts meal={meal} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!meals.some(({ slot }) => slot === "dinner") &&
        (may !== "refuse" && mayPlanOn(day, today) ? (
          <Link to={pathOfMeal({ day, slot: "dinner" })} state={back} aria-label={`${may === "propose" ? "Ask for a dinner" : "Plan dinner"} on ${fullDayName(day)}`} className="btn btn-quiet btn-accent">
            {may === "propose" ? "Ask for a dinner" : "Plan dinner"}
          </Link>
        ) : (
          <p className="meta-minor">No dinner planned</p>
        ))}
    </>
  );
}

function Facts({ meal: { slot, eaters, servings, isLate } }: { meal: ShownMeal }) {
  const facts = [
    slot !== "dinner" && SLOT_NAMES[slot as keyof typeof SLOT_NAMES],
    eaters.length > 0 && firstNames(eaters),
    servings !== undefined && `For ${servings}`,
    isLate && "Not saved yet",
  ].filter(Boolean);
  return facts.length > 0 && <span className="meta subline"> {facts.join(" · ")}</span>;
}
