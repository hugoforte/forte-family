import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Decision } from "../../convex/lib/accessRules";
import { isOfAgent, LEAST_TO_CLEAR, LEFT_OUT_WEEKS, MAX_TALKED, mayClear, type AgendaMove, type Deed, type ShownTo } from "../../convex/lib/meetingRules";
import { PageMessage } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { byAgentText, longDay, nextMeetingText, WEEK_NAME } from "../lib/meetings";
import { AgendaForm } from "./AgendaForm";
import { Fold } from "./Fold";
import { PastMeetings, StartMeeting, UnderWay, useNewestMeeting, type Held } from "./HoldMeeting";
import { linkTo, ROOMS, showsWeek } from "./meetingRoom";
import { MEETING_PARTS_PATH } from "./MeetingParts";
import { LookBack } from "./MeetingTasks";
import { PlanSaidAbove, useWeek, WeekAhead } from "./WeekAhead";
import { askedText, MEETING_DAY_PATH, useAgenda, useOpenAgendaItem, type Agenda, type AgendaItem, type Ask, type Days, type ListedItem } from "./openAgenda";
import { usePlanChanges } from "./planChanges";
import { LoadingAtTable } from "./PlanSaid";

// The agenda of the Family Meeting: when the next one is, a field to write what one wants
// to talk about, and what everyone wrote. What is for the Parents first is behind a button
// that says the same to whoever looks on, whatever is there.
export function Meetings({ viewer }: { viewer: Doc<"members"> }) {
  const { leave } = useAgenda();
  useEffect(() => leave, [leave]);
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1 tabIndex={-1}>Meetings</h1>
      </div>
      <ShowErrorMessage>
        <Content isParent={viewer.role === "parent"} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ isParent }: { isParent: boolean }) {
  const agenda = useQuery(api.meetings.agenda, {});
  const back = useQuery(api.familyMeeting.lookBack, {});
  const { running } = useAgenda();
  const isPlanning = usePlanChanges().running.length > 0;
  const { form } = useOpenAgendaItem();
  const lists = useRef<HTMLDivElement>(null);
  useFocusAfterForm(lists, form?.whose);
  // Which row has its buttons open: one at a time.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [isFirstShown, setIsFirstShown] = useState(false);
  const [isTalkedShown, setIsTalkedShown] = useState(false);
  const talked = useQuery(api.meetings.talked, isTalkedShown ? {} : "skip");
  const [isPastShown, setIsPastShown] = useState(false);
  const [isWeekShown, setIsWeekShown] = useState(showsWeek(useLocation().state));
  const week = useWeek(isWeekShown, back);
  const held = useNewestMeeting();

  const inList = (shownTo: ShownTo, items: AgendaItem[] = []): ListedItem[] => items.map((item) => ({ ...item, shownTo }));
  const all = [...inList("everyone", agenda?.open), ...inList("parents", agenda?.first), ...inList("everyone", talked?.items)];
  const isRowShown = (key: string | undefined) => [agenda?.open, isFirstShown && agenda?.first, isTalkedShown && talked?.items].some((list) => list && list.some((item) => item.key === key));
  // Where what is said of a change is in sight, beside what was pressed.
  const isSaidThere = (at: string) => (at === "add" ? agenda?.add !== "refuse" : at === "day" || (at === openKey && isRowShown(at)) || (isFirstShown && agenda?.asks.some((ask) => atAsk(ask) === at) === true));
  const formOf = all.find((item) => item.key === form?.whose);
  // The form stays when its row goes, also behind a button.
  const isFormAlone = form !== null && !isRowShown(form.whose);
  const asks = agenda?.add === "propose";
  const agendaForm = <AgendaForm now={formOf?.may.includes("change") ? formOf : undefined} asks={asks} />;
  const row = (item: AgendaItem, shownTo: ShownTo) =>
    form?.whose === item.key ? (
      <li key={item.key} data-item={item.key} className="item-form">
        {agendaForm}
      </li>
    ) : (
      <Row key={item.key} item={item} shownTo={shownTo} isParent={isParent} asks={asks} isOpen={openKey === item.key} onToggle={(open) => setOpenKey(open ? item.key : null)} />
    );

  return (
    <>
      <Said items={all} isSaidThere={isSaidThere} />
      <PlanSaidAbove week={week} isShown={isWeekShown} />
      <NoConnection saving={(running !== null || form?.saving === true || isPlanning) && "Not sent yet: there is no connection. It is sent as soon as there is one: keep this page open."} />
      <div className="columns">
        <div className="col">
          <UnderWay held={held} />
          <NextMeeting days={agenda?.days} isKnown={agenda !== undefined} maySet={agenda?.maySetDay === true} held={held} />
          {agenda?.add === "refuse" ? <OnlyRead /> : <Write may={agenda?.add} isParent={isParent} items={all} />}
        </div>
        {/* All at once, so that no row goes away from under a thumb. */}
        {!agenda || back === undefined ? (
          <LoadingAtTable />
        ) : (
          <div ref={lists} className="col">
            {back && (
              <div className="section">
                <h2>What we said we would do</h2>
                <LookBack back={back} />
              </div>
            )}
            <div className="section">
              <h2>On the agenda</h2>
              {isFormAlone && <div className="card">{agendaForm}</div>}
              <OfAgents items={agenda.open} isParent={isParent} />
              {agenda.open.length === 0 ? (
                <Empty icon="meetings">Nothing yet.</Empty>
              ) : (
                <ul aria-label="On the agenda" className="list">
                  {agenda.open.map((item) => row(item, "everyone"))}
                </ul>
              )}
            </div>
            <Fold name={WEEK_NAME} isOpen={isWeekShown} onToggle={setIsWeekShown}>
              <WeekAhead week={week} />
              {isParent && (
                <Link to={MEETING_PARTS_PATH} className="btn btn-secondary btn-block">
                  Choose what is shown
                </Link>
              )}
            </Fold>
            {/* The same for everyone who does not open it, whatever is there. */}
            <Fold name={isParent ? "For the Parents first" : "Between you and the Parents"} isOpen={isFirstShown} onToggle={setIsFirstShown}>
              <First agenda={agenda} isParent={isParent}>
                {agenda.first.map((item) => row(item, "parents"))}
              </First>
            </Fold>
            <Fold name="Talked about" isOpen={isTalkedShown} onToggle={setIsTalkedShown}>
              <Talked talked={talked} row={(item) => row(item, "everyone")} />
            </Fold>
            <Fold name="Past Meetings" isOpen={isPastShown} onToggle={setIsPastShown}>
              <PastMeetings />
            </Fold>
          </div>
        )}
      </div>
    </>
  );
}

