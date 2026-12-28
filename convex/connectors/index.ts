// Every Connector this codebase has, by id. A deployment turns on the ones its
// Family uses with CONNECTORS, a comma-separated list of ids; the rest stay
// off. Adding a Connector is adding its folder and a line here.
import { pretendCalendar } from "./pretendCalendar";
import { tonal } from "./tonal";
import type { CalendarConnector, Connector } from "./types";

export const ALL_CONNECTORS: Record<string, Connector> = { tonal };

// Those that bring in the Family's calendars.
export const CALENDAR_CONNECTORS: Record<string, CalendarConnector> = { "pretend-calendar": pretendCalendar };

// Polled no more often than this, so one poll ends (an action runs at most
// 10 minutes) before the next of the same Connection starts.
export const MIN_EVERY_MINUTES = 15;

const idsIn = (setting: string | undefined) =>
  (setting ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

// The Connectors CONNECTORS turns on. An id that names no Connector, or one
// that would poll too often, is a mistake in the deployment's settings or
// the code: it is logged and left off, and the others work.
export function enabledConnectors(setting: string | undefined, all: Record<string, Connector> = ALL_CONNECTORS): Connector[] {
  const on: Connector[] = [];
  for (const id of idsIn(setting)) {
    if (CALENDAR_CONNECTORS[id] && !CALENDAR_CONNECTORS[id].isPretend) continue;
    const connector = all[id];
    if (!connector) {
      console.error(`CONNECTORS names ${id}, which is no Connector; the Connectors are ${Object.keys(all).join(", ") || "none yet"}`);
    } else if (!(connector.arrives.everyMinutes >= MIN_EVERY_MINUTES)) {
      console.error(`Connector ${id} polls every ${connector.arrives.everyMinutes} minutes; it must wait at least ${MIN_EVERY_MINUTES}, so it is off`);
    } else {
      on.push(connector);
    }
  }
  return on;
}

// The calendar Connectors that are on: those that CONNECTORS names, and a
// pretend one wherever the made-up Family may be (ALLOW_DEMO_SEED), and nowhere
// else, whatever CONNECTORS says.
export function enabledCalendarConnectors(env: { CONNECTORS?: string; ALLOW_DEMO_SEED?: string }): CalendarConnector[] {
  const named = idsIn(env.CONNECTORS);
  return Object.values(CALENDAR_CONNECTORS).filter(
    (c) => (c.isPretend ? env.ALLOW_DEMO_SEED === "true" : named.includes(c.id)) && c.arrives.everyMinutes >= MIN_EVERY_MINUTES,
  );
}
