import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { Doc } from "../../convex/_generated/dataModel";
import { END, IMPROVE, LOOK_BACK, START, WEEK, following, isUnderWay } from "../../convex/lib/familyMeetingRules";
import { PageMessage } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { byAgentText, minutesSoFar, placeName } from "../lib/meetings";
import { ByAgent, LeftOver, Lines, StaysThere } from "./MeetingLines";
import { LeftTask, LookBack, MakeTask, NoWords, TaskForm, TaskMark, TaskNews, useActionHere, WhoDoesWhat } from "./MeetingTasks";
import { useAgenda } from "./openAgenda";
import { linkTo, useCalls, useMeetingPage, useRoom } from "./meetingRoom";
import { goesWith, ONE_FORM, useMeeting, useMeetingForms, useOpenAction, type Goes, type LookedBack, type MeetingItem, type MeetingNow as Now, type MeetingTasks } from "./openMeeting";
import { usePlanChanges } from "./planChanges";
import { LoadingAtTable, PlanSaid } from "./PlanSaid";
import { ScreenOn } from "./ScreenOn";
import { PlanSaidAbove, useWeek, WeekAhead, type Week } from "./WeekAhead";

// The Family Meeting that is under way. Whoever leads moves it on with one thumb, and every
// other phone follows by itself. This page can lie on the table for all to see, also when it
// is a Parent's: so it asks for nothing that not every Member may see (ADR-0021), and the
// tab for Proposals has no number here (MainNav). It is the page of the Parents' Meeting too,
// which ParentsMeeting.tsx opens for a Parent.
export function MeetingNow({ viewer }: { viewer: Doc<"members"> }) {
  const { name } = useRoom();
  const { say } = useAgenda();
  // What somebody took off the agenda on this phone, and its way back, is theirs.
  useEffect(() => say(null), [say]);
  return (
    <section className="page page-columns meeting-now">
      <div className="page-head">
        <h1 tabIndex={-1}>{name}</h1>
      </div>
      <ShowErrorMessage>
        <Content isParent={viewer.role === "parent"} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ isParent }: { isParent: boolean }) {
  const answer = useQuery(useCalls().now, {});
  const { saw, unsent } = useMeeting();
  const { isSaving } = useMeetingForms();
  const isPlanning = usePlanChanges().running.length > 0;
  const time = useNow(String(answer?.lastChangeAt ?? ""));
  // The server says nothing new when six silent hours are over: that is seen here.
  const now = answer && !isUnderWay(answer, time) ? null : answer;
  const id = now?.id;
  useEffect(() => {
    if (id) saw(id);
  }, [id, saw]);
  return (
    <>
      <NoConnection saving={(unsent.some(({ error }) => error === null) || isSaving || isPlanning) && "There is no connection. What you wrote is sent as soon as there is one: keep this page open."} />
      <LeftOver now={id} />
      <LeftTask now={id} />
      {now === undefined ? <LoadingAtTable /> : now === null ? <Over /> : <UnderWay now={now} isParent={isParent} time={time} />}
    </>
  );
}

// --- When none is under way. --------------------------------------------------------------

function Over() {
  const { isParents, past, home } = useRoom();
  const { last: seen, news } = useMeeting();
  const newest = useQuery(useCalls().last, {})?.last;
  // One with nothing in it is not kept.
  const isKept = seen !== null && newest?.id === seen;
  return (
    <div className="section">
      {!isParents && <PlanSaid isAtTable />}
      <p role="status" className="lede">{news?.at === "end" ? news.text : seen ? "The Meeting is over." : "No Meeting is under way."}</p>
      {isKept && (
        <Link {...linkTo(past(seen))} className="btn btn-primary btn-block">
          What we wrote down
        </Link>
      )}
      <Link {...linkTo(home)} className="btn btn-secondary btn-block">
        To the agenda
      </Link>
    </div>
  );
}

// --- While one is. ------------------------------------------------------------------------

// Whether somebody typed something for this Meeting and did not add or save it: it would
// stay behind with nobody to look at it. A form about a line of a past Meeting waits on its
// own page.
function useTyped(meeting: string) {
  const { draft, hasDraft } = useMeeting();
  const { opened, isSaving, isUnsaved, close } = useMeetingForms();
  const isFormHere = opened?.meeting === meeting;
  return {
    formAt: isFormHere ? opened!.place : undefined,
    isTyped: (hasDraft && draft?.meeting === meeting) || (isFormHere && isUnsaved),
    isSaving: isFormHere && isUnsaved && isSaving,
    closeForm: () => void (isFormHere && close()),
  };
}
const TYPED_FIRST = "You typed something and did not add it yet. Add it, or clear it, first.";
const ON_ITS_WAY = "Something you wrote is still on its way. Wait a moment.";

