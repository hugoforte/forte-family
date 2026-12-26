import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { DocumentAsk } from "../../convex/lib/documents";
import { Empty } from "../design/Empty";
import type { Person } from "../design/healthUi";
import { useNow } from "../design/notices";
import { DocumentPage, MadeUpOnly, roomText } from "./DocumentPage";
import { DocumentText, documentLine } from "./DocumentText";
import { HealthFormPage, Section } from "./HealthFormPage";
import { nameOf, WhoSees } from "./ObservationFields";
import { useOpenDocument, type HealthDocument } from "./openDocument";

// A Member's Health Documents: Lab Reports and Body Scans, each a file. The one
// that is open, or the form to add one, takes the place of the list.
export function HealthReports({ viewer }: { viewer: Doc<"members"> }) {
  const document = useOpenDocument();
  return (
    <HealthFormPage
      title="Lab Reports and Body Scans"
      what="The reports"
      lost="You no longer have Access to this Health. What you wrote about a report is not saved."
      open={document}
      isFormWide
      form={(shown) => <DocumentPage viewer={viewer} {...shown} />}
      lists={({ person, people, clear }) => (
        <List
          viewer={viewer}
          person={person}
          people={people}
          onOpen={(opened) => {
            clear();
            document.open(person._id, opened);
          }}
        />
      )}
    />
  );
}

function List({ viewer, person, people, onOpen }: { viewer: Doc<"members">; person: Person; people: Person[]; onOpen: (document: HealthDocument | null) => void }) {
  const now = useNow();
  const found = useQuery(api.health.documents, { memberId: person._id });
  const asked = useQuery(api.health.documentsAsked, { memberId: person._id });
  if (!found || !asked) return <p role="status" className="meta">Loading…</p>;

  const of = person.isMe ? "" : ` for ${nameOf(person, people)}`;
  const row = (document: HealthDocument) => (
    <DocumentRow key={document._id} document={document} ask={asked.find(({ documentId }) => documentId === document._id)} by={viewer.role === "child" ? "You" : nameOf(person, people)} now={now} onOpen={onOpen} />
  );
  const waiting = found.documents.filter(({ isWaiting }) => isWaiting);
  const kept = found.documents.filter(({ isWaiting }) => !isWaiting);
  return (
    <div className="columns">
      <div className="col">
        <div className="section gap-3">
          <button type="button" data-opens="new" onClick={() => onOpen(null)} className="btn btn-primary btn-block">
            Add a report
          </button>
          <p className="meta">{roomText(found.megabytesLeft, viewer)}</p>
          {found.isMadeUpOnly && <MadeUpOnly />}
        </div>
        {waiting.length > 0 && (
          <Section title={viewer.role === "child" ? "Waiting for a Parent" : `${nameOf(person, people)} asked to add`}>
            <ul aria-label="Asked for" className="list">
              {waiting.map(row)}
            </ul>
          </Section>
        )}
      </div>
      <div className="col">
        <Section title={`Reports${of}`}>
          {kept.length === 0 ? (
            <Empty icon="health">Lab Reports and Body Scans are kept here, as a PDF or a photo.</Empty>
          ) : (
            <ul aria-label={`Reports${of}`} className="list">
              {kept.map(row)}
            </ul>
          )}
        </Section>
        <WhoSees viewer={viewer} person={person} people={people} />
      </div>
    </div>
  );
}

function DocumentRow({ document, ask, by, now, onOpen }: { document: HealthDocument; ask: DocumentAsk | undefined; by: string; now: number; onOpen: (document: HealthDocument) => void }) {
  return (
    <li>
      <DocumentText document={document} now={now} />
      <button type="button" data-opens={document._id} aria-label={`Open ${document.title}, ${documentLine(document, now)}`} onClick={() => onOpen(document)} className="btn btn-quiet btn-accent">
        Open
      </button>
      {ask && ask.ask !== "add" && <p className="meta visit-note">{ask.ask === "delete" ? `${by} asked a Parent to delete it.` : `${by} asked a Parent to change it.`}</p>}
    </li>
  );
}
