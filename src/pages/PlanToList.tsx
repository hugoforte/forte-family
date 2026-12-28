import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { servesOf, type ToList } from "../../convex/lib/mealRules";
import { dayOf } from "../../convex/lib/repeat";
import { useNow } from "../design/notices";
import { sumOf, timesInWords } from "../lib/amounts";
import { isStillAhead, nextDinner, PLAN_LIST_PATH, PLAN_PATH, SLOT_NAMES, type MealNeeds } from "../lib/mealPlan";
import { needsSomething, type Thing } from "../lib/recipeLines";
import { deviceTimeZone } from "../lib/time";
import { dayNumber, WEEK_DAYS, weekdayName } from "../lib/week";
import { AtHome, AtHomePage, ONLY_AT_ACT } from "./AtHome";
import { pickedOf, useRecipePages } from "./openRecipe";
import { useShoppingChanges, type ShoppingList } from "./shoppingChanges";

// What the Meals of the next days need, on its way to the Shopping List. A Meal that went
// there is left out the next time.
export function PlanToList() {
  return (
    <AtHomePage from={PLAN_LIST_PATH}>
      <Meals />
    </AtHomePage>
  );
}

const WHOSE = "plan";

function Meals() {
  const now = useNow();
  const zone = deviceTimeZone();
  const today = dayOf(now, zone);
  const plan = useQuery(api.meals.needs, { first: today });
  const list = useQuery(api.shopping.list, {});
  if (!plan || !list) return <p role="status" className="meta">Loading…</p>;
  if (!plan.mayList) return ONLY_AT_ACT;
  const meals = plan.meals.filter((meal) => isStillAhead(meal, now, zone));
  if (meals.length === 0)
    return (
      <>
        <p className="meta">No Meal is planned that needs anything.</p>
        <Link to={PLAN_PATH} className="btn btn-secondary btn-lg">
          Go to the Meal Plan
        </Link>
      </>
    );
  // The last press of anyone. Taken back, it is the one before, whose ticks count again.
  const batch = plan.meals.reduce<number | undefined>((last, { listed }) => (listed && listed.at > (last ?? 0) ? listed.at : last), undefined);
  return <Chosen meals={meals} list={list} today={today} end={nextDinner(now, zone).day + WEEK_DAYS} batch={batch} />;
}

// --- The words for a Meal. -------------------------------------------------------

const slotText = (slot: string) => (slot === "dinner" ? "" : ` ${SLOT_NAMES[slot as keyof typeof SLOT_NAMES].toLowerCase()}`);
const mealText = ({ day, slot, name }: MealNeeds, today: number) => `${day === today ? "Today" : `${weekdayName(day)}${day >= today + WEEK_DAYS ? ` ${dayNumber(day)}` : ""}`}${slotText(slot)}: ${name}`;

type Ready = MealNeeds & { needs: NonNullable<MealNeeds["needs"]> };
const isReady = (meal: MealNeeds): meal is Ready => meal.needs !== undefined && needsSomething(meal.needs.ingredients);

// How much of its Recipe that is.
function scaleText({ people, times, servings }: Ready["needs"]): string {
  const serves = servesOf(servings);
  if (times === null || serves === null) return `As in the Recipe, which does not say for how many. Look whether that is enough for ${people}.`;
  const recipe = `the Recipe for ${serves.from === serves.to ? serves.to : `${serves.from} to ${serves.to}`}`;
  return times === 1 ? `As in ${recipe}` : `For ${people}: ${timesInWords(times)}${times < 1 ? " of" : " times"} ${recipe}`;
}

// "2" of the Recipe, and "3 (2 in the Recipe)" where that is another number.
function wantText(wants: Thing["wants"]): string {
  const [all, written] = [sumOf(wants), sumOf(wants.map(({ amount }) => ({ amount, times: 1 })))];
  if (all === undefined) return "";
  return all === written ? `: ${all}` : `: ${all} (${written} in the Recipe)`;
}

// --- Which Meals. ----------------------------------------------------------------

// Once a Meal went on the list, what somebody chose before counts no more.
const keyOf = ({ _id, listed }: MealNeeds) => `${_id} ${listed?.at ?? ""}`;