function UnderWay({ now, isParent, time }: { now: Now; isParent: boolean; time: number }) {
  const { draft, hasDraft, letGo } = useMeeting();
  const { formAt, isTyped, isSaving, closeForm } = useTyped(now.id);
  const back = useQuery(useCalls().lookBack, {});
  const { isParents } = useRoom();
  const week = useWeek(!isParents, back);
  const [lookAt, setLookAt] = useState<string | null>(null);
  const name = (place: string | undefined) => (place === undefined ? undefined : placeName(place, now.items));

  // Somebody who types stays where they are, whatever the Meeting goes on to. Whoever leads
  // is where the Meeting is.
  const typing = hasDraft && draft?.meeting === now.id ? draft.place : formAt;
  const looking = now.youLead || lookAt === null || name(lookAt) === undefined ? undefined : lookAt;
  const place = typing ?? looking ?? now.at;
  const isElsewhere = place !== now.at;
  useEffect(() => {
    if (lookAt !== null && (now.youLead || lookAt === now.at)) setLookAt(null);
  }, [lookAt, now.at, now.youLead]);
  // What one of them planned does not stay on this page while all go on.
  const { goOn } = usePlanChanges();
  const wasAt = useRef(now.at);
  useEffect(() => {
    if (wasAt.current !== now.at) goOn();
    wasAt.current = now.at;
  }, [now.at, goOn]);

  function goAlong() {
    // It can still be refused, and then what was typed is there.
    if (isSaving) return;
    if (isTyped && !window.confirm("Let go of what you typed?")) return;
    if (typing !== undefined) {
      letGo("draft");
      closeForm();
    }
    setLookAt(null);
  }

  return (
    <>
      <Leader now={now} time={time} />
      {!isParents && <PlanSaidAbove week={week} isShown={place === WEEK} />}
      <div className="columns">
        <div className="col">
          {isElsewhere && (
            <div className="card warn">
              <p role="status" className="meta">
                {typing === undefined ? "You are looking at something else." : "The Meeting went on. This stays here until you are done."} It is at: <span dir="auto">{name(now.at) ?? "something that is off the agenda"}</span>
              </p>
              <button type="button" aria-disabled={isSaving} onClick={goAlong} className="btn btn-secondary btn-block">
                {isSaving ? "Saving…" : "Back to where we are"}
              </button>
            </div>
          )}
          {/* Said to whoever hears the page, as the others see it change. */}
          {!isElsewhere && <p role="status" className="sr-only">The Meeting is at: {name(now.at) ?? "something that is off the agenda"}</p>}
          <Place key={place ?? "gone"} now={now} isParent={isParent} place={place} back={back} week={week} />
          {now.youLead && <LeadBar now={now} week={week.state} />}
        </div>
        <div className="col">
          <Agenda
            now={now}
            place={place}
            looksBack={Boolean(back) || now.at === LOOK_BACK || place === LOOK_BACK}
            hasWeek={week.state === "some" || now.at === WEEK || place === WEEK}
            onLook={setLookAt}
          />
          <ScreenOn />
        </div>
      </div>
    </>
  );
}

