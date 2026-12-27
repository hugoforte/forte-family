import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { ShowErrorMessage } from "../design/notices";
import { cookingText } from "./openRecipe";
import { RecipeSource } from "./RecipeSource";
import { RecipeText } from "./RecipeText";

// Whether a Proposal would write a Recipe, whose text its summary does not have.
export const writesRecipe = (kind: string) => kind === "recipe.add" || kind === "recipe.change";

// The whole Recipe as it would be after a yes, once the Parent who decides asks for it.
export function RecipeProposal({ proposalId }: { proposalId: string }) {
  const [isShown, setIsShown] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={isShown} onClick={() => setIsShown(!isShown)} className="btn btn-quiet btn-accent">
        {isShown ? "Hide the Recipe" : "Show the Recipe"}
      </button>
      {isShown && (
        <ShowErrorMessage>
          <Asked proposalId={proposalId} />
        </ShowErrorMessage>
      )}
    </>
  );
}

function Asked({ proposalId }: { proposalId: string }) {
  const recipe = useQuery(api.recipes.asked, { proposalId });
  if (!recipe) return <p role="status" className="meta">Loading…</p>;
  const cooking = cookingText(recipe);
  return (
    <div role="group" aria-label="The Recipe as it would be" className="section">
      <p dir="auto" className="row-title">{recipe.name}</p>
      {cooking && <p className="meta">{cooking}</p>}
      {recipe.link && <RecipeSource link={recipe.link} />}
      <RecipeText name="Ingredients" text={recipe.ingredients} />
      <RecipeText name="Steps" text={recipe.steps} asTyped />
    </div>
  );
}
