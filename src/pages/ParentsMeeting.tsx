import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useNavigationType } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { PageMessage } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage } from "../design/notices";
import { Fold } from "./Fold";
import { PastMeetings, StartMeeting, UnderWay, useNewestMeeting } from "./HoldMeeting";
import { ByAgent } from "./MeetingLines";
import { MeetingNow } from "./MeetingNow";
import { LookBack } from "./MeetingTasks";
import { parentsPageOf, RoomProvider, ROOMS } from "./meetingRoom";
import { NotFound } from "./NotFound";
import { MEETINGS_PATH } from "./openAgenda";
import { useMeeting } from "./openMeeting";
import { MeetingRecordPage } from "./PastMeeting";

// The Parents' Meeting: what the Parents talk about without the Children (ADR-0023). For a
// Child this is a page that is not there, like any other. The server refuses all of it to a
// Child too, and says the same as of a Meeting that never was.
export function ParentsMeeting({ viewer }: { viewer: Doc<"members"> }) {
  return viewer.role === "parent" ? <Covered viewer={viewer} /> : <NotFound />;
}

const CLOSES_AFTER_MS = 10 * 60_000;
const TOUCHES = ["pointerdown", "keydown", "scroll"] as const;

// Whoever comes here, also with a step back, by the address or from a Task, first reads that
// something is closed, and not what. A phone goes from hand to hand: so it closes by itself
// once the page is out of sight, and when nobody touches it for a while. What was typed waits
// above the pages, as it does for every form.
function Covered({ viewer }: { viewer: Doc<"members"> }) {
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    if (!isOpen) return;
    // At once: the browser may take a picture of the page as it hides it.
    const close = () => flushSync(() => setIsOpen(false));
    const onHidden = () => document.visibilityState === "hidden" && close();
    let timer = setTimeout(close, CLOSES_AFTER_MS);
    const onTouch = () => {
      clearTimeout(timer);
      timer = setTimeout(close, CLOSES_AFTER_MS);
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", close);
    TOUCHES.forEach((touch) => window.addEventListener(touch, onTouch, { passive: true, capture: true }));
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", close);
      TOUCHES.forEach((touch) => window.removeEventListener(touch, onTouch, { capture: true }));
    };
  }, [isOpen]);

  // What had the focus is gone with either.
  const was = useRef(isOpen);
  useEffect(() => {
    if (was.current === isOpen) return;
    was.current = isOpen;
    document.querySelector<HTMLElement>("h1")?.focus();
  }, [isOpen]);

  if (isOpen) return <Pages viewer={viewer} />;
  return (
    <section className="page">
      <div className="page-head">
        <h1 tabIndex={-1}>Meetings</h1>
      </div>
      <p className="lede">This page is closed, so that nobody reads it by chance.</p>
      <button type="button" onClick={() => setIsOpen(true)} className="btn btn-primary btn-block">
        Show it
      </button>
    </section>
  );
}

function Pages({ viewer }: { viewer: Doc<"members"> }) {
  const at = parentsPageOf(useLocation().state);
  // They have one address, so the frame around them does not see that this is another page.
  const arrived = useNavigationType();
  useLayoutEffect(() => {
    if (arrived !== "POP") window.scrollTo(0, 0);
  }, [at]);
  return <RoomProvider value={ROOMS.parents}>{at === undefined ? <First /> : at === "now" ? <MeetingNow viewer={viewer} /> : <MeetingRecordPage id={at} />}</RoomProvider>;
}

// --- The first page. ------------------------------------------------------------------------

function First() {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1 tabIndex={-1}>{ROOMS.parents.name}</h1>
        <p className="lede">What only the Parents talk about. Write it so that your child could read it one day.</p>
      </div>
      <ShowErrorMessage>
        <Content />
      </ShowErrorMessage>
    </section>
  );
}

function Content() {
  const agenda = useQuery(api.meetings.agenda, {});
  const back = useQuery(ROOMS.parents.calls.lookBack, {});
  const held = useNewestMeeting();
  const { running, news, say } = useMeeting();
  useEffect(() => () => say(null), [say]);
  const [isPastShown, setIsPastShown] = useState(false);
  return (
    <>
      <PageMessage message={news?.at === "delete" ? news.text : null} takesFocus />
      <NoConnection saving={running !== null && "Not sent yet: there is no connection. It is sent as soon as there is one: keep this page open."} />
      <div className="columns">
        <div className="col">
          <UnderWay held={held} />
          {held?.state !== "on" && (
            <div className="card">
              <StartMeeting held={held} />
            </div>
          )}
          <WhoReadsIt />
        </div>
        {/* All at once, so that no row goes away from under a thumb. */}
        {!agenda || back === undefined ? (
          <p role="status" className="meta">Loading…</p>
        ) : (
          <div className="col">
            {back && (
              <div className="section">
                <h2>What we said we would do</h2>
                <LookBack back={back} />
              </div>
            )}
            <div className="section">
              <h2>What waits for it</h2>
              {agenda.first.length === 0 ? (
                <Empty icon="meetings">Nothing yet.</Empty>
              ) : (
                <ul aria-label="What waits for it" className="list lines">
                  {agenda.first.map(({ key, text, from }) => (
                    <li key={key} className="stack">
                      <span dir="auto">{text}</span>
                      <ByAgent item={{ key }} />
                      {from && <span className="meta">From <span dir="auto">{from}</span></span>}
                    </li>
                  ))}
                </ul>
              )}
              <p className="meta">
                You write and change it under “For the Parents first”, on the page{" "}
                <Link to={MEETINGS_PATH} className="text-link">
                  Meetings
                </Link>
                .
              </p>
            </div>
            <Fold name="Past Meetings" isOpen={isPastShown} onToggle={setIsPastShown}>
              <PastMeetings />
            </Fold>
          </div>
        )}
      </div>
    </>
  );
}

// What the app does, and what it cannot do for them.
function WhoReadsIt() {
  return (
    <div className="section">
      <h2>Who reads it</h2>
      <ul aria-label="Who reads it" className="list lines">
        <li className="stack meta">Every Parent, all of it, also who becomes a Parent later.</li>
        <li className="stack meta">No Child. The app tells no Child that there is such a Meeting.</li>
        <li className="stack meta">Whoever holds this device while you are signed in. Sign out before you hand it over.</li>
        <li className="stack meta">This page closes by itself once you look at something else, and after ten minutes without a touch.</li>
      </ul>
    </div>
  );
}
