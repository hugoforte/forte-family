// What a Health Document (glossary) may hold, free of the database, so the app
// shares it. No message here repeats what was typed or what is in a file: a
// refusal is logged, and what is in Health never is (ADR-0012).
import { ConvexError } from "convex/values";
import { EARLIEST } from "./observationRules";

export const DOCUMENT_KINDS = { labReport: "Lab Report", bodyScan: "Body Scan" } as const;
export type DocumentKind = keyof typeof DOCUMENT_KINDS;

export const MAX_TITLE = 100;
export const MAX_FROM = 100;
const DAY = 24 * 60 * 60 * 1000;

export const MB = 1_000_000;
export const MAX_FILE = 5 * MB;
// The Backup exports every file each night, and Convex gives 1 GB of traffic a
// month for free. Past that it may refuse every change in the app, a Chore's
// too, until the next month. 31 nights of 15 MB are less than half of it: the
// rest is for opening reports, a Backup by hand, a restore drill and previews.
export const MAX_FAMILY = 15 * MB;
// How much of it one Child's files take while they wait for a Parent, so that
// they cannot fill the Family's room alone.
export const MAX_WAITING = MAX_FILE;
// So that adding them up stays a small read.
export const MAX_DOCUMENTS = 500;
// The most pixels a picture may have. A small file can hold a picture that is
// too large for a phone to open.
const MAX_PIXELS = 25_000_000;

export type DocumentFields = { kind: string; title: string; from?: string; at: number };

const oneLine = (raw: unknown): string => (typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "");

// The fields of a Health Document, as they are stored.
export function parseDocument(raw: Record<string, unknown>, now = Date.now()): DocumentFields {
  if (typeof raw.kind !== "string" || !Object.hasOwn(DOCUMENT_KINDS, raw.kind)) {
    throw new ConvexError(`A report's kind is one of ${Object.keys(DOCUMENT_KINDS).join(", ")}`);
  }
  const title = oneLine(raw.title);
  if (title === "") throw new ConvexError("Give the report a title, such as what was tested");
  if (title.length > MAX_TITLE) throw new ConvexError(`A report's title is at most ${MAX_TITLE} characters`);
  const from = oneLine(raw.from);
  if (from.length > MAX_FROM) throw new ConvexError(`Where a report is from is at most ${MAX_FROM} characters`);
  if (typeof raw.at !== "number" || !(raw.at >= EARLIEST && raw.at <= now + DAY)) {
    throw new ConvexError("A report's date is from the year 2000 to today");
  }
  const at = Math.floor(raw.at / 60_000) * 60_000;
  return { kind: raw.kind, title, from: from === "" ? undefined : from, at };
}

export function sameDocument(a: DocumentFields, b: DocumentFields): boolean {
  return a.kind === b.kind && a.title === b.title && a.from === b.from && a.at === b.at;
}

// Kinds are stored as strings, so there may be one this code does not know.
export const documentKindName = (kind: string): string => (Object.hasOwn(DOCUMENT_KINDS, kind) ? DOCUMENT_KINDS[kind as DocumentKind] : "Report");

export type KeptFile = { contentType: "application/pdf" | "image/jpeg"; bytes: Uint8Array<ArrayBuffer> };

// A file as it is kept, told by its content alone: never by its name, nor by
// what a browser says it is. A PDF is kept as it is. A picture is kept as a
// JPEG that holds the picture and nothing else; the app turns every picture
// into one before it sends it (src/lib/files.ts).
export function keptFile(raw: unknown): KeptFile {
  if (!(raw instanceof ArrayBuffer) || raw.byteLength === 0) throw new ConvexError("Choose a file");
  if (raw.byteLength > MAX_FILE) throw new ConvexError("A file is at most 5 MB");
  const bytes = new Uint8Array(raw);
  if (startsWith(bytes, 0, "%PDF-")) return { contentType: "application/pdf", bytes };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { contentType: "image/jpeg", bytes: bareJpeg(bytes) };
  throw new ConvexError("A report is a PDF or a picture");
}

function startsWith(bytes: Uint8Array, at: number, text: string): boolean {
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

const BROKEN = "That picture is broken or cut short";

// A JPEG without all that is not the picture: the place and the time it was
// taken, the camera, comments, a small copy of it, and whatever comes after its
// end. A JPEG is a row of segments, each with a marker that says what it is.
export function bareJpeg(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  let hasSize = false;
  let hasPicture = false;
  for (;;) {
    if (bytes[i] !== 0xff) throw new ConvexError(BROKEN);
    // Any number of these may stand before a marker.
    while (bytes[i + 1] === 0xff) i++;
    const marker = bytes[i + 1];
    if (marker === 0xd9) {
      if (!hasPicture) throw new ConvexError(BROKEN);
      kept.push(bytes.subarray(i, i + 2));
      return joined(kept);
    }
    const end = i + 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
    // Not a number once the bytes are over, which is no more than any length.
    if (!(end >= i + 4 && end <= bytes.length)) throw new ConvexError(BROKEN);
    if (isExtra(marker)) {
      if (isNeeded(bytes, marker, i, end)) kept.push(bytes.subarray(i, end));
      i = end;
      continue;
    }
    if (!isOfPicture(marker)) throw new ConvexError(BROKEN);
    if (isSize(marker)) {
      const pixels = ((bytes[i + 5] << 8) | bytes[i + 6]) * ((bytes[i + 7] << 8) | bytes[i + 8]);
      if (hasSize || end < i + 9 || pixels === 0) throw new ConvexError(BROKEN);
      if (pixels > MAX_PIXELS) throw new ConvexError("That picture has too many pixels");
      hasSize = true;
    }
    let next = end;
    if (marker === 0xda) {
      if (!hasSize) throw new ConvexError(BROKEN);
      hasPicture = true;
      // The picture itself, up to the next marker. FF 00 stands for a byte FF
      // of it, and D0 to D7 are steps within it.
      while (next < bytes.length && !(bytes[next] === 0xff && bytes[next + 1] !== 0 && !(bytes[next + 1] >= 0xd0 && bytes[next + 1] <= 0xd7))) next++;
    }
    kept.push(bytes.subarray(i, next));
    i = next;
  }
}

const isExtra = (marker: number) => (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
// The size of the picture, how it is coded, and the picture.
const isSize = (marker: number) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
const isOfPicture = (marker: number) => isSize(marker) || [0xc4, 0xcc, 0xda, 0xdb, 0xdc, 0xdd].includes(marker);

// What a picture needs for its colors: how they are mixed, and the profile. The
// first segment can hold a small copy of the picture, and is short without it.
function isNeeded(bytes: Uint8Array, marker: number, at: number, end: number): boolean {
  if (marker === 0xe0) return startsWith(bytes, at + 4, "JFIF\0") && end - at === 18;
  if (marker === 0xe2) return startsWith(bytes, at + 4, "ICC_PROFILE\0");
  return marker === 0xee && startsWith(bytes, at + 4, "Adobe") && end - at === 16;
}

function joined(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}
