import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Decision } from "../../convex/lib/accessRules";
import { isDay } from "../../convex/lib/calendarRules";
import { MAX_DAYS_AHEAD, MAX_SERVED, mayPlanOn, parseEating, PLAN_DAYS, SLOTS, type MealPlace, type Slot } from "../../convex/lib/mealRules";
import { dayOf } from "../../convex/lib/repeat";
import { firstNames } from "../design/calendarUi";
import { Empty } from "../design/Empty";
import { NamesLost, useMembers } from "../design/familyNames";
import { ShowErrorMessage, useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { mealIn, pathOfMeal, PLAN_PATH, SLOT_NAMES, withOnItsWay, type Plan, type ShownMeal } from "../lib/mealPlan";
import { deviceTimeZone, fromDateInput } from "../lib/time";
import { fullDayName, weekSearch, weekStart } from "../lib/week";
import { ChooseFood } from "./ChooseFood";
import { backToPlan, meetingOf, SHOWS_WEEK } from "./meetingRoom";
import { NotFound } from "./NotFound";
import { pathOfRecipe } from "./openRecipe";
import { isSaved, usePlanChanges } from "./planChanges";
import { PlanSaid } from "./PlanSaid";

// One Meal of a day: what it is and what can be done with it, or what it could be. Each
// change goes back to the plan, or to the Meeting that the day was opened from, which shows
// it and takes it back.
export function MealPage({ viewer }: { viewer: Doc<"members"> }) {
  const { day: date = "", slot = "" } = useParams();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? fromDateInput(date) : undefined;
  if (day === undefined || !isDay(day) || !SLOTS.includes(slot as Slot)) return <NotFound />;
  const place = { day, slot: slot as Slot };
  return (
    <section className="page">
      <div className="page-head">
        <h1>{fullDayName(day)}</h1>
      </div>
      <Slots day={day} />
      <ShowErrorMessage key={`${date}/${slot}`}>
        <Content place={place} viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function Slots({ day }: { day: number }) {
  const { state } = useLocation();
  return (
    <nav aria-label="Meals of the day" className="seg">
      {SLOTS.map((slot) => (
        <NavLink key={slot} to={pathOfMeal({ day, slot })} state={state} replace>
          {SLOT_NAMES[slot]}
        </NavLink>
      ))}
    </nav>
  );
}

const ASKS = <p className="meta">A Parent looks at it first.</p>;

function Content({ place, viewer }: { place: MealPlace; viewer: Doc<"members"> }) {
  const today = dayOf(useNow(), deviceTimeZone());
  const plan = useQuery(api.meals.days, { first: weekStart(place.day) });
  const { onItsWay, plan: send } = usePlanChanges();
  const navigate = useNavigate();
  const { state } = useLocation();
  if (!plan) return <p role="status" className="meta">Loading…</p>;
  const meals = withOnItsWay(plan.meals, onItsWay);
  const meal = mealIn(meals, place);
  const meeting = meetingOf(state);
  const done = () => void navigate(meeting ?? `${PLAN_PATH}${weekSearch(state)}`, { replace: true, state: meeting ? SHOWS_WEEK : backToPlan(state) });
  const name = SLOT_NAMES[place.slot];
  const isAtTable = meeting !== undefined;
  if (meal) return <Planned key={meal._id ?? "new"} meal={meal} place={place} plan={plan} today={today} viewer={viewer} isAtTable={isAtTable} onDone={done} />;
  return (
    <div className="section">
      <PlanSaid />
      <h2>{name}</h2>
      {place.day < today ? (
        <Empty icon="food">Nothing was planned.</Empty>
      ) : !mayPlanOn(place.day, today) ? (
        <Empty icon="food">A Meal is planned at most {MAX_DAYS_AHEAD} days ahead.</Empty>
      ) : plan.plan === "refuse" ? (
        <Empty icon="food">Nothing is planned yet.</Empty>
      ) : (
        <>
          {plan.plan === "propose" && ASKS}
          <ChooseFood
            at={pathOfMeal(place)}
            label={`${name} on ${fullDayName(place.day)}`}
            meals={meals}
            isAtTable={isAtTable}
            onChoose={(dish) => {
              send(place, dish, plan.plan);
              done();
            }}
          />
        </>
      )}
    </div>
  );
}

// --- A Meal that is planned. -----------------------------------------------------

// Who planned it, when that is not the viewer.
function plannedText({ plannedBy, byAgent }: ShownMeal, viewer: Doc<"members">): string {
  if (!plannedBy) return byAgent ? "Planned by the Family Agent" : "";
  if (byAgent) return plannedBy._id === viewer._id ? "Planned by your Agent" : `Planned by ${plannedBy.name}'s Agent`;
  return plannedBy._id === viewer._id ? "" : `Planned by ${plannedBy.name}`;
}

type Doing = "move" | "choose" | "eat";
type PlannedProps = { meal: ShownMeal; place: MealPlace; plan: Plan; today: number; viewer: Doc<"members">; isAtTable: boolean; onDone: () => void };
// With `isAtTable`, for a day that was opened from the Family Meeting, it does not say who
// eats, who planned it or whose Wish it was: somebody took that day meanwhile, or it is
// another Meal of the same day.
function Planned({ meal, place, plan, today, viewer, isAtTable, onDone }: PlannedProps) {
  const { takeOff, changeFood } = usePlanChanges();
  const [doing, setDoing] = useState<Doing | null>(null);
  const buttons = useRef<HTMLDivElement>(null);
  // The button that opened a part gets the focus back once that closes.
  const opener = useRef<Doing | null>(null);
  useEffect(() => {
    if (doing !== null || opener.current === null) return;
    buttons.current?.querySelector<HTMLElement>(`[data-does="${opener.current}"]`)?.focus();
    opener.current = null;
  }, [doing]);
  // The Meal that a part was opened for. When somebody else changes it, the part closes
  // and the page says so: a press would be about what is not there any more.
  const [opened, setOpened] = useState(meal.version);
  const isOther = doing !== null && meal.version !== opened;
  const since = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (isOther) since.current?.focus();
  }, [isOther]);
  const start = (what: Doing) => {
    opener.current = what;
    setOpened(meal.version);
    setDoing(what);
  };

  const { name, recipeId, eaters, servings, wishedBy = [] } = meal;
  const isPast = place.day < today;
  const facts = [
    SLOT_NAMES[place.slot],
    ...(isAtTable
      ? []
      : [
          eaters.length > 0 ? `For ${firstNames(eaters)}` : "For everyone",
          servings !== undefined && `${servings} ${servings === 1 ? "serving" : "servings"}`,
          wishedBy.length > 0 && `Wish of ${firstNames(wishedBy)}`,
          plannedText(meal, viewer),
        ]),
    // Whether it needs more since, or all of it was bought, this page does not know.
    !isPast && meal.isListed && "It was put on the Shopping List",
  ].filter(Boolean);
  const isOpen = isSaved(meal) && plan.change !== "refuse";
  return (
    <div className="section">
      <PlanSaid />
      <h2 dir="auto">{name}</h2>
      <p className="meta">{facts.join(" · ")}</p>
      {recipeId !== undefined && (
        <Link to={pathOfRecipe(recipeId)} className="btn btn-primary btn-lg">
          Open the Recipe
        </Link>
      )}
      {!isSaved(meal) && <p role="status" className="meta">Saving…</p>}
      {isOpen && plan.change === "propose" && ASKS}
      {isOther && (
        <p ref={since} role="alert" tabIndex={-1} className="form-msg alert-msg">
          Somebody changed this Meal meanwhile. Look at it, then choose again.
        </p>
      )}
      {isOpen && (doing === null || isOther) && (
        <div ref={buttons} className="grid gap-3">
          <button type="button" data-does="move" onClick={() => start("move")} className="btn btn-secondary btn-lg">
            Move to another day
          </button>
          {!isPast && (
            <>
              <button type="button" data-does="choose" onClick={() => start("choose")} className="btn btn-secondary btn-lg">
                Choose something else
              </button>
              <button type="button" data-does="eat" onClick={() => start("eat")} className="btn btn-secondary btn-lg">
                Who eats
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              takeOff(meal, plan.takeOff);
              onDone();
            }}
            className="btn btn-danger btn-lg"
          >
            {plan.takeOff === "propose" ? "Ask a Parent to take it off the plan" : "Take it off the plan"}
          </button>
        </div>
      )}
      {isOpen && doing !== null && !isOther && (
        <Part title={{ move: `Move ${name} to`, choose: `Instead of ${name}`, eat: `Who eats ${name}` }[doing]} onCancel={() => setDoing(null)}>
          {doing === "move" && <MoveTo meal={meal} place={place} today={today} may={plan.change} onDone={onDone} />}
          {doing === "choose" && (
            <ChooseFood
              at={pathOfMeal(place)}
              label={`${SLOT_NAMES[place.slot]} on ${fullDayName(place.day)}`}
              meals={plan.meals}
              isAtTable={isAtTable}
              onChoose={(dish) => {
                changeFood(meal, dish, plan.change);
                onDone();
              }}
            />
          )}
          {doing === "eat" && <WhoEats meal={meal} may={plan.change} onDone={onDone} />}
        </Part>
      )}
    </div>
  );
}

// It takes the focus: the button that opened it is gone.
function Part({ title, onCancel, children }: { title: string; onCancel: () => void; children: ReactNode }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus(), []);
  return (
    <div className="section">
      <div className="section-head">
        <h3 ref={head} dir="auto" tabIndex={-1} className="row-title">
          {title}
        </h3>
        <button type="button" onClick={onCancel} className="btn btn-quiet btn-neutral">
          Cancel
        </button>
      </div>
      {children}
    </div>
  );
}