// The form took the place of the button that opened it, which gets the focus back.
// Whoever went on elsewhere by then stays there.
function useFocusAfterForm(frame: { current: HTMLElement | null }, whose: string | undefined) {
  const was = useRef(whose);
  useEffect(() => {
    const closed = whose === undefined ? was.current : undefined;
    was.current = whose;
    if (closed === undefined || document.activeElement !== document.body) return;
    const row = [...(frame.current?.querySelectorAll<HTMLElement>("[data-item]") ?? [])].find((one) => one.dataset.item === closed);
    (row?.querySelector<HTMLElement>("[data-opens]") ?? document.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: row !== undefined });
  }, [frame, whose]);
}

// --- What came of the last change. ------------------------------------------------------

// Said at the top, unless it is said beside what was pressed. What of a row can be taken
// back is said here, over the button for it.
function Said({ items, isSaidThere }: { items: ListedItem[]; isSaidThere: (at: string) => boolean }) {
  const { news, problem, undo, running } = useAgenda();
  const at = news?.at ?? running?.at;
  const isInRow = at !== undefined && undo === null && items.some(({ key }) => key === at) && isSaidThere(at);
  return (
    <>
      {problem && !isSaidThere(problem.at) && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
      {!isInRow && !(at === "add" && isSaidThere(at)) && <News items={items} />}
    </>
  );
}

// What is done now, and the button to take it back.
function News({ items }: { items: ListedItem[] }) {
  const { news, undo, running, takeBack } = useAgenda();
  // What was just added is known by its words and its list. One that can be changed still
  // waits to be talked about, as it does.
  const added = undo?.how === "takeOff" ? items.find((item) => item.text === undo.text && item.shownTo === undo.shownTo && item.may.includes("change")) : undefined;
  const canUndo = undo !== null && (undo.how !== "takeOff" || added !== undefined);
  return (
    <>
      <PageMessage message={news?.text ?? null} takesFocus />
      {(canUndo || running?.what === "undo") && (
        <button type="button" aria-disabled={running !== null} onClick={() => undo && takeBack(undo, added)} className="btn btn-secondary btn-inline">
          {running ? "Saving…" : undo?.how === "takeOff" ? "Take it off again" : "Put it back"}
        </button>
      )}
    </>
  );
}

// --- To write something. ------------------------------------------------------------------

function Write({ may, isParent, items }: { may: Decision | undefined; isParent: boolean; items: ListedItem[] }) {
  const { typed, type, add, running, problem, news } = useAgenda();
  const who = useRef<HTMLDivElement>(null);
  const cameOf = useRef<HTMLDivElement>(null);
  // Below the buttons is behind the tabs on many a phone.
  useEffect(() => {
    if (news?.at === "add") cameOf.current?.scrollIntoView?.({ block: "nearest" });
  }, [news]);
  const isSending = running?.at === "add" && running.what !== "undo";
  const asks = may === "propose";
  const button = (shownTo: ShownTo, text: string) => (may === undefined ? "Loading…" : isSending && running.what === shownTo ? "Saving…" : text);
  const press = (shownTo: ShownTo) => () => {
    if (may !== undefined && running === null) add(shownTo, isParent);
  };

  return (
    <form onSubmit={(e) => e.preventDefault()} autoComplete="off" aria-label="Put something on the agenda" className="card form">
      <label className="field">
        <span>What do you want to talk about?</span>
        {/* No longest length here, which would cut off without a word what is pasted. */}
        <textarea
          rows={2}
          dir="auto"
          value={typed}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            // It is one line, and no key alone decides who sees it.
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            who.current?.focus();
          }}
          readOnly={isSending}
          aria-describedby="agenda-help"
          className="textarea"
        />
      </label>
      <p id="agenda-help" className="meta">Say what you would like to change, or what you want to know.</p>
      {problem?.at === "add" && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
      <div ref={who} role="group" aria-label="Who sees it?" tabIndex={-1} className="section">
        <button type="button" aria-disabled={may === undefined || running !== null} aria-describedby="for-everyone" onClick={press("everyone")} className="btn btn-primary btn-block">
          {button("everyone", asks ? "Ask to add it for everyone" : "Add it for everyone")}
        </button>
        <p id="for-everyone" className="meta">
          The whole Family sees it, and no name. They may still guess whose it is, from the words or because it is new.
        </p>
        <button type="button" aria-disabled={may === undefined || running !== null} aria-describedby="for-parents" onClick={press("parents")} className="btn btn-secondary btn-block">
          {button("parents", asks ? "Ask to add it for the Parents first" : "Add it for the Parents first")}
        </button>
        <p id="for-parents" className="meta">Every Parent sees it, and that it is from you. Nobody else does. A Parent&apos;s phone may say that something is waiting, and not what.</p>
      </div>
      {asks && <p className="meta">Your Access is Suggest: a Parent looks at it first, and sees that it is from you, both ways.</p>}
      {/* Last, so that the buttons stay where they were pressed. */}
      {(news?.at ?? running?.at) === "add" && (
        <div ref={cameOf} className="section">
          <News items={items} />
        </div>
      )}
    </form>
  );
}

