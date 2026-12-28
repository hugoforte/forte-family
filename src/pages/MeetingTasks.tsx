import { useEffect, useId, useRef, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { firstName as first, namesMember } from "../../convex/lib/namesInWords";
import { dayOf } from "../../convex/lib/repeat";
import { MAX_TASK_TITLE } from "../../convex/lib/taskRules";
import { PageMessage } from "../design/changedSince";
import { NamesLost, useMembers } from "../design/familyNames";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { longDay, meetingDay, nextTime } from "../lib/meetings";
import { dueInSentence, isLate, type Due } from "../lib/tasks";
import { deviceTimeZone, fromDateInput } from "../lib/time";
import { useCalls, useMeetingPage, useRoom, useWayBack } from "./meetingRoom";
import { OnItsWay } from "./OnItsWay";
import { keepNoWordsAsk, ONE_FORM, useMeeting, useMeetingForms, useOpenAction, type By, type Goes, type LookedBack, type MeetingTasks } from "./openMeeting";

// The Action Items of a Family Meeting: a line that becomes a Task of somebody by some day,
// what came of the lines, and how those of the last Meetings stand. What everyone at the
// table reads never says of a Member that something is not done: where a name is, there is
// no word of how it stands, and where that is, there is no name (ADR-0021). Those of a
// Parents' Meeting are Tasks of the Parents, which no Child sees (ADR-0023).

const pathOf = (id: string) => `/tasks/task/${id}`;
const byDay = (task: Due, now: number): string => {
  const due = dueInSentence(task, now, deviceTimeZone());
  return due && `, by ${due}`;
};

// --- On the line that it came of. ----------------------------------------------------------

type Tasks = MeetingTasks | null | undefined;
const taskOf = (tasks: Tasks, line: string) => tasks?.tasks.find((task) => task.line === line);
const isAsked = (tasks: Tasks, line: string): boolean => tasks?.asked.some((ask) => ask.line === line) === true;
export const cameOf = (tasks: Tasks, line: string): boolean => taskOf(tasks, line) !== undefined || isAsked(tasks, line);

export function TaskMark({ tasks, line }: { tasks: Tasks; line: string }) {
  const now = useNow();
  const task = taskOf(tasks, line);
  if (task) return <span className="meta subline">Task for {`${task.who ?? "Anyone"}${byDay(task, now)}`}</span>;
  return isAsked(tasks, line) ? <span className="meta subline">A Task waits for a Parent, under Proposals</span> : null;
}

type OfLine = { tasks: Tasks; meeting: string; place: string; line: { key: string; text: string } };

// Whether the form is open here, for a line at this place of the page.
export function useActionHere(meeting: string, place: string): string | undefined {
  const { form } = useOpenAction();
  return form?.opened?.meeting === meeting && form.opened.place === place ? form.whose : undefined;
}

// The button for it, the same for everyone who may add a Task, whoever wrote the line, and
// then the form.
export function MakeTask({ tasks, meeting, place, line: { key, text } }: OfLine) {
  const { open } = useOpenAction();
  const { isUnsaved, close } = useMeetingForms();
  const { say } = useMeeting();
  const page = useMeetingPage();
  if (useActionHere(meeting, place) === key) return <TaskForm tasks={tasks} />;
  if (!tasks || tasks.add === "refuse" || cameOf(tasks, key)) return null;
  function press() {
    if (isUnsaved) return say({ problem: { at: key, text: ONE_FORM } });
    close();
    say(null);
    open(key, { _id: key, text, meeting, place, page });
  }
  return (
    <button type="button" data-makes={key} aria-describedby={`line-${key}`} onClick={press} className="btn btn-quiet btn-accent">
      Make a Task
    </button>
  );
}

const TITLE = "What is to do?";

// For whom, by when, and what, with an answer to each before anybody presses. The phone can
// lie on the table, so it says a name where another form says "Me". `isGone` once the line
// is not there any more.
export function TaskForm({ tasks, isGone = false }: { tasks: Tasks; isGone?: boolean }) {
  const { form, change, settle, close } = useOpenAction();
  const { say } = useMeeting();
  const { isParents } = useRoom();
  const viewer = useQuery(api.members.viewer, {});
  const { members: everyone, isLost } = useMembers();
  const members = isParents ? everyone?.filter(({ role }) => role === "parent") : everyone;
  const make = useMutation(useCalls().makeTask);
  const frame = useRef<HTMLFormElement>(null);
  const [whoId, whenId] = [useId(), useId()];
  const now = useNow();
  const { opened, typed, saving, error } = form!;
  const { _id: line, meeting } = opened!;
  // Not in the field, which would open the keyboard over the names.
  useEffect(() => frame.current?.focus(), []);

  const today = dayOf(now, deviceTimeZone());
  const next = nextTime(tasks?.days, now);
  const dueDay = { next: next.day, tomorrow: today + 1, none: undefined, other: fromDateInput(typed.day) }[typed.by];
  const who = members?.find(({ _id }) => _id === typed.assigneeId);
  const asks = tasks?.add === "propose" || (viewer?.role === "child" && typed.assigneeId !== "" && typed.assigneeId !== viewer._id);
  const isNamed = namesMember(typed.title, everyone?.map(({ name }) => name) ?? []);
  // Without the names nothing is added: the form could not say whether one is in the words.
  const isKnown = Boolean(viewer && members && tasks);
  // While it is on its way that is this one.
  const isMade = !saving && cameOf(tasks, line);
  const isOver = isMade || ((isGone || tasks === null) && !saving);
  const type = (what: Partial<typeof typed>) => saving || change({ typed: { ...typed, ...what }, error: null });

  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving || isOver || !isKnown) return;
    const title = typed.title.trim();
    if (title === "") return change({ error: "Write what is to do" });
    if (typed.by === "other" && dueDay === undefined) return change({ error: "Say by which day" });
    if (typed.assigneeId !== "" && !who) return change({ error: "Whoever you chose is not in the Family any more. Say again who does it" });
    const whom = `${who?.name ?? "Anyone"}${byDay({ dueDay }, now)}`;
    change({ saving: true, error: null });
    try {
      const made = await make({ meeting, line, title, ...(who && { assigneeId: who._id }), ...(dueDay !== undefined && { dueDay }) });
      settle(opened!, null);
      if (made.status === "applied") say({ news: { at: "task", text: `It is a Task for ${whom}.`, made: { meeting, task: made.task } } });
      else say({ news: { at: "task", text: made.status === "proposed" ? `A Parent is asked: it waits under Proposals. After a yes it is a Task for ${whom}.` : "Somebody made a Task of this line a moment before, so there is one." } });
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Task could not be made in a Meeting");
      settle(opened!, userMessage(err));
    }
  }
  // The button that led here gets the focus back.
  function cancel() {
    flushSync(close);
    (document.querySelector<HTMLElement>(`[data-makes="${line}"]`) ?? document.querySelector<HTMLElement>("h1"))?.focus();
  }

  const isAlike = (name: string) => members!.filter((other) => first(other.name) === first(name)).length > 1;
  const people = [{ _id: "", name: "Anyone" }, ...(members ?? []).map(({ _id, name }) => ({ _id: _id as string, name: isAlike(name) ? name : first(name) }))];
  const days: [By, string][] = [["next", next.isMeeting ? "The next Meeting" : "In a week"], ["tomorrow", "Tomorrow"], ["none", "No day"], ["other", "Another day"]];
  const choice = (isPicked: boolean, text: string, pick: () => void) => (
    <button key={text} type="button" aria-pressed={isPicked} aria-disabled={saving} onClick={pick}>
      {text}
    </button>
  );
  return (
    <form ref={frame} tabIndex={-1} onSubmit={(e) => void save(e)} autoComplete="off" aria-label="Make a Task" className="form action-form">
      <div className="field">
        <span id={whoId}>Who does it?</span>
        {members ? (
          <div role="group" aria-labelledby={whoId} className="seg">
            {people.map(({ _id, name }) => choice(typed.assigneeId === _id, name, () => type({ assigneeId: _id })))}
          </div>
        ) : isLost ? (
          <NamesLost stops={!isOver && "No Task can be added without them."} />
        ) : (
          <p role="status" className="meta">Loading…</p>
        )}
      </div>
      <div className="field">
        <span id={whenId}>By when?</span>
        <div role="group" aria-labelledby={whenId} className="seg">
          {days.map(([by, name]) => choice(typed.by === by, name, () => type({ by })))}
        </div>
        {typed.by === "other" && <input type="date" aria-label="By which day" value={typed.day} onChange={(e) => type({ day: e.target.value })} readOnly={saving} className="input" />}
        {dueDay !== undefined && <p className="meta">By {longDay(dueDay)}</p>}
      </div>
      <label className="field">
        <span>{TITLE}</span>
        {/* No longest length here, which would cut off without a word what the line says. */}
        <textarea
          rows={3}
          dir="auto"
          value={typed.title}
          onChange={(e) => type({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
          readOnly={saving}
          className="textarea"
        />
      </label>
      {/* No answer of the Meeting has a name with how a Task stands. These words could. */}
      {isNamed && <p className="meta">There is a name in it. The next Meeting shows these words and whether it is done, so say who does it above, and not here.</p>}
      {typed.title.trim().length > MAX_TASK_TITLE && <p className="meta">A Task has at most {MAX_TASK_TITLE} characters. Say it shorter.</p>}
      {isOver ? (
        <p role="alert" className="form-msg alert-msg">
          {isMade ? "Somebody made a Task of this line meanwhile, so there is one." : "This line cannot become a Task here any more. You can still add the Task under Tasks."}
        </p>
      ) : (
        <p className="meta">
          {isParents ? "Every Parent sees the Task, and no Child." : asks ? "A Parent looks at it first. Then everyone sees the Task." : "Everyone sees the Task."} It says that {viewer ? first(viewer.name) : "you"} added it, and nothing of who wrote the line.
        </p>
      )}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <div className="btn-row by-words">
        {!isOver && (
          <button type="submit" aria-disabled={saving || !isKnown} className="btn btn-primary">
            {saving ? "Saving…" : !isKnown && !isLost ? "Loading…" : asks ? "Ask for the Task" : "Add the Task"}
          </button>
        )}
        <button type="button" onClick={cancel} disabled={saving} className="btn btn-secondary">
          Cancel
        </button>
      </div>
      {saving && <OnItsWay />}
    </form>
  );
}

// The form of a Meeting that is over by now, on the page of the one that is under way: what
// somebody wrote in it is not lost, and can still become a Task for a while.
export function LeftTask({ now }: { now: string | undefined }) {
  const { form, unsaved } = useOpenAction();
  const { news } = useMeeting();
  const opened = form?.opened;
  const isLeft = opened != null && opened.page === "now" && opened.meeting !== now && unsaved;
  const tasks = useQuery(useCalls().tasks, isLeft ? { meeting: opened.meeting } : "skip");
  if (isLeft) {
    return (
      <div className="card warn">
        <p role="status" className="row-title">The Meeting is over, and this is not a Task yet.</p>
        <TaskForm tasks={tasks} />
      </div>
    );
  }
  return now === undefined && news?.at === "task" ? <TaskNews /> : null;
}

// What came of it, and for as long as that is said the way back.
export function TaskNews() {
  const { news, problem, run, running } = useMeeting();
  const takeBack = useMutation(useCalls().takeBackTask);
  const isRunning = running?.what === "takeBack";
  const made = news?.at === "task" ? news.made : undefined;
  return (
    <>
      <PageMessage message={news?.at === "task" ? news.text : null} takesFocus />
      {(made || isRunning) && (
        <button type="button" aria-disabled={running !== null} onClick={() => made && void run({ at: "task", what: "takeBack" }, () => takeBack(made), "The Task is taken back.")} className="btn btn-secondary btn-inline">
          {isRunning ? "Saving…" : "Take it back"}
        </button>
      )}
      {problem?.at === "task" && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
    </>
  );
}

// --- When its words go. ----------------------------------------------------------------------

// For a Parent, in the Meeting and later. The Tasks that came of it go only when this Parent
// says so, because somebody may need one.
export function NoWords({ at, meeting, item, goes, stays = false, help }: { at: string; meeting: string; item: string; goes: Goes | undefined; stays?: boolean; help?: string }) {
  const { run, running } = useMeeting();
  const { isParents } = useRoom();
  const keepNoWords = useMutation(useCalls().keepNoWords);
  const came = goes !== undefined && goes.tasks.length + goes.asks.length > 0;
  const button = (what: string, text: string, keepsTasks: boolean) => (
    <button
      type="button"
      aria-disabled={running !== null || !goes}
      aria-describedby={help}
      onClick={() => goes && window.confirm(keepNoWordsAsk(goes, keepsTasks, { isParents, stays })) && void run({ at, what }, () => keepNoWords({ meeting, item, tasks: goes.tasks.map(({ id }) => id), asks: goes.asks, keepsTasks }))}
      className="btn btn-danger btn-inline"
    >
      {running?.at === at && running.what === what ? "Saving…" : goes ? text : "Loading…"}
    </button>
  );
  return (
    <>
      {button("words", came ? "Keep no words, but keep its Tasks" : "Keep no words of this", true)}
      {came && button("wordsAndTasks", "Keep no words, and delete its Tasks", false)}
    </>
  );
}

// --- What came of the whole Meeting. ----------------------------------------------------------

// In the order in which it was said, and not by whom it is: nobody has a list here.
export function WhoDoesWhat({ tasks, level }: { tasks: Tasks; level: "h2" | "h3" }) {
  const now = useNow();
  if (!tasks || tasks.tasks.length + tasks.asked.length === 0) return null;
  return (
    <>
      {level === "h3" ? <h3 className="row-title">Who does what</h3> : <h2>Who does what</h2>}
      {tasks.tasks.length > 0 && (
        <ul aria-label="Who does what" className="list lines">
          {tasks.tasks.map(({ id, title, ...task }) => (
            <li key={id} className="stack">
              <TaskLink id={id} title={title} />
              <span className="meta">{`${task.who ?? "Anyone"}${byDay(task, now)}`}</span>
            </li>
          ))}
        </ul>
      )}
      {tasks.asked.length > 0 && <p className="meta">{tasks.asked.length === 1 ? "One more Task waits" : `${tasks.asked.length} more Tasks wait`} for a Parent, under Proposals.</p>}
    </>
  );
}

// The way back from there is to this page (AppShell.tsx): the Meeting goes on meanwhile.
export function TaskLink({ id, title }: { id: string; title: string }) {
  const back = useWayBack();
  return (
    <Link to={pathOf(id)} state={back} dir="auto" className="action-link">
      {title}
    </Link>
  );
}

// --- What the next one begins with. ------------------------------------------------------------

// What the last Meeting said that somebody would do. What is done comes first, no name is
// with any of it, and nothing counts them.
export function LookBack({ back }: { back: LookedBack }) {
  const now = useNow();
  const zone = deviceTimeZone();
  const those = (stands: string) => back.tasks.filter((task) => task.stands === stands);
  const when = (task: Due): string => {
    const due = dueInSentence(task, now, zone);
    return due && (isLate(task, now, zone) ? `It was for ${due}` : `For ${due}`);
  };
  const [done, open, chores] = [those("done"), those("open"), those("chore")];
  const part = (name: string, tasks: typeof done, say?: (task: Due) => string) =>
    tasks.length > 0 && (
      <div className="section">
        <h3 className="row-title">{name}</h3>
        <ul aria-label={name} className="list lines">
          {tasks.map(({ id, title, ...task }) => (
            <li key={id} className="stack">
              <TaskLink id={id} title={title} />
              {say?.(task) && <span className="meta">{say(task)}</span>}
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <>
      <p className="meta">From the {back.isSeveral ? "Meetings since" : "Meeting on"} {meetingDay(back.startedAt, now)}.</p>
      {part("Done", done)}
      {part("Still open", open, when)}
      {part("A Chore now", chores)}
      {open.length > 0 && <p className="meta">What is still open can get help, another day, or be let go. A press on it leads there.</p>}
    </>
  );
}
