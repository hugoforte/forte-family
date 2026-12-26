import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { DOCUMENT_KINDS, MAX_FAMILY, MAX_FILE, MB, parseDocument } from "../../convex/lib/documentRules";
import type { DocumentAsk } from "../../convex/lib/documents";
import { LoadedCurrent, PageMessage, SaveProblem, type Notify } from "../design/changedSince";
import { NoConnection, type Person } from "../design/healthUi";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { prepare, saveCopy } from "../lib/files";
import { countText } from "../lib/reportValues";
import { fromDateInput, noonOf, toLocalInput } from "../lib/time";
import { DocumentText, documentLine } from "./DocumentText";
import { FileView, useKeptFile, usePickedFile, type ShownFile } from "./FileView";
import { ToProposals } from "./HealthVisits";
import { TakeBackAsk } from "./TakeBackAsk";
import { nameOf, WhoSees } from "./ObservationFields";
import { typedFrom, typedOf, useOpenDocument, type HealthDocument, type TypedDocument } from "./openDocument";
import { ReportValueText, ValuesChange } from "./ReportValueText";
import { ShareLink } from "./ShareLink";
import { ValuesForm } from "./ValuesForm";

const PROPOSED = "Sent to a Parent as a Proposal.";

// How much the Family can still keep. A number only once it is little: the
// backend gives none before (documents.ts).
export function roomText(megabytesLeft: number | undefined, viewer: Doc<"members">): string {
  const all = `${MAX_FAMILY / MB} MB of reports`;
  if (megabytesLeft === undefined) return `There is room for more. The whole Family can keep ${all}, and each file is at most ${MAX_FILE / MB} MB.`;
  const makeRoom =
    viewer.role === "child"
      ? "Ask a Parent to delete one that is no longer needed."
      : "Those you cannot see count too. To make room, delete one that is no longer needed, or answer one that waits in Proposals. Save a copy first if you want to keep it.";
  if (megabytesLeft === 0) return `Almost no room is left: the whole Family can keep ${all}. ${makeRoom}`;
  return `About ${megabytesLeft} MB is left of the ${all} that the whole Family can keep. ${makeRoom}`;
}

// On a preview, which people outside the Family can open.
export const MadeUpOnly = () => <p className="notice m-0">This is a test copy of the app. Add made-up reports only, never a real one.</p>;

type Shown = { viewer: Doc<"members">; person: Person; people: Person[]; onDone: Notify };

// One Health Document: its file beside what is known of it, which can be
// changed there; or the form to add one. What is typed and picked lives above
// the page (openDocument.tsx).
export function DocumentPage(shown: Shown) {
  const { form, unsaved, open } = useOpenDocument();
  const { opened, whose } = form!;
  // Also when the Member had left it half changed.
  const [isEditing, setEditing] = useState((unsaved && form!.typed.values === null) || opened === null);
  if (opened === null) return <AddDocument {...shown} />;
  return <OpenedDocument {...shown} opened={opened} isEditing={isEditing} onEdit={(current) => {
    // As it is now: it may have changed while it was looked at.
    open(whose, current);
    setEditing(true);
  }} />;
}

// The heading takes the focus when the page opens, as in the form of a Visit.
function useTop() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);
  return heading;
}

