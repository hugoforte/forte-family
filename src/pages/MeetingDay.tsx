import { useEffect, useId, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { SaveProblem } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { fromTimeInput, nextMeetingText, weekdayName } from "../lib/meetings";
import { deviceTimeZone, minutesText, sameClock, zoneName } from "../lib/time";
import { MEETINGS_PATH, useAgenda, useOpenDay, type Days } from "./openAgenda";
import { SubmitButton, useFormOnPage } from "./openForm";

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

// A Parent sets the day of the week and the time of the Family Meeting.
export function MeetingDay({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <div className="page-head">
        <h1 tabIndex={-1}>Day of the Meeting</h1>
      </div>
      <ShowErrorMessage>{viewer.role === "parent" ? <Content /> : <p className="lede">Only a Parent sets the day of the Family Meeting.</p>}</ShowErrorMessage>
    </section>
  );
}

function Content() {
  const agenda = useQuery(api.meetings.agenda, {});
  const open = useOpenDay();
  const { isHere, isShown } = useFormOnPage(open, "day");
  const days = agenda?.days;
  const isKnown = agenda !== undefined;
  const [hasOpened, setHasOpened] = useState(false);
  // One that holds something from before stays as it is.
  useEffect(() => {
    if (!isKnown || hasOpened) return;
    open.open("day", days ? { ...days, _id: "day" } : null);
    setHasOpened(true);
  }, [isKnown, hasOpened, days, open]);
  if (!isKnown || !isHere) return <p role="status" className="meta">Loading…</p>;
  return <DayForm days={days} isShown={isShown} />;
}

function DayForm({ days, isShown }: { days: Days | undefined; isShown: { current: boolean } }) {
  const { form, change, load, makeNew, close } = useOpenDay();
  const { say } = useAgenda();
  const setDay = useMutation(api.meetings.setDay);
  const clearDay = useMutation(api.meetings.clearDay);
  const navigate = useNavigate();
  const now = useNow();
  const id = useId();
  const { opened, typed, saving, error } = form!;
  const here = deviceTimeZone();
  const isElsewhere = !sameClock(typed.timeZone, here, now);
  const minutes = fromTimeInput(typed.time);
  const type = (what: Partial<typeof typed>) => change({ typed: { ...typed, ...what }, error: null });
  const changed = (days?.version ?? 0) !== (opened?.version ?? 0);

  async function run(send: () => Promise<unknown>, news: string) {
    if (saving) return;
    change({ saving: true, error: null });
    try {
      await send();
      close();
      say({ news: { at: "day", text: news } });
      // Whoever went on elsewhere by then stays there.
      if (isShown.current) navigate(MEETINGS_PATH);
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    if (minutes === undefined) return change({ error: "Pick a time." });
    const { weekday, timeZone } = typed;
    void run(() => setDay({ weekday: Number(weekday), minutes, timeZone, version: opened?.version ?? 0 }), "The day of the Family Meeting is saved.");
  }

  // What it would be, before it is saved.
  const next = minutes === undefined ? undefined : nextMeetingText({ weekday: Number(typed.weekday), minutes, timeZone: typed.timeZone, leftOut: [] }, now).next;

  return (
    <form onSubmit={save} autoComplete="off" aria-label="Day of the Meeting" className="card form">
      <NoConnection saving={saving && "Not saved yet: there is no connection. It is sent as soon as there is one: keep this page open."} />
      <div className="field-row">
        <label className="field">
          <span>Every</span>
          <select value={typed.weekday} onChange={(e) => type({ weekday: e.target.value })} disabled={saving} className="select">
            {WEEKDAYS.map((weekday) => (
              <option key={weekday} value={weekday}>
                {weekdayName(weekday)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>At</span>
          <input type="time" value={typed.time} onChange={(e) => type({ time: e.target.value })} readOnly={saving} aria-describedby={isElsewhere ? `${id}-zone` : undefined} className="input" />
        </label>
      </div>
      {isElsewhere && (
        <div className="section">
          <p id={`${id}-zone`} className="meta">By the clock of {zoneName(typed.timeZone)}, which stays as it is.</p>
          <button type="button" disabled={saving} onClick={() => type({ timeZone: here })} className="btn btn-secondary btn-block">
            Go by the clock of {zoneName(here)}
          </button>
        </div>
      )}
      {next && <p aria-live="polite" className="meta">The next one would be {next.when} ({next.far}).</p>}
      <p className="meta">
        Whoever wants a Reminder turns it on for themselves, under More, Notifications. It comes once, about an hour before. When you change the day or the time after that, tell them: the app may not.
      </p>
      <p className="meta">The app does not put the Meeting in the Calendar. A week can be left out on the page of the Meetings.</p>
      <SaveProblem what="day of the Meeting" changed={changed} pending={saving} error={error} onLoad={() => (days ? load({ ...days, _id: "day" }) : makeNew())} loses={days ? undefined : "What you picked stays here, to save it anew."}>
        <p className="meta">{days ? `${weekdayName(days.weekday)}, ${minutesText(days.minutes)}, by the clock of ${zoneName(days.timeZone)}` : "No day is set."}</p>
      </SaveProblem>
      {!changed && <SubmitButton saving={saving}>Save</SubmitButton>}
      <button
        type="button"
        disabled={saving}
        onClick={() => {
          close();
          navigate(MEETINGS_PATH);
        }}
        className="btn btn-secondary btn-block"
      >
        Cancel
      </button>
      {opened && !changed && (
        <button type="button" disabled={saving} onClick={() => void run(() => clearDay({ version: opened.version }), "No day is set for the Family Meeting any more.")} className="btn btn-danger btn-inline">
          Take the day away
        </button>
      )}
    </form>
  );
}
