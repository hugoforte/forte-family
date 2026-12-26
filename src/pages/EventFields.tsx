import type { ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { firstNames } from "../design/calendarUi";
import { NoConnection } from "../design/healthUi";
import { withAllDay, withStarts, type TypedEvent } from "../lib/newEvent";
import { placeOf } from "../lib/week";

// What the form of a new Event (CalendarNew.tsx) and the form of one that is there
// (CalendarEventEdit.tsx) share.

type Typed = Omit<TypedEvent, "calendarId">;
type Members = FunctionReturnType<typeof api.members.list>;

// The inputs, with `calendar` before whom the Event is for. `zone` is whose clocks its
// times are by, and `isTwice` whether one of them comes twice there. `times` stands where
// the times are not to be changed here.
export function EventFields<T extends Typed>({
  typed,
  type,
  isLocked,
  members,
  zone,
  isTwice,
  times,
  calendar,
}: {
  typed: T;
  type: (what: Partial<Typed>) => void;
  isLocked: boolean;
  members: Members;
  zone: string;
  isTwice: boolean;
  times?: ReactNode;
  calendar: ReactNode;
}) {
  const [starts, ends] = typed.allDay ? [typed.firstDay, typed.lastDay] : [typed.starts, typed.ends];
  const timeType = typed.allDay ? "date" : "datetime-local";
  const isFor = members.filter(({ _id }) => typed.memberIds.includes(_id));
  return (
    <>
      <label className="field">
        <span>What</span>
        <input autoComplete="off" dir="auto" value={typed.title} onChange={(e) => type({ title: e.target.value })} readOnly={isLocked} className="input" />
      </label>
      {times ?? (
        <div className="flex flex-col gap-1">
          <label className="check">
            <input type="checkbox" checked={typed.allDay} onChange={(e) => type(withAllDay<Typed>(typed, e.target.checked))} disabled={isLocked} />
            <span>All day</span>
          </label>
          {/* Keyed by its kind: a browser keeps half a value from one kind to the other. */}
          <div key={timeType} className="field-row">
            <label className="field">
              <span>{typed.allDay ? "First day" : "Starts"}</span>
              <input type={timeType} autoComplete="off" value={starts} onChange={(e) => type(withStarts<Typed>(typed, e.target.value))} readOnly={isLocked} className="input" />
            </label>
            <label className="field">
              <span>{typed.allDay ? "Last day" : "Ends"}</span>
              <input type={timeType} autoComplete="off" value={ends} onChange={(e) => type(typed.allDay ? { lastDay: e.target.value } : { ends: e.target.value })} readOnly={isLocked} className="input" />
            </label>
          </div>
          {!typed.allDay && (
            <p className="meta">
              By the clock {placeOf(zone)}.{isTwice && " The clocks go back that night, so a time comes twice: the first of the two counts."}
            </p>
          )}
        </div>
      )}
      <label className="field">
        <span>Place</span>
        <input autoComplete="off" dir="auto" value={typed.place} onChange={(e) => type({ place: e.target.value })} readOnly={isLocked} className="input" />
      </label>
      <label className="field">
        <span>Note</span>
        <textarea rows={3} autoComplete="off" dir="auto" value={typed.notes} onChange={(e) => type({ notes: e.target.value })} readOnly={isLocked} className="textarea" />
      </label>
      {calendar}
      <fieldset disabled={isLocked} className="flex min-w-0 flex-col gap-2">
        <legend className="legend">Who it is for</legend>
        <div className="radios">
          {members.map(({ _id, name }) => (
            <label key={_id}>
              <input type="checkbox" checked={typed.memberIds.includes(_id)} onChange={(e) => type({ memberIds: e.target.checked ? [...typed.memberIds, _id] : typed.memberIds.filter((id) => id !== _id) })} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
            </label>
          ))}
        </div>
        <p className="meta">{isFor.length === 0 ? "Nobody picked: it is for the whole Family." : `For ${firstNames(isFor)}. Nobody gets a mail.`}</p>
      </fieldset>
    </>
  );
}

// What there is to say of what was sent, and the buttons. `notKnown` are the words while
// nobody knows whether it arrived, and `on` is the calendar's name, if that is known.
// `submit` is left out where there is nothing to send any more.
export function SendButtons({ isSending, isSaving, notKnown, error, on, submit, onCancel }: { isSending: boolean; isSaving: boolean; notKnown?: string; error?: string | null; on?: string; submit?: { word: string; sending: string }; onCancel: () => void }) {
  return (
    <>
      {notKnown && (
        <p role="alert" className="form-msg alert-msg">
          {notKnown}
        </p>
      )}
      {error && (
        <p role="alert" className="form-msg alert-msg">
          {error}
        </p>
      )}
      <p role="status" className="form-msg empty:hidden">
        {isSending && `On its way to ${on === undefined ? "the calendar" : `“${on}”`}…`}
      </p>
      <NoConnection saving={isSending && (isSaving || "No connection. The Event is on its way, and this page says what came of it once there is one.")} />
      <div className="btn-row">
        {submit && (
          <button type="submit" aria-disabled={isSending} className="btn btn-primary btn-lg">
            {isSending ? submit.sending : notKnown ? "Try again" : submit.word}
          </button>
        )}
        <button type="button" disabled={isSending} onClick={onCancel} className="btn btn-secondary btn-lg">
          Cancel
        </button>
      </div>
    </>
  );
}