// The days to choose from, with what is there: a press on one that has a Meal swaps the
// two, so nothing is lost. A Meal of a day that is over goes onto an empty day only.
function MoveTo({ meal, place, today, may, onDone }: { meal: ShownMeal; place: MealPlace; today: number; may: Decision; onDone: () => void }) {
  const { move, onItsWay } = usePlanChanges();
  const first = place.day < today + PLAN_DAYS ? today : weekStart(place.day);
  const plan = useQuery(api.meals.days, { first });
  if (!plan || !isSaved(meal)) return <p role="status" className="meta">Loading…</p>;
  const meals = withOnItsWay(plan.meals, onItsWay);
  const days = Array.from({ length: PLAN_DAYS }, (_, i) => first + i).filter((day) => day !== place.day && mayPlanOn(day, today));
  return (
    <ul aria-label="Days" className="list">
      {days.map((day) => {
        const there = mealIn(meals, { day, slot: place.slot });
        const isFree = there === undefined || (place.day >= today && isSaved(there));
        return (
          <li key={day}>
            <button
              type="button"
              aria-disabled={!isFree}
              onClick={() => {
                if (!isFree) return;
                move(meal, { day, slot: place.slot }, there && isSaved(there) ? there : undefined, may);
                onDone();
              }}
              className="row"
            >
              <span className="row-main">
                <span className="row-title">
                  {fullDayName(day)}
                  {day === today && ", today"}
                </span>
                <span className="meta subline"> {!there ? "Free" : isFree ? <>Swaps with <span dir="auto">{there.name}</span></> : <>Has <span dir="auto">{there.name}</span></>}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function WhoEats({ meal, may, onDone }: { meal: ShownMeal; may: Decision; onDone: () => void }) {
  const { changeWho } = usePlanChanges();
  const { members, isLost } = useMembers();
  // Nobody chosen means everyone, so that whoever joins the Family eats too.
  const [away, setAway] = useState<ReadonlySet<string> | null>(null);
  const [servings, setServings] = useState(meal.servings === undefined ? "" : String(meal.servings));
  const [error, setError] = useState<string | null>(null);
  if (!isSaved(meal)) return <p role="status" className="meta">Loading…</p>;
  const isAway = (id: string) => (away ? away.has(id) : meal.eaters.length > 0 && !meal.eaters.some(({ _id }) => _id === id));

  function toggle(id: string) {
    const next = new Set(members!.filter(({ _id }) => isAway(_id)).map(({ _id }) => _id as string));
    if (!next.delete(id)) next.add(id);
    setAway(next);
    setError(null);
  }

  function save(e: FormEvent) {
    e.preventDefault();
    // Without the names nobody is away, and the Meal would be everyone's.
    if (!isSaved(meal) || !members) return;
    const eaters = members.filter(({ _id }) => !isAway(_id));
    if (eaters.length === 0) return setError("Choose who eats, or take the Meal off the plan.");
    const isEveryone = eaters.length === members.length;
    try {
      const who = parseEating({ eaters: isEveryone ? [] : eaters.map(({ _id }) => _id), servings: servings.trim() === "" ? undefined : Number(servings) });
      changeWho(meal, who, isEveryone ? [] : eaters.map(({ _id, name }) => ({ _id, name })), may);
      onDone();
    } catch (err) {
      setError(userMessage(err));
    }
  }

  return (
    <form onSubmit={save} noValidate aria-label="Who eats" className="form">
      <fieldset className="stack min-w-0 gap-1">
        <legend className="legend">From the Family</legend>
        {!members && (isLost ? <NamesLost stops="Nothing is saved without them." /> : <p role="status" className="meta">Loading…</p>)}
        {members?.map(({ _id, name }) => (
          <label key={_id} className="check">
            <input type="checkbox" checked={!isAway(_id)} onChange={() => toggle(_id)} />
            <span>{name}</span>
          </label>
        ))}
      </fieldset>
      <label className="field">
        <span>For how many, with guests (optional)</span>
        <input type="number" inputMode="numeric" min={1} max={MAX_SERVED} value={servings} onChange={(e) => setServings(e.target.value)} className="input" />
      </label>
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <button type="submit" aria-disabled={!members} className="btn btn-primary btn-lg">
        {may === "propose" ? "Ask a Parent" : "Save"}
      </button>
    </form>
  );
}
