import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { parseLine } from "../../convex/lib/familyMeetingRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { useIsLost } from "../design/healthUi";
import { userMessage } from "../lib/errors";
import { useMeeting, useOpenLine, type ShownLine, type Unsent } from "./openMeeting";
import { LATE_MS } from "./shoppingChanges";

// The lines of a Family Meeting, Minutes and Decisions, as somebody wrote them. No name is
// with them. Whoever may change one has a button for it, which makes a form of its row.

const Line = ({ kind, text }: Pick<ShownLine, "kind" | "text">) => (
  <>
    {kind === "decision" && <strong className="decision-mark">Decision</strong>}
    <span dir="auto">{text}</span>
  </>
);

// A phone learns only after a while that its connection is gone. So this says "not sent"
// as soon as an answer takes long.
function OnItsWay() {
  const [isLate, setIsLate] = useState(false);
  const isLost = useIsLost();
  useEffect(() => {
    const timer = setTimeout(() => setIsLate(true), LATE_MS);
    return () => clearTimeout(timer);
  }, []);
  return <span className="meta subline">{isLate || isLost ? "Not sent yet" : "Saving…"}</span>;
}

// `mayAny` for whoever may change some lines, whether or not one of these is among them.
type LinesProps = { label: string; meeting: string; place: string; lines: readonly ShownLine[]; mayAny: boolean; unsent?: readonly Unsent[]; isWordless?: boolean };

export function Lines({ label, meeting, place, lines, mayAny, unsent = [], isWordless = false }: LinesProps) {
  const { form, unsaved, open } = useOpenLine();
  const { say, problem } = useMeeting();
  const { pathname: page } = useLocation();
  const list = useRef<HTMLUListElement>(null);
  // Which lines this Member may change is a sign of who wrote them, and a phone lies on the
  // table for all to see: so that shows after a press.
  const [isChanging, setIsChanging] = useState(false);
  const isFormHere = form?.opened?.meeting === meeting && form.opened.place === place;
  useFocusAfterForm(list, isFormHere ? form.whose : undefined);
  // The form stays when its row goes.
  const isFormAlone = isFormHere && !lines.some(({ key }) => key === form.whose);
  // One that the server has is not said twice.
  const waits = unsent.filter(({ key, error }) => error === null && !lines.some((line) => line.key === key));
  if (lines.length + waits.length === 0 && !isFormAlone) return null;

  function change(line: ShownLine) {
    if (unsaved && form?.whose !== line.key) return say({ problem: { at: line.key, text: "Save or cancel the other line that you are changing first." } });
    say(null);
    open(line.key, { ...line, _id: line.key, meeting, place, page });
  }

  return (
    <div>
      <ul ref={list} aria-label={label} className="list lines">
        {lines.map((line) =>
          isFormHere && form.whose === line.key ? (
            <li key={line.key} data-item={line.key} className="item-form">
              <LineForm now={line.version === undefined ? undefined : line} isWordless={isWordless} />
            </li>
          ) : (
            <li key={line.key} data-item={line.key} className="item-row">
              <span id={`line-${line.key}`} className="item-text">
                <Line {...line} />
              </span>
              {isChanging && line.version !== undefined && (
                <button type="button" data-opens="line" aria-describedby={`line-${line.key}`} onClick={() => change(line)} className="btn btn-quiet btn-accent">
                  Change
                </button>
              )}
              {problem?.at === line.key && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
            </li>
          ),
        )}
        {isFormAlone && (
          <li className="item-form">
            <LineForm now={undefined} isWordless={isWordless} />
          </li>
        )}
        {waits.map((line) => (
          <li key={line.key} className="item-row">
            <span className="item-text">
              <Line {...line} />
              <OnItsWay />
            </span>
          </li>
        ))}
      </ul>
      {mayAny && lines.length > 0 && !isFormHere && (
        <button type="button" aria-expanded={isChanging} onClick={() => setIsChanging(!isChanging)} className="btn btn-quiet btn-accent btn-inline">
          {isChanging ? "Done with changing" : "Change a line"}
        </button>
      )}
      {isChanging && lines.every(({ version }) => version === undefined) && <p className="meta">You wrote none of these. Whoever leads can change them, and a Parent.</p>}
    </div>
  );
}

// The form took the place of the button that opened it, which gets the focus back.
// Whoever went on elsewhere by then stays there.
function useFocusAfterForm(list: { current: HTMLElement | null }, whose: string | undefined) {
  const was = useRef(whose);
  useEffect(() => {
    const closed = whose === undefined ? was.current : undefined;
    was.current = whose;
    if (closed === undefined || document.activeElement !== document.body) return;
    const row = [...(list.current?.querySelectorAll<HTMLElement>("[data-item]") ?? [])].find((one) => one.dataset.item === closed);
    (row?.querySelector<HTMLElement>("[data-opens]") ?? document.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: row !== undefined });
  }, [list, whose]);
}

