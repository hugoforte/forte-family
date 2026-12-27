// Google Calendar. It asks for Events, adds one, and changes, deletes or restores one; and
// it adds a whole series, and deletes one that nobody changed. api.ts asks, and mapping.ts
// reads the answers and writes what goes there. How the app gets in is given to it, and
// nothing in the app gives it yet, so it is not in CALENDAR_CONNECTORS and no setting turns
// it on.
import { WriteRefusal, type CalendarConnector } from "../types";
import { addEvent, askForPage, editEvent, eventToEdit, isWithoutExceptions, occurrencesAt, versionOf, type AccessToken } from "./api";
import { addedFrom, eventFor, hasMark, hasRule, isDeleted, isSeries, occurrencesFrom, pageFrom, patchFor, restoreFor, seriesFor, writtenFrom } from "./mapping";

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
      const now = await eventToEdit(accessToken, externalId, was.id);
      const isIn = (event: unknown) => hasMark(event, mark);
      // The version of a deleted Event is one that no person has seen. One that has become
      // a series since would come back as all of it.
      const written = isDeleted(now) && !isSeries(now) ? await editEvent(accessToken, externalId, was.id, versionOf(now), restoreFor(was, mark), isIn) : { isDone: isIn(now), now };
      return await writtenFrom(written, was.id, timeZone);
    },
    // Google answers with the series alone, so its occurrences are asked for: only Google
    // knows their ids and versions.
    addSeries: async ({ externalId, timeZone }, event) => {
      const series = seriesFor(event, timeZone);
      const { now, isLater } = await addEvent(accessToken, externalId, series);
      if (isDeleted(now)) throw new WriteRefusal("gone");
      const occurrences = await occurrencesAt(accessToken, externalId, event.id)
        .then((items) => occurrencesFrom(items, timeZone))
        .catch(() => []);
      // One that is found later may have another rule by then, which can differ on days
      // alone that the app does not hold. Then its version is not the app's.
      const isOther = isLater && !hasRule(now, series.recurrence);
      return { version: (isOther ? undefined : versionOf(now)) ?? "", occurrences, isLater };
    },
    // Whether a change to one occurrence gives the series another version, Google's pages do
    // not say. So the version is not enough, and Google is asked for the exceptions before
    // each DELETE, also when it was too busy for the last one. One that is made between that
    // answer and the DELETE goes too, unless it gave the series another version: "If-Match"
    // then stops the DELETE.
    removeSeries: async ({ externalId }, { id, version }) => {
      const now = await eventToEdit(accessToken, externalId, id);
      if (isDeleted(now)) return { isDone: true };
      if (versionOf(now) !== version) return { isDone: false };
      const isAlone = async () => await isWithoutExceptions(accessToken, externalId, now);
      return { isDone: (await editEvent(accessToken, externalId, id, version, undefined, isDeleted, isAlone)).isDone };
    },
  },
});