// Without a word from somebody, the Meals before `end`: the days that "Plan the week"
// goes through.
function Chosen({ meals, list, today, end, batch }: { meals: MealNeeds[]; list: ShoppingList; today: number; end: number; batch: number | undefined }) {
  const pages = useRecipePages();
  const { isBringing } = useShoppingChanges();
  const [isChoosing, setChoosing] = useState(false);
  const [showsWants, setShowsWants] = useState(false);
  const picked = pickedOf(pages, WHOSE);
  const ready = meals.filter(isReady);
  const isIn = (meal: Ready) => picked[keyOf(meal)] ?? (meal.listed === undefined && meal.day < end);
  const chosen = ready.filter(isIn);
  const others = ready.filter((meal) => !isIn(meal));

  // Another list only when it says something else, so that no line is read twice.
  const asText = JSON.stringify(chosen.map(({ needs: { ingredients, times } }) => ({ ingredients, times: times ?? 1 })));
  const sources = useMemo(() => JSON.parse(asText) as { ingredients: string; times: number }[], [asText]);
  const toList = chosen.map(({ _id, needs: { print }, listed }): ToList => ({ mealId: _id, print, ...(listed && { listedAt: listed.at }) }));

  // Which Meal wants what: two lines of one Meal are one.
  const wantsOf = ({ wants }: Thing) =>
    [...new Set(wants.map(({ source }) => source))]
      .flatMap((source) => {
        const meal = chosen[source];
        return meal ? [`${mealText(meal, today)}${wantText(wants.filter((want) => want.source === source))}`] : [];
      })
      .join(" · ");

  const names = (some: MealNeeds[]) => some.map((meal) => mealText(meal, today)).join(", ");
  const say = (text: string, some: MealNeeds[]): ReactNode =>
    some.length > 0 && (
      <p className="meta">
        {text} <span dir="auto">{names(some)}</span>.
      </p>
    );
  const isPick = (meal: MealNeeds) => picked[keyOf(meal)] === false;
  const which = (
    <div className="card compact">
      <h2>{chosen.length === 0 ? "No Meal is chosen" : chosen.length === 1 ? "For this Meal" : `For these ${chosen.length} Meals`}</h2>
      {isChoosing ? (
        <ul aria-label="Which Meals" className="picks">
          {ready.map((meal) => (
            <li key={meal._id}>
              <label className="check">
                <input type="checkbox" checked={isIn(meal)} onChange={(e) => !isBringing && pages.pickMeal(WHOSE, keyOf(meal), e.target.checked)} />
                <span dir="auto">
                  {mealText(meal, today)}
                  {meal.listed && <span className="meta"> · {meal.listed.isSame ? "on the list already" : "changed since it went on the list"}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        chosen.length > 0 && (
          <ul aria-label="The Meals" className="set-list">
            {chosen.map((meal) => (
              <li key={meal._id}>
                <span dir="auto">{mealText(meal, today)}</span>
                <span className="meta subline">{scaleText(meal.needs)}</span>
              </li>
            ))}
          </ul>
        )
      )}
      {!isChoosing && (
        <>
          {say("On the list already:", others.filter(({ listed }) => listed?.isSame))}
          {say("Changed since they went on the list, and not in this:", others.filter(({ listed }) => listed && !listed.isSame))}
          {say("Not in this:", others.filter((meal) => !meal.listed && isPick(meal)))}
          {say("Later, and not in this:", others.filter((meal) => !meal.listed && !isPick(meal)))}
        </>
      )}
      {say("Without a Recipe, so put on the list yourself what these need:", meals.filter(({ needs }) => needs === undefined))}
      {say("The Recipe has no Ingredients yet:", meals.filter((meal) => meal.needs !== undefined && !isReady(meal)))}
      {ready.length > 0 && (
        <button type="button" aria-expanded={isChoosing} onClick={() => setChoosing(!isChoosing)} className="btn btn-quiet btn-accent">
          {isChoosing ? "Done choosing" : "Choose the Meals"}
        </button>
      )}
    </div>
  );

  return (
    <>
      {which}
      {chosen.length > 0 && (
        <AtHome whose={WHOSE} from={PLAN_LIST_PATH} sources={sources} list={list} meals={toList} batch={batch} wantsOf={showsWants ? wantsOf : undefined}>
          <div className="section-head">
            <p className="meta">Tick what is at home. The rest goes on the Shopping List.</p>
            <button type="button" aria-expanded={showsWants} onClick={() => setShowsWants(!showsWants)} className="btn btn-quiet btn-accent">
              {showsWants ? "Hide which Meal wants what" : "Show which Meal wants what"}
            </button>
          </div>
        </AtHome>
      )}
    </>
  );
}
