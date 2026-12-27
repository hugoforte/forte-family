import { useId } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { REMIND_MINUTES } from "../../convex/lib/calendarRules";
import { useSavedChoice } from "../design/savedChoice";

const beforeText = (minutes: number) => (minutes < 60 ? `${minutes} minutes before` : minutes === 60 ? "1 hour before" : `${minutes / 60} hours before`);

// The Reminder before an Event, which each Member turns on for themselves and for all
// of their devices. It shows only to a Member who has a calendar to see, and only
// where a push could go out.
export function EventReminders() {
  const isShown = useQuery(api.calendar.isShown, {});
  const chosen = useQuery(api.calendar.reminder, isShown ? {} : "skip");
  if (!chosen?.isSetUp) return null;
  return <Choice {...chosen} />;
}

function Choice({ hasDevice, minutes, titles }: { hasDevice: boolean; minutes: number | null; titles: boolean }) {
  const id = useId();
  const set = useMutation(api.calendar.setReminder);
  const when = useSavedChoice<number | null>(
    minutes,
    (value) => set({ minutes: value }),
    "The Reminder",
    (value) => (value === null ? "You get no Reminder before an Event." : `You get a Reminder ${beforeText(value)} an Event.`),
  );
  const words = useSavedChoice(
    titles,
    (value) => set({ titles: value }),
    "The title",
    (value) => (value ? "The Reminder shows the title." : "The Reminder shows no title."),
  );
  const isOn = when.value !== null;
  return (
    <div role="group" aria-labelledby={`${id}h`} className="section">
      <h2 id={`${id}h`}>Before an Event</h2>
      <div className="card gap-4">
        <label className="field">
          <span>Send me a Reminder</span>
          <select value={when.value ?? ""} onChange={(e) => void when.choose(e.target.value === "" ? null : Number(e.target.value))} aria-describedby={`${id}for`} className="select">
            <option value="">Never</option>
            {REMIND_MINUTES.map((one) => (
              <option key={one} value={one}>
                {beforeText(one)}
              </option>
            ))}
          </select>
        </label>
        {when.message}
        <p id={`${id}for`} className="meta">
          For each Event that is for you or for the whole Family, on every device where your notifications are on. An Event that lasts all day has none, and neither has one that is Busy. Google Calendar may
          remind you as well: nothing here changes that.
        </p>
        {isOn && (
          <>
            {!hasDevice && (
              <div className="card warn">
                <p className="meta">No device of yours has notifications on, so no Reminder arrives. Turn them on, here or on another device.</p>
              </div>
            )}
            <div className="flex flex-col gap-1">
              <label className="check">
                <input type="checkbox" checked={words.value} onChange={(e) => void words.choose(e.target.checked)} aria-describedby={`${id}title`} />
                Show the title of the Event
              </label>
              <p id={`${id}title`} className="meta">
                Off, it says only “Something on the Calendar at 4:30 PM”. On, anyone who sees one of your devices can read the title, also while it is locked.
              </p>
            </div>
            {words.message}
            <p className="meta">Do not rely on it alone: it can fail to arrive. An Event that was changed in Google Calendar less than half an hour ago can be told late, or at its old time.</p>
          </>
        )}
      </div>
    </div>
  );
}