// For whoever may only read. What was written before their Access changed is not lost.
function OnlyRead() {
  const { typed, hasNew, type } = useAgenda();
  return (
    <div className="section">
      <p className="meta">You can read the agenda, and not add to it: a Parent sets that under Access.</p>
      {hasNew && (
        <div className="card warn">
          <p className="meta">You wrote this, and it is not on the agenda:</p>
          <p dir="auto" className="event-text">{typed}</p>
          <button type="button" onClick={() => type("")} className="btn btn-secondary btn-block">
            Let go of it
          </button>
        </div>
      )}
    </div>
  );
}

// --- What Agents put there. ---------------------------------------------------------------

// Above the agenda, once Agents put many things there: one press takes all of them off. For a
// Parent it is one lot, whichever Agents they are of, because nobody reads that.
function OfAgents({ items, isParent }: { items: AgendaItem[]; isParent: boolean }) {
  const { run, running } = useAgenda();
  const clear = useMutation(api.meetings.clearAgents);
  const those = items.filter((item) => mayClear(item, item.may));
  const count = those.length;
  if (count < LEAST_TO_CLEAR) return null;
  const who = isParent ? "Agents" : "your Agent";
  function press() {
    if (running || !window.confirm(`Take all ${count} that ${who} put here off for good? They cannot be put back.${isParent ? " Whoever they are from reads that a Parent took something off." : ""}`)) return;
    void run({ at: "agents", what: "clear" }, () => clear({ items: those.map(({ key, version }) => ({ key, version: version! })) }), { news: `What ${who} put here is off the agenda. What changed meanwhile is still there.` });
  }
  return (
    <div className="card">
      <p>{isParent ? "Agents" : "Your Agent"} put {count} of these on the agenda.</p>
      {isParent && (
        <p className="meta">
          Nobody reads whose Agent it was. To stop it, set every Agent to Off in Meetings, or to Suggest: then you read each thing first, and which Agent sent it. <Link to="/access" className="text-link">Go to Access</Link>
        </p>
      )}
      <div className="btn-row">
        <button type="button" aria-disabled={running !== null} onClick={press} className="btn btn-secondary">
          {running?.what === "clear" ? "Taking them off…" : `Take these ${count} off`}
        </button>
      </div>
    </div>
  );
}

