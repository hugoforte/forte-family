import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "convex/react";
import { parseLine } from "../../convex/lib/familyMeetingRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { userMessage } from "../lib/errors";
import { byAgentText } from "../lib/meetings";
import { cameOf, MakeTask, TaskForm, TaskMark, useActionHere } from "./MeetingTasks";
import { linkTo, useCalls, useMeetingPage, useRoom } from "./meetingRoom";
import { OnItsWay } from "./OnItsWay";
import { NOT_ADDED, ONE_FORM, useMeeting, useMeetingForms, useOpenLine, type MeetingItem, type MeetingTasks, type ShownLine, type Unsent } from "./openMeeting";

// The lines of a Meeting, Minutes and Decisions, as somebody wrote them. No name is
// with them. Whoever may change one has a button for it, which makes a form of its row.

const Line = ({ kind, text }: Pick<ShownLine, "kind" | "text">) => (
  <>
    {kind === "decision" && <strong className="decision-mark">Decision</strong>}
    <span dir="auto">{text}</span>
  </>
);

export function ByAgent({ item }: { item: Pick<MeetingItem, "key" | "isWordless" | "isGone"> | undefined }) {
  const text = byAgentText(item);
  return text ? <p className="meta">{text}.</p> : null;
}

// In a Parents' Meeting, of what a Child wrote for the Parents, and of what was taken out of
// the Family Meeting.
export function StaysThere({ item }: { item: MeetingItem | undefined }) {
  if (!item?.from && !item?.stays) return null;
  return (
    <p className="meta">
      {item.from && <>From <span dir="auto">{item.from}</span>. </>}It stays under “For the Parents first”, so whoever wrote it does not see that you talked about it. Take it off there once you told them.
    </p>
  );
}

// `mayAny` for whoever may change some lines, whether or not one of these is among them, and
// `mayMake` for whoever may make a Task of each. `tasks` is what came of the lines of this
// Meeting.
type LinesProps = { label: string; meeting: string; place: string; lines: readonly ShownLine[]; mayAny: boolean; mayMake: boolean; tasks: MeetingTasks | null | undefined; unsent?: readonly Unsent[]; isWordless?: boolean };

export function Lines({ label, meeting, place, lines, mayAny, mayMake, tasks, unsent = [], isWordless = false }: LinesProps) {
  const { form, open } = useOpenLine();
  const { isUnsaved, close } = useMeetingForms();
  const { say, problem } = useMeeting();
  const makes = useActionHere(meeting, place);
  const page = useMeetingPage();
  const opens = useRef<HTMLButtonElement>(null);
  // Which lines this Member may change is a sign of who wrote them, and a phone lies on the
  // table for all to see: so that shows after a press, and until one is picked.
  const [isChanging, setIsChanging] = useState(false);
  const isFormHere = form?.opened?.meeting === meeting && form.opened.place === place;
  useFocusAfterForm(opens, isFormHere);
  // The form stays when its row goes.
  const isFormAlone = isFormHere && !lines.some(({ key }) => key === form.whose);
  // One that the server has is not said twice.
  const waits = unsent.filter(({ key, error }) => error === null && !lines.some((line) => line.key === key));
  // In one list, so that a line which arrives keeps its row, and the form in it.
  const rows: { line: ShownLine; isWaiting: boolean }[] = [...lines.map((line) => ({ line, isWaiting: false })), ...waits.map((line) => ({ line, isWaiting: true }))];
  const isActionAlone = makes !== undefined && !rows.some(({ line }) => line.key === makes);
  if (rows.length === 0 && !isFormAlone && !isActionAlone) return null;

  function change(line: ShownLine) {
    if (isUnsaved) return say({ problem: { at: line.key, text: ONE_FORM } });
    close();
    say(null);
    setIsChanging(false);
    open(line.key, { ...line, _id: line.key, meeting, place, page });
  }

  return (
    <div>
      <ul aria-label={label} className="list lines">
        {rows.map(({ line, isWaiting }) =>
          isFormHere && form.whose === line.key ? (
            <li key={line.key} className="item-form">
              <LineForm now={line.version === undefined ? undefined : line} isWordless={isWordless} hasTask={cameOf(tasks, line.key)} />
            </li>
          ) : (
            <li key={line.key} className="item-row">
              <span className="item-text">
                <span id={`line-${line.key}`}>
                  <Line {...line} />
                </span>
                {isWaiting && <OnItsWay />}
                <TaskMark tasks={tasks} line={line.key} />
              </span>
              {isChanging && line.version !== undefined && (
                <button type="button" aria-describedby={`line-${line.key}`} onClick={() => change(line)} className="btn btn-quiet btn-accent">
                  Change
                </button>
              )}
              {(makes === line.key || (mayMake && !isChanging)) && <MakeTask tasks={tasks} meeting={meeting} place={place} line={line} />}
              {problem?.at === line.key && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
            </li>
          ),
        )}
        {isFormAlone && (
          <li className="item-form">
            <LineForm now={undefined} isWordless={isWordless} hasTask={false} />
          </li>
        )}
        {isActionAlone && (
          <li className="item-form">
            <TaskForm tasks={tasks} isGone />
          </li>
        )}
      </ul>
      {mayAny && lines.length > 0 && !isFormHere && makes === undefined && (
        <button ref={opens} type="button" aria-expanded={isChanging} onClick={() => setIsChanging(!isChanging)} className="btn btn-quiet btn-accent btn-inline">
          {isChanging ? "Done with changing" : "Change a line"}
        </button>
      )}
      {isChanging && lines.every(({ version }) => version === undefined) && <p className="meta">You wrote none of these. A Parent can change them.</p>}
    </div>
  );
}

// The form took the place of the button that led to it, which gets the focus back. Whoever
// went on elsewhere by then stays there.
function useFocusAfterForm(opens: { current: HTMLElement | null }, isFormHere: boolean) {
  const was = useRef(isFormHere);
  useEffect(() => {
    const isClosed = was.current && !isFormHere;
    was.current = isFormHere;
    if (!isClosed || document.activeElement !== document.body) return;
    (opens.current ?? document.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: opens.current !== null });
  }, [opens, isFormHere]);
}

