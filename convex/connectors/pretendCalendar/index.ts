// A calendar service that does not exist, for previews, dev and tests: it reaches
// nothing, and is off wherever the made-up Family may not be (connectors/index.ts).
// It has the three calendars that seed.ts puts in the app, each with the same
// made-up week again and again, so there is something to see on any day: a series
// with an occurrence that was moved and one that was deleted, a trip, a night, a
// flight between two time zones, a private Event, and one on two calendars.
import { guestMark } from "../../lib/guestMark";
import { withFields } from "../../lib/calendarAsks";
import { timesOfSeries } from "../../lib/calendarRepeats";
import { atMinutes, dayOf } from "../../lib/repeat";
import { CalendarRefusal, WriteRefusal, type CalendarConnector, type ImportedEvent, type KnownEvent, type NewEvent } from "../types";

// Their addresses, as a service would give them.
export const PRETEND_CALENDARS = { family: "family@calendar.example.com", parents: "parents@calendar.example.com", band: "band@calendar.example.com" } as const;
type PretendId = keyof typeof PRETEND_CALENDARS;

const EVENTS_A_PAGE = 100;
const TOKEN = "nothing changes here";
const HOUR = 60;
const FIRST_VERSION = "1";

const plain = { isInvitation: false, hasGuests: false, isMadeByService: false, isLocked: false };

type Parts = Partial<Omit<ImportedEvent, "id" | "when">>;

// The Events of the week that begins on a Monday, by the number of that day and
// of the week. Every fourth week has the exceptions.
function weekOf(calendar: PretendId, monday: number, week: number, timeZone: string): ImportedEvent[] {
  const turn = week % 4;
  const event = (key: string, when: ImportedEvent["when"], parts: Parts): ImportedEvent => ({
    id: `${calendar}-${key}-${week}`,
    version: FIRST_VERSION,
    updatedAt: 0,
    uid: `${key}-${week}@calendar.example.com`,
    isPrivate: false,
    link: `https://calendar.example.com/${calendar}/${key}-${week}`,
    traits: plain,
    when,
    ...parts,
  });
  const at = (day: number, minutes: number) => atMinutes(monday + day, minutes, timeZone);
  const timed = (day: number, from: number, minutes: number) => ({ startAt: at(day, from), endAt: at(day, from + minutes), startZone: timeZone, endZone: timeZone });
  const days = (first: number, last = first) => ({ firstDay: monday + first, lastDay: monday + last });
  const occurrence = (series: string, day: number) => ({ uid: `${series}@calendar.example.com`, seriesId: `${calendar}-${series}`, originalStart: `${monday + day}` });

  if (calendar === "band") {
    return [event("rehearsal", timed(3, 16 * HOUR, 90), { title: "Band rehearsal", place: "Music room", ...occurrence("rehearsal", 3) })];
  }
  // On both of the others.
  const dinner = event("dinner", timed(6, 17 * HOUR, 2 * HOUR), { title: "Dinner at the neighbors'", place: "12 Example Street" });
  if (calendar === "parents") {
    return [
      dinner,
      event("budget", timed(1, 20 * HOUR + 30, 45), { title: "Budget evening" }),
      // The service keeps what this one is to itself.
      event("private", timed(4, 12 * HOUR, HOUR), { isPrivate: true, title: "Nobody may read this", place: "Nor this", notes: "Nor this" }),
      ...(turn === 2 ? [event("flight", { startAt: at(2, 9 * HOUR), endAt: at(2, 17 * HOUR), startZone: "Europe/Paris", endZone: timeZone }, { title: "Flight home", notes: "Terminal 2.\nBring the passports." })] : []),
    ];
  }
  // Soccer is every Tuesday: moved to Wednesday once in four weeks, and off once.
  const soccerDay = turn === 1 ? 2 : 1;
  return [
    dinner,
    ...(turn === 3 ? [] : [event("soccer", timed(soccerDay, 17 * HOUR + 30, HOUR), { title: "Soccer practice", place: "Field 3", notes: "Bring <b>both</b> shirts.", ...occurrence("soccer", 1) })]),
    event("swimming", timed(3, 15 * HOUR + 30, 45), { title: "Swimming", place: "Town pool", guests: ["e2e-child@example.org"], traits: { ...plain, hasGuests: true } }),
    event("recycling", days(4), { title: "Recycling goes out" }),
    // Over midnight.
    ...(turn === 0 ? [event("sleepover", timed(5, 19 * HOUR, 14 * HOUR), { title: "Sleepover", guests: ["e2e-child@example.org", "robin@example.org"], traits: { ...plain, isInvitation: true, hasGuests: true } })] : []),
    ...(turn === 1 ? [event("market", days(5, 6), { title: "Street market" })] : []),
    // From a Friday, over ten days.
    ...(turn === 2 ? [event("trip", days(4, 13), { title: "Trip to the lake", place: "Example Lake", notes: `Packing list: ${"socks, ".repeat(700)}and a towel.` })] : []),
  ];
}