function useSave(onDone: Notify) {
  const { change, close } = useOpenDocument();
  return async (send: () => Promise<{ status: string }>, done: string) => {
    change({ saving: true, error: null });
    try {
      const { status } = await send();
      close();
      onDone(status === "proposed" ? PROPOSED : status === "unchanged" ? "Nothing changed." : done);
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  };
}

const leave = (unsaved: boolean, close: () => void) => {
  if (unsaved && !window.confirm("Leave this without saving it?")) return;
  close();
};

function fieldsFrom({ kind, title, from, on }: TypedDocument, stored?: HealthDocument) {
  const day = fromDateInput(on);
  if (day === undefined) throw new ConvexError("Say which day the report is from");
  // One left as it was keeps its exact time.
  const at = stored && toLocalInput(stored.at).slice(0, 10) === on ? stored.at : noonOf(day);
  return parseDocument({ kind, title, from, at });
}

function AddDocument({ viewer, person, people, onDone }: Shown) {
  const { form, unsaved, change, close } = useOpenDocument();
  const { typed, saving, error } = form!;
  const add = useMutation(api.health.addDocument);
  const save = useSave(onDone);
  const heading = useTop();
  const [kept] = useState(unsaved);
  // Not useQuery, which throws: what is picked stays in sight when this fails.
  const queries = useMemo((): RequestForQueries => ({ list: { query: api.health.documents, args: { memberId: person._id } } }), [person._id]);
  const list = useQueries(queries).list as FunctionReturnType<typeof api.health.documents> | undefined | Error;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    let fields: ReturnType<typeof fieldsFrom>;
    const { file } = typed;
    try {
      if (!file) throw new ConvexError("Choose the file first");
      fields = fieldsFrom(typed);
    } catch (err) {
      change({ error: userMessage(err) });
      return;
    }
    const memberId = person._id;
    void save(async () => await add({ memberId, ...fields, file: (await prepare(file)).bytes }), person.isMe ? "Report added." : `Report added for ${nameOf(person, people)}.`);
  }

  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>Add a report</h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label="Add a report" className="columns">
        <div className="col">
          <PickFile file={typed.file} disabled={saving} onPick={(file) => change({ typed: { ...typed, file }, error: null })} />
        </div>
        <div className="col">
          <div className="card gap-4">
            {kept && <p role="status" className="form-msg status-msg lost-msg">You did not save this yet.</p>}
            {list && !(list instanceof Error) && list.isMadeUpOnly && <MadeUpOnly />}
            {people.length > 1 && (
              <label className="field">
                <span>Whose</span>
                <select value={person._id} onChange={(e) => change({ whose: e.target.value })} disabled={saving} className="select">
                  {people.map((p) => (
                    <option key={p._id} value={p._id}>
                      {nameOf(p, people)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Fields />
            {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
            {saving && <p role="status" className="form-msg status-msg">Sending the file. This can take a minute on a slow connection: keep the app open.</p>}
            <NoConnection saving={saving} />
            <div className="btn-row">
              <button type="submit" aria-disabled={saving} className="btn btn-primary btn-lg">
                {saving ? "Saving…" : viewer.role === "child" ? "Send to a Parent" : "Add"}
              </button>
              <button type="button" disabled={saving} onClick={() => leave(unsaved, close)} className="btn btn-secondary btn-lg">
                Cancel
              </button>
            </div>
            {viewer.role === "child" && <p className="meta">A Parent looks at it first. Until then only you and your Parents can open it, and a Parent who says no deletes it.</p>}
            {list && !(list instanceof Error) && <p className="meta">{roomText(list.megabytesLeft, viewer)}</p>}
          </div>
          <WhoSees viewer={viewer} person={person} people={people} />
        </div>
      </form>
    </>
  );
}

// A file, and how it will be kept: a Member sees that it can be read before
// they send it.
function PickFile({ file, disabled, onPick }: { file: File | null; disabled: boolean; onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="card gap-3">
      {/* Without HEIC here an iPhone hands its photos over as JPEG. */}
      <input
        ref={input}
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        aria-label="The file"
        tabIndex={-1}
        className="hidden"
        onChange={(e) => {
          const [picked] = e.target.files ?? [];
          if (picked) onPick(picked);
          // So that the same one can be picked again.
          e.target.value = "";
        }}
      />
      <button type="button" disabled={disabled} onClick={() => input.current?.click()} className="btn btn-secondary btn-block">
        {file ? "Choose another file" : "Choose a PDF or a photo"}
      </button>
      {file ? (
        <Picked file={file} />
      ) : (
        <p className="meta">A photo is made smaller, and is kept without the place and the time it was taken. A PDF is kept as it is, at most {MAX_FILE / MB} MB.</p>
      )}
    </div>
  );
}

function Picked({ file }: { file: File }) {
  const shown = usePickedFile(file);
  return (
    <>
      <FileView file={shown} label="The file you chose" canRetry={false} />
      {shown.opened && <p className="meta">This is how it is kept. Look whether you can read all of it.</p>}
    </>
  );
}

type Values = FunctionReturnType<typeof api.health.values>;
type Opened = Shown & { opened: HealthDocument; isEditing: boolean; onEdit: (current: HealthDocument) => void };

function OpenedDocument(shown: Opened) {
  const { opened, person } = shown;
  const { form } = useOpenDocument();
  // As it is now, its values, and what the Child asked about it.
  const queries = useMemo(
    (): RequestForQueries => ({
      live: { query: api.health.document, args: { documentId: opened._id } },
      asked: { query: api.health.documentsAsked, args: { memberId: person._id } },
      values: { query: api.health.values, args: { documentId: opened._id } },
    }),
    [opened._id, person._id],
  );
  const { live, asked, values } = useQueries(queries) as { live?: HealthDocument | Error; asked?: DocumentAsk[] | Error; values?: Values | Error };
  // Its file goes from the page with it, and from the page's memory.
  if (live instanceof ConvexError && !form!.saving) return <Gone />;
  return (
    <FileAndForm
      {...shown}
      current={live && !(live instanceof Error) ? live : opened}
      ask={Array.isArray(asked) ? asked.find(({ documentId }) => documentId === opened._id) : undefined}
      values={values}
    />
  );
}

function Gone() {
  const { unsaved, close } = useOpenDocument();
  const heading = useTop();
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>Report</h1>
      </div>
      <div className="card warn">
        <p role="alert" className="meta">
          <strong className="row-title">This report is gone.</strong> It was deleted, and its file with it.{unsaved && " What you changed here is not saved."}
        </p>
        <button type="button" onClick={close} className="btn btn-secondary btn-block">
          Back to the reports
        </button>
      </div>
    </>
  );
}

function FileAndForm({ viewer, person, people, onDone, opened, isEditing, onEdit, current, ask, values }: Opened & { current: HealthDocument; ask: DocumentAsk | undefined; values: Values | undefined | Error }) {
  const { form, unsaved, open, load, close } = useOpenDocument();
  const { typed, opener, saving, error } = form!;
  const isTyping = typed.values !== null;
  const known = values instanceof Error ? undefined : values;
  const count = known?.values.length ?? 0;
  // What came of the values: the report stays open after a save of them.
  const [message, setMessage] = useState<string | null>(null);
  const now = useNow();
  const heading = useTop();
  const remove = useMutation(api.health.removeDocument);
  const takeBack = useMutation(api.health.takeBackDocument);
  const save = useSave(onDone);
  const file = useKeptFile(opened._id);
  const isChild = viewer.role === "child";

  function deleteIt() {
    // Also while it is not known how many there are.
    const its = known === undefined ? "this report, its file and the values typed in from it" : count > 0 ? `this report, its file and its ${countText(count)}` : "this report and its file";
    const what = isChild ? `Ask a Parent to delete ${its}?` : `Delete ${its}? ${count > 0 ? "They leave" : "The file leaves"} the app at once. The nightly Backups hold a copy for 30 more nights.`;
    if (!window.confirm(what)) return;
    const asSeen = { documentId: opened._id, version: current.version };
    void save(() => remove(asSeen), "Report deleted, and its file with it.");
  }

  function takeItBack() {
    if (!window.confirm("Take this report back? It is deleted with its file, and no Parent sees it any more.")) return;
    void save(() => takeBack({ documentId: opened._id, version: current.version }), "Report taken back, and its file deleted.");
  }

  function typeValues() {
    if (!known) return;
    setMessage(null);
    // As they are now: they may have changed while they were looked at.
    open(form!.whose, current, { opener, start: { ...typedOf(current), values: typedFrom(known.values) } });
  }

  // One that waits is not changed, and a Child asks once at a time.
  const canChange = !current.isWaiting && !(isChild && ask);
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{current.title}</h1>
        <p className="lede">
          {documentLine(current, now)}
          {!person.isMe && ` · ${nameOf(person, people)}`}
        </p>
      </div>
      <PageMessage message={message} takesFocus />
      <Beside
        isTyping={isTyping}
        file={(isShown) => (
          <div className="card gap-3">
            <FileView file={file} label={`The file of ${current.title}`} isShown={isShown} />
          </div>
        )}
      >
          {isTyping ? (
            <ValuesForm viewer={viewer} child={nameOf(person, people)} current={current} live={known} onSaved={setMessage} onLeave={() => leave(unsaved, () => load(current))} />
          ) : isEditing ? (
            <EditDocument viewer={viewer} person={person} people={people} onDone={onDone} opened={opened} current={current} values={known?.values.length} theirs={!isChild && ask !== undefined} />
          ) : (
            <div className="card gap-4">
              {ask && <Asked ask={ask} viewer={viewer} name={nameOf(person, people)} title={current.title} now={now} onTakenBack={setMessage} />}
              {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
              <NoConnection saving={saving} />
              <div className="btn-row">
                <button type="button" disabled={saving} onClick={close} className="btn btn-primary btn-lg">
                  Back to the reports
                </button>
                {canChange && (
                  <button type="button" disabled={saving} onClick={() => onEdit(current)} className="btn btn-secondary btn-lg">
                    Edit
                  </button>
                )}
              </div>
              {person.isMe && !current.isWaiting && (
                <div>
                  <ShareLink about={{ whose: person._id, what: "document", of: opened._id }} name={current.title} isInline />
                  <p className="meta">You choose with whom, and see first what they would.</p>
                </div>
              )}
              <SaveACopy file={file} />
              {isChild && current.isWaiting && (
                <div>
                  <button type="button" disabled={saving} onClick={takeItBack} className="btn btn-danger btn-inline">
                    Take it back
                  </button>
                </div>
              )}
              {canChange && (
                <div>
                  <button type="button" disabled={saving} onClick={deleteIt} className="btn btn-danger btn-inline">
                    {isChild ? "Ask a Parent to delete it" : "Delete"}
                  </button>
                </div>
              )}
            </div>
          )}
          {!isTyping && !isEditing && <ValuesCard values={values} viewer={viewer} name={nameOf(person, people)} title={current.title} isWaiting={current.isWaiting} disabled={saving} now={now} onType={typeValues} onTakenBack={setMessage} />}
          <WhoSees viewer={viewer} person={person} people={people} />
      </Beside>
    </>
  );
}

// The file, and beside it what is typed from it. Where both have no room, one
// of them shows at a time while the values are typed: the other is a tap away,
// and each stays as it was, with the cursor in its field.
function Beside({ isTyping, file, children }: { isTyping: boolean; file: (isShown: boolean) => ReactNode; children: ReactNode }) {
  const [shows, setShows] = useState<"values" | "file">("values");
  const scrolls = useRef({ values: 0, file: 0 });
  const field = useRef<HTMLElement | null>(null);
  function show(next: "values" | "file") {
    if (next === shows) return;
    scrolls.current[shows] = window.scrollY;
    setShows(next);
  }
  const isFirst = useRef(true);
  useLayoutEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    if (shows === "values") field.current?.focus({ preventScroll: true });
    window.scrollTo(0, scrolls.current[shows]);
  }, [shows]);
  return (
    <div data-shows={shows} className={isTyping ? "file-beside" : "contents"}>
      {isTyping && (
        <div role="group" aria-label="What to show" className="seg beside-switch">
          <button type="button" aria-pressed={shows === "values"} onClick={() => show("values")}>
            The values
          </button>
          <button type="button" aria-pressed={shows === "file"} onClick={() => show("file")}>
            The file
          </button>
        </div>
      )}
      <div className="columns">
        <div className="col">{file(!isTyping || shows === "file")}</div>
        <div
          className="col"
          onFocus={(e) => {
            if (e.target instanceof HTMLInputElement) field.current = e.target;
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

type ValuesCardProps = {
  values: Values | undefined | Error;
  viewer: Doc<"members">;
  name: string;
  title: string;
  isWaiting: boolean;
  disabled: boolean;
  now: number;
  onType: () => void;
  onTakenBack: (message: string) => void;
};

function ValuesCard({ values, viewer, name, title, isWaiting, disabled, now, onType, onTakenBack }: ValuesCardProps) {
  const isChild = viewer.role === "child";
  const known = values instanceof Error ? undefined : values;
  const asked = known?.asked;
  const has = known !== undefined && known.values.length > 0;
  return (
    <div className="card gap-3">
      <h2>Values</h2>
      {values instanceof Error ? (
        <p role="alert" className="refusal">The values could not load.</p>
      ) : !known ? (
        <p role="status" className="meta">Loading…</p>
      ) : isWaiting ? (
        <p className="meta">The values can be typed in once a Parent said yes to the report.</p>
      ) : (
        <>
          <p className="meta">
            {has ? "As typed in from the file. " : "None yet. Type in what the file says, to find a value again without the file. "}
            They count in no trend, no Baseline and no Alert: another lab can measure in another way.
          </p>
          {asked && (
            <div className="visit-asked">
              <p className="meta">{isChild ? "You asked a Parent for this:" : `${name} asked for this:`}</p>
              <ValuesChange now={known.values} then={asked.lines} today={now} />
              {isChild ? (
                <>
                  <p className="meta">It waits for their answer.</p>
                  <TakeBackAsk proposalId={asked.proposalId} name={`the values of ${title}`} onTakenBack={onTakenBack} />
                </>
              ) : (
                <ToProposals />
              )}
            </div>
          )}
          {!(isChild && asked) && (
            <button type="button" disabled={disabled} onClick={onType} className="btn btn-secondary btn-block">
              {has ? "Change the values" : "Type in the values"}
            </button>
          )}
          {has && (
            <ul aria-label="Values" className="list">
              {known.values.map((value) => (
                <li key={value.id}>
                  <ReportValueText value={value} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function SaveACopy({ file: { bytes } }: { file: ShownFile }) {
  if (!bytes) return null;
  return (
    <div>
      <button type="button" onClick={() => saveCopy(bytes)} className="btn btn-quiet btn-inline">
        Save a copy on this device
      </button>
      <p className="meta">Whoever uses this device can open the copy.</p>
    </div>
  );
}

function Asked({ ask, viewer, name, title, now, onTakenBack }: { ask: DocumentAsk; viewer: Doc<"members">; name: string; title: string; now: number; onTakenBack: (message: string) => void }) {
  const isChild = viewer.role === "child";
  const who = isChild ? "You asked a Parent" : `${name} asked`;
  const what = { add: " to add it.", delete: " to delete it.", change: " to change it to this:" }[ask.ask];
  return (
    <div className="visit-asked">
      <p className="meta">{who + what}</p>
      {ask.then && <DocumentText document={ask.then} now={now} />}
      {isChild ? <p className="meta">It waits for their answer.</p> : <ToProposals />}
      {/* One that waits itself has its own button, which deletes the file too. */}
      {isChild && ask.ask !== "add" && <TakeBackAsk proposalId={ask.proposalId} name={title} onTakenBack={onTakenBack} />}
    </div>
  );
}

function EditDocument({ viewer, person, people, onDone, opened, current, values, theirs }: Shown & { opened: HealthDocument; current: HealthDocument; values: number | undefined; theirs: boolean }) {
  const { form, unsaved, change, load, close } = useOpenDocument();
  const { typed, saving, error, loads } = form!;
  const edit = useMutation(api.health.editDocument);
  const save = useSave(onDone);
  const now = useNow();
  const changed = current.version !== opened.version;
  const [kept] = useState(unsaved);
  // The button that opened it is gone.
  const first = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!kept) first.current?.querySelector<HTMLElement>("select")?.focus();
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    let fields: ReturnType<typeof fieldsFrom>;
    try {
      fields = fieldsFrom(typed, opened);
    } catch (err) {
      change({ error: userMessage(err) });
      return;
    }
    // Also while it is not known how many there are.
    const its = values === undefined ? "The values typed in from it get" : `Its ${countText(values)} ${values === 1 ? "gets" : "get"}`;
    if (fields.at !== opened.at && values !== 0 && !window.confirm(`${its} the new date too. ${viewer.role === "child" ? "Send it to a Parent?" : "Save it?"}`)) return;
    void save(() => edit({ documentId: opened._id, version: opened.version, ...fields }), "Report saved.");
  }

  return (
    <form ref={first} onSubmit={submit} autoComplete="off" aria-label="Edit a report" className="card gap-4">
      {loads > 0 && <LoadedCurrent key={loads} changed={changed} />}
      {kept && <p role="status" className="form-msg status-msg lost-msg">You did not save this yet.</p>}
      <Fields />
      {theirs && <p className="form-msg status-msg lost-msg">{nameOf(person, people)} asked for a change to this report, which waits in Proposals. Saving yours ends it.</p>}
      <SaveProblem what="report" changed={changed} pending={saving} error={error} onLoad={() => load(current)}>
        <DocumentText document={current} now={now} />
      </SaveProblem>
      <NoConnection saving={saving} />
      <div className="btn-row">
        <button type="submit" aria-disabled={saving} className="btn btn-primary btn-lg">
          {saving ? "Saving…" : viewer.role === "child" ? "Send to a Parent" : "Save"}
        </button>
        <button type="button" disabled={saving} onClick={() => leave(unsaved, close)} className="btn btn-secondary btn-lg">
          Cancel
        </button>
      </div>
      {viewer.role === "child" && <p className="meta">A Parent looks at it first. Nothing changes until a Parent says yes.</p>}
    </form>
  );
}

// What a Member types about a file.
function Fields() {
  const { form, change } = useOpenDocument();
  const { typed, saving } = form!;
  const type = (what: Partial<TypedDocument>) => change({ typed: { ...typed, ...what } });
  return (
    <>
      <div className="field-row">
        <label className="field">
          <span>What</span>
          <select value={typed.kind} onChange={(e) => type({ kind: e.target.value })} disabled={saving} className="select">
            {Object.entries(DOCUMENT_KINDS).map(([kind, name]) => (
              <option key={kind} value={kind}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Its date</span>
          <input type="date" autoComplete="off" value={typed.on} onChange={(e) => type({ on: e.target.value })} readOnly={saving} className="input" />
        </label>
      </div>
      <label className="field">
        <span>Title</span>
        <input autoComplete="off" value={typed.title} onChange={(e) => type({ title: e.target.value })} readOnly={saving} className="input" />
      </label>
      <label className="field">
        <span>From which lab or clinic (can stay empty)</span>
        <input autoComplete="off" value={typed.from} onChange={(e) => type({ from: e.target.value })} readOnly={saving} className="input" />
      </label>
    </>
  );
}
