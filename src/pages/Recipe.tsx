import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { PageMessage, type Message } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";
import { CookJump } from "./CookJump";
import { useFormOnPage } from "./openForm";
import { cookingText, pathOfRecipe, pathToList, RECIPES_PATH, useOpenRecipe, useOtherRecipe, useRecipePages, type Recipe } from "./openRecipe";
import { OtherRecipe, RecipeForm } from "./RecipeForm";
import { RecipeSource } from "./RecipeSource";
import { hasLines, RecipeText } from "./RecipeText";
import { ScreenOn } from "./ScreenOn";
import { useShoppingChanges } from "./shoppingChanges";
import { Waiting } from "./Task";
import { WishForThis } from "./WishForThis";

// One Recipe, to cook with: read from an arm's length on a phone beside the stove. As
// for a Project, only the page has its name: not the address, the document or the
// history.
export function RecipePage({ viewer }: { viewer: Doc<"members"> }) {
  const { id = "" } = useParams();
  return <Content key={id} id={id} viewer={viewer} />;
}

function Content({ id, viewer }: { id: string; viewer: Doc<"members"> }) {
  const open = useOpenRecipe();
  const pathname = pathOfRecipe(id);
  const { news, say } = useRecipePages();
  const message = news?.at === pathname ? news.message : null;
  // Not useQuery, which throws: what is typed stays in sight when it fails.
  const queries = useMemo((): RequestForQueries => ({ recipe: { query: api.recipes.recipe, args: { recipeId: id } } }), [id]);
  const live = useQueries(queries).recipe as Recipe | Error | undefined;
  const remove = useMutation(api.recipes.remove);
  const navigate = useNavigate();
  const [isDeleting, setDeleting] = useState(false);
  // The second tap of two would send it again before the page is another one.
  const isSent = useRef(false);
  const { isHere, isShown, view } = useFormOnPage(open, id);

  // What came of the last change is news until the Member goes to another page.
  useEffect(() => () => say(pathname, null), []);

  function done(message: string, recipeId?: string) {
    if (!isShown.current) return;
    const to = recipeId === undefined ? pathname : pathOfRecipe(recipeId);
    say(to, message);
    if (to !== pathname) void navigate(to, { replace: true });
  }

  async function deleteIt({ name, version, remove: may }: Recipe) {
    const asks = may === "propose";
    if (isSent.current || !window.confirm(asks ? `Ask a Parent to delete the Recipe “${name}”?` : `Delete the Recipe “${name}”? Only the Backup brings it back.`)) return;
    isSent.current = true;
    say(pathname, null);
    // The Recipe goes before the answer is here: the page says so, and no refusal.
    setDeleting(!asks);
    try {
      const { status } = await remove({ recipeId: id, version });
      if (!isShown.current) return;
      if (status === "proposed") say(pathname, "Sent to a Parent as a Proposal.");
      else {
        say(RECIPES_PATH, `The Recipe “${name}” was deleted.`);
        void navigate(RECIPES_PATH, { replace: true });
      }
    } catch (err) {
      if (isShown.current) say(pathname, { lost: userMessage(err) });
      setDeleting(false);
    }
    isSent.current = false;
  }

  if (isHere) {
    return (
      <section className="page">
        <RecipeForm live={live} onDone={done} />
      </section>
    );
  }
  if (isDeleting || live === undefined) {
    return (
      <section className="page">
        <Waiting>{isDeleting ? "Deleting…" : "Loading…"}</Waiting>
      </section>
    );
  }
  if (live instanceof Error) {
    return (
      <section className="page">
        <div className="page-head">
          <h1>Recipe</h1>
        </div>
        <PageMessage message={message} takesFocus />
        <p role="alert" className="refusal">{live instanceof ConvexError ? userMessage(live) : "This Recipe could not load. Try again in a moment."}</p>
      </section>
    );
  }
  return (
    <section className="page page-columns">
      <div ref={view} className="contents">
        <RecipeView
          recipe={live}
          viewer={viewer}
          message={message}
          onEdit={() => {
            say(pathname, null);
            open.open(id, live);
          }}
          onDelete={() => void deleteIt(live)}
        />
      </div>
    </section>
  );
}

// Who added it, when that is not the viewer.
function addedText({ addedBy, byAgent }: Recipe, viewer: Doc<"members">): string {
  if (!addedBy) return byAgent ? "Added by the Family Agent" : "";
  if (byAgent) return addedBy._id === viewer._id ? "Added by your Agent" : `Added by ${addedBy.name}'s Agent`;
  return addedBy._id === viewer._id ? "" : `Added by ${addedBy.name}`;
}

function RecipeView({ recipe, viewer, message, onEdit, onDelete }: { recipe: Recipe; viewer: Doc<"members">; message: Message | null; onEdit: () => void; onDelete: () => void }) {
  const { say } = useShoppingChanges();
  const other = useOtherRecipe(recipe._id);
  const { name, link, ingredients, steps } = recipe;
  const headings = { Ingredients: useRef<HTMLHeadingElement>(null), Steps: useRef<HTMLHeadingElement>(null) };
  const facts = [cookingText(recipe), addedText(recipe, viewer)].filter(Boolean).join(" · ");
  return (
    <>
      <div className="page-head">
        <h1 dir="auto" tabIndex={-1}>{name}</h1>
      </div>
      {facts && <p className="meta">{facts}</p>}
      {link && <RecipeSource link={link} />}
      <PageMessage message={message} takesFocus />
      <NoConnection />
      {recipe.mayList && hasLines(ingredients) && (
        <Link to={pathToList(recipe._id)} onClick={() => say(null)} className="btn btn-primary btn-lg">
          Put it on the Shopping List
        </Link>
      )}
      <ScreenOn />
      <div className="columns">
        <div className="col">
          <RecipeText name="Ingredients" text={ingredients} headingRef={headings.Ingredients} />
        </div>
        <div className="col">
          <RecipeText name="Steps" text={steps} asTyped headingRef={headings.Steps} />
        </div>
      </div>
      {hasLines(ingredients) && hasLines(steps) && <CookJump headings={headings} />}
      {recipe.change !== "refuse" && <WishForThis recipeId={recipe._id} name={name} />}
      {/* Whoever may change it, or ask for that, may do the same to delete it. */}
      {recipe.change !== "refuse" && other !== null && <OtherRecipe whose={other} />}
      {recipe.change !== "refuse" && (
        <div className="btn-row">
          {other === null && (
            <button type="button" data-opens={recipe._id} onClick={onEdit} className="btn btn-secondary btn-lg">
              Change
            </button>
          )}
          <button type="button" onClick={onDelete} className="btn btn-danger btn-lg">
            {recipe.remove === "propose" ? "Ask a Parent to delete it" : "Delete"}
          </button>
        </div>
      )}
    </>
  );
}
