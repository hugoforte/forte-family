import { useId, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { api } from "../../convex/_generated/api";
import { MORNINGS, USUAL_MORNING } from "../../convex/lib/taskNotices";
import { NoConnection } from "../design/healthUi";
import { ShowNothingOnError, useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { deviceTimeZone, minutesText, sameClock, zoneName } from "../lib/time";

type Change = FunctionArgs<typeof api.taskReminders.change>;

// Which Reminders of Tasks the Member wants, on every device of theirs. Nothing
// here for one whose Access to Tasks is Off.
export function TaskReminders() {
  return (
    // It must not take away what the page says of this device.
    <ShowNothingOnError what="Reminders of Tasks">
      <Shown />
    </ShowNothingOnError>
  );
}

function Shown() {
  return useQuery(api.tasks.isShown, {}) ? <Settings /> : null;
}

function Settings() {
  const saved = useQuery(api.taskReminders.settings, {});
  const send = useMutation(api.taskReminders.change);
  // What was picked and is not saved yet.
  const [picked, setPicked] = useState<Change>({});
  const [isSaved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timeRef = useRef<HTMLSelectElement>(null);
  const now = useNow();
  const id = useId();
  if (!saved) return null;
  const { morningMinutes, timeZone, atTime, onGiven, showTitles } = { ...saved, ...picked };
  const here = deviceTimeZone();
  const isElsewhere = morningMinutes !== null && timeZone !== undefined && !sameClock(timeZone, here, now);
  const isSaving = Object.keys(picked).length > 0;

  // Each is saved as it is picked.
  async function change(what: Change) {
    setPicked((all) => ({ ...all, ...what }));
    setError(null);
    try {
      await send(what);
      setSaved(true);
    } catch (err) {
      setError(userMessage(err));
    }
    // But for one that was picked again meanwhile.
    setPicked((all) => Object.fromEntries(Object.entries(all).filter(([key, value]) => !(key in what) || value !== what[key as keyof Change])));
  }

  return (
    <section aria-labelledby={`${id}-tasks`} className="card gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-tasks`}>Tasks</h2>
        <p className="meta">For you alone, on each of your devices that has notifications on.</p>
      </div>
      {!saved.hasDevice && (
        <div className="card warn">
          <p className="meta">None of your devices has notifications on yet, so none of these arrives.</p>
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={onGiven} onChange={(e) => void change({ onGiven: e.target.checked })} />
        When someone gives you a Task
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={morningMinutes !== null}
          onChange={(e) => void change(e.target.checked ? { morningMinutes: USUAL_MORNING, timeZone: here } : { morningMinutes: null })}
          aria-describedby={`${id}-list`}
        />
        In the morning, how many are due that day
      </label>
      {morningMinutes !== null && (
        <div className="flex flex-col gap-2">
          <label className="field">
            <span>Time in the morning</span>
            <select
              ref={timeRef}
              value={morningMinutes}
              onChange={(e) => void change({ morningMinutes: Number(e.target.value), timeZone })}
              aria-describedby={isElsewhere ? `${id}-zone` : undefined}
              className="select times"
            >
              {MORNINGS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutesText(minutes)}
                </option>
              ))}
            </select>
          </label>
          {isElsewhere && (
            <>
              <p id={`${id}-zone`} className="meta">
                By the clock of {zoneName(timeZone)}.
              </p>
              <button
                type="button"
                className="btn btn-secondary self-start"
                onClick={() => {
                  // The button goes away.
                  timeRef.current?.focus();
                  void change({ morningMinutes, timeZone: here });
                }}
              >
                Go by the clock of {zoneName(here)}
              </button>
            </>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label className="check">
          <input type="checkbox" checked={atTime} onChange={(e) => void change({ atTime: e.target.checked })} aria-describedby={`${id}-list`} />
          When a Task with a time is due
        </label>
        <p id={`${id}-list`} className="meta">
          The morning and the time are about your own list, “Mine”. The morning also says how many are late, but only on a day when one is due. Nobody is told of a Task for Anyone in a Project.
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <label className="check">
          <input type="checkbox" checked={showTitles} onChange={(e) => void change({ showTitles: e.target.checked })} aria-describedby={`${id}-titles`} />
          Show the titles of the Tasks
        </label>
        <p id={`${id}-titles`} className="meta">
          Whoever is near a device of yours can read them on its lock screen. Without this, it shows only how many, such as “2 Tasks are due today, 1 is late”.
        </p>
      </div>
      {error && (
        <p role="alert" className="form-msg alert-msg">
          {error}
        </p>
      )}
      {!error && (isSaving || isSaved) && (
        <p role="status" className="form-msg status-msg">
          {isSaving ? "Saving…" : "Saved."}
        </p>
      )}
      <NoConnection saving={isSaving} />
    </section>
  );
}
