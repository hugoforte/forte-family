// The interface every Connector implements (ADR-0011). A Connector is a
// plugin in its own folder under convex/connectors/ that reaches one outside
// service. The core (convex/connections.ts) keeps its Connections, seals its
// sign-ins, runs it on a timer and writes what it brings in through the
// Training rules, checking Access; it never names a service. One that brings in
// the Family's calendars is another kind, at the end of this file.
import type { Area } from "../lib/accessRules";
import type { AskedEvent } from "../lib/calendarAsks";
import type { EventRepeats } from "../lib/calendarRepeats";
import type { CalendarRight, EventTraits } from "../lib/calendarRules";
import type { ExerciseType } from "../lib/trainingRules";
import type { WorkoutSet } from "../lib/workouts";

// A field the Member fills in to sign in to the service.
export type SignInField = { name: string; label: string; secret: boolean };

// An Exercise as the service names it, with the service's own id for it. The
// core takes the catalog's when catalogId names one; else the Family's own it
// made for this one before; else the Family's own of that name and type; else
// it adds one for the Family.
export type ImportedExerciseRef = { externalId: string; name: string; type: ExerciseType; equipment?: string; catalogId?: string };

export type ImportedExercise = { exercise: ImportedExerciseRef; equipment?: string; notes?: string; sets: WorkoutSet[] };

// A Workout as the service has it, with the service's own id for it, so a
// Workout is brought in once however often the Connector is polled.
export type ImportedWorkout = {
  externalId: string;
  at: number;
  durationMin?: number;
  title: string;
  notes?: string;
  exercises: ImportedExercise[];
  timeZone?: string;
};

// What a Connector keeps between runs: whatever lets it call the service
// again, such as a refresh token, and never the Member's password unless the
// service takes nothing else. The Connector sees it plain; the core seals it
// before it is stored.
export type Secret = string;

export type Connected = {
  // Who the Member is at the service, such as their email address, shown on
  // the Connection.
  account: string;
  secret: Secret;
  cursor?: string;
};

export type Polled = {
  // At most the limit poll was given, oldest first.
  workouts: ImportedWorkout[];
  // True when the service has more after these; the core polls again soon.
  more?: boolean;
  // Where the next poll starts: just after the last Workout returned.
  cursor?: string;
};

// The service refused, in words a Member can act on, such as a wrong
// password. Any other error is a bug in the Connector, shown on the
// Connection as a failure.
export class ConnectorRefusal extends Error {}

export type Connector = {
  id: string;
  name: string;
  area: Extract<Area, "training">;
  signIn: { kind: "password"; fields: SignInField[] };
  arrives: { kind: "poll"; everyMinutes: number };
  connect: (fields: Record<string, string>) => Promise<Connected>;
  // keep stores a secret the service rotated, at once: call it as soon as
  // the new one is in hand, before anything else that can fail.
  poll: (secret: Secret, cursor: string | undefined, limit: number, keep: (rotated: Secret) => Promise<void>) => Promise<Polled>;
};

// --- Calendars. The core (convex/calendarSync.ts) keeps a copy of each of the
// Family's calendars, and a Connector does no more than ask the service for it.

// An Event as the service has it: one that repeats comes as its occurrences,
// each with an id of its own. The core parses it (lib/calendarEvents.ts), and
// takes what a Connector leaves out in the more private way.
export type ImportedEvent = {
  id: string;
  version: string;
  // When it last changed, where the service says so.
  updatedAt?: number;
  // The same on every calendar this Event is on.
  uid?: string;
  // For an occurrence, its series, and when it was to start before anyone moved
  // it. That is the same text on every calendar too, whatever its time zone.
  seriesId?: string;
  originalStart?: string;
  // One that lasts all day has days, by their number (lib/repeat.ts), the last
  // of them a day of the Event. Any other has moments, and the time zones that
  // they were written in.
  when: { firstDay: number; lastDay: number } | { startAt: number; endAt: number; startZone?: string; endZone?: string };
  // The service hides it from others who see this calendar.
  isPrivate: boolean;
  title?: string;
  place?: string;
  notes?: string;
  link?: string;
  // The marks of its guests' addresses (lib/guestMark.ts). The core looks for
  // Members among them, and keeps none. No address goes further than a Connector.
  guests?: string[];
  // Whom it is for, as the app wrote it on an Event that was made here; nobody
  // for the whole Family.
  isFor?: string[];
  traits: Omit<EventTraits, "isBusy">;
};

// One that was deleted, or that the app may no longer see. Also a whole series, by
// its own id: the core reads everything again when one goes that it does not know.
export type GoneEvent = { id: string; isGone: true; updatedAt?: number };

export type CalendarPage = {
  changes: (ImportedEvent | GoneEvent)[];
  // What the service lets the app do with the calendar as of now, where it
  // says so: the copy of one that shows less than before is read again whole.
  right?: CalendarRight;
  // What to ask for the next page with. Absent on the last one, which has the
  // token that the next read starts from.
  nextPage?: string;
  token?: string;
};

// Why the service gave no page. No word of the service's own goes with it,
// because it may hold an address or a title.
// - tokenEnded: it takes this token no more, or the Connector cannot say in
//   changes what happened since. The core reads the whole calendar.
// - notShared: the calendar is gone, or not shared with the app any more.
// - signInRefused: it does not let the app in at all.
// - unavailable: it is down, or the app asked too often.
export type CalendarRefusalKind = "tokenEnded" | "notShared" | "signInRefused" | "unavailable";

export class CalendarRefusal extends Error {
  readonly kind: CalendarRefusalKind;
  // How long the service asks to be left alone.
  readonly waitMs: number | undefined;
  constructor(kind: CalendarRefusalKind, waitMs?: number) {
    super(kind);
    this.kind = kind;
    this.waitMs = waitMs;
  }
}