function takesWrites(externalId: string): void {
  if (externalId !== PRETEND_CALENDARS.family && externalId !== PRETEND_CALENDARS.parents) throw new WriteRefusal("notAllowed");
}

const newEvent = (event: Omit<NewEvent, "when">, when: ImportedEvent["when"]): ImportedEvent => ({ ...event, version: FIRST_VERSION, updatedAt: Date.now(), uid: `${event.id}@calendar.example.com`, isPrivate: false, when, traits: plain });

// An Event once it was changed, by the app or by the somebody who is always first to
// change the recycling: so a preview can show what happens then.
const nextOf = ({ isCut: _, ...event }: KnownEvent): ImportedEvent => ({ ...event, version: String(Number(event.version) + 1), updatedAt: Date.now(), isPrivate: false, traits: plain });

export const pretendCalendar: CalendarConnector = {
  id: "pretend-calendar",
  name: "Pretend Calendar",
  area: "calendar",
  isPretend: true,
  // Nothing changes here, so once a day is enough.
  arrives: { kind: "poll", everyMinutes: 24 * HOUR },

  read: async ({ externalId, timeZone }, from, page) => {
    const calendar = (Object.keys(PRETEND_CALENDARS) as PretendId[]).find((id) => PRETEND_CALENDARS[id] === externalId);
    if (!calendar) throw new CalendarRefusal("notShared");
    if ("token" in from) {
      if (from.token !== TOKEN) throw new CalendarRefusal("tokenEnded");
      return { changes: [], right: "write", token: TOKEN };
    }
    const [first, last] = [dayOf(from.startAt, timeZone), dayOf(from.endAt, timeZone)];
    const changes: ImportedEvent[] = [];
    // January 5, 1970, was a Monday. The trip reaches into the week after the next.
    for (let week = Math.floor((first - 4) / 7) - 2; 4 + week * 7 <= last; week++) changes.push(...weekOf(calendar, 4 + week * 7, week, timeZone));
    const start = page === undefined ? 0 : Number(page);
    const next = start + EVENTS_A_PAGE;
    const marked = changes.slice(start, next).map(async (e) => ({ ...e, ...(e.guests && { guests: await Promise.all(e.guests.map(guestMark)) }) }));
    return { changes: await Promise.all(marked), right: "write", ...(next < changes.length ? { nextPage: String(next) } : { token: TOKEN }) };
  },

  // Nothing is kept here: what the app wrote is in its copy alone, and goes from there
  // with the next read of the whole calendar, within a week. The band's calendar takes
  // nothing, so that a preview can show what happens then.
  writes: {
    add: async ({ externalId }, { when, ...event }) => {
      takesWrites(externalId);
      const times: ImportedEvent["when"] =
        "firstDay" in when
          ? when
          : {
              startAt: atMinutes(when.start.day, when.start.minutes, when.timeZone),
              endAt: atMinutes(when.end.day, when.end.minutes, when.timeZone),
              startZone: when.timeZone,
              endZone: when.timeZone,
            };
      return { isDone: true, now: newEvent(event, times) };
    },
    change: async ({ externalId }, { was, fields }) => {
      takesWrites(externalId);
      const isTooLate = was.version === FIRST_VERSION && was.id.startsWith("family-recycling-");
      return isTooLate ? { isDone: false, now: nextOf({ ...was, title: "Recycling and glass go out" }) } : { isDone: true, now: nextOf(withFields(was, fields)) };
    },
    remove: async ({ externalId }, { was }) => {
      takesWrites(externalId);
      return { isDone: true, now: { id: was.id, isGone: true } };
    },
    restore: async ({ externalId }, { was }) => {
      takesWrites(externalId);
      return { isDone: true, now: nextOf(was) };
    },
    addSeries: async ({ externalId }, { repeats, when, ...event }) => {
      takesWrites(externalId);
      const occurrences = timesOfSeries(when, repeats).map((time, n) => ({ ...newEvent({ ...event, id: `${event.id}-${n}` }, time), uid: `${event.id}@calendar.example.com`, seriesId: event.id, originalStart: String(n) }));
      return { version: FIRST_VERSION, occurrences };
    },
    // That nobody changed one of them, the app's copy knows already.
    removeSeries: async ({ externalId }) => {
      takesWrites(externalId);
      return { isDone: true };
    },
  },
};
