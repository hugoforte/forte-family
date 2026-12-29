import { useId, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { PARTS, type Part } from "../../convex/lib/familyMeetingRules";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { PART_NAMES, WEEK_NAME } from "../lib/meetings";
import { LoadAgain } from "./LoadAgain";

export const MEETING_PARTS_PATH = "/meetings/parts";

const SAYS: Record<Part, string> = {
  coming: "Tasks for everyone that are due today or in the next 7 days. It does not say whose they are, but the words of one may have a name. One like that is left out when it is for a time today.",
  late: "The newest Tasks for everyone whose day is over, at most five. It does not say whose they are, and one that has the first name of a Member in its words is left out.",
  chores: "That a Parent has something to confirm or to give. It does not say what, whose, or how much. In a small Family the others may guess who it is about.",
  meals: "The Meals from today to the same day next week, and at most five Wishes. It does not say who eats, who planned a Meal or whose Wish it is, but the words of one may have a name. In a small Family the others may guess whose Wish it is.",
  shopping: "How many things are on it.",
};

// A Parent chooses which Standing Items the Family Meeting has.
export function MeetingParts({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <div className="page-head">
        <h1 tabIndex={-1}>What the Meeting shows</h1>
      </div>
      <ShowErrorMessage>{viewer.role === "parent" ? <Switches /> : <p className="lede">Only a Parent chooses what the Family Meeting shows.</p>}</ShowErrorMessage>
    </section>
  );
}

function Switches() {
  const saved = useQuery(api.meetingParts.settings, {});
  const send = useMutation(api.meetingParts.change);
  // What was picked and is not saved yet.
  const [picked, setPicked] = useState<Partial<Record<Part, boolean>>>({});
  const [isSaved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  if (!saved) return <p role="status" className="meta">Loading…</p>;
  const isSaving = Object.keys(picked).length > 0;

  async function change(part: Part, isOn: boolean) {
    setPicked((now) => ({ ...now, [part]: isOn }));
    setError(null);
    try {
      await send({ part, isOn });
      setSaved(true);
    } catch (err) {
      setError(userMessage(err));
    }
    // But for one that was picked again meanwhile.
    setPicked(({ [part]: last, ...others }) => (last === undefined || last === isOn ? others : { ...others, [part]: last }));
  }

  return (
    <>
      <p className="lede">After what you all brought, the Family Meeting comes to “{WEEK_NAME}”. It fills itself from the rest of the app.</p>
      <NoConnection saving={isSaving} />
      <fieldset className="card gap-4">
        <legend className="sr-only">What it shows</legend>
        {PARTS.map((part) => (
          <div key={part} className="flex flex-col gap-1">
            <label className="check">
              <input type="checkbox" checked={picked[part] ?? !saved.off.includes(part)} onChange={(e) => void change(part, e.target.checked)} aria-describedby={`${id}-${part}`} />
              {PART_NAMES[part]}
            </label>
            <p id={`${id}-${part}`} className="meta">{SAYS[part]}</p>
          </div>
        ))}
        {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
        <LoadAgain said={error} />
        {!error && (isSaving || isSaved) && <p role="status" className="form-msg status-msg">{isSaving ? "Saving…" : "Saved."}</p>}
      </fieldset>
      <p className="meta">Your phone shows no more there than that of a Child, because it may lie on the table. Somebody sees less when Access is Off for them. A part with nothing in it is not there. The Parents&apos; Meeting has none of this.</p>
    </>
  );
}
