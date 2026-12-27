import { usePlanChanges } from "./planChanges";
import { PlanSaid } from "./PlanSaid";

// On the page of a Recipe: "this one, some day", for whoever plans.
export function WishForThis({ recipeId, name }: { recipeId: string; name: string }) {
  const { wish } = usePlanChanges();
  return (
    <div className="section">
      <button type="button" onClick={() => wish({ food: { kind: "recipe", recipeId }, name })} className="btn btn-secondary btn-lg">
        Wish for this
      </button>
      <PlanSaid />
    </div>
  );
}
