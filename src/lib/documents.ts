// What changed in a Health Document, as the pages of Health say it.
import type { DocumentFields } from "../../convex/lib/documentRules";

// "the title and the date": for a Parent who decides about a change.
export function changedInDocument(now: DocumentFields, then: DocumentFields): string {
  const parts = [
    now.kind !== then.kind && "the kind",
    now.title !== then.title && "the title",
    now.from !== then.from && "where it is from",
    now.at !== then.at && "the date",
  ].filter((part) => part !== false);
  return new Intl.ListFormat("en").format(parts);
}
