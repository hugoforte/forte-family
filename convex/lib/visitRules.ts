// What a Visit (glossary) may hold, free of the database, so the app shares
// it. No message here repeats what was typed: a refusal is logged, and what is
// in Health never is (ADR-0012).
import { ConvexError } from "convex/values";
import { EARLIEST } from "./observationRules";

export const VISIT_KINDS = { doctor: "Doctor", dentist: "Dentist", other: "Other" } as const;
export type VisitKind = keyof typeof VISIT_KINDS;

export const MAX_WITH = 100;
export const MAX_NOTE = 2000;
// How far ahead one can be, so a mistyped year is caught.
const AHEAD = 5 * 366 * 24 * 60 * 60 * 1000;

export type VisitFields = { kind: string; with: string; at: number; note?: string };

// The fields of a Visit, as they are stored.
export function parseVisit(raw: Record<string, unknown>, now = Date.now()): VisitFields {
  if (typeof raw.kind !== "string" || !Object.hasOwn(VISIT_KINDS, raw.kind)) {
    throw new ConvexError(`A Visit's kind is one of ${Object.keys(VISIT_KINDS).join(", ")}`);
  }
  const who = typeof raw.with === "string" ? raw.with.trim().replace(/\s+/g, " ") : "";
  if (who === "") throw new ConvexError("Say who the Visit is with");
  if (who.length > MAX_WITH) throw new ConvexError(`Who a Visit is with is at most ${MAX_WITH} characters`);
  if (typeof raw.at !== "number" || !(raw.at >= EARLIEST && raw.at <= now + AHEAD)) {
    throw new ConvexError("A Visit's time is from the year 2000 to five years from now");
  }
  // To the minute, as the app shows and edits it.
  const at = Math.floor(raw.at / 60_000) * 60_000;
  return { kind: raw.kind, with: who, at, note: parseNote(raw.note) };
}

function parseNote(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") throw new ConvexError("A Visit's note is text");
  const note = raw.replace(/\r\n?/g, "\n").trim();
  if (note.length > MAX_NOTE) throw new ConvexError("A Visit's note is at most 2,000 characters");
  return note === "" ? undefined : note;
}

export function sameVisit(a: VisitFields, b: VisitFields): boolean {
  return a.kind === b.kind && a.with === b.with && a.at === b.at && a.note === b.note;
}

// "Dentist, Dr. Alvarez", or "Family doctor" for a doctor who is called that.
// Kinds are stored as strings, so one this code does not know adds nothing.
export function visitTitle({ kind, with: who }: Pick<VisitFields, "kind" | "with">): string {
  if (kind === "other" || !Object.hasOwn(VISIT_KINDS, kind)) return who;
  const name = VISIT_KINDS[kind as VisitKind];
  return who.toLowerCase().includes(name.toLowerCase()) ? who : `${name}, ${who}`;
}