// Changes a line in the place of its row. `now` is the line as it is now, and absent once
// this Member cannot change it any more. A Task that came of it has words of its own.
function LineForm({ now, isWordless, hasTask }: { now: ShownLine | undefined; isWordless: boolean; hasTask: boolean }) {
  const { form, change, settle, load, close } = useOpenLine();
  const { say } = useMeeting();
  const send = useMutation(useCalls().changeLine);
  const remove = useMutation(useCalls().deleteLine);
  const { opened, typed, saving, error, loads } = form!;
  const { key, version, meeting } = opened!;
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), [loads]);

  // Whoever goes on elsewhere before the answer may type something else by then: that stays
  // as it is, and only a refusal is said there.
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => void (isShown.current = false);
  }, []);

  async function run(sendIt: () => Promise<unknown>, what: "changed" | "deleted") {
    if (saving) return;
    try {
      change({ saving: true, error: null });
      await sendIt();
      settle(opened!, null);
      if (isShown.current) say({ news: { at: "line", text: `The line is ${what}.` } });
    } catch (err) {
      settle(opened!, userMessage(err));
      if (!isShown.current) say({ problem: { at: "line", text: `The line is not ${what}: ${userMessage(err)}` } });
    }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    void run(async () => await send({ meeting, key, version: version!, ...parseLine({ kind: typed.isDecision ? "decision" : "minute", text: typed.text }) }), "changed");
  }
  function deleteIt() {
    if (!saving && window.confirm(`Delete this line for good?${hasTask ? " Its Task stays, with the words in it." : ""}`)) void run(async () => await remove({ meeting, key, version: version! }), "deleted");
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
      {hasTask && <p className="meta">Its Task stays as it is. You can change that under Tasks.</p>}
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
// under way: it is not lost, and whoever wrote it decides. So does whoever was changing a
// line on this page when that Meeting ended.
export function LeftOver({ now }: { now: string | undefined }) {
  const { draft, hasDraft, unsent, tryAgain, letGo, add } = useMeeting();
  const { form, unsaved, close } = useOpenLine();
  const { past } = useRoom();
  const lines = unsent.filter(({ meeting, error }) => error !== null || meeting !== now);
  const isDraftLeft = hasDraft && draft?.meeting !== now;
  const changing = unsaved && form?.opened?.page === "now" && form.opened.meeting !== now ? form : null;
  if (lines.length === 0 && !isDraftLeft && !changing) return null;
  return (
    <div className="card warn">
      <p role="status" className="row-title">{now === undefined ? "This is not in the Meeting yet." : "This is not in what the Meeting wrote down."}</p>
      <ul aria-label="Not added yet" className="list">
        {isDraftLeft && (
          <li className="stack">
            <span dir="auto" id="left-draft" className="event-text">{draft!.text}</span>
            <span className="meta">{NOT_ADDED}</span>
            <div className="btn-row">
              <button type="button" aria-describedby="left-draft" onClick={() => add("minute")} className="btn btn-secondary">Add it</button>
              <button type="button" aria-describedby="left-draft" onClick={() => add("decision")} className="btn btn-secondary">Add it as a Decision</button>
              <button type="button" aria-describedby="left-draft" onClick={() => letGo("draft")} className="btn btn-secondary">Let go of it</button>
            </div>
          </li>
        )}
        {changing && (
          <li className="stack">
            <span dir="auto" id="left-change" className="event-text">{changing.typed.text}</span>
            <span className="meta">You were changing a line to this, and did not save it.</span>
            <div className="btn-row">
              <Link {...linkTo(past(changing.opened!.meeting))} aria-describedby="left-change" className="btn btn-secondary">Go to the line</Link>
              <button type="button" aria-describedby="left-change" onClick={close} className="btn btn-secondary">Let go of it</button>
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
                  {kind === "minute" && (
                    <button type="button" aria-describedby={`left-${key}`} onClick={() => tryAgain(key, "decision")} className="btn btn-secondary">Add it as a Decision</button>
                  )}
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
