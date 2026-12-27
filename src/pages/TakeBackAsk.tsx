import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { PROPOSAL_ANSWERED } from "../../convex/lib/accessRules";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";

// Beside what a Child asked for and no Parent answered yet: the Child takes it
// back. `name` tells it from the others on the page, `isReport` says that a
// report goes with it, and `isEvent` that it is about the Calendar. This button
// leaves the page when the ask is taken back or answered, so `onTakenBack` says
// which it was, or takes the focus. It gets nothing to say first, so that the
// same words twice are news both times.
export function TakeBackAsk({ proposalId, name, isReport = false, isEvent = false, onTakenBack }: { proposalId: string; name: string; isReport?: boolean; isEvent?: boolean; onTakenBack: (message: string) => void }) {
  const fromHealth = useMutation(api.health.takeBackAsk);
  const fromCalendar = useMutation(api.calendar.takeWish);
  const [taking, setTaking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function takeItBack() {
    if (taking) return;
    const after = isReport ? "The report is deleted with its file, and no Parent sees it any more." : "No Parent sees it any more. You can ask again.";
    if (!window.confirm(`Take this back: ${name}? ${after}`)) return;
    setError(null);
    onTakenBack("");
    setTaking(true);
    (isEvent ? fromCalendar : fromHealth)({ proposalId })
      .then(() => onTakenBack(`Taken back: ${name}.`))
      .catch((err: unknown) => {
        const why = userMessage(err);
        if (why === PROPOSAL_ANSWERED) onTakenBack(`Not taken back: ${name}. ${why}`);
        else setError(why);
      })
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
