import { Link } from "react-router-dom";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { Slot } from "../../convex/lib/mealRules";
import { dayOf } from "../../convex/lib/repeat";
import { useNow } from "../design/notices";
import { DayLabel } from "../design/weekUi";
import { isStillAhead, mealsOn, nextDinner, pathOfMeal, PLAN_LIST_PATH, PLAN_PATH, SLOT_NAMES, withOnItsWay, type ShownMeal } from "../lib/mealPlan";
import { deviceTimeZone } from "../lib/time";
import { fullDayName } from "../lib/week";
import { useWayBack } from "./meetingRoom";
import { usePlanChanges } from "./planChanges";
import { PlanSaid } from "./PlanSaid";

// The Meals of the days ahead, for a Family at a table (ADR-0021): what there is to eat, and
// nothing of who eats, who planned it or whose Wish it was. An empty day leads to its page in
// the Meal Plan, which knows the Recipes and what two people do at once, and back to here.

type Found = NonNullable<FunctionReturnType<typeof api.meetingParts.meals>>;

export function MealsAtTable({ found }: { found: Found }) {
  const now = useNow();
  const zone = deviceTimeZone();
  const today = dayOf(now, zone);
  const back = useWayBack();
  const { onItsWay } = usePlanChanges();
  const meals = withOnItsWay(found.meals.map((meal) => ({ ...meal, kind: "words", recipeId: undefined, eaters: [], servings: undefined })), onItsWay);
  // Today goes once nobody cooks any more, as it does on Home.
  const { day: first } = nextDinner(now, zone);
  const days = Array.from({ length: Math.max(0, found.last - first + 1) }, (_, i) => first + i);
  return (
    <>
      <PlanSaid isAtTable />
      {found.plan === "propose" && <p className="meta">What you ask for waits for a Parent&apos;s yes. A Parent at the table can also plan it at once.</p>}
      <div className="week-box">
        <ol aria-label="Meals" className="week">
          {days.map((day) => (
            <li key={day} aria-current={day === today ? "date" : undefined} className="day">
              <DayLabel day={day} today={today} />
              <Day day={day} meals={mealsOn(meals, day)} plan={found.plan} back={back} />
            </li>
          ))}
        </ol>
      </div>
      {found.wishes.length > 0 && (
        <>
          <p>Somebody would like to eat:</p>
          <ul aria-label="Wishes" className="list lines">
            {found.wishes.map((name) => (
              <li key={name} dir="auto">
                {name}
              </li>
            ))}
          </ul>
          <p className="meta">{found.moreWishes && "There are more on the Meal Plan. "}A Wish stays until there is a day for it.</p>
        </>
      )}
      {found.mayList && found.meals.some((meal) => meal.hasRecipe && isStillAhead(meal, now, zone)) && (
        <Link to={PLAN_LIST_PATH} state={back} className="btn btn-secondary btn-block">
          Add what we need to the list
        </Link>
      )}
      <p className="meta">The Meal Plan has names: who eats, and whose Wish it is. Open it when this phone is not on the table.</p>
      <Link to={PLAN_PATH} state={back} className="text-link">
        Open the Meal Plan
      </Link>
    </>
  );
}

function Day({ day, meals, plan, back }: { day: number; meals: ShownMeal[]; plan: Found["plan"]; back: object }) {
  const does = plan === "propose" ? "Ask for a dinner" : "Plan dinner";
  return (
    <div className="day-items">
      {meals.map(({ slot, name, isLate }) => (
        <p key={slot}>
          {slot !== "dinner" && <span className="meta">{SLOT_NAMES[slot as Slot]}: </span>}
          <bdi>{name}</bdi>
          {isLate && <span className="meta"> · Not saved yet</span>}
        </p>
      ))}
      {!meals.some(({ slot }) => slot === "dinner") &&
        (plan === "refuse" ? (
          <p className="meta-minor">No dinner planned</p>
        ) : (
          <Link to={pathOfMeal({ day, slot: "dinner" })} state={back} aria-label={`${does} on ${fullDayName(day)}`} className="btn btn-quiet btn-accent">
            {does}
          </Link>
        ))}
    </div>
  );
}
