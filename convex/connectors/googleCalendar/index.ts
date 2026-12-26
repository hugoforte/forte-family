// Google Calendar. It asks for Events, adds one, and changes, deletes or restores one:
// api.ts asks, and mapping.ts reads the answers and writes what goes there. How the app
// gets in is given to it, and nothing in the app gives it yet, so it is not in
// CALENDAR_CONNECTORS and no setting turns it on.
import type { CalendarConnector } from "../types";
import { addEvent, askForPage, editEvent, eventToRestore, versionOf, type AccessToken } from "./api";
import { addedFrom, eventFor, hasMark, isDeleted, isSeries, pageFrom, patchFor, restoreFor, writtenFrom } from "./mapping";

export type { AccessToken };

export const googleCalendar = (accessToken: AccessToken): CalendarConnector => ({
  id: "google-calendar",
  name: "Google Calendar",
  area: "calendar",
  arrives: { kind: "poll", everyMinutes: 15 },
  read: async ({ externalId, timeZone }, from, page) => await pageFrom(await askForPage(accessToken, externalId, from, page), timeZone, "token" in from),
  writes: {
    add: async ({ externalId, timeZone }, event) => {
      const { now, isLater } = await addEvent(accessToken, externalId, eventFor(event));
      return { isDone: true, now: await addedFrom(now, timeZone), isLater };
    },
    change: async ({ externalId, timeZone }, { was: { id, version }, mark, fields }) =>
      await writtenFrom(await editEvent(accessToken, externalId, id, version, patchFor(fields, mark), (now) => hasMark(now, mark)), id, timeZone),
    // Google shows how to delete one occurrence by its status, and does not say what a
    // DELETE does to one
    // (https://developers.google.com/workspace/calendar/api/guides/recurringevents).
    remove: async ({ externalId, timeZone }, { was: { id, version, seriesId } }) =>
      await writtenFrom(await editEvent(accessToken, externalId, id, version, seriesId === undefined ? undefined : { status: "cancelled" }, isDeleted), id, timeZone),
    restore: async ({ externalId, timeZone }, { was, mark }) => {
      const now = await eventToRestore(accessToken, externalId, was.id);
      const isIn = (event: unknown) => hasMark(event, mark);
      // The version of a deleted Event is one that no person has seen. One that has become
      // a series since would come back as all of it.
      const written = isDeleted(now) && !isSeries(now) ? await editEvent(accessToken, externalId, was.id, versionOf(now), restoreFor(was, mark), isIn) : { isDone: isIn(now), now };
      return await writtenFrom(written, was.id, timeZone);
    },
  },
});
