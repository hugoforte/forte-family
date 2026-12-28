import { useId, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { NoConnection } from "../design/healthUi";
import { ShowNothingOnError } from "../design/notices";
import { userMessage } from "../lib/errors";

// Whether the Member wants the Reminder of the Family Meeting, on every device of theirs.
// Nothing here for one whose Access to Meetings is Off.
export function MeetingReminder() {
  return (
    // It must not take away what the page says of this device.
    <ShowNothingOnError what="the Reminder of the Family Meeting">
      <Shown />
    </ShowNothingOnError>
  );
}

function Shown() {
  return useQuery(api.meetings.isShown, {}) ? <Setting /> : null;
}

function Setting() {
  const saved = useQuery(api.meetingReminders.settings, {});
  const send = useMutation(api.meetingReminders.change);
  // What was picked and is not saved yet.
  const [picked, setPicked] = useState<boolean | null>(null);
  const [isSaved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  if (!saved) return null;
  const isOn = picked ?? saved.isOn;

  async function change(next: boolean) {
    setPicked(next);
    setError(null);
    try {
      await send({ isOn: next });
      setSaved(true);
    } catch (err) {
      setError(userMessage(err));
    }
    // But for one that was picked again meanwhile.
    setPicked((now) => (now === next ? null : now));
  }

  return (
    <section aria-labelledby={`${id}-meeting`} className="card gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-meeting`}>Family Meeting</h2>
        <p className="meta">For you alone, on each of your devices that has notifications on.</p>
      </div>
      {isOn && !saved.hasDevice && (
        <div className="card warn">
          <p className="meta">None of your devices has notifications on yet, so it does not arrive.</p>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label className="check">
          <input type="checkbox" checked={isOn} onChange={(e) => void change(e.target.checked)} aria-describedby={`${id}-what`} />
          About an hour before the Meeting
        </label>
        <p id={`${id}-what`} className="meta">
          It comes once, and says at what time the Meeting is, by the Family&apos;s clock. Whoever is near a device of yours can read that on its lock screen. It says nothing of what is on the agenda.
        </p>
      </div>
      {isOn && !saved.hasDay && <p className="meta">No day is set for the Meeting yet. Once a Parent sets one, the Reminder comes.</p>}
      {error && (
        <p role="alert" className="form-msg alert-msg">
          {error}
        </p>
      )}
      {!error && (picked !== null || isSaved) && (
        <p role="status" className="form-msg status-msg">
          {picked !== null ? "Saving…" : "Saved."}
        </p>
      )}
      <NoConnection saving={picked !== null} />
    </section>
  );
}