// --- The rows. ------------------------------------------------------------------------------

const MOVES: Partial<Record<Deed, { what: string; news: string; undo?: AgendaMove }>> = {
  talked: { what: "We talked about it", news: "It is under “Talked about” now.", undo: "notYet" },
  notYet: { what: "Not talked about yet", news: "It is on the agenda again.", undo: "talked" },
  takeOut: { what: "Take it out, to talk about it first", news: "Only the Parents and whoever wrote it see it now. That person reads that a Parent wants to talk first.", undo: "letBack" },
  letBack: { what: "Let it back on the agenda", news: "It is on the agenda again, and everyone sees it.", undo: "takeOut" },
  settle: { what: "Delete it", news: "It is deleted." },
};

type RowProps = { item: AgendaItem; shownTo: ShownTo; isParent: boolean; asks: boolean; isOpen: boolean; onToggle: (open: boolean) => void };

function Row({ item, shownTo, isParent, asks, isOpen, onToggle }: RowProps) {
  const { key, text, isYours, isApart, from, may } = item;
  const isWithParents = shownTo === "parents" && !isApart;
  const isByYourAgent = isYours && isOfAgent(item);
  const about = [isYours && (isWithParents ? (isByYourAgent ? "Yours: your Agent put it here first. The Parents see that, and that it is from you" : "Yours: the Parents see that it is from you") : isByYourAgent ? "Yours: your Agent put it here. The others see that an Agent did, and no name, but they may guess" : "Yours: the others see no name"), !isYours && byAgentText(item), from && `From ${from}`, isApart && (isYours ? "A Parent wants to talk with you about it first" : "Taken out of the Meeting, to talk about it first")].filter(Boolean).join(" · ");
  return (
    <li data-item={key} className="item-row">
      <div className="item-text">
        <span dir="auto" id={`agenda-${key}`}>{text}</span>
        {about && <span className="meta subline">{about}</span>}
      </div>
      {may.length > 0 && (
        <button type="button" data-opens="agenda" aria-expanded={isOpen} aria-label={isOpen ? "Close the options" : "Options"} aria-describedby={`agenda-${key}`} onClick={() => onToggle(!isOpen)} className="btn btn-quiet btn-accent">
          {isOpen ? "Close" : "Options"}
        </button>
      )}
      {isOpen && <Options item={item} shownTo={shownTo} isParent={isParent} asks={asks} />}
    </li>
  );
}

