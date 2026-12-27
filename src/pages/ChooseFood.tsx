import { useDeferredValue, useMemo, useState, type FormEvent } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { parseFood, type Food } from "../../convex/lib/mealRules";
import { findRecipes } from "../../convex/lib/recipeRules";
import { wordsOf } from "../../convex/lib/taskRules";
import { firstNames } from "../design/calendarUi";
import { userMessage } from "../lib/errors";
import { foodOf, type ShownMeal, type Wishes } from "../lib/mealPlan";
import { weekdayName } from "../lib/week";
import { usePlanChanges, type NamedFood } from "./planChanges";

// What there is to eat, in one press: a Wish, leftovers, eating out or a Recipe, or own
// words and Enter. The words wait for no answer: the server knows a Recipe by its name.
// `at` is the address of the page, under which it keeps what is typed, and `meals` those
// on the plan, so that nobody plans the same twice without knowing.
//
// With `isResting` a press does not count: the options have just changed under the
// finger.
type Props = { at: string; label: string; meals: readonly ShownMeal[]; isResting?: boolean; onChoose: (dish: NamedFood) => void };

// The rows that a phone draws at once. Whoever has more Recipes finds one by its name.
const MOST_RECIPES = 30;
const MOST_WISHES = 5;

type Option = { key: string; name: string; note: string; food: Food };

// The first Wish of each Member before the second one of anybody, so that a Child with many
// does not keep those of the others away.
function inTurns(wishes: Wishes): Wishes {
  const turns = new Map<string | undefined, number>();
  const turnOf = ({ by }: Wishes[number]) => {
    const turn = turns.get(by?._id) ?? 0;
    turns.set(by?._id, turn + 1);
    return turn;
  };
  return wishes.map((wish) => ({ wish, turn: turnOf(wish) })).sort((a, b) => a.turn - b.turn).map(({ wish }) => wish);
}

export function ChooseFood({ at, label, meals, isResting = false, onChoose }: Props) {
  const { typed, type } = usePlanChanges();
  const list = useQuery(api.recipes.list, {});
  const wishes = useQuery(api.meals.wishes, {});
  const [error, setError] = useState<string | null>(null);
  const text = typed[at] ?? "";
  // The field goes first, and the rows follow.
  const wanted = useDeferredValue(text);
  const moreWishes = wanted.trim() === "" ? (wishes?.wishes.length ?? 0) - MOST_WISHES : 0;

  const { options, more } = useMemo(() => {
    const isSearch = wanted.trim() !== "";
    const found = findRecipes(list?.recipes ?? [], wanted);
    const days = (recipeId: string) => [...new Set(meals.filter((meal) => meal.recipeId === recipeId).map(({ day }) => weekdayName(day)))].join(", ");
    const recipes = found.slice(0, MOST_RECIPES).map(({ recipe: { _id, name }, inName }): Option => {
      const planned = days(_id);
      return { key: _id, name, note: [planned && `On the plan: ${planned}`, isSearch && !inName && "In the Ingredients"].filter(Boolean).join(" · "), food: { kind: "recipe", recipeId: _id } };
    });
    const wished = isSearch ? [] : inTurns(wishes?.wishes ?? []).slice(0, MOST_WISHES).map((wish): Option => ({ key: wish._id, name: wish.name, note: wish.by ? `Wish of ${firstNames([wish.by])}` : "A Wish", food: foodOf(wish) }));
    const isRecipe = found.some(({ recipe }) => wordsOf(recipe.name) === wordsOf(wanted));
    const own: Option[] = isSearch && !isRecipe ? [{ key: "own", name: wanted.trim(), note: "In your own words", food: { kind: "words", words: wanted } }] : [];
    // One that is wished for stands there once.
    const isWished = ({ food }: Option) => wished.some((wish) => wish.food.kind === "recipe" && food.kind === "recipe" && wish.food.recipeId === food.recipeId);
    return { options: [...own, ...wished, ...recipes.filter((one) => !isWished(one))], more: found.length - recipes.length };
  }, [list, wishes, meals, wanted]);

  function choose({ food, name }: NamedFood) {
    try {
      const parsed = parseFood(food);
      setError(null);
      type(at, "");
      onChoose({ food: parsed, name: parsed.kind === "words" ? parsed.words : name });
    } catch (err) {
      setError(userMessage(err));
    }
  }
  const press = (dish: NamedFood) => {
    if (!isResting) choose(dish);
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    if (text.trim() === "") return;
    choose({ food: { kind: "words", words: text }, name: text });
  }

  return (
    <div className="section">
      <form onSubmit={submit} autoComplete="off" aria-label={label}>
        <label className="field">
          <span>A Recipe, or your own words</span>
          <input enterKeyHint="send" value={text} onChange={(e) => type(at, e.target.value)} className="input" />
        </label>
      </form>
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <div className="btn-row">
        <button type="button" aria-disabled={isResting} onClick={() => press({ food: { kind: "leftovers" }, name: "Leftovers" })} className="btn btn-secondary">
          Leftovers
        </button>
        <button type="button" aria-disabled={isResting} onClick={() => press({ food: { kind: "eatingOut" }, name: "Eating out" })} className="btn btn-secondary">
          Eating out
        </button>
      </div>
      <ul aria-label="What there is to choose from" className="list">
        {options.map(({ key, name, note, food }) => (
          <li key={key}>
            <button type="button" aria-disabled={isResting} onClick={() => press({ food, name })} className="row">
              <span className="row-main">
                <span dir="auto" className="row-title">
                  {name}
                </span>
                {note && <span className="meta subline"> {note}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {moreWishes > 0 && <p className="meta">{moreWishes} more {moreWishes === 1 ? "Wish is" : "Wishes are"} on the page of the Meal Plan.</p>}
      {!list && <p role="status" className="meta">Loading the Recipes…</p>}
      {more > 0 && <p className="meta">{more} more {more === 1 ? "Recipe" : "Recipes"}: type a part of the name.</p>}
    </div>
  );
}
