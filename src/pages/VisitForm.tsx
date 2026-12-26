import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { MAX_NOTE, parseVisit, VISIT_KINDS } from "../../convex/lib/visitRules";
import type { Ask } from "../../convex/lib/visits";
import { LoadedCurrent, SaveProblem, type Notify } from "../design/changedSince";
import { NoConnection, type Person } from "../design/healthUi";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { fromLocalInput } from "../lib/time";
import { nameOf, timeOf, WhoSees } from "./ObservationFields";
import { useOpenVisit, type TypedVisit, type Visit } from "./openVisit";
import { VisitText } from "./VisitText";

// From here on the form says how long the note is.
const NEARLY = 1800;
const PROPOSED = "Sent to a Parent as a Proposal.";

// The one form of a Visit: to add it, to change it, and to write what came of
// it. What is typed lives above the page (openVisit.tsx).
export function VisitForm({ viewer, person, people, onDone }: { viewer: Doc<"members">; person: Person; people: Person[]; onDone: Notify }) {
  const { form: open, unsaved, change, load, close } = useOpenVisit();
  const form = open!;
  const { opened, typed, saving, error } = form;
  const add = useMutation(api.health.addVisit);
  const edit = useMutation(api.health.editVisit);
  const remove = useMutation(api.health.removeVisit);
  const now = useNow();
  const isChild = viewer.role === "child";
  const hint = useId();

  // The Visit as it is now, and what the Child asked about it. Not useQuery,
  // which throws: what is typed stays in sight when either fails.
  const visitId = opened?._id;
  const queries = useMemo(
    (): RequestForQueries => (visitId ? { live: { query: api.health.visit, args: { visitId } }, asked: { query: api.health.visitsAsked, args: { memberId: person._id } } } : {}),
    [visitId, person._id],
  );
  const { live, asked } = useQueries(queries) as { live?: Visit | Error; asked?: Ask[] | Error };
  const current = live && !(live instanceof Error) ? live : opened;
  const changed = current !== null && opened !== null && current.version !== opened.version;
  const gone = live instanceof ConvexError && !saving;
  const theirs = !isChild && Array.isArray(asked) && asked.some((ask) => ask.visitId === visitId);

  // Opened a moment ago, or shown again to a Member who had left it.
  const [kept] = useState(unsaved);
  const heading = useRef<HTMLHeadingElement>(null);
  const note = useRef<HTMLTextAreaElement>(null);
  // It opens at its top, wherever the lists were scrolled to. The button that
  // opened it is gone: the heading takes the focus, not the first field, which
  // would bring up a phone's keyboard over the form.
  useEffect(() => {
    window.scrollTo(0, 0);
    (form.toNote && !kept ? note : heading).current?.focus();
  }, []);

  const type = (what: Partial<TypedVisit>) => change({ typed: { ...typed, ...what } });

  async function run(send: () => Promise<{ status: string }>, done: string) {
    change({ saving: true, error: null });
    try {
      const { status } = await send();
      close();
      onDone(status === "proposed" ? PROPOSED : status === "unchanged" ? "Nothing changed." : done);
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    let fields;
    try {
      fields = parseVisit({ kind: typed.kind, with: typed.with, at: timeOf(typed.when, opened?.at, "Say when the Visit is"), note: typed.note });
    } catch (err) {
      change({ error: userMessage(err) });
      return;
    }
    // The version the form opened with, so a change made while it is open is
    // refused rather than overwritten.
    if (opened) void run(() => edit({ visitId: opened._id, version: opened.version, ...fields }), "Visit saved.");
    else void run(() => add({ memberId: person._id, ...fields }), person.isMe ? "Visit added." : `Visit added for ${nameOf(person, people)}.`);
  }

  function cancel() {
    if (unsaved && !window.confirm("Leave this without saving what you wrote?")) return;
    close();
  }

  function deleteIt() {
    if (!window.confirm(isChild ? "Ask a Parent to delete this Visit?" : "Delete this Visit?")) return;
    const asSeen = { visitId: opened!._id, version: opened!.version };
    void run(() => remove(asSeen), "Visit deleted.");
  }

  const title = `${opened ? "Edit a Visit" : "Add a Visit"}${opened && !person.isMe ? ` for ${nameOf(person, people)}` : ""}`;
  const at = fromLocalInput(typed.when);
  const isComing = at === undefined || at > now;
  const length = typed.note.trim().length;
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label={title} className="form gap-4">
        <div className="card gap-4">
          {form.loads > 0 && <LoadedCurrent key={form.loads} changed={changed} />}
          {kept && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not save it yet.</p>}
          {!opened && people.length > 1 && (
            <label className="field">
              <span>Whose</span>
              <select value={person._id} onChange={(e) => change({ whose: e.target.value })} disabled={saving} className="select">
                {people.map((p) => (
                  <option key={p._id} value={p._id}>
                    {nameOf(p, people)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="field-row">
            <label className="field">
              <span>What</span>
              <select value={typed.kind} onChange={(e) => type({ kind: e.target.value })} disabled={saving} className="select">
                {Object.entries(VISIT_KINDS).map(([kind, name]) => (
                  <option key={kind} value={kind}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>With whom</span>
              <input autoComplete="off" value={typed.with} onChange={(e) => type({ with: e.target.value })} readOnly={saving} className="input" />
            </label>
          </div>
          <label className="field">
            <span>When</span>
            <input type="datetime-local" autoComplete="off" value={typed.when} onChange={(e) => type({ when: e.target.value })} readOnly={saving} className="input" />
          </label>
          <div className="flex flex-col gap-2">
            <label className="field">
              <span>What came of it</span>
              <textarea
                ref={note}
                rows={6}
                autoComplete="off"
                value={typed.note}
                onChange={(e) => type({ note: e.target.value })}
                readOnly={saving}
                aria-describedby={hint}
                className="textarea"
              />
            </label>
            {/* It counts, and never cuts off what is typed or pasted: that would lose it without a word. */}
            <p id={hint} className="meta">
              {isComing ? "This can wait until after the Visit. Until then it can hold what to ask." : "What was said, and what comes next."}
              {length > NEARLY && ` ${length.toLocaleString("en-US")} of ${MAX_NOTE.toLocaleString("en-US")} characters.`}
            </p>
          </div>
          {theirs && !gone && (
            <p className="form-msg status-msg lost-msg">{nameOf(person, people)} asked for a change to this Visit, which waits in Proposals. Saving yours ends it.</p>
          )}
          {gone ? (
            <div className="card warn">
              <p role="alert" className="meta">
                <strong className="row-title">This Visit is gone.</strong> It was deleted while you were editing it. What you wrote is still here: add it as a new Visit, or cancel.
              </p>
              <button type="button" onClick={() => change({ opened: null, error: null })} className="btn btn-secondary btn-block">
                Make it a new Visit
              </button>
            </div>
          ) : (
            <SaveProblem what="Visit" changed={changed} pending={saving} error={error} onLoad={() => current && load(current)}>
              {current && <VisitText visit={current} now={now} />}
            </SaveProblem>
          )}
          <NoConnection saving={saving} />
          <div className="btn-row">
            {!gone && (
              <button type="submit" aria-disabled={saving} className="btn btn-primary btn-lg">
                {saving ? "Saving…" : isChild ? "Send to a Parent" : opened ? "Save" : "Add"}
              </button>
            )}
            <button type="button" disabled={saving} onClick={cancel} className="btn btn-secondary btn-lg">
              Cancel
            </button>
          </div>
          {opened && !gone && (
            <div>
              <button type="button" disabled={saving} onClick={deleteIt} className="btn btn-danger btn-inline">
                {isChild ? "Ask a Parent to delete it" : "Delete"}
              </button>
            </div>
          )}
          {isChild && <p className="meta">A Parent looks at it first. Nothing changes until a Parent says yes.</p>}
        </div>
        <WhoSees viewer={viewer} person={person} people={people} />
      </form>
    </>
  );
}