function Options({ item, shownTo, isParent, asks }: Pick<RowProps, "item" | "shownTo" | "isParent" | "asks">) {
  const { key, text, may, from, isApart } = item;
  const version = item.version!;
  const { run, running, news, problem, undo, say } = useAgenda();
  const { form, unsaved, open } = useOpenAgendaItem();
  const takeOff = useMutation(api.meetings.takeOff);
  const move = useMutation(api.meetings.move);

  function press(deed: Deed) {
    if (running) return;
    const on = { at: key, what: deed };
    if (deed === "change") {
      if (unsaved && form?.whose !== key) return say({ problem: { at: key, text: "Save or cancel the other one that you are changing first." } });
      say(null);
      return open(key, { ...item, _id: key, shownTo });
    }
    if (deed === "takeOff") {
      // The Parents see no name with one that a Parent took out. Put back, it would be a new
      // one for the Parents, who would then see whose it is: so there is a question first.
      if (isApart && !asks && !window.confirm("Take it off for good? The Parents do not see it any more either, and it cannot be put back.")) return;
      return void run(on, () => takeOff({ key, version }), { news: "It is off the agenda.", ...(!isApart && { undo: { how: "add" as const, text, shownTo } }) });
    }
    if (deed === "settle" && !window.confirm(`Delete this for good? It goes from the page of ${from ?? "whoever wrote it"} too, who then reads that a Parent took something off.`)) return;
    const { news, undo: back } = MOVES[deed]!;
    void run(on, () => move({ key, version, deed }), { news, ...(back && { undo: { how: "move" as const, key, version: version + 1, deed: back, news: MOVES[back]!.news } }) });
  }
  const name = (deed: Deed) => (deed === "change" ? "Change it" : deed === "takeOff" ? "Take it off" : MOVES[deed]!.what);

  return (
    <div role="group" aria-label="Options" className="agenda-options">
      {may.map((deed) => (
        <button key={deed} type="button" aria-disabled={running !== null} onClick={() => press(deed)} className={deed === "takeOff" || deed === "settle" ? "btn btn-danger btn-inline" : "btn btn-secondary"}>
          {running?.at === key && running.what === deed ? "Saving…" : name(deed)}
        </button>
      ))}
      {may.includes("takeOut") && isParent && <p className="meta">Taken out, only the Parents and whoever wrote it see it. You do not see who that is.</p>}
      {asks && <p className="meta">A Parent looks at a change first, and sees that it is from you.</p>}
      {problem?.at === key && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
      {news?.at === key && undo === null && <p role="status" className="form-msg status-msg">{news.text}</p>}
    </div>
  );
}

// --- What is behind a button. ----------------------------------------------------------------

function First({ agenda, isParent, children }: { agenda: Agenda; isParent: boolean; children: ReactNode }) {
  const isEmpty = agenda.first.length + agenda.asks.length === 0;
  return (
    <>
      <p className="meta">{isParent ? "What somebody wrote for the Parents, and what a Parent took out of the Meeting. The other Children do not see it." : "Only you and the Parents see what is here."}</p>
      {isParent && (
        <Link {...linkTo(ROOMS.parents.home)} className="btn btn-secondary btn-block">
          Parents&apos; Meeting
        </Link>
      )}
      {agenda.takenOff && <TakenOff />}
      {isEmpty && <Empty icon="meetings">Nothing is here.</Empty>}
      {agenda.first.length > 0 && (
        <ul aria-label="The Parents first" className="list">
          {children}
        </ul>
      )}
      {agenda.asks.length > 0 && (
        <>
          <h3 className="row-title">Waiting for a Parent&apos;s yes</h3>
          <ul aria-label="Waiting for a Parent" className="list">
            {agenda.asks.map((ask) => (
              <AskRow key={ask.proposalId} ask={ask} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

// For whoever wrote it alone, and in here, where nobody reads it over their shoulder.
function TakenOff() {
  const { run, running } = useAgenda();
  const saw = useMutation(api.meetings.sawTakenOff);
  return (
    <div className="card">
      <p>A Parent took something of yours off. It was good that you wrote it: you can ask them about it, and you can always write again.</p>
      <button type="button" aria-disabled={running !== null} onClick={() => void run({ at: "takenOff", what: "saw" }, () => saw({}), { news: "You will not read that again." })} className="btn btn-secondary btn-block">
        {running?.what === "saw" ? "Saving…" : "I have read it"}
      </button>
    </div>
  );
}

const atAsk = (ask: Ask) => `ask-${ask.proposalId}`;

function AskRow({ ask }: { ask: Ask }) {
  const { run, running, problem } = useAgenda();
  const takeBack = useMutation(api.meetings.takeBackAsk);
  const at = atAsk(ask);
  return (
    <li className="stack">
      <p dir="auto" id={at} className="event-text">{ask.text}</p>
      <p className="meta">{askedText(ask)}{ask.byAgent && ". Your Agent asked for this"}</p>
      <button
        type="button"
        aria-disabled={running !== null}
        aria-describedby={at}
        onClick={() => void run({ at, what: "takeBack" }, () => takeBack({ proposalId: ask.proposalId }), { news: "Taken back. No Parent reads it any more." })}
        className="btn btn-danger btn-inline"
      >
        {running?.at === at ? "Taking it back…" : "Take it back"}
      </button>
      {problem?.at === at && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
    </li>
  );
}

function Talked({ talked, row }: { talked: FunctionReturnType<typeof api.meetings.talked> | undefined; row: (item: AgendaItem) => ReactNode }) {
  if (!talked) return <p role="status" className="meta">Loading…</p>;
  if (talked.items.length === 0) return <Empty icon="meetings">Nothing yet.</Empty>;
  return (
    <>
      <ul aria-label="Talked about" className="list">
        {talked.items.map(row)}
      </ul>
      {talked.more && <p className="meta">These are the newest {MAX_TALKED}.</p>}
    </>
  );
}

// --- When it is. --------------------------------------------------------------------------------

function NextMeeting({ days, isKnown, maySet, held }: { days: Days | undefined; isKnown: boolean; maySet: boolean; held: Held | undefined }) {
  const now = useNow();
  const { run, running, problem } = useAgenda();
  const leaveOut = useMutation(api.meetings.leaveOut);
  const { next, leftOut } = days ? nextMeetingText(days, now) : { next: undefined, leftOut: [] };
  const set = (day: number, isLeftOut: boolean) =>
    void run({ at: "day", what: String(day) }, () => leaveOut({ day, isLeftOut }), { news: isLeftOut ? `There is no Meeting on ${longDay(day)}.` : `There is a Meeting on ${longDay(day)}.` });
  const isRunning = (day: number) => running?.at === "day" && running.what === String(day);

  return (
    <div className="card">
      <h2>Next Family Meeting</h2>
      {!isKnown ? (
        <p className="meta">Loading…</p>
      ) : !days ? (
        <p className="meta">{maySet ? "No day is set yet." : "No day is set yet. A Parent sets it."}</p>
      ) : next ? (
        <p>
          <span className="row-title">{next.when}</span> <span className="meta">{next.far}</span>
        </p>
      ) : (
        <p className="meta">There is no Meeting in the next {LEFT_OUT_WEEKS} weeks: each one is left out.</p>
      )}
      {next?.elsewhere && <p className="meta">{next.elsewhere}</p>}
      <StartMeeting held={held} />
      {leftOut.length > 0 && (
        <ul aria-label="Left out" className="list">
          {leftOut.map((day) => (
            <li key={day}>
              <span className="meta">No Meeting on {longDay(day)}</span>
              {maySet && (
                <button type="button" aria-disabled={running !== null} aria-label={isRunning(day) ? undefined : `Have it after all: ${longDay(day)}`} onClick={() => set(day, false)} className="btn btn-quiet btn-accent">
                  {isRunning(day) ? "Saving…" : "Have it after all"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {maySet && (
        <div className="btn-row">
          {next && (
            <button type="button" aria-disabled={running !== null} onClick={() => set(next.day, true)} className="btn btn-secondary">
              {isRunning(next.day) ? "Saving…" : "Leave this one out"}
            </button>
          )}
          <Link to={MEETING_DAY_PATH} className="btn btn-secondary">
            {days ? "Change the day" : "Set the day"}
          </Link>
        </div>
      )}
      {next && (
        <Link to="/notifications" className="text-link">
          Reminder before the Meeting
        </Link>
      )}
      {problem?.at === "day" && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
    </div>
  );
}
