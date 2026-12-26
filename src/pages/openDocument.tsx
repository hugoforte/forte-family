import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { DocumentKind } from "../../convex/lib/documentRules";
import type { LineField } from "../lib/reportValues";
import { toLocalInput } from "../lib/time";
import { openForm } from "./openForm";

// The Health Document that is open, and the form of one. The file that a Member
// picked waits here with what they typed, until both are sent together. So do
// the values that they type in from the file of a kept one.

export type HealthDocument = FunctionReturnType<typeof api.health.document>;
export type TypedDocument = {
  kind: string;
  title: string;
  from: string;
  // Its day, as a date input holds it.
  on: string;
  file: File | null;
  // Once the values are typed in beside the file, and nothing else is.
  values: TypedValues | null;
};

// A line of the list, and one that is being typed. `key` tells the lines apart
// on the page, and `id` is that of a value that is saved.
export type TypedLine = Record<LineField, string> & { key: number; id?: string };
// `key` is that of the line it takes the place of, and null for a new one.
export type LineDraft = Record<LineField, string> & { key: number | null; unitFrom: string | null };
export type TypedValues = {
  // The values as the form opened with them.
  seen: { id: string; version: number }[];
  lines: TypedLine[];
  draft: LineDraft;
};
export const NEW_LINE: LineDraft = { key: null, name: "", result: "", unit: "", range: "", unitFrom: null };

type SavedValue = FunctionReturnType<typeof api.health.values>["values"][number];
export const typedFrom = (values: SavedValue[]): TypedValues => ({
  seen: values.map(({ id, version }) => ({ id, version })),
  lines: values.map(({ id, name, result, unit = "", range = "" }, key) => ({ key, id, name, result, unit, range })),
  draft: NEW_LINE,
});

const isSameLine = (a: Record<LineField, string>, b: Record<LineField, string>) => a.name === b.name && a.result === b.result && a.unit === b.unit && a.range === b.range;
// Whether the line that is being typed holds nothing that the list does not.
export const isDraftDone = ({ lines, draft }: TypedValues): boolean => isSameLine(draft, lines.find(({ key }) => key === draft.key) ?? NEW_LINE);
const isSameValues = (a: TypedValues | null, b: TypedValues | null) =>
  a === b || (a !== null && b !== null && isDraftDone(b) && a.lines.length === b.lines.length && a.lines.every((line, i) => line.id === b.lines[i].id && isSameLine(line, b.lines[i])));

const FIRST: DocumentKind = "labReport";

export const typedOf = (document: HealthDocument | null): TypedDocument =>
  document
    ? { kind: document.kind, title: document.title, from: document.from ?? "", on: toLocalInput(document.at).slice(0, 10), file: null, values: null }
    : { kind: FIRST, title: "", from: "", on: "", file: null, values: null };

export const {
  Provider: OpenDocumentProvider,
  useOpen: useOpenDocument,
  useUnsaved: useUnsavedDocument,
} = openForm<HealthDocument, TypedDocument>({
  typedOf,
  isSame: (a, b) => a.kind === b.kind && a.title === b.title && a.from === b.from && a.on === b.on && a.file === b.file && isSameValues(a.values, b.values),
});
