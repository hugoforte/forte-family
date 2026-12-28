import { useEffect, useRef, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { aisleName, OTHER, type Aisle } from "../../convex/lib/aisles";
import { parseItem } from "../../convex/lib/shoppingRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { userMessage } from "../lib/errors";
import { SubmitButton } from "./openForm";
import { useOpenItem } from "./openItem";
import { useShoppingChanges, type OpenItem } from "./shoppingChanges";

// Changes an Item in the place of its row, puts it in another Aisle, or takes it off
// the list. `now` is the Item as it is now, and absent once it is not to buy any more.
export function ItemForm({ now, order }: { now: OpenItem | undefined; order: readonly Aisle[] }) {
  const { form, change, load, close } = useOpenItem();
  const { say } = useShoppingChanges();
  const edit = useMutation(api.shopping.change);
  const takeOff = useMutation(api.shopping.takeOff);
  const { opened, typed, saving, error, loads } = form!;
  const { _id: itemId, version, listedAt, name: was } = opened!;
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => name.current?.focus(), [loads]);

  async function run(send: () => Promise<{ status: string }>, done: string) {
    change({ saving: true, error: null });
    try {
      const { status } = await send();
      close();
      say({ news: status === "proposed" ? "Sent to a Parent as a Proposal." : done });
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  }

  // With an Aisle it is saved in that one, which is then right the next time too.
  function save(aisle?: Aisle) {
    if (saving) return;
    try {
      const fields = parseItem(typed);
      void run(() => edit({ itemId, version, ...fields, ...(aisle && { aisle }) }), `“${fields.name}” is ${aisle ? `under ${aisleName(aisle)}` : "saved"}.`);
    } catch (err) {
      change({ error: userMessage(err) });
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    save();
  }

  const type = (what: Partial<typeof typed>) => change({ typed: { ...typed, ...what } });
  const isGone = now === undefined && !saving;
  return (
    <form onSubmit={submit} autoComplete="off" aria-label={`Change ${was}`} className="form">
      {loads > 0 && <LoadedCurrent key={loads} changed={now !== undefined && now.version !== version} />}
      <div className="field-row">
        <label className="field">
          <span>Item</span>
          <input ref={name} value={typed.name} onChange={(e) => type({ name: e.target.value })} readOnly={saving} enterKeyHint="done" className="input" />
        </label>
        <label className="field">
          <span>Amount (optional)</span>
          <input value={typed.amount} onChange={(e) => type({ amount: e.target.value })} readOnly={saving} enterKeyHint="done" className="input" />
        </label>
      </div>
      {isGone ? (
        <p role="alert" className="form-msg alert-msg">“{was}” is not to buy any more: somebody got it or took it off meanwhile. What you wrote is not saved.</p>
      ) : (
        <SaveProblem what="Item" changed={now !== undefined && now.version !== version} pending={saving} error={error} onLoad={() => now && load(now)}>
          <p className="meta">{now && [now.name, now.amount].filter(Boolean).join(" · ")}</p>
        </SaveProblem>
      )}
      <div className="btn-row">
        {!isGone && <SubmitButton saving={saving}>Save</SubmitButton>}
        <button type="button" onClick={close} disabled={saving} className="btn btn-secondary">
          Cancel
        </button>
      </div>
      {now && (
        <div role="group" aria-label="Save it in another Aisle" className="section">
          <p className="meta">Aisle: one press saves it there, also for the next time.</p>
          <div className="chips">
            {[...order, OTHER as Aisle].map((aisle) => (
              <button key={aisle} type="button" aria-pressed={aisle === now.aisle} aria-disabled={saving} onClick={() => save(aisle)} className={`btn ${aisle === now.aisle ? "btn-primary" : "btn-secondary"}`}>
                {aisleName(aisle)}
              </button>
            ))}
          </div>
        </div>
      )}
      {!isGone && (
        <button type="button" disabled={saving} onClick={() => void run(() => takeOff({ itemId, version, listedAt }), `“${was}” is off the list.`)} className="btn btn-danger btn-inline">
          Take it off the list
        </button>
      )}
    </form>
  );
}
