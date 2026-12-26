import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";

// Beside what a Child asked for and no Parent answered yet: the Child takes it
// back. `name` tells it from the others on the page. It goes from the page with
// this button, so `onTakenBack` says what happened, or takes the focus.
export function TakeBackAsk({ proposalId, name, onTakenBack }: { proposalId: string; name: string; onTakenBack: (message: string) => void }) {
  const takeBack = useMutation(api.health.takeBackAsk);
  const [taking, setTaking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function takeItBack() {
    if (taking) return;
    if (!window.confirm(`Take this back: ${name}? No Parent sees it any more. You can ask again.`)) return;
    setError(null);
    setTaking(true);
    takeBack({ proposalId })
      .then(() => onTakenBack(`Taken back: ${name}.`))
      .catch((err: unknown) => setError(userMessage(err)))
      .finally(() => setTaking(false));
  }

  return (
    <div className="stack w-full gap-1">
      <button type="button" aria-disabled={taking} aria-label={taking ? undefined : `Take it back: ${name}`} onClick={takeItBack} className="btn btn-danger btn-inline">
        {taking ? "Taking it back…" : "Take it back"}
      </button>
      {taking && <NoConnection saving="No connection, so it still waits for a Parent. It is taken back as soon as there is one: keep this page open." />}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
    </div>
  );
}
