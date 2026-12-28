import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Decision } from "../../convex/lib/accessRules";
import { MAX_NOTE_TEXT, parseNote } from "../../convex/lib/noteRules";
import { whoSees, type ShownTask, type TaskShownTo } from "../../convex/lib/taskRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";
import { newKey } from "../lib/newKey";
import { looksLikeSecret } from "../lib/secretHint";
import { askBeforeShowing, inWords, seenChoices, seenText } from "../lib/tasks";
import { OtherForm, SubmitButton } from "./openForm";
import { audienceOf, mergeTyped, pathOfNoteForm, shownToOf, useOpenNote, type Note, type TypedNote } from "./openNote";
import { Fact } from "./TaskFacts";

type Props = {
  viewer: Doc<"members">;
  // The Note as it is now, and an Error once it is deleted or this Member may no longer
  // open it, which are not told apart. Nothing for a new one.
  live?: Note | Error;
  // Whether this Member adds a new one, or a Parent has to say yes. Only with the list of
  // the Notes around it, which knows.
  add?: Decision | "loading";
  // `noteId` is that of a new Note that is there now.
  onDone: (message: string, noteId?: string) => void;
};

// How full the text is, said once it is nearly full.
const COUNTS_FROM = MAX_NOTE_TEXT - 1_000;

type Members = readonly Pick<Doc<"members">, "_id" | "name" | "role">[];
const QUERIES: RequestForQueries = { members: { query: api.members.list, args: {} } };

// As high as the text needs, within what a screen shows, on a phone's width.
const rowsFor = (text: string): number => Math.min(24, Math.max(8, 1 + text.split("\n").reduce((rows, line) => rows + Math.max(1, Math.ceil(line.length / 40)), 0)));

