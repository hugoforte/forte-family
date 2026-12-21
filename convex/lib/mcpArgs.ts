// Arguments as the MCP tools (mcpChores.ts, mcpTraining.ts) get them: one
// JSON object from the Agent, checked here since a client may ignore a
// tool's input schema.
import { ConvexError } from "convex/values";

export function parseArguments(json: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(json);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`Tool arguments must be a JSON object, not ${json.slice(0, 100)}`);
  return parsed as Record<string, unknown>;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

// An ISO 8601 time with its offset; `format` says so when it is not one.
// Date.parse rolls an impossible date such as February 30 into the next
// month, so the parts must survive a round trip.
export function parseIsoTime(raw: unknown, format: string): number {
  const parts = typeof raw === "string" ? ISO.exec(raw) : null;
  if (!parts) throw new ConvexError(format);
  const [year, month, day, hour, minute, second] = parts.slice(1, 7).map((part) => Number(part ?? 0));
  const wall = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  const sameWall =
    wall.getUTCFullYear() === year && wall.getUTCMonth() === month - 1 && wall.getUTCDate() === day && wall.getUTCHours() === hour && wall.getUTCMinutes() === minute && wall.getUTCSeconds() === second;
  const at = Date.parse(raw as string);
  if (!sameWall || Number.isNaN(at)) throw new ConvexError(`${raw as string} is not a real time`);
  return at;
}
