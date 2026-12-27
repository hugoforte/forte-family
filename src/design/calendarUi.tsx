import { useEffect, useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { timesOn, timesThere } from "../lib/week";

type EventsOfWeek = FunctionReturnType<typeof api.calendar.week>;
type Copies = FunctionReturnType<typeof api.calendar.copies>;
export type WeekEvent = EventsOfWeek["events"][number];
export type WeekCalendar = EventsOfWeek["calendars"][number] & Partial<Copies[number]>;
export type Week = Omit<EventsOfWeek, "calendars"> & { calendars: WeekCalendar[] };
type ChoreList = FunctionReturnType<typeof api.chores.list>;

// Each calendar with how old its copy is, which the app is told apart from the
// Events. One it is told nothing of counts as old (lib/week.ts).
export const withCopies = <C extends { _id: Copies[number]["_id"] }>(calendars: readonly C[], copies: Copies): (C & Partial<Copies[number]>)[] =>
  calendars.map((c) => ({ ...c, ...copies.find((copy) => copy._id === c._id) }));

function weekOf(events: EventsOfWeek | Error | undefined, copies: Copies | Error | undefined): Week | Error | undefined {
  if (events instanceof Error) return events;
  if (copies instanceof Error) return copies;
  return events && copies && { ...events, calendars: withCopies(events.calendars, copies) };
}

// The week from a day, and the Chores, each undefined while it loads and an
// Error when it fails. The two are asked apart: a Member may have one Area only.
export function useWeek(first: number): { week: Week | Error | undefined; chores: ChoreList | Error | undefined } {
  const queries = useMemo(
    (): RequestForQueries => ({ events: { query: api.calendar.week, args: { first } }, copies: { query: api.calendar.copies, args: {} }, chores: { query: api.chores.list, args: {} } }),
    [first],
  );
  const { events, copies, chores } = useQueries(queries) as { events?: EventsOfWeek | Error; copies?: Copies | Error; chores: ChoreList | Error | undefined };
  const week = useMemo(() => weekOf(events, copies), [events, copies]);
  const [weekFailed, choresFailed] = [isFailure(week), isFailure(chores)];
  useEffect(() => {
    // Not the error itself: this page's log is no place for what it may hold.
    if (weekFailed) console.error("The week could not load");
    if (choresFailed) console.error("The Chores of the week could not load");
  }, [weekFailed, choresFailed]);
  return { week, chores };
}

// A ConvexError is the backend's answer to a Member without Access.
export const isFailure = (answer: unknown): boolean => answer instanceof Error && !(answer instanceof ConvexError);

const firstName = (name: string) => name.split(" ")[0];
export const firstNames = (who: readonly { name: string }[]): string => who.map(({ name }) => firstName(name)).join(", ");

// What an Event is called. One that is private says no more than that it is there.
export const titleOf = (e: { isBusy: boolean; title?: string }): string => (e.isBusy ? "Busy" : (e.title ?? "No title"));

// A calendar's color, always beside its name in words.
export function CalendarDot({ calendar }: { calendar: Pick<WeekCalendar, "color"> }) {
  return <span aria-hidden="true" data-color={calendar.color} className="cal-dot" />;
}

// The way to an Event in the service that it comes from, in a tab that learns nothing of
// this one. Nothing for one without a link.
export function OpenInCalendar({ link }: { link: string | undefined }) {
  if (!link) return null;
  return (
    <a href={link} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-inline">
      Open in Google Calendar
      <span className="sr-only">, in a new tab</span>
    </a>
  );
}

type SeenBy = FunctionReturnType<typeof api.calendar.addTo>[number]["seenBy"];

// Whom a calendar is shown to, after "Seen by".
export const seenByWords = (seenBy: SeenBy): string => {
  if (seenBy === "everyone") return "everyone";
  if (typeof seenBy === "string") return "Parents only";
  return seenBy.map(({ name }) => name).join(", ");
};

// The same with each of them by name.
export const seenByNames = (seenBy: SeenBy, members: readonly { name: string; role: string }[]): string => {
  if (seenBy === "everyone") return firstNames(members);
  if (typeof seenBy === "string") return firstNames(members.filter(({ role }) => role === "parent"));
  return firstNames(seenBy);
};

// Times that stay whole at the end of a line: never "9:15" and then "AM".
export const unbroken = (times: string): string => times.replace(/(\d) (?=[AP]M\b)/g, "$1\u00a0");

// Whom something is for: after its times, or under them where a day is narrow.
export function ForWhom({ names }: { names: string }) {
  if (names === "") return null;
  return (
    <>
      {" "}
      <span className="ev-who">
        <span className="ev-dot">·</span> {names}
      </span>
    </>
  );
}

// An Event on one of its days, as the way to its page. `week` is the one to come
// back to, by its first day, when that is not this one.
export function EventLink({ e, calendars, day, zone, week }: { e: WeekEvent; calendars: readonly WeekCalendar[]; day: number; zone: string; week?: string }) {
  const on = calendars.filter((c) => e.calendarIds.includes(c._id));
  const there = timesThere(e, zone);
  return (
    <Link to={`/calendar/event/${e._id}`} state={week === undefined ? undefined : { week }} data-color={on[0]?.color} className="ev">
      <span dir="auto" className="ev-title">
        {titleOf(e)}
      </span>{" "}
      <span className="meta subline">
        {unbroken(timesOn(e, day, zone))}
        <ForWhom names={firstNames(e.who)} />{" "}
        {on.length > 1 && (
          <span aria-hidden="true" className="cal-dots">
            {on.map((c) => (
              <CalendarDot key={c._id} calendar={c} />
            ))}
          </span>
        )}
      </span>{" "}
      {there && <span className="meta subline">{unbroken(there)}</span>}
      <span className="ev-cal sr-only">
        {on.length === 1 ? "Calendar" : "Calendars"}: {on.map((c) => c.name).join(", ")}
      </span>
    </Link>
  );
}

// What a page about the Calendar says that no Member can see through: it stands
// above what it is about.
export function CalendarNotes({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="card warn">
      {children}
    </div>
  );
}