function Leader({ now, time }: { now: Now; time: number }) {
  const { run, running, problem } = useMeeting();
  const lead = useMutation(useCalls().lead);
  return (
    <>
      <div className="section-head">
        {/* Only whoever leads reads the time, so that it hurries nobody. */}
        <p role="status" className="meta">{now.youLead ? "You lead" : now.leader ? `${now.leader} leads` : "Nobody leads now"}</p>
        {now.youLead ? (
          <p className="meta">{minutesSoFar(now.startedAt, time)} so far</p>
        ) : (
          now.mayWrite && (
            <button type="button" aria-disabled={running !== null} onClick={() => void run({ at: "leader", what: "lead" }, () => lead({ meeting: now.id }))} className="btn btn-quiet btn-accent">
              {running?.what === "lead" ? "Saving…" : "I lead now"}
            </button>
          )
        )}
      </div>
      {problem?.at === "leader" && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
    </>
  );
}

// --- What the Meeting is at. -----------------------------------------------------------------

type PlaceProps = { now: Now; isParent: boolean; place: string | undefined; back: LookedBack | null | undefined; week: Week };

function Place({ now, isParent, place, back, week }: PlaceProps) {
  const lines = useQuery(useCalls().lines, place === undefined || place === END ? "skip" : { meeting: now.id, place });
  const tasks = useQuery(useCalls().tasks, { meeting: now.id });
  const { unsent, news, leave } = useMeeting();
  useEffect(() => leave, [leave]);
  if (place === undefined) {
    return (
      <div className="card">
        <p role="status">This is off the agenda now: somebody took it off.</p>
      </div>
    );
  }
  if (place === END) return <TheEnd now={now} tasks={tasks} />;
  const item = now.items.find(({ key }) => key === place);
  const isWordless = item?.isWordless === true;
  const waits = unsent.filter((line) => line.meeting === now.id && line.place === place);
  return (
    <div className="card" data-at={place}>
      <h2 dir="auto" className="meeting-item">{placeName(place, now.items)}</h2>
      <ByAgent item={item} />
      <StaysThere item={item} />
      {place === LOOK_BACK && <WhatWeSaid back={back} mayRead={tasks !== null} />}
      {place === WEEK && <WeekAhead week={week} />}
      {place === IMPROVE && <p className="lede">What went well? What do we want to change?</p>}
      {isWordless && <p className="meta">We keep no words of this.</p>}
      {lines === undefined && <p role="status" className="meta">Loading…</p>}
      {(lines !== undefined || waits.length > 0) && <Lines label="What we wrote down" meeting={now.id} place={place} lines={lines ?? []} mayAny={now.mayWrite} mayMake={now.mayWrite} tasks={tasks} unsent={waits} isWordless={isWordless} />}
      {news?.at === "line" && <PageMessage message={news.text} takesFocus />}
      <TaskNews />
      {now.mayWrite ? <AddLine meeting={now.id} place={place} isWordless={isWordless} mayMake={tasks ? tasks.add !== "refuse" : false} /> : <p className="meta">You can follow here, and not write: a Parent sets that under Access.</p>}
      {item && now.mayWrite && (
        <Options now={now} isParent={isParent} place={place} item={item} hasLines={lines === undefined || lines.length > 0} goes={goesWith(tasks, place, lines)} />
      )}
    </div>
  );
}

function WhatWeSaid({ back, mayRead }: { back: LookedBack | null | undefined; mayRead: boolean }) {
  if (back) return <LookBack back={back} />;
  if (back === undefined) return <p role="status" className="meta">Loading…</p>;
  return <p className="meta">{mayRead ? "Nothing is left of it." : "This is about the Tasks that came of the last Meeting. Your Access to Tasks is Off, so they are not on this phone."}</p>;
}

const ENTER_ADDS_NONE = 'We keep no words of this. Is it a Decision? Then press "Add it as a Decision".';

function AddLine({ meeting, place, isWordless, mayMake }: { meeting: string; place: string; isWordless: boolean; mayMake: boolean }) {
  const { draft, type, add, say, problem } = useMeeting();
  const { open } = useOpenAction();
  const { isUnsaved, close } = useMeetingForms();
  const { isParents } = useRoom();
  const page = useMeetingPage();
  const typed = draft?.meeting === meeting && draft.place === place ? draft.text : "";
  // The line is written down, and the form for its Task is open.
  function addAsTask() {
    if (isUnsaved) return say({ problem: { at: "line", text: ONE_FORM } });
    const line = add(isWordless ? "decision" : "minute");
    if (!line) return;
    close();
    open(line.key, { _id: line.key, text: line.text, meeting, place, page });
  }
  return (
    <form onSubmit={(e) => e.preventDefault()} autoComplete="off" aria-label="Write it down" className="form">
      <label className="field">
        <span>{isWordless ? "What did we decide?" : "Write it down"}</span>
        {/* No longest length here, which would cut off without a word what is pasted. */}
        <textarea
          rows={2}
          dir="auto"
          value={typed}
          onChange={(e) => type({ meeting, place, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            // Somebody may have begun it as a Minute, before the words went.
            if (isWordless) say({ problem: { at: "line", text: ENTER_ADDS_NONE } });
            else add("minute");
          }}
          aria-describedby="line-help"
          className="textarea"
        />
      </label>
      {problem?.at === "line" && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
      <div className="btn-row by-words">
        {!isWordless && (
          <button type="button" onClick={() => add("minute")} className="btn btn-secondary">
            Add it
          </button>
        )}
        <button type="button" onClick={() => add("decision")} className="btn btn-secondary">
          Add it as a Decision
        </button>
        {mayMake && (
          <button type="button" onClick={addAsTask} className="btn btn-secondary">
            Add it as a Task
          </button>
        )}
      </div>
      <p id="line-help" className="meta">
        {isParents ? "Every Parent reads it, now and later, with no name. Write it so that your child could read it one day." : "Everyone reads it, now and later, with no name. Whoever wrote it and the Parents can change it."}
      </p>
    </form>
  );
}

type OptionsProps = { now: Now; isParent: boolean; place: string; item: MeetingItem; hasLines: boolean; goes: Goes | undefined };

// For whoever leads. The words of others go by a Parent alone, who has these also once the
// Meeting is over.
function Options({ now, isParent, place, item: { isTalked, isWordless, stays }, hasLines, goes }: OptionsProps) {
  const { run, running, problem } = useMeeting();
  const [isOpen, setIsOpen] = useState(false);
  const bringBack = useMutation(useCalls().bringBack);
  if (!now.youLead || isWordless) return null;
  return (
    <>
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="btn btn-quiet btn-accent btn-inline">
        {isOpen ? "Close the options" : "Options"}
      </button>
      {isOpen && (
        <div role="group" aria-label="Options" className="section">
          {isParent ? (
            <>
              <NoWords at="item" meeting={now.id} item={place} goes={goes} stays={stays} help="no-words" />
              <p id="no-words" className="meta">{stays ? "Its lines are deleted, and" : "What it says and its lines are deleted."} Decisions stay, with their Tasks.</p>
            </>
          ) : (
            <p className="meta">Should no words of this stay? Ask a Parent: a Parent who leads can delete them, and any Parent once the Meeting is over.</p>
          )}
          {isTalked && !hasLines && (
            <button type="button" aria-disabled={running !== null} onClick={() => void run({ at: "item", what: "back" }, () => bringBack({ meeting: now.id, item: place }))} className="btn btn-secondary btn-inline">
              {running?.what === "back" ? "Saving…" : "We did not talk about it"}
            </button>
          )}
        </div>
      )}
      {problem?.at === "item" && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
    </>
  );
}

// To read out what was decided, and to see what still waits.
function TheEnd({ now, tasks }: { now: Now; tasks: MeetingTasks | null | undefined }) {
  const record = useQuery(useCalls().record, { meeting: now.id });
  const { unsent, problem } = useMeeting();
  const makes = useActionHere(now.id, END);
  const waits = now.items.filter(({ isTalked }) => !isTalked);
  if (record === undefined) return <p role="status" className="meta">Loading…</p>;
  const decided = record.lines.filter(({ kind }) => kind === "decision");
  const isActionAlone = makes !== undefined && !decided.some(({ key }) => key === makes);
  return (
    <div className="card" data-at={END}>
      <h2 className="meeting-item">What we decided</h2>
      {decided.length === 0 ? (
        <p className="meta">No Decision is written down.</p>
      ) : (
        <ul aria-label="What we decided" className="list lines">
          {decided.map(({ key, place, text }) => (
            <li key={key} className="item-row">
              <span className="item-text">
                <span dir="auto" id={`line-${key}`}>{text}</span>
                <span dir="auto" className="meta subline">{placeName(place, record.items)}</span>
                <TaskMark tasks={tasks} line={key} />
              </span>
              {(makes === key || now.mayWrite) && <MakeTask tasks={tasks} meeting={now.id} place={END} line={{ key, text }} />}
              {problem?.at === key && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
            </li>
          ))}
        </ul>
      )}
      {isActionAlone && <TaskForm tasks={tasks} isGone />}
      <TaskNews />
      <WhoDoesWhat tasks={tasks} level="h3" />
      {unsent.some(({ meeting, error }) => meeting === now.id && error === null) && <p className="meta">Something that you wrote is still on its way.</p>}
      {waits.length > 0 && (
        <>
          <h3 className="row-title">Waits for the next Meeting</h3>
          <ul aria-label="Waits for the next Meeting" className="list">
            {waits.map(({ key, text }) => (
              <li key={key} dir="auto">{text}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// --- To move it on. ------------------------------------------------------------------------------

// Under the thumb, above the tabs, wherever the page is scrolled to.
function LeadBar({ now, week }: { now: Now; week: Week["state"] }) {
  const { run, running, problem, say } = useMeeting();
  const goOn = useMutation(useCalls().goOn);
  const end = useMutation(useCalls().end);
  const { isTyped, isSaving, closeForm } = useTyped(now.id);
  const at = now.items.find(({ key }) => key === now.at);
  const waits = at?.isTalked === false;
  // Whether something is in the week ahead is said from here: the server does not know that.
  // Of an Agenda Item that is gone, only the server knows what comes after it, but for when
  // no other one waits.
  const hasWeek = week === "some";
  const isLast = following(now.items, now.at ?? START, true) === WEEK;
  const isWaiting = week === "loading" && (isLast || now.at === undefined);
  const isKnown = now.at === undefined ? isLast && !isWaiting : now.at !== END && !isWaiting;
  const next = isKnown ? placeName(following(now.items, now.at ?? START, hasWeek), now.items) : undefined;

  function press(what: string, send: () => Promise<{ status: string }>) {
    if (isSaving) return say({ problem: { at: "bar", text: ON_ITS_WAY } });
    if (isTyped) return say({ problem: { at: "bar", text: TYPED_FIRST } });
    closeForm();
    return run({ at: what === "end" ? "end" : "bar", what }, send);
  }
  const go = (what: string, isTalked: boolean) => {
    if (!isWaiting) void press(what, () => goOn({ meeting: now.id, step: now.step, isTalked, ...(hasWeek && { hasWeek }) }));
  };
  async function endIt() {
    const status = await press("end", () => end({ meeting: now.id }));
    if (status) say({ news: { at: "end", text: status === "nothing" ? "The Meeting is over. Nothing was talked about, so nothing is kept, and all of it still waits on the agenda." : "The Meeting is over." } });
  }
  const label = (what: string, text: string) => (running?.what === what ? "Saving…" : text);

  return (
    <div role="group" aria-label="Lead the Meeting" className="lead-bar">
      {(problem?.at === "bar" || problem?.at === "end") && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
      <div className="btn-row">
        {waits && (
          <button type="button" aria-disabled={running !== null || isWaiting} onClick={() => go("later", false)} className="btn btn-secondary">
            {isWaiting ? "Loading…" : label("later", "Not today")}
          </button>
        )}
        {now.at === END ? (
          <button type="button" aria-disabled={running !== null} onClick={() => void endIt()} className="btn btn-primary">
            {label("end", "End the Meeting")}
          </button>
        ) : (
          <button type="button" aria-disabled={running !== null || isWaiting} aria-describedby={next === undefined ? undefined : "comes-next"} onClick={() => go("next", true)} className="btn btn-primary">
            {isWaiting ? "Loading…" : label("next", waits ? "We talked about it" : "Next")}
          </button>
        )}
      </div>
      {next !== undefined && (
        <p id="comes-next" dir="auto" className="meta cut">
          Next: {next}
        </p>
      )}
    </div>
  );
}

// Every place of the Meeting. A press of whoever leads takes everyone there. Anybody else
// looks alone.
type AgendaProps = { now: Now; place: string | undefined; looksBack: boolean; hasWeek: boolean; onLook: (place: string) => void };

function Agenda({ now, place, looksBack, hasWeek, onLook }: AgendaProps) {
  const { run, running, problem, say } = useMeeting();
  const { isTyped, isSaving, closeForm } = useTyped(now.id);
  const goOn = useMutation(useCalls().goOn);
  const fixed = (key: string) => ({ key, isTalked: false });
  const stops = [...(looksBack ? [fixed(LOOK_BACK)] : []), ...now.items, ...(hasWeek ? [fixed(WEEK)] : []), fixed(IMPROVE), fixed(END)];

  function press(to: string) {
    if (isSaving) return say({ problem: { at: "agenda", text: ON_ITS_WAY } });
    if (isTyped) return say({ problem: { at: "agenda", text: TYPED_FIRST } });
    if (running) return;
    closeForm();
    say(null);
    if (now.youLead) void run({ at: "agenda", what: to }, () => goOn({ meeting: now.id, step: now.step, to, isTalked: false }));
    else onLook(to);
    // What was pressed is shown at the top of a phone.
    document.querySelector<HTMLElement>("h1")?.focus();
  }

  return (
    <div className="section">
      <h2>The agenda</h2>
      <p className="meta">{now.youLead ? "A press takes everyone there." : "A press shows it on this phone alone."}</p>
      {problem?.at === "agenda" && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
      <ul aria-label="The agenda" className="list">
        {stops.map(({ key, isTalked }) => {
          const item = now.items.find((one) => one.key === key);
          const about = running?.what === key ? "Saving…" : [byAgentText(item), item?.from && `From ${item.from}`, key === now.at ? "We are here" : isTalked && "Talked about"].filter(Boolean).join(" · ");
          return (
            <li key={key} className="item-row">
              <button type="button" aria-current={key === place ? "true" : undefined} aria-disabled={running !== null || key === place} onClick={() => key !== place && press(key)} className="agenda-stop">
                <span dir="auto">{placeName(key, now.items)}</span>
                {about && <span className="meta subline">{about}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
