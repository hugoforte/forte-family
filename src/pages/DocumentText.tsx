import { documentKindName, type DocumentFields } from "../../convex/lib/documentRules";
import { formatDate } from "../lib/time";

// "Lab Report · Dec 19 · Northside Lab"
export function documentLine({ kind, from, at }: DocumentFields, now: number): string {
  return [documentKindName(kind), formatDate(at, now), from].filter((part) => part !== undefined).join(" · ");
}

// A Health Document as it reads everywhere in Health.
export function DocumentText({ document, now }: { document: DocumentFields; now: number }) {
  return (
    <div className="row-main">
      <p className="row-title">{document.title}</p>
      <p className="meta">{documentLine(document, now)}</p>
    </div>
  );
}
