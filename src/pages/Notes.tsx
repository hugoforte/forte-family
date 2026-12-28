import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { findNotes } from "../../convex/lib/noteRules";
import { PageMessage } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { seenText } from "../lib/tasks";
import { Fold } from "./Fold";
import { NoteForm, OtherNote } from "./NoteForm";
import { useFormOnPage } from "./openForm";
import { newNote, NOTES_PATH, pathOfNote, shownToOf, useNotePages, useOpenNote, useOtherNote, type NoteList, type NoteRow, type Searched } from "./openNote";

// The Family's Notes by title, one of them by its words, and a new one. The phone lies on
// the table: what is not for everyone stands in a part that is closed at each visit, and
// nothing outside of it says whether there is any (ADR-0025).
export function Notes({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-columns">
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

const PRIVATE = "Not for everyone";
// With fewer than these, one looks through them faster than one types.
const SEARCH_FROM = 8;
const BEGINNINGS = ["Sizes", "For the sitter", "How it works at home"];
const QUERIES: RequestForQueries = { list: { query: api.notes.list, args: {} } };

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const open = useOpenNote();
  const { news, say } = useNotePages();
  // Not useQuery, which throws: what is typed stays in sight when it fails.
  const live = useQueries(QUERIES).list as NoteList | Error | undefined;
  const list = live instanceof Error ? undefined : live;
  const { isHere, isShown, view } = useFormOnPage(open, "new");
  const other = useOtherNote("new");
  const navigate = useNavigate();

  // What came of the last change is news until the Member goes to another page.
  useEffect(() => () => say(NOTES_PATH, null), []);

  function done(message: string, noteId?: string) {
    if (!isShown.current) return;
    say(noteId === undefined ? NOTES_PATH : pathOfNote(noteId), message);
    if (noteId !== undefined) void navigate(pathOfNote(noteId));
  }
  function begin(title?: string) {
    say(NOTES_PATH, null);
    open.open("new", null, { start: newNote(title) });
  }

  if (isHere) return <NoteForm viewer={viewer} add={list?.add ?? "loading"} onDone={done} />;
  if (live instanceof Error) throw live;
  const mayAdd = list !== undefined && list.add !== "refuse" && other === null;
  return (
    <div ref={view} className="contents">
      <div className="page-head">
        <h1 tabIndex={-1}>Notes</h1>
      </div>
      <PageMessage message={news?.at === NOTES_PATH ? news.message : null} takesFocus />
      <NoConnection />
      {list?.takenOff.map((note) => <TakenOff key={note._id} note={note} />)}
      {other !== null && <OtherNote whose={other} />}
      {mayAdd && (
        <button type="button" data-opens="new" onClick={() => begin()} className="btn btn-primary btn-lg">
          New Note
        </button>
      )}
      {!list && <p role="status" className="meta">Loading…</p>}
      {list && <Found notes={list.notes} viewer={viewer} onBegin={mayAdd ? begin : undefined} />}
    </div>
  );
}

function SearchField({ where }: { where: Searched }) {
  const { searches, look } = useNotePages();
  return (
    <label className="field">
      <span>Find a Note</span>
      <input type="search" autoComplete="off" enterKeyHint="search" placeholder="A word in it" value={searches[where]} onChange={(e) => look(where, e.target.value)} className="input" />
    </label>
  );
}
// noteFinds in the backend keeps no more than this beside the title.
const NOT_FOUND = "It does not find a number in a text, or a word far down in a long one.";

type FoundNote = { note: NoteRow; inTitle: boolean };
const byTitle = (a: FoundNote, b: FoundNote) => a.note.title.localeCompare(b.note.title);

function Found({ notes, viewer, onBegin }: { notes: NoteRow[]; viewer: Doc<"members">; onBegin?: (title: string) => void }) {
  const { searches } = useNotePages();
  // The field goes first, and the rows follow.
  const wanted = useDeferredValue(searches);
  const [everyones, rest] = useMemo(() => {
    const sorted = [...notes].sort((a, b) => a.title.localeCompare(b.title));
    return [sorted.filter(({ shownTo }) => shownTo === "everyone"), sorted.filter(({ shownTo }) => shownTo !== "everyone")];
  }, [notes]);
  // Only the Notes for everyone say whether there is a field for both parts: the closed one
  // would tell by it that it has many. It has a field of its own inside then, and what is
  // typed in one of the two never shows in the other.
  const isForBoth = everyones.length >= SEARCH_FROM;
  const isForRest = !isForBoth && rest.length >= SEARCH_FROM;
  const wantedOfAll = isForBoth ? wanted.all : "";
  const wantedOfRest = isForRest ? wanted.closed : wantedOfAll;
  const forAll = useMemo(() => findNotes(everyones, wantedOfAll), [everyones, wantedOfAll]);
  const others = useMemo(() => findNotes(rest, wantedOfRest), [rest, wantedOfRest]);
  const isSearch = wantedOfAll.trim() !== "";
  const isEmpty = everyones.length === 0;
  return (
    <>
      {isForBoth && <SearchField where="all" />}
      <div className="columns">
        <div className="col">
          <div className="section">
            <h2>For everyone</h2>
            {isEmpty && (
              <Empty icon="notes">
                Nothing yet. A Note keeps what somebody will look up again: a size, a filter, how something works at home. What is to be done is a Task, and what a doctor said belongs in Health.
              </Empty>
            )}
            {isEmpty && onBegin && (
              <div role="group" aria-label="Begin with one of these" className="btn-row by-words">
                {BEGINNINGS.map((title) => (
                  <button key={title} type="button" onClick={() => onBegin(title)} className="btn btn-secondary">
                    {title}
                  </button>
                ))}
              </div>
            )}
            {/* The same words whether or not the closed part has any. */}
            {isSearch && (
              <p role="status" className="meta">
                {forAll.length === 0 ? "No Note for everyone found." : `${forAll.length} ${forAll.length === 1 ? "Note" : "Notes"} found.`} Look under “{PRIVATE}” too.
              </p>
            )}
            {isSearch && forAll.length === 0 && <p className="meta">{NOT_FOUND}</p>}
            <Rows name="For everyone" found={forAll} viewer={viewer} isSearch={isSearch} />
          </div>
        </div>
        <div className="col">
          <Private found={others} viewer={viewer} isSearch={wantedOfRest.trim() !== ""} hasField={isForRest} />
        </div>
      </div>
    </>
  );
}

function Private({ found, viewer, isSearch, hasField }: { found: FoundNote[]; viewer: Doc<"members">; isSearch: boolean; hasField: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  // The Parents, only this Member, and then each Child.
  const names = [...new Set(found.map(({ note }) => seenNow(note, viewer)))].sort((a, b) => rankOf(a) - rankOf(b) || a.localeCompare(b));
  return (
    <Fold name={PRIVATE} isOpen={isOpen} onToggle={setIsOpen}>
      {hasField && <SearchField where="closed" />}
      {names.length === 0 && <p className="meta">{isSearch ? `No Note here found. ${NOT_FOUND}` : "None yet. Whoever writes a Note chooses who sees it."}</p>}
      {names.map((name) => (
        <div key={name} className="section">
          <h3 className="cook-head">{name}</h3>
          <Rows name={name} found={found.filter(({ note }) => seenNow(note, viewer) === name)} viewer={viewer} isSearch={isSearch} />
        </div>
      ))}
    </Fold>
  );
}
const seenNow = (note: NoteRow, viewer: Doc<"members">) => seenText({ ...note, shownTo: shownToOf(note) }, viewer);
const rankOf = (seen: string) => (seen === "The Parents" ? 0 : seen.startsWith("Only") ? 1 : 2);

function Rows({ name, found, viewer, isSearch }: { name: string; found: FoundNote[]; viewer: Doc<"members">; isSearch: boolean }) {
  if (found.length === 0) return null;
  // Those with the words in the title come first.
  const rows = isSearch ? found : [...found].sort(byTitle);
  return (
    <ul aria-label={name} className="list">
      {rows.map(({ note: { _id, title, owner }, inTitle }) => {
        const facts = [owner && owner._id !== viewer._id && `By ${owner.name}`, isSearch && !inTitle && "In the text"].filter(Boolean).join(" · ");
        return (
          <li key={_id}>
            <Link to={pathOfNote(_id)} className="row">
              <span className="row-main">
                <span dir="auto" className="row-title">
                  {title}
                </span>
                {facts && <span className="meta subline"> {facts}</span>}
              </span>
              <span aria-hidden="true" className="chev">
                ›
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// What this Member deleted within ten minutes. It is there on every page load and on every
// one of their devices: the backend knows it, not this page.
function TakenOff({ note: { _id, title } }: { note: NoteList["takenOff"][number] }) {
  const { say } = useNotePages();
  const bringBack = useMutation(api.notes.bringBack);
  const [isSending, setIsSending] = useState(false);
  async function undo() {
    if (isSending) return;
    setIsSending(true);
    say(NOTES_PATH, null);
    try {
      await bringBack({ noteId: _id });
      say(NOTES_PATH, title === undefined ? "The Note is back." : `“${title}” is back.`);
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Note could not be brought back");
      say(NOTES_PATH, { lost: userMessage(err) });
      setIsSending(false);
    }
  }
  return (
    <div className="card compact">
      <p className="row-title">{title === undefined ? "You deleted a Note." : <>You deleted “<span dir="auto">{title}</span>”.</>}</p>
      <p className="meta">You can undo this for 10 minutes after you deleted it. Then it is gone, except from the Backups of the last 30 nights.</p>
      <button type="button" aria-disabled={isSending} aria-label={title === undefined ? "Undo: bring the Note back" : `Undo: bring “${title}” back`} onClick={() => void undo()} className="btn btn-secondary btn-block">
        {isSending ? "Bringing it back…" : "Undo"}
      </button>
    </div>
  );
}
