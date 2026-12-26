// Google Calendar. It asks for Events and adds one, and changes or deletes none:
// api.ts asks, and mapping.ts reads the answer and writes the new Event. How the app
// gets in is given to it, and nothing in the app gives it yet, so it is not in
// CALENDAR_CONNECTORS and no setting turns it on.
import type { CalendarConnector } from "../types";
import { addEvent, askForPage, type AccessToken } from "./api";
import { addedFrom, eventFor, pageFrom } from "./mapping";

export type { AccessToken };

export const googleCalendar = (accessToken: AccessToken): CalendarConnector => ({
  id: "google-calendar",
  name: "Google Calendar",
  area: "calendar",
  arrives: { kind: "poll", everyMinutes: 15 },
  read: async ({ externalId, timeZone }, from, page) => await pageFrom(await askForPage(accessToken, externalId, from, page), timeZone, "token" in from),
  add: async ({ externalId, timeZone }, event) => await addedFrom(await addEvent(accessToken, externalId, eventFor(event)), timeZone),
});
