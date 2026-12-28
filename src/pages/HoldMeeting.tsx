import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { goesOn, isUnderWay } from "../../convex/lib/familyMeetingRules";
import { dayOf } from "../../convex/lib/repeat";
import { Empty } from "../design/Empty";
import { useNow } from "../design/notices";
import { meetingDay } from "../lib/meetings";
import { deviceTimeZone } from "../lib/time";
import { linkTo, useCalls, useRoom } from "./meetingRoom";
import { useMeeting } from "./openMeeting";

// On the page of the agenda, and on the first page of the Parents' Meeting: the way to the
// Meeting that is under way, the button that starts one, and those that are over.

type Newest = FunctionReturnType<typeof api.familyMeeting.last>;
export type Held = Newest & { state: "on" | "justEnded" | "none" };

export function useNewestMeeting(): Held | undefined {
  const newest = useQuery(useCalls().last, {});
  const now = useNow(`${newest?.last?.lastChangeAt}-${newest?.last?.endedAt}`);
  if (!newest) return undefined;
  const { last } = newest;
  return { ...newest, state: last && isUnderWay(last, now) ? "on" : last && goesOn(last, now) ? "justEnded" : "none" };
}

export function UnderWay({ held }: { held: Held | undefined }) {
  const { now } = useRoom();
  if (held?.state !== "on") return null;
  const { leader } = held.last!;
  return (
    <div className="card">
      <h2>The Meeting is under way</h2>
      <p className="meta">{leader ? `${leader} leads.` : "Nobody leads now."} This phone follows by itself.</p>
      <Link {...linkTo(now)} className="btn btn-primary btn-block">
        Go to the Meeting
      </Link>
    </div>
  );
}

export function StartMeeting({ held }: { held: Held | undefined }) {
  const { run, running, problem } = useMeeting();
  const { calls, now, isParents } = useRoom();
  const start = useMutation(calls.start);
  const time = useNow();
  const navigate = useNavigate();
  if (held?.state === "on") return null;
  if (held && !held.mayStart) return <p className="meta">Once somebody starts the Meeting, you can follow it here.</p>;
  const goesOnWithIt = held?.state === "justEnded";
  async function press() {
    const timeZone = deviceTimeZone();
    // With nothing to look back at and no Agenda Item it begins at the week ahead, and what
    // is in that goes by the clock of this phone.
    const args = isParents ? {} : { week: { day: dayOf(time, timeZone), timeZone } };
    // Somebody else may have started it a moment before: it is the same Meeting then.
    if (held && (await run({ at: "start", what: "start" }, () => start(args)))) void navigate(now.pathname, { state: now.state });
  }
  return (
    <>
      <button type="button" aria-disabled={!held || running !== null} aria-describedby="start-help" onClick={() => void press()} className="btn btn-primary btn-block">
        {!held ? "Loading…" : running?.what === "start" ? "Starting…" : goesOnWithIt ? "Go on with the Meeting" : "Start the Meeting"}
      </button>
      <p id="start-help" className="meta">
        {goesOnWithIt ? "It ended a moment ago. If somebody ended it too early, go on where it was." : "Whoever starts it leads. One phone is enough, and others can follow on theirs."}
      </p>
      {problem?.at === "start" && <p role="alert" className="form-msg alert-msg">{problem.text}</p>}
    </>
  );
}

export function PastMeetings() {
  const room = useRoom();
  const past = useQuery(room.calls.past, {});
  const now = useNow();
  if (!past) return <p role="status" className="meta">Loading…</p>;
  if (past.meetings.length === 0) return <Empty icon="meetings">None yet.</Empty>;
  return (
    <>
      <ul aria-label="Past Meetings" className="list">
        {past.meetings.map(({ id, startedAt }) => (
          <li key={id}>
            <Link {...linkTo(room.past(id))} className="row">
              <span className="row-main">{meetingDay(startedAt, now)}</span>
              <span aria-hidden="true" className="chev">›</span>
            </Link>
          </li>
        ))}
      </ul>
      {past.more && <p className="meta">These are the newest {past.meetings.length}.</p>}
    </>
  );
}