// What to read: every Event that touches the time from startAt to before endAt,
// or what changed since a token.
export type ReadFrom = { startAt: number; endAt: number } | { token: string };

export type CalendarConnector = {
  id: string;
  name: string;
  area: Extract<Area, "calendar">;
  // Made up, for previews and dev alone (connectors/index.ts).
  isPretend?: true;
  arrives: { kind: "poll"; everyMinutes: number };
  // One page. Throws a CalendarRefusal when the service refuses; any other
  // error is a fault: in the Connector, or an answer that it cannot read.
  read: (calendar: OneCalendar, from: ReadFrom, page: string | undefined) => Promise<CalendarPage>;
  // Absent on a service that the app only reads.
  writes?: CalendarWrites;
};

// What the app may do to a calendar, one Event at a time: one that stands alone, or
// one occurrence of a series. A whole series it adds, and takes away again as long as it
// is as the app added it; it changes none. None of these invites anyone, or has the
// service write to a guest. Each throws a WriteRefusal; the core takes any
// other error for "notKnown". Asked again after an answer that was lost, each finds
// out what became of the first time, and does nothing twice.
export type CalendarWrites = {
  // Puts one Event on the calendar, and gives it as the service then has it. With an
  // id that is there already, it gives the one that is there.
  add: (calendar: OneCalendar, event: NewEvent) => Promise<Written & { isDone: true; now: ImportedEvent }>;
  // Changes the fields that are named, and no other, of the version that is named.
  change: (calendar: OneCalendar, edit: EventEdit & { fields: ChangedFields }) => Promise<Written>;
  // Deletes that version. One that is deleted already counts as done.
  remove: (calendar: OneCalendar, edit: EventEdit) => Promise<Written>;
  // Brings back one that was deleted, as long as the service can.
  restore: (calendar: OneCalendar, edit: EventEdit) => Promise<Written>;
  // Puts an Event that repeats on the calendar, in one write, under the one id. Gives the
  // version of the series, and its occurrences as the service then has them, or none where
  // it could not be asked for those: they are there all the same, and a read brings them.
  // isLater: as in Written. The version is empty when somebody has changed how it repeats
  // by then.
  addSeries: (calendar: OneCalendar, event: NewSeries) => Promise<{ version: string; occurrences: ImportedEvent[]; isLater?: boolean }>;
  // Deletes a whole series of that version, with every occurrence, as long as nobody
  // changed or deleted one of them alone either. If not done, somebody did, or the service
  // does not say, and nothing was written. One that is deleted already counts as done.
  removeSeries: (calendar: OneCalendar, series: { id: string; version: string }) => Promise<{ isDone: boolean }>;
};
export type OneCalendar = { externalId: string; timeZone: string };

export type EventEdit = {
  // The Event as the app had it, with the version that the person saw.
  was: KnownEvent;
  // Chosen by the app, the same each time it asks for this edit. A Connector writes it
  // where people do not see it, so that the Event says whether the edit arrived.
  mark: string;
};

export type KnownEvent = Pick<ImportedEvent, "id" | "version" | "uid" | "seriesId" | "originalStart" | "when" | "title" | "place" | "notes" | "link"> & {
  isFor: string[];
  // Its title, its place or its notes go on after what is here.
  isCut?: boolean;
};

// Null for one that is to have none.
export type ChangedFields = {
  title?: string | null;
  place?: string | null;
  notes?: string | null;
  start?: TimeAsked;
  end?: TimeAsked;
  isFor?: string[];
};
// One end of an Event: a day for one that lasts all day, and both ends are days of the
// Event; the clock on the wall of a time zone, by its name; or a moment that the
// service gave before, with its time zone if it had one.
export type TimeAsked = { day: number } | { day: number; minutes: number; timeZone: string } | { at: number; timeZone?: string };

// Whether it is done. The Event as the service has it now is then what was asked for,
// but for isLater: the answer to the write was lost, and a later look found it done, so
// somebody may have changed the Event in between. If not done, somebody else changed or
// deleted it first, and nothing was written; it comes along where the service gave it.
export type Written = { isDone: true; now: ImportedEvent | GoneEvent; isLater?: boolean } | { isDone: false; now?: ImportedEvent | GoneEvent };

// An Event to put on a calendar. Its times are those of the clocks in a time zone,
// which goes with them by its name: the service then has them right also when the
// clocks there come to change on another day.
export type NewEvent = Omit<AskedEvent, "memberIds" | "repeats"> & {
  // Chosen by the app: 32 characters, each a digit or one of a to f.
  id: string;
  // The Members it is for, by their ids; nobody for the whole Family. The Connector
  // writes them where people do not see them, and gives them back as isFor.
  isFor: string[];
};
// One that repeats (lib/calendarRepeats.ts): `when` is that of the first, and the others
// follow by the clocks of the same time zone.
export type NewSeries = NewEvent & { repeats: EventRepeats };

// Why the service did not do what the app asked. No word of its own goes with it.
// - notAllowed: the calendar or the Event is gone, or the app may not write there.
// - notTaken: it does not take this as it is.
// - unavailable: it is down, or the app asked too often. Nothing was done.
// - gone: somebody has deleted the Event, or it is deleted for good.
// - notKnown: it gave no answer, so it may be done.
export const WRITE_REFUSALS = ["notAllowed", "notTaken", "unavailable", "gone", "notKnown"] as const;
export type WriteRefusalKind = (typeof WRITE_REFUSALS)[number];

export class WriteRefusal extends Error {
  readonly kind: WriteRefusalKind;
  constructor(kind: WriteRefusalKind) {
    super(kind);
    this.kind = kind;
  }
}