// Changes a line in the place of its row. `now` is the line as it is now, and absent once
// this Member cannot change it any more.
function LineForm({ now, isWordless }: { now: ShownLine | undefined; isWordless: boolean }) {
  const { form, change, load, close } = useOpenLine();
  const { say } = useMeeting();
  const send = useMutation(api.familyMeeting.changeLine);
  const remove = useMutation(api.familyMeeting.deleteLine);
  const { opened, typed, saving, error, loads } = form!;
  const { key, version, meeting } = opened!;
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), [loads]);

  async function run(sendIt: () => Promise<unknown>, news: string) {
    if (saving) return;
    try {
      change({ saving: true, error: null });
      await sendIt();
      close();
      say({ news: { at: "line", text: news } });
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    void run(async () => await send({ meeting, key, version: version!, ...parseLine({ kind: typed.isDecision ? "decision" : "minute", text: typed.text }) }), "The line is changed.");
  }
  function deleteIt() {
    if (!saving && window.confirm("Delete this line for good?")) void run(async () => await remove({ meeting, key, version: version! }), "The line is deleted.");
  }

  const isGone = now === undefined && !saving;
  const changed = now !== undefined && now.version !== version;
  return (
    <form onSubmit={save} autoComplete="off" aria-label="Change the line" className="form">
      {loads > 0 && <LoadedCurrent key={loads} changed={changed} />}
      <label className="field">
        <span>The line</span>
        <textarea
          ref={field}
          rows={2}
          dir="auto"
          value={typed.text}
          onChange={(e) => change({ typed: { ...typed, text: e.target.value } })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (!isGone && !changed) e.currentTarget.form?.requestSubmit();
          }}
          readOnly={saving}
          className="textarea"
        />
      </label>
      {!isWordless && (
        <label className="check">
          <input type="checkbox" checked={typed.isDecision} disabled={saving} onChange={(e) => change({ typed: { ...typed, isDecision: e.target.checked } })} />
          <span>It is a Decision</span>
        </label>
      )}
      {isGone ? (
        <p role="alert" className="form-msg alert-msg">You cannot change this line any more: somebody deleted it, or the Meeting is over. What you wrote is not saved.</p>
      ) : (
        <SaveProblem what="line" changed={changed} pending={saving} error={error} onLoad={() => now && load({ ...opened!, ...now })}>
          <p className="meta">{now && <Line {...now} />}</p>
        </SaveProblem>
      )}
      <div className="btn-row">
        {!isGone && !changed && (
          <button type="submit" aria-disabled={saving} className="btn btn-primary">
            {saving ? "Saving…" : "Save"}
          </button>
        )}
        <button type="button" onClick={close} disabled={saving} className="btn btn-secondary">
          Cancel
        </button>
      </div>
      {!isGone && !changed && (
        <button type="button" aria-disabled={saving} onClick={deleteIt} className="btn btn-danger btn-inline">
          Delete this line
        </button>
      )}
    </form>
  );
}

// What the server refused, and what was typed or sent for a Meeting that is not the one
// under way: it is not lost, and whoever wrote it decides.
export function LeftOver({ now }: { now: string | undefined }) {
  const { draft, hasDraft, unsent, tryAgain, letGo, add } = useMeeting();
  const lines = unsent.filter(({ meeting, error }) => error !== null || meeting !== now);
  const isDraftLeft = hasDraft && draft?.meeting !== now;
  if (lines.length === 0 && !isDraftLeft) return null;
  return (
    <div className="card warn">
      <p role="status" className="row-title">{now === undefined ? "This is not in the Meeting yet." : "This is not in what the Meeting wrote down."}</p>
      <ul aria-label="Not added yet" className="list">
        {isDraftLeft && (
          <li className="stack">
            <span dir="auto" id="left-draft" className="event-text">{draft!.text}</span>
            <span className="meta">You typed it, and did not add it. It can still go under what it was about.</span>
            <div className="btn-row">
              <button type="button" aria-describedby="left-draft" onClick={() => add("minute")} className="btn btn-secondary">Add it</button>
              <button type="button" aria-describedby="left-draft" onClick={() => letGo("draft")} className="btn btn-secondary">Let go of it</button>
            </div>
          </li>
        )}
        {lines.map(({ key, kind, text, error }) => (
          <li key={key} className="stack">
            <span id={`left-${key}`}>
              <Line kind={kind} text={text} />
            </span>
            {error === null ? (
              <OnItsWay />
            ) : (
              <>
                <span role="alert" className="form-msg alert-msg">{error}</span>
                <div className="btn-row">
                  <button type="button" aria-describedby={`left-${key}`} onClick={() => tryAgain(key)} className="btn btn-secondary">Try again</button>
                  <button type="button" aria-describedby={`left-${key}`} onClick={() => letGo(key)} className="btn btn-secondary">Let go of it</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
