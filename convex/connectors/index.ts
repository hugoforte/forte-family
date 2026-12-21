// Every Connector this codebase has, by id. A deployment turns on the ones its
// Family uses with CONNECTORS, a comma-separated list of ids; the rest stay
// off. Adding a Connector is adding its folder and a line here.
import { tonal } from "./tonal";
import type { Connector } from "./types";

export const ALL_CONNECTORS: Record<string, Connector> = { tonal };

// Polled no more often than this, so one poll ends (an action runs at most
// 10 minutes) before the next of the same Connection starts.
export const MIN_EVERY_MINUTES = 15;

// The Connectors CONNECTORS turns on. An id that names no Connector, or one
// that would poll too often, is a mistake in the deployment's settings or
// the code: it is logged and left off, and the others work.
export function enabledConnectors(setting: string | undefined, all: Record<string, Connector> = ALL_CONNECTORS): Connector[] {
  const ids = (setting ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const on: Connector[] = [];
  for (const id of ids) {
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
