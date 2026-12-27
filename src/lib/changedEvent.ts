// What is typed in the form of an Event that is there, and what the app is asked to
// change of it (convex/lib/calendarAsks.ts): what is other than in the Event as the
// form opened with it, and nothing else.
import type { ChangeArgs } from "../../convex/lib/calendarWishes";
import { dayOf, minutesOfDay } from "../../convex/lib/repeat";
import { askedFrom, dayOfTyped, momentOfStart, wallInput, type TypedEvent } from "./newEvent";
import { toDateInput } from "./time";
import type { Occurrence } from "./week";

// Of an Event that the backend lets this Member change, what the form needs.
export type EventToChange = Occurrence & { title?: string; place?: string; notes?: string; edit: { memberIds: readonly string[]; timeZone: string } };

// zone: whose clocks the times are by.
export type TypedChange = Omit<TypedEvent, "calendarId" | "repeats"> & { zone: string };

// One that starts by the clocks of one place and ends by those of another, as a
// flight does. A form with one clock cannot hold its times, so it does not offer them.
export const clocksOf = ({ startZone, endZone }: Occurrence): "one" | "two" => (startZone === endZone ? "one" : "two");

const MORNING = 9 * 60;

// The Event as the inputs hold it. One that lasts all day is by no clock: the hours that
// it would get are those of this device, as in the form of a new Event.
export function typedFrom(e: EventToChange, device: string): TypedChange {
  const { title = "", place = "", notes = "", allDay, startAt, endAt, startZone, firstDay, lastDay, edit } = e;
  const words = { title, place, notes, memberIds: [...edit.memberIds], firstDay: toDateInput(firstDay), lastDay: toDateInput(lastDay) };
  if (allDay || startAt === undefined || endAt === undefined) {
    return { ...words, allDay: true, starts: wallInput({ day: firstDay, minutes: MORNING }), ends: wallInput({ day: lastDay, minutes: MORNING + 60 }), zone: device };
  }
  const zone = startZone ?? edit.timeZone;
  const [starts, ends] = [startAt, endAt].map((at) => wallInput({ day: dayOf(at, zone), minutes: minutesOfDay(at, zone) }));
  return { ...words, allDay: false, starts, ends, zone };
}

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const timesOf = ({ allDay, firstDay, lastDay, starts, ends, zone }: TypedChange) => (allDay ? [firstDay, lastDay] : [starts, ends, zone]);
const membersOf = ({ memberIds }: TypedChange) => [...memberIds].sort();

const isSameTimes = (a: TypedChange, b: TypedChange) => a.allDay === b.allDay && isSame(timesOf(a), timesOf(b));
const isForSame = (a: TypedChange, b: TypedChange) => isSame(membersOf(a), membersOf(b));
export const isSameChange = (a: TypedChange, b: TypedChange): boolean =>
  a.title === b.title && a.place === b.place && a.notes === b.notes && isSameTimes(a, b) && isForSame(a, b);

// The Event as somebody wants it, who had `start` before them. Times that they did not
// touch are left out: in the hour that comes twice, a clock does not say which of the
// two they are. Nor is an Event taken from someone who left the Family by a change of
// its title. `family` has the ids of its Members.
export function changeOf(start: TypedChange, typed: TypedChange, family: readonly string[]): ChangeArgs["event"] {
  const memberIds = isForSame(start, typed) ? typed.memberIds : typed.memberIds.filter((id) => family.includes(id));
  const { when, ...words } = askedFrom({ ...typed, memberIds }, typed.zone);
  // What is missing in it is for the backend's own check to say, which the form asks too.
  return (isSameTimes(start, typed) ? words : { ...words, when }) as ChangeArgs["event"];
}

// The form on the Event as it is now, with what was typed before somebody else changed
// it. The times go together, and stay by the clocks that they were typed by.
export function withMine(now: EventToChange, start: TypedChange, typed: TypedChange, device: string): TypedChange {
  const fresh = typedFrom(now, device);
  const text = (field: "title" | "place" | "notes") => (typed[field] === start[field] ? fresh[field] : typed[field]);
  const { allDay, starts, ends, firstDay, lastDay, zone } = isSameTimes(start, typed) || clocksOf(now) === "two" ? fresh : typed;
  return { title: text("title"), place: text("place"), notes: text("notes"), memberIds: isForSame(start, typed) ? fresh.memberIds : typed.memberIds, allDay, starts, ends, firstDay, lastDay, zone };
}

// The day on which this device shows its start.
export function dayShown(typed: TypedChange, device: string): number | undefined {
  if (typed.allDay) return dayOfTyped(typed);
  const at = momentOfStart(typed, typed.zone);
  return at === undefined ? undefined : dayOf(at, device);
}
