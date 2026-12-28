import { Navigate } from "react-router-dom";
import { ShowErrorMessage } from "../design/notices";
import { useNewestMeeting } from "./HoldMeeting";
import { MEETING_NOW_PATH } from "./meetingRoom";
import { MEETINGS_PATH } from "./openAgenda";

// What the Reminder of the Family Meeting opens (convex/lib/meetingReminders.ts): the
// Meeting when it is under way by the time that somebody presses it, and the agenda before
// and after that.
export function MeetingToday() {
  return (
    <section className="page">
      <div className="page-head">
        <h1 tabIndex={-1}>Family Meeting</h1>
      </div>
      <ShowErrorMessage>
        <GoThere />
      </ShowErrorMessage>
    </section>
  );
}

function GoThere() {
  const held = useNewestMeeting();
  if (!held) return <p role="status" className="meta">Loading…</p>;
  return <Navigate to={held.state === "on" ? MEETING_NOW_PATH : MEETINGS_PATH} replace />;
}
