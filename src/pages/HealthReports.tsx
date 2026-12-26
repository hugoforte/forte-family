import { useId, useState } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { DocumentAsk } from "../../convex/lib/documents";
import { Empty } from "../design/Empty";
import type { Person } from "../design/healthUi";
import { PagePart, useNow } from "../design/notices";
import { byTest, valueLine } from "../lib/reportValues";
import { formatDate } from "../lib/time";
import { DocumentPage, MadeUpOnly, roomText } from "./DocumentPage";
import { DocumentText, documentLine } from "./DocumentText";
import { HealthFormPage, Section } from "./HealthFormPage";
import { nameOf, WhoSees } from "./ObservationFields";
import { useOpenDocument, type HealthDocument } from "./openDocument";
import { ReportValueText } from "./ReportValueText";

// A Member's Health Documents: Lab Reports and Body Scans, each a file. The one
// that is open, or the form to add one, takes the place of the list.
export function HealthReports({ viewer }: { viewer: Doc<"members"> }) {
  const document = useOpenDocument();
  return (
    <HealthFormPage
      title="Lab Reports and Body Scans"
      what="The reports"
      lost="What you wrote about a report is not saved."
      open={document}
      isFormWide
      form={(shown) => <DocumentPage viewer={viewer} {...shown} />}
      lists={({ person, people, clear }) => (
        <List
          viewer={viewer}
          person={person}
          people={people}
          onOpen={(opened, opener) => {
            clear();
            document.open(person._id, opened, { opener });
          }}
        />
      )}
    />
  );
}

// `opener` when another button than the report's own opened it.
type Open = (document: HealthDocument | null, opener?: string) => void;

function List({ viewer, person, people, onOpen }: { viewer: Doc<"members">; person: Person; people: Person[]; onOpen: Open }) {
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
        <PagePart what="The values" failed={(text) => text}>
          <Values memberId={person._id} of={of} reports={kept} now={now} onOpen={onOpen} />
        </PagePart>
        <WhoSees viewer={viewer} person={person} people={people} />
      </div>
    </div>
  );
}

type MemberValue = FunctionReturnType<typeof api.health.memberValues>["values"][number];
// The rest of them, and every earlier value, is a tap away.
const FIRST_VALUES = 8;

// The values of one test, newest first, as rows. A report can hold a test twice:
// neither of the two is earlier, and each has a row.
function rowsOf(values: MemberValue[]): { newest: MemberValue; earlier: MemberValue[] }[] {
  const isOfNewest = ({ documentId }: MemberValue) => documentId === values[0].documentId;
  const earlier = values.filter((value) => !isOfNewest(value));
  return values.filter(isOfNewest).map((newest, i) => ({ newest, earlier: i === 0 ? earlier : [] }));
}

// The newest value of each test, and the ones before it: each opens the report
// it was typed in from. Two reports can hold the same value; both are shown.
function Values({ memberId, of, reports, now, onOpen }: { memberId: string; of: string; reports: HealthDocument[]; now: number; onOpen: Open }) {
  const found = useQuery(api.health.memberValues, { memberId });
  const [isAll, setAll] = useState(false);
  if (!found || found.values.length === 0) return null;
  const tests = byTest(found.values).flatMap(rowsOf);
  const open = (value: MemberValue) => {
    const report = reports.find(({ _id }) => _id === value.documentId);
    if (report) onOpen(report, `value:${value.id}`);
  };
  return (
    <Section title={`Values from the reports${of}`}>
      <p className="meta">The newest of each, in the words of its report.{found.more && " The oldest ones are not shown here: open their report."}</p>
      <ul aria-label={`Values from the reports${of}`} className="list">
        {(isAll ? tests : tests.slice(0, FIRST_VALUES)).map(({ newest, earlier }) => (
          <TestRow key={newest.id} newest={newest} earlier={earlier} now={now} onOpen={open} />
        ))}
      </ul>
      {!isAll && tests.length > FIRST_VALUES && (
        <button type="button" onClick={() => setAll(true)} className="btn btn-secondary btn-block">
          Show all {tests.length}
        </button>
      )}
    </Section>
  );
}

function TestRow({ newest, earlier, now, onOpen }: { newest: MemberValue; earlier: MemberValue[]; now: number; onOpen: (value: MemberValue) => void }) {
  const [isOpen, setOpen] = useState(false);
  const id = useId();
  const one = (value: MemberValue) => (
    <>
      <ReportValueText value={value}>
        <p className="meta">{formatDate(value.at, now)}</p>
      </ReportValueText>
      <button type="button" data-opens={`value:${value.id}`} aria-label={`Open the report of ${valueLine(value)}, ${formatDate(value.at, now)}`} onClick={() => onOpen(value)} className="btn btn-quiet btn-accent">
        Open
      </button>
    </>
  );
  return (
    <li>
      {one(newest)}
      {earlier.length > 0 && (
        <div className="value-earlier">
          <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)} className="btn btn-quiet btn-inline">
            {isOpen ? "Hide" : "Show"} {earlier.length} earlier <span className="sr-only">of {newest.name}</span>
          </button>
          <ul id={id} hidden={!isOpen} aria-label={`Earlier values of ${newest.name}`} className="list">
            {earlier.map((value) => (
              <li key={value.id}>{one(value)}</li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

function DocumentRow({ document, ask, by, now, onOpen }: { document: HealthDocument; ask: DocumentAsk | undefined; by: string; now: number; onOpen: Open }) {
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
