import { useEffect, useRef, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { parseAgendaItem, type ShownTo } from "../../convex/lib/meetingRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { userMessage } from "../lib/errors";
import { ASKED, useAgenda, useOpenAgendaItem, type ListedItem } from "./openAgenda";

const SAVE: Record<ShownTo, string> = { everyone: "Save, everyone sees it", parents: "Save, only the Parents see it" };

// Changes an Agenda Item in the place of its row. Each of the two buttons says who sees it
// then. `now` is the Item as it is now, and absent once it cannot be changed any more.
export function AgendaForm({ now, asks }: { now: ListedItem | undefined; asks: boolean }) {
  const { form, change, load, close } = useOpenAgendaItem();
  const { say } = useAgenda();
  const send = useMutation(api.meetings.change);
  const { opened, typed, saving, error, loads } = form!;
  const { key, version, shownTo: was } = opened!;
  const field = useRef<HTMLTextAreaElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  useEffect(() => field.current?.focus(), [loads]);

  async function save(shownTo: ShownTo) {
    if (saving) return;
    try {
      const fields = parseAgendaItem({ text: typed.text, shownTo });
      change({ saving: true, error: null });
      const { status } = await send({ key, version: version!, ...fields });
      close();
      say({ news: { at: key, text: status === "proposed" ? ASKED : shownTo === "everyone" ? "Saved. Everyone sees it." : "Saved. Only the Parents see it." } });
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  }

  const isGone = now === undefined && !saving;
  const changed = now !== undefined && now.version !== version;
  const others: ShownTo = was === "everyone" ? "parents" : "everyone";
  return (
    <form onSubmit={(e: FormEvent) => e.preventDefault()} autoComplete="off" aria-label="Change what you wrote" className="form">
      {loads > 0 && <LoadedCurrent key={loads} changed={changed} />}
      <label className="field">
        <span>What you want to talk about</span>
        <textarea
          ref={field}
          rows={3}
          dir="auto"
          value={typed.text}
          onChange={(e) => change({ typed: { text: e.target.value } })}
          onKeyDown={(e) => {
            // It is one line, and no key alone decides who sees it.
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            buttons.current?.focus();
          }}
          readOnly={saving}
          className="textarea"
        />
      </label>
      {isGone ? (
        <p role="alert" className="form-msg alert-msg">This cannot be changed any more: somebody moved it or took it off meanwhile. What you wrote is not saved.</p>
      ) : (
        <SaveProblem what="Agenda Item" changed={changed} pending={saving} error={error} onLoad={() => now && load({ ...now, _id: key })}>
          <p dir="auto" className="meta">{now?.text}</p>
          {now && now.shownTo !== was && <p className="meta">{now.shownTo === "everyone" ? "Everyone sees it." : "Only the Parents see it."}</p>}
        </SaveProblem>
      )}
      <div ref={buttons} role="group" aria-label="Save, and who sees it" tabIndex={-1} className="section">
        {!isGone && !changed && (
          <>
            <button type="button" aria-disabled={saving} onClick={() => void save(was)} className="btn btn-primary btn-block">
              {saving ? "Saving…" : SAVE[was]}
            </button>
            <button type="button" aria-disabled={saving} onClick={() => void save(others)} className="btn btn-secondary btn-block">
              {SAVE[others]}
            </button>
          </>
        )}
        <button type="button" onClick={close} disabled={saving} className="btn btn-secondary btn-block">
          Cancel
        </button>
      </div>
      {!isGone && (
        <p className="meta">{was === "everyone" ? "Once only the Parents see it, they also see that it is from you." : "For everyone it has no name. The Parents know already that it is from you."}</p>
      )}
      {asks && !isGone && <p className="meta">A Parent looks at it first, and sees that it is from you.</p>}
    </form>
  );
}
