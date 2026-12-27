import { Link } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { nextDinner, pathOfMeal } from "../lib/mealPlan";
import { deviceTimeZone } from "../lib/time";

// Home's line of the Meal Plan: what there is for dinner, and from the end of the evening
// what there is tomorrow. Nothing for a Family that does not use the plan, and until that
// is known.
export function Tonight({ now }: { now: number }) {
  const { day, isTomorrow } = nextDinner(now, deviceTimeZone());
  const dinner = useQuery(api.meals.dinner, { day });
  if (!dinner) return null;
  return (
    <Link to={pathOfMeal({ day, slot: "dinner" })} data-area="food" className="link-row">
      <span className="min-w-0">
        {isTomorrow ? "Tomorrow" : "Tonight"}: <span dir="auto">{dinner.name ?? "nothing planned yet"}</span>
      </span>
      <span aria-hidden="true" className="chev">
        ›
      </span>
    </Link>
  );
}
