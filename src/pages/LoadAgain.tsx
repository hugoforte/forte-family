import { saysToLoadAgain } from "../lib/errors";
import { loadAnew } from "../lib/signedOut";
import { useUnsavedForms } from "./openForms";

// Under a refusal that says so: an app on the Home Screen has no button of its own to load it
// again. What is typed on any page would go with it, and not every browser asks.
export const LoadAgain = ({ said }: { said: string | null }) => (saysToLoadAgain(said) ? <LoadAgainButton /> : null);

export function LoadAgainButton() {
  const { unsaved, what } = useUnsavedForms();
  return (
    <button type="button" onClick={() => (!unsaved || window.confirm(`Load the page again? ${what}`)) && loadAnew()} className="btn btn-secondary btn-inline shrink-0">
      Load the page again
    </button>
  );
}
