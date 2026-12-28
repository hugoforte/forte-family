import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { IMPROVE, isFixedPlace, LOOK_BACK } from "../../convex/lib/familyMeetingRules";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { meetingDay, placeName } from "../lib/meetings";
import { Fold } from "./Fold";
import { Lines } from "./MeetingLines";
import { NoWords, TaskNews, WhoDoesWhat } from "./MeetingTasks";
import { MEETINGS_PATH, useAgenda } from "./openAgenda";
import { goesWith, MEETING_NOW_PATH, useMeeting, useMeetingForms, type Goes, type MeetingRecord, type MeetingTasks } from "./openMeeting";

// A Family Meeting that is over: what it decided first, and what was said behind a button.
// Every Member reads it, and a Parent alone changes it.
export function PastMeeting() {
  const { id } = useParams();
  return (
    <section className="page">
      {/* Another Meeting is another page. */}
      <ShowErrorMessage key={id}>
        <Content id={id!} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ id }: { id: string }) {
  const { running, news, leave } = useMeeting();
  useEffect(() => leave, [leave]);
  const { opened, isSaving } = useMeetingForms();
  // Once it is deleted this page is about to go, and asks for it no more.
  const [isDeleted, setIsDeleted] = useState(false);
  const isDeleting = isDeleted || running?.what === "deleteAll" || running?.what === "undo";
  const record = useQuery(api.familyMeeting.record, isDeleting ? "skip" : { meeting: id });
  const tasks = useQuery(api.familyMeeting.tasks, isDeleting ? "skip" : { meeting: id });
  const now = useNow();
  const [isOpen, setIsOpen] = useState(opened?.meeting === id);
  if (record === undefined) {
    return (
      <>
        <h1 tabIndex={-1}>Family Meeting</h1>
        <p role="status" className="meta">{isDeleting ? "Deleting…" : "Loading…"}</p>
      </>
    );
  }
  const decided = record.lines.filter(({ kind }) => kind === "decision");
  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1}>Family Meeting</h1>
        <p className="lede">{meetingDay(record.startedAt, now)}</p>
      </div>
      <NoConnection saving={(running !== null || isSaving) && "Not sent yet: there is no connection. It is sent as soon as there is one: keep this page open."} />
      {record.isOn && (
        <Link to={MEETING_NOW_PATH} className="btn btn-primary btn-block">
          It is under way: go to the Meeting
        </Link>
      )}
      <div className="section">
        <h2>What we decided</h2>
        {decided.length === 0 ? (
          <p className="meta">No Decision is written down.</p>
        ) : (
          <ul aria-label="What we decided" className="list lines">
            {decided.map(({ key, place, text }) => (
              <li key={key} className="stack">
                <span dir="auto">{text}</span>
                <span dir="auto" className="meta cut">{placeName(place, record.items)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {tasks && tasks.tasks.length + tasks.asked.length > 0 && (
        <div className="section">
          <WhoDoesWhat tasks={tasks} level="h2" />
        </div>
      )}
      <Fold name="What we talked about" isOpen={isOpen} onToggle={setIsOpen}>
        <Said record={record} tasks={tasks} />
        <TaskNews />
        {news?.at === "line" && <p role="status" className="form-msg status-msg">{news.text}</p>}
      </Fold>
      <p className="meta">No line says who wrote it. {record.mayChange ? "Only a Parent can change what is here." : record.isOn ? "" : "If something should not stay here, tell a Parent: a Parent can change or delete it."}</p>
      {record.mayChange && <Delete id={id} hasTasks={Boolean(tasks?.tasks.length)} onDeleted={() => setIsDeleted(true)} />}
    </>
  );
}

type Tasks = MeetingTasks | null | undefined;

function Said({ record, tasks }: { record: MeetingRecord; tasks: Tasks }) {
  const { opened } = useMeetingForms();
  const now = useNow();
  const mayMake = record.mayChange || (record.mayMakeUntil !== undefined && now < record.mayMakeUntil);
  // Where a form is open stays too, when its line and what that was about are gone by now.
  const formAt = opened?.meeting === record.id ? opened.place : undefined;
  const written = (at: string) => (formAt === at || record.lines.some(({ place }) => place === at) ? [at] : []);
  const items = record.items.map(({ key }) => key);
  const isGone = formAt !== undefined && !isFixedPlace(formAt) && !items.includes(formAt);
  const places = [...written(LOOK_BACK), ...items, ...(isGone ? [formAt] : []), ...written(IMPROVE)];
  if (places.length === 0) return <p className="meta">Nothing.</p>;
  return places.map((place) => {
    const item = record.items.find(({ key }) => key === place);
    const isWordless = item?.isWordless === true;
    const lines = record.lines.filter((line) => line.place === place);
    return (
      <div key={place} data-at={place} className="card">
        <h3 dir="auto" className="row-title event-text">{placeName(place, record.items) ?? "What you were writing"}</h3>
        {isWordless && <p className="meta">We keep no words of this.</p>}
        <Lines label="What we wrote down" meeting={record.id} place={place} lines={lines} mayAny={record.mayChange} mayMake={mayMake} tasks={tasks} isWordless={isWordless} />
        {record.mayChange && item && !isWordless && <ItemOptions meeting={record.id} item={place} hasLines={lines.length > 0} goes={goesWith(tasks, place, lines)} />}
      </div>
    );
  });
}

function ItemOptions({ meeting, item, hasLines, goes }: { meeting: string; item: string; hasLines: boolean; goes: Goes | undefined }) {
  const { run, running, problem } = useMeeting();
  const bringBack = useMutation(api.familyMeeting.bringBack);
  return (
    <div className="agenda-options">
      {!hasLines && (
        <button type="button" aria-disabled={running !== null} onClick={() => void run({ at: item, what: "back" }, () => bringBack({ meeting, item }))} className="btn btn-secondary btn-inline">
          {running?.at === item && running.what === "back" ? "Saving…" : "Put it back on the agenda"}
        </button>
      )}
      <NoWords at={item} meeting={meeting} item={item} goes={goes} />
      {problem?.at === item && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
    </div>
  );
}

const TASKS_STAY = " The Tasks that came of it stay, under Tasks.";
const UNDO = "Delete this Meeting and what was written in it, and put all that it was about back on the agenda?";
const DELETE = "Delete this Meeting for good, with its Decisions and all that it was about? The Backups of the app still have it for up to 30 nights.";

function Delete({ id, hasTasks, onDeleted }: { id: string; hasTasks: boolean; onDeleted: () => void }) {
  const { run, running, problem } = useMeeting();
  const { closeOf } = useMeetingForms();
  const { say } = useAgenda();
  const remove = useMutation(api.familyMeeting.remove);
  const navigate = useNavigate();
  async function press(what: "undo" | "deleteAll") {
    if (running || !window.confirm(`${what === "undo" ? UNDO : DELETE}${hasTasks ? TASKS_STAY : ""}`)) return;
    await run({ at: "delete", what }, async () => {
      const done = await remove({ meeting: id, keepsItems: what === "undo" });
      // A line of it that was being changed, or made a Task, is gone too.
      closeOf(id);
      say({ news: { at: "meeting", text: what === "undo" ? "The Meeting is deleted, and what it was about is on the agenda again." : "The Meeting is deleted." } });
      onDeleted();
      void navigate(MEETINGS_PATH, { replace: true });
      return done;
    });
  }
  return (
    <div className="section">
      <h2>Delete this Meeting</h2>
      <p className="meta">Did somebody only try it out? Then put everything back, as if there had been no Meeting.</p>
      <button type="button" onClick={() => void press("undo")} className="btn btn-secondary btn-block">
        Put everything back on the agenda
      </button>
      <button type="button" onClick={() => void press("deleteAll")} className="btn btn-danger btn-inline">
        Delete it for good
      </button>
      {problem?.at === "delete" && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
    </div>
  );
}
