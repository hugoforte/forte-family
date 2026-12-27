import { useDeferredValue, useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { findRecipes } from "../../convex/lib/recipeRules";
import { PageMessage } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { FoodNav } from "../design/foodUi";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage } from "../design/notices";
import { useFormOnPage } from "./openForm";
import { pathOfRecipe, RECIPES_PATH, servingsText, useOpenRecipe, useOtherRecipe, useRecipePages, type RecipeRow } from "./openRecipe";
import { OtherRecipe, RecipeForm } from "./RecipeForm";

// The Family's Recipes by name, one of them by its name or an Ingredient, and a new one.
export function Recipes() {
  return (
    <section className="page">
      <ShowErrorMessage>
        <Content />
      </ShowErrorMessage>
    </section>
  );
}

function Content() {
  const open = useOpenRecipe();
  const { search, look, news, say } = useRecipePages();
  const list = useQuery(api.recipes.list, {});
  const { isHere, isShown, view } = useFormOnPage(open, "new");
  const other = useOtherRecipe("new");
  const navigate = useNavigate();

  // What came of the last change is news until the Member goes to another page.
  useEffect(() => () => say(RECIPES_PATH, null), []);

  function done(message: string, recipeId?: string) {
    if (!isShown.current) return;
    say(recipeId === undefined ? RECIPES_PATH : pathOfRecipe(recipeId), message);
    if (recipeId !== undefined) void navigate(pathOfRecipe(recipeId));
  }

  if (isHere) return <RecipeForm asksToAdd={list?.add === "propose"} onDone={done} />;
  return (
    <div ref={view} className="contents">
      <div className="page-head">
        <h1 tabIndex={-1}>Recipes</h1>
      </div>
      <FoodNav />
      <PageMessage message={news?.at === RECIPES_PATH ? news.message : null} takesFocus />
      <NoConnection />
      {other !== null && <OtherRecipe whose={other} />}
      {list && list.add !== "refuse" && other === null && (
        <button
          type="button"
          data-opens="new"
          onClick={() => {
            say(RECIPES_PATH, null);
            open.open("new", null);
          }}
          className="btn btn-primary btn-lg"
        >
          New Recipe
        </button>
      )}
      {!list && <p role="status" className="meta">Loading…</p>}
      {list?.recipes.length === 0 && <Empty icon="food">No Recipes yet. A name is enough to begin with, and the Ingredients and the steps can be pasted from a message.</Empty>}
      {list && list.recipes.length > 0 && (
        <>
          <label className="field">
            <span>Find a Recipe</span>
            <input type="search" autoComplete="off" enterKeyHint="search" placeholder="A name or an Ingredient" value={search} onChange={(e) => look(e.target.value)} className="input" />
          </label>
          <Found recipes={list.recipes} search={search} />
        </>
      )}
    </div>
  );
}

function Found({ recipes, search }: { recipes: RecipeRow[]; search: string }) {
  // The field goes first, and the rows follow.
  const wanted = useDeferredValue(search);
  const found = useMemo(() => findRecipes(recipes, wanted), [recipes, wanted]);
  const isSearch = wanted.trim() !== "";
  return (
    <>
      <p role="status" className="meta">
        {found.length === 0 ? "No Recipe has these words." : `${found.length} ${found.length === 1 ? "Recipe" : "Recipes"}${isSearch ? " found" : ""}`}
      </p>
      {found.length > 0 && (
        <ul aria-label="Recipes" className="list">
          {found.map(({ recipe: { _id, name, servings }, inName }) => {
            const facts = [servings && servingsText(servings), isSearch && !inName && "In the Ingredients"].filter(Boolean).join(" · ");
            return (
              <li key={_id}>
                <Link to={pathOfRecipe(_id)} className="row">
                  <span className="row-main">
                    <span dir="auto" className="row-title">
                      {name}
                    </span>
                    {facts && <span className="meta subline"> {facts}</span>}
                  </span>
                  <span aria-hidden="true" className="chev">
                    ›
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
