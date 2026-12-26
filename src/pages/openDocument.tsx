import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { DocumentKind } from "../../convex/lib/documentRules";
import { toLocalInput } from "../lib/time";
import { openForm } from "./openForm";

// The Health Document that is open, and the form of one. The file that a Member
// picked waits here with what they typed, until both are sent together.

export type HealthDocument = FunctionReturnType<typeof api.health.document>;
export type TypedDocument = {
  kind: string;
  title: string;
  from: string;
  // Its day, as a date input holds it.
  on: string;
  file: File | null;
};

const FIRST: DocumentKind = "labReport";

export const {
  Provider: OpenDocumentProvider,
  useOpen: useOpenDocument,
  useUnsaved: useUnsavedDocument,
} = openForm<HealthDocument, TypedDocument>({
  typedOf: (document) =>
    document
      ? { kind: document.kind, title: document.title, from: document.from ?? "", on: toLocalInput(document.at).slice(0, 10), file: null }
      : { kind: FIRST, title: "", from: "", on: "", file: null },
  isSame: (a, b) => a.kind === b.kind && a.title === b.title && a.from === b.from && a.on === b.on && a.file === b.file,
});