// The form of a Note, new or there. What is typed lives above the page (openNote.tsx).
export function NoteForm({ viewer, live, add: mayAdd, onDone }: Props) {
  const { form: open, unsaved, change, makeNew, load, close } = useOpenNote();
  const form = open!;
  const { opened, typed, saving, error } = form;
  // Not useQuery, which throws: what is typed stays in sight when it fails.
  const listed = useQueries(QUERIES).members as Members | Error | undefined;
  const isUnnamed = listed instanceof Error;
  const members = isUnnamed ? undefined : listed;
  const add = useMutation(api.notes.add);
  const edit = useMutation(api.notes.change);
  const [advice, count, readers] = [useId(), useId(), useId()];

  const current = live && !(live instanceof Error) ? live : opened;
  const changed = current !== null && opened !== null && current.version !== opened.version;
  const gone = opened !== null && live instanceof ConvexError && !saving;
  const asks = opened === null ? mayAdd === "propose" : opened.change === "propose";
  const isChild = viewer.role === "child";

  // Who will see it, by the same rule as in the backend.
  const audience: ShownTask = { ...(opened ? audienceOf(opened) : { ownerId: viewer._id, ownerRole: viewer.role }), shownTo: typed.shownTo };
  const ofChild = opened?.owner?.role === "child" && opened.owner._id !== viewer._id;
  const choices = seenChoices(ofChild ? "child" : viewer.role, ofChild ? opened.owner?.name : undefined);
  const mayChoose = opened === null || opened.mayChooseWhoSees;

  // It asks by name before others see the Note, or see what is typed since the form began,
  // and the button waits for the names. Without them it does not ask, and does not save.
  const isShownAnew = opened !== null && (typed.shownTo !== shownToOf(opened) || opened.shownTo !== typed.shownAtFirst);
  const waits = isShownAnew && !members && !isUnnamed;

  // Opened a moment ago, or shown again to a Member who had left it.
  const [kept] = useState(unsaved);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);

  // Enter in the title goes on to the text. It would send the form, before whoever writes
  // came to who sees the Note.
  const text = useRef<HTMLTextAreaElement>(null);
  function onEnter(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    text.current?.focus();
  }

  const type = (what: Partial<TypedNote>) => change({ typed: { ...typed, ...what } });
  const isSecret = useMemo(() => looksLikeSecret(typed.title, typed.text), [typed.title, typed.text]);

  // In two steps, so that what is typed still counts as unsaved.
  function loadCurrent(was: Note, now: Note) {
    load(now);
    change({ typed: mergeTyped(typed, was, now) });
  }

  function agree(): boolean {
    if (!isShownAnew || !opened) return true;
    if (!members) return false;
    const was = audienceOf(opened);
    const question = askBeforeShowing(members, "this Note", was, audience, "", { ...was, shownTo: typed.shownAtFirst });
    return question === null || window.confirm(question);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    try {
      // What is too long is said here, before anything is sent.
      const fields = parseNote(typed);
      if (!agree()) return;
      const key = typed.key || newKey();
      change({ typed: { ...typed, key }, saving: true, error: null });
      // The version the form opened with, so a change made while it is open is refused
      // rather than overwritten.
      const saved: { status: string; noteId?: string } = opened ? await edit({ noteId: opened._id, version: opened.version, ...fields }) : await add({ ...fields, key });
      close();
      onDone(saved.status === "proposed" ? "Sent to a Parent as a Proposal." : opened ? "Saved." : "Added.", saved.noteId);
    } catch (err) {
      const isRefused = err instanceof ConvexError;
      // Without the error itself: a browser keeps what it logs, and it could hold the text.
      if (!isRefused) console.error("A Note could not be saved");
      // Nothing came of a press that was refused, so the next one is another press. Any other
      // one may have been saved: its key stays, and it is the same when it is sent again.
      change({ ...(isRefused && { typed: { ...typed, key: "" } }), saving: false, error: userMessage(err) });
    }
  }

  function cancel() {
    if (unsaved && !window.confirm("Leave this without saving what you wrote?")) return;
    close();
  }

  const title = opened ? "Change a Note" : "New Note";
  const length = typed.text.trim().length;
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label={title} className="card form gap-4">
        {form.loads > 0 && (
          <LoadedCurrent key={form.loads} changed={changed}>
            This is the current version, with what you wrote. Look at it, then save.
          </LoadedCurrent>
        )}
        {kept && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not save it yet.</p>}
        {isChild && <p className="form-msg">Your Parents can read every Note that you write, whatever you choose below.</p>}
        <label className="field">
          <span>Title</span>
          <input required autoComplete="off" enterKeyHint="next" value={typed.title} onChange={(e) => type({ title: e.target.value })} onKeyDown={onEnter} readOnly={saving} className="input" />
        </label>
        <p id={advice} className="meta">
          Not for passwords or door codes. Whoever sees this Note can read them, and they stay in the Backups for up to 30 nights. Write where to find them instead.
        </p>
        <label className="field">
          <span>Text</span>
          <textarea
            ref={text}
            dir="auto"
            autoComplete="off"
            rows={rowsFor(typed.text)}
            value={typed.text}
            onChange={(e) => type({ text: e.target.value })}
            readOnly={saving}
            aria-describedby={length > COUNTS_FROM ? `${advice} ${count}` : advice}
            className="textarea"
          />
        </label>
        {length > COUNTS_FROM && (
          <p id={count} className="meta">
            {length.toLocaleString("en-US")} of {MAX_NOTE_TEXT.toLocaleString("en-US")} characters.
          </p>
        )}
        {isSecret && <p role="status" className="form-msg alert-msg">This looks like a password or a code. Keep it in a password manager, and write here where it is.</p>}
        {mayChoose && (
          <label className="field">
            <span>Who sees it</span>
            <select value={typed.shownTo} onChange={(e) => type({ shownTo: e.target.value as TaskShownTo })} disabled={saving} aria-describedby={readers} className="select">
              {choices.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {isUnnamed ? (
          <p id={readers} role="alert" className="form-msg alert-msg">
            Who can read it could not load.
            {isShownAnew && " So you cannot change who sees this Note now. What you wrote is still here. Try again in a moment."}
          </p>
        ) : (
          <p id={readers} className="meta">{readersText(members, viewer, audience)}</p>
        )}
        {gone ? (
          <div className="card warn">
            <p role="alert" className="meta">
              <strong className="row-title">You can no longer open this Note.</strong> What you wrote is still here: make it a new Note, or cancel.
            </p>
            <button type="button" onClick={makeNew} className="btn btn-secondary btn-block">
              Make it a new Note
            </button>
          </div>
        ) : (
          <SaveProblem
            what="Note"
            changed={changed}
            pending={saving}
            error={error}
            loses="Loading the current version takes the parts below from it. What you wrote in the text stays, under theirs if both of you changed it."
            onLoad={() => opened && current && loadCurrent(opened, current)}
          >
            {opened && current && <WhatIsNew was={opened} now={current} viewer={viewer} />}
          </SaveProblem>
        )}
        <NoConnection saving={saving} />
        <div className="btn-row">
          {!gone && <SubmitButton saving={saving} waits={waits}>{asks ? "Send to a Parent" : opened ? "Save" : "Add"}</SubmitButton>}
          <button type="button" disabled={saving} onClick={cancel} className="btn btn-secondary btn-lg">
            Cancel
          </button>
        </div>
        {asks && <p className="meta">A Parent reads it first. Nothing changes until a Parent says yes, and after a no what you wrote here is deleted.</p>}
      </form>
    </>
  );
}

// "Kim, Theo and Mia can read it": whoever chooses sees who that is, before they write.
function readersText(members: Members | undefined, viewer: Doc<"members">, audience: ShownTask): string {
  if (!members) return "Loading who can read it…";
  const others = whoSees(members, audience).filter(({ _id }) => _id !== viewer._id);
  const names = others.length === 0 ? "Nobody but you can read it." : `${inWords(others.map(({ name }) => name))} can read it${audience.shownTo === "everyone" ? "" : ", and nobody else"}.`;
  return audience.shownTo === "everyone" ? `${names} So can whoever joins the Family later.` : names;
}

// The parts that somebody else changed meanwhile, as they are now.
function WhatIsNew({ was, now, viewer }: { was: Note; now: Note; viewer: Doc<"members"> }) {
  const parts = [
    { name: "Title", was: was.title, now: now.title },
    { name: "Text", was: was.text, now: now.text },
    { name: "Who sees it", was: seenText(was, viewer), now: seenText(now, viewer) },
  ];
  const others = parts.filter((part) => part.was !== part.now);
  return (
    <>
      <dl className="kv">
        {others.map(({ name, now }) => (
          <Fact key={name} name={name}>
            <span dir="auto" className="event-text">{now || "None"}</span>
          </Fact>
        ))}
      </dl>
      {others.length < parts.length && <p className="meta">The rest is as you opened it.</p>}
    </>
  );
}

export const OtherNote = ({ whose }: { whose: string }) => <OtherForm what="Note" to={pathOfNoteForm(whose)} />;
