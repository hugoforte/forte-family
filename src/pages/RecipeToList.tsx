import { useMemo } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { needsSomething } from "../lib/recipeLines";
import { AtHome, AtHomePage, ONLY_AT_ACT } from "./AtHome";
import { pathToList } from "./openRecipe";

// What one Recipe needs, on its way to the Shopping List.
export function RecipeToList() {
  const { id = "" } = useParams();
  return (
    <AtHomePage from={pathToList(id)}>
      <Things id={id} />
    </AtHomePage>
  );
}

function Things({ id }: { id: string }) {
  const recipe = useQuery(api.recipes.recipe, { recipeId: id });
  const list = useQuery(api.shopping.list, {});
  const ingredients = recipe?.ingredients ?? "";
  const sources = useMemo(() => [{ ingredients, times: 1 }], [ingredients]);
  if (!recipe || !list) return <p role="status" className="meta">Loading…</p>;
  if (!recipe.mayList) return ONLY_AT_ACT;
  if (!needsSomething(ingredients)) return <p className="meta">This Recipe has no Ingredients yet.</p>;
  return (
    <AtHome whose={recipe._id} from={pathToList(recipe._id)} sources={sources} list={list}>
      <p className="meta">
        Tick what is at home. The rest of “<bdi>{recipe.name}</bdi>” goes on the Shopping List.
      </p>
    </AtHome>
  );
}
