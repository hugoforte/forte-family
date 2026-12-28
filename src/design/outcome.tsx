import { useState, type ReactElement } from "react";
import { userMessage } from "../lib/errors";
import { PageMessage, type Message } from "./changedSince";

// What came of the last press on a row of a list, and where that row stood. It is said
// there, and has the focus when the row went with it: so the next row is one key away, and
// a long page does not jump.
export type Place = { list: string; at: number };
export type Outcome = Place & { message: Message };

// One press at a time: `press` answers with what to say. Buttons are aria-disabled
// meanwhile, because a disabled one would lose the focus.
export function useOutcome() {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [isBusy, setBusy] = useState(false);
  const say = (place: Place, message: Message) => setOutcome({ ...place, message });

  async function run(place: Place, press: () => Promise<Message>): Promise<void> {
    if (isBusy) return;
    setOutcome(null);
    setBusy(true);
    try {
      say(place, await press());
    } catch (err) {
      say(place, { lost: userMessage(err) });
    } finally {
      setBusy(false);
    }
  }
  return { outcome, isBusy, say, run };
}

// The rows of a list with it among them. All are one array with their keys: a row that
// went to another one would lose what is open in it.
export function withOutcome(list: string, rows: readonly ReactElement[], outcome: Outcome | null): ReactElement[] {
  if (outcome?.list !== list) return [...rows];
  const said = (
    <li key="outcome">
      <PageMessage message={outcome.message} takesFocus />
    </li>
  );
  return [...rows.slice(0, outcome.at), said, ...rows.slice(outcome.at)];
}
