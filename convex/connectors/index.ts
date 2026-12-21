// Every Connector this codebase has, by id. A deployment turns on the ones its
// Family uses with CONNECTORS, a comma-separated list of ids; the rest stay
// off. Adding a Connector is adding its folder and a line here.
import type { Connector } from "./types";

export const ALL_CONNECTORS: Record<string, Connector> = {};

// The Connectors CONNECTORS turns on. An id that names no Connector is a
// mistake in the deployment's settings, and says so.
export function enabledConnectors(setting: string | undefined, all: Record<string, Connector> = ALL_CONNECTORS): Connector[] {
  const ids = (setting ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return ids.map((id) => {
    const connector = all[id];
    if (!connector) throw new Error(`CONNECTORS names ${id}, which is no Connector; the Connectors are ${Object.keys(all).join(", ") || "none yet"}`);
    return connector;
  });
}
