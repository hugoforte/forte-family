// Checks for a Proposal kind's arguments, which arrive as JSON from any
// caller. Each throws a ConvexError the caller can read.
import { ConvexError } from "convex/values";

export function asObject(args: unknown): Record<string, unknown> {
  if (typeof args !== "object" || args === null || Array.isArray(args)) throw new ConvexError("Expected an object");
  return args as Record<string, unknown>;
}

export function parseId(raw: unknown, what: string): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 64) throw new ConvexError(`${what} must be an id`);
  return raw;
}

export function optionalId(raw: unknown, what: string): string | undefined {
  return raw === undefined || raw === null ? undefined : parseId(raw, what);
}

export function parseVersion(raw: unknown): number {
  if (!Number.isInteger(raw) || (raw as number) < 1) throw new ConvexError("version must be a whole number");
  return raw as number;
}

// A trimmed title of 1 to `max` characters; `what` names it in the message.
export function parseTitle(raw: unknown, what: string, max: number, called = "title"): string {
  const title = typeof raw === "string" ? raw.trim() : "";
  if (title.length === 0) throw new ConvexError(`${what} needs a ${called}`);
  if (title.length > max) throw new ConvexError(`${what}'s ${called} is at most ${max} characters`);
  return title;
}
