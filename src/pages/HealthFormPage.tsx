import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { PageMessage, type Message, type Notify } from "../design/changedSince";
import { HealthNav, NoConnection, type Person } from "../design/healthUi";
import { PagePart, ShowErrorMessage } from "../design/notices";
import type { During } from "./DosesToday";
import { WhoseHealth } from "./ObservationFields";
import type { OpenForm } from "./openForm";

type Shown = { person: Person; people: Person[] };
type Props<Opened, Typed> = {
  title: string;
  // What the lists are, when they cannot load: "The Visits".
  what: string;
  // Said when the Access to this Health is gone while the form is open.
  lost: string;
  open: OpenForm<Opened, Typed>;
  form: (shown: Shown & { onDone: Notify }) => ReactNode;
  // `clear` takes away the message of the change before. The page stays with
  // its Member `during` a change, so that what comes of it is not missed.
  lists: (shown: Shown & { notify: Notify; clear: () => void; during: During }) => ReactNode;
};

// A page of Health with a list and one form: Visits, and Medications. The form
// takes the place of the lists while it is open. What is typed lives above the
// page (openForm.tsx). A button that opens the form says which record in
// data-opens, "new" for none, and gets the focus back when the form closes.
export function HealthFormPage<Opened extends { _id: string }, Typed>(props: Props<Opened, Typed>) {
  return (
    <section className={`page ${props.open.form ? "" : "page-columns"}`}>
      <ShowErrorMessage>
        <Content {...props} />
      </ShowErrorMessage>
    </section>
  );
}

function Content<Opened extends { _id: string }, Typed>({ title, what, lost, open: { form, unsaved, close }, form: showForm, lists: showLists }: Props<Opened, Typed>) {
  const people = useQuery(api.health.people, {});
  // Whose stays with the address, for the way back to the same Health: an id
  // says nothing of it.
  const carried = useLocation().state as { whose?: string } | null;
  const [whose, setWhose] = useState(carried?.whose);
  const navigate = useNavigate();
  useEffect(() => {
    if (carried?.whose !== whose) void navigate(".", { replace: true, state: { whose } });
  }, [carried, whose, navigate]);
  const [message, setMessage] = useState<Message | null>(null);
  const [running, setRunning] = useState(0);
  const during: During = async (change) => {
    setRunning((n) => n + 1);
    try {
      return await change;
    } finally {
      setRunning((n) => n - 1);
    }
  };

  // A form with nothing typed in it closes when the Member leaves the page.
  // One that holds something waits for them (openForm.tsx).
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => {
      if (form && !unsaved && !form.saving) close();
    };
  });
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
      // React takes a page away and puts it back at once in development.
      queueMicrotask(() => {
        if (!isShown.current) leave.current();
      });
    };
  }, []);

  // What is typed never moves to another Member's Health.
  const lostSight = form !== null && people !== undefined && !people.some((p) => p._id === form.whose);
  useEffect(() => {
    if (!lostSight) return;
    close();
    setMessage({ lost });
  }, [lostSight, close, lost]);

  // The form that closes had the focus: it goes back to what opened it, before
  // the page's message would take it.
  const opener = useRef<string | null>(null);
  const lists = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (form) {
      opener.current = form.opened?._id ?? "new";
      setWhose(form.whose);
    } else if (opener.current !== null) {
      if (document.activeElement === document.body) lists.current?.querySelector<HTMLElement>(`[data-opens="${opener.current}"]`)?.focus();
      opener.current = null;
    }
  }, [form]);

  const head = (
    <div className="page-head">
      <h1>{title}</h1>
    </div>
  );
  if (!people || lostSight) {
    return (
      <>
        {head}
        <NoConnection />
        <p role="status" className="meta">Loading…</p>
      </>
    );
  }
  if (people.length === 0) {
    return (
      <>
        {head}
        <PageMessage message={message} />
        <p role="alert" className="refusal">No Access to Health</p>
      </>
    );
  }
  const person = people.find((p) => p._id === (form?.whose ?? whose)) ?? people[0];
  const shown = { person, people };
  return (
    <>
      {form && showForm({ ...shown, onDone: setMessage })}
      {/* Kept while the form is open, so that they are as the Member left them. */}
      <div ref={lists} className={form ? "hidden" : "contents"}>
        {head}
        <HealthNav whose={person._id} />
        {people.length > 1 && (
          <WhoseHealth
            people={people}
            person={person}
            disabled={running > 0}
            onPick={(id) => {
              setWhose(id);
              setMessage(null);
            }}
          />
        )}
        <PageMessage message={message} takesFocus />
        <NoConnection />
        <PagePart key={person._id} what={what} failed={(text) => <div className="col">{text}</div>}>
          {showLists({ ...shown, notify: setMessage, clear: () => setMessage(null), during })}
        </PagePart>
      </div>
    </>
  );
}

// A part of the page under a heading of its own. With `aside`, also an empty
// one, the heading is as high as one with something beside it.
export const Section = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => (
  <div className="section gap-3">
    {aside === undefined ? (
      <h2>{title}</h2>
    ) : (
      <div className="section-head">
        <h2>{title}</h2>
        {aside}
      </div>
    )}
    {children}
  </div>
);
