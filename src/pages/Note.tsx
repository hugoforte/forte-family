import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { PageMessage, type Message } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { seenText } from "../lib/tasks";
import { agoText } from "../lib/time";
import { NoteForm, OtherNote } from "./NoteForm";
import { NoteText } from "./NoteText";
import { useFormOnPage } from "./openForm";
import { NOTES_PATH, pathOfNote, shownToOf, useNotePages, useOpenNote, useOtherNote, type Note } from "./openNote";
import { Waiting } from "./Task";

// One Note, to read, to change and to delete. Only the page has its title: not the
// address, the document or the history.
export function NotePage({ viewer }: { viewer: Doc<"members"> }) {
  const { id = "" } = useParams();
  return <Content key={id} id={id} viewer={viewer} />;
}

function Content({ id, viewer }: { id: string; viewer: Doc<"members"> }) {
  const open = useOpenNote();
  const pathname = pathOfNote(id);
  const { news, say } = useNotePages();
  const message = news?.at === pathname ? news.message : null;
  // Not useQuery, which throws: what is typed stays in sight when it fails.
  const queries = useMemo((): RequestForQueries => ({ note: { query: api.notes.note, args: { noteId: id } } }), [id]);
  const live = useQueries(queries).note as Note | Error | undefined;
  const remove = useMutation(api.notes.remove);
  const navigate = useNavigate();
  const [isDeleting, setDeleting] = useState(false);
  // The second tap of two would send it again before the page is another one.
  const isSent = useRef(false);
  const { isHere, isShown, view } = useFormOnPage(open, id);

  // What came of the last change is news until the Member goes to another page.
  useEffect(() => () => say(pathname, null), []);

  function done(message: string, noteId?: string) {
    if (!isShown.current) return;
    const to = noteId === undefined ? pathname : pathOfNote(noteId);
    say(to, message);
    if (to !== pathname) void navigate(to, { replace: true });
  }

  // Without a question, because it can be undone. To ask a Parent for it cannot.
  async function deleteIt({ version, change }: Note) {
    const asks = change === "propose";
    if (isSent.current || (asks && !window.confirm("Ask a Parent to delete this Note?"))) return;
    isSent.current = true;
    say(pathname, null);
    // The Note goes before the answer is here: the page says so, and no refusal.
    setDeleting(!asks);
    try {
      const { status } = await remove({ noteId: id, version });
      if (!isShown.current) return;
      if (status === "proposed") say(pathname, "Sent to a Parent as a Proposal.");
      else {
        say(NOTES_PATH, "Deleted. You can undo it here for 10 minutes.");
        void navigate(NOTES_PATH, { replace: true });
      }
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Note could not be deleted");
      if (isShown.current) say(pathname, { lost: userMessage(err) });
      setDeleting(false);
    }
    isSent.current = false;
  }

  if (isHere) {
    return (
      <section className="page">
        <NoteForm viewer={viewer} live={live} onDone={done} />
      </section>
    );
  }
  if (isDeleting || live === undefined) {
    return (
      <section className="page">
        <Waiting>{isDeleting ? "Deleting…" : "Loading…"}</Waiting>
      </section>
    );
  }
  if (live instanceof Error) {
    return (
      <section className="page">
        <div className="page-head">
          <h1>Note</h1>
        </div>
        <PageMessage message={message} takesFocus />
        <p role="alert" className="refusal">{live instanceof ConvexError ? userMessage(live) : "This Note could not load. Try again in a moment."}</p>
      </section>
    );
  }
  return (
    <section className="page">
      <div ref={view} className="contents">
        <NoteView
          note={live}
          viewer={viewer}
          message={message}
          onEdit={() => {
            say(pathname, null);
            open.open(id, live);
          }}
          onDelete={() => void deleteIt(live)}
        />
      </div>
    </section>
  );
}

function NoteView({ note, viewer, message, onEdit, onDelete }: { note: Note; viewer: Doc<"members">; message: Message | null; onEdit: () => void; onDelete: () => void }) {
  const { title, text, owner, change, changedAt, changedBy } = note;
  const now = useNow(String(changedAt));
  const other = useOtherNote(note._id);
  const nameOf = (member: Note["owner"]) => (member?._id === viewer._id ? "you" : (member?.name ?? "somebody who left"));
  const asks = change === "propose";
  return (
    <>
      <div className="page-head">
        <h1 dir="auto" tabIndex={-1}>{title}</h1>
      </div>
      <p className="meta">Seen by: {seenText({ ...note, shownTo: shownToOf(note) }, viewer)}</p>
      <p className="meta">
        By {nameOf(owner)} · Changed {agoText(changedAt, now)} by {nameOf(changedBy)}
      </p>
      <PageMessage message={message} takesFocus />
      <NoConnection />
      <div className="card">{text === "" ? <p className="meta">It has no text.</p> : <NoteText text={text} />}</div>
      {change === "refuse" && <p className="meta">Only its Owner and the Parents change this Note.</p>}
      {change !== "refuse" && other !== null && <OtherNote whose={other} />}
      {change !== "refuse" && (
        <>
          <div className="btn-row">
            {other === null && (
              <button type="button" data-opens={note._id} onClick={onEdit} className="btn btn-secondary btn-lg">
                Change
              </button>
            )}
            <button type="button" onClick={onDelete} className="btn btn-danger btn-lg">
              {asks ? "Ask a Parent to delete it" : "Delete"}
            </button>
          </div>
          <p className="meta">After you delete it you can undo that for 10 minutes. Then it is gone, except from the Backups of the last 30 nights.</p>
        </>
      )}
    </>
  );
}
