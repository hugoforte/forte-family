import { useState } from "react";
import { useConvexConnectionState } from "convex/react";
import { useIsOffline } from "../design/WhileConnected";
import { saysToLoadAgain } from "../lib/errors";
import { loadAnew } from "../lib/signedOut";
import { useUnsavedForms } from "./openForms";

// Under a refusal that says so: an app on the Home Screen has no button of its own to load it
// again. What is typed on any page would go with it, and not every browser asks.
export const LoadAgain = ({ said }: { said: string | null }) => (saysToLoadAgain(said) ? <LoadAgainButton /> : null);

export function LoadAgainButton() {
  const { unsaved, what } = useUnsavedForms();
  const { hasInflightRequests } = useConvexConnectionState();
  const isOffline = useIsOffline();
  const [isPressed, setPressed] = useState(false);
  const lost = unsaved ? what : hasInflightRequests ? "Something is still on its way, and may not be saved." : null;

  function press() {
    setPressed(true);
    // Nothing of the app is kept on the device, so it would leave an empty page.
    if (isOffline) return;
    if (lost === null || window.confirm(`Load the page again? ${lost}`)) loadAnew();
  }
  return (
    <>
      <button type="button" onClick={press} className="btn btn-secondary btn-inline shrink-0">
        Load the page again
      </button>
      {isPressed && isOffline && <p role="status" className="form-msg status-msg lost-msg">No connection. The page can be loaded again once there is one.</p>}
    </>
  );
}
