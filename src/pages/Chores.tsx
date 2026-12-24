import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { REPEATS, REPEATS_NAMES, type Repeats } from "../../convex/lib/repeat";
import { LoadedCurrent, PageMessage, SaveProblem, useEditing, type Editing, type Message, type Notify } from "../design/changedSince";
import { ChoresNav, Group, input, pointsText, primary, secondary, YourPoints } from "../design/choresUi";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { deviceTimeZone, formatWhen, fromLocalInput, toLocalInput } from "../lib/time";

type List = FunctionReturnType<typeof api.chores.list>;
type Chore = List["chores"][number];
type Outcome = { status: "applied" } | { status: "proposed" };

// Every Member with Access sees the Family's Chores and every Child's Points.
// A Child marks their own Chores done; a Parent confirms them.
export function Chores({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">Chores</h1>
      <ChoresNav />
      <ShowErrorMessage>
        <ChoresContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function ChoresContent({ viewer }: { viewer: Doc<"members"> }) {
  const list = useQuery(api.chores.list, {});
  const members = useQuery(api.members.list, {});
  const confirm = useMutation(api.chores.confirm);
  const sendBack = useMutation(api.chores.sendBack);
  const isParent = viewer.role === "parent";
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  async function run(action: () => Promise<unknown>, done?: string) {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const result = await action();
      if (result && typeof result === "object" && "status" in result && result.status === "proposed") {
        setMessage("Sent to a Parent as a Proposal.");
      } else if (done) {
        setMessage(done);
      }
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // An older error must not hide what came of a form that has closed.
  const notify: Notify = (message) => {
    setError(null);
    setMessage(message);
  };

  if (!list || !members) return null;
  const kids = members.filter((m) => m.role === "child");
  const waiting = list.chores.filter((c) => c.status === "done");
  const toDo = list.chores.filter((c) => c.status === "open");
  const mine = list.points.find((p) => p.memberId === viewer._id);

  return (
    <div className="space-y-6">
      {mine && <YourPoints points={mine.points} />}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!error && <PageMessage message={message} />}

      <Group title="Waiting for a Parent" empty={isParent ? "Nothing to confirm." : "Nothing is waiting."} items={waiting}>
        {(c) => (
          <>
            <ChoreText c={c} who={c.doneByName} />
            {isParent && (
              <div className="flex gap-3">
                <button type="button" disabled={busy} className={`${primary} flex-1`} onClick={() => void run(() => confirm({ choreId: c._id }), `${c.doneByName ?? "The Child"} earned ${pointsText(c.points)}.`)}>
                  Confirm
                </button>
                <button type="button" disabled={busy} className={`${secondary} flex-1`} onClick={() => void run(() => sendBack({ choreId: c._id }))}>
                  Send back
                </button>
              </div>
            )}
          </>
        )}
      </Group>

      <Group title="To do" empty="No Chores to do." items={toDo}>
        {(c) => <OpenChore c={c} viewer={viewer} busy={busy} kids={kids} run={run} notify={notify} />}
      </Group>

      <AddChore kids={kids} isParent={isParent} />

      {list.points.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">Points</h2>
          <ul aria-label="Points" className="divide-y divide-stone-200 rounded-lg bg-white">
            {list.points.map((p) => (
              <li key={p.memberId} className="flex min-h-11 items-center justify-between px-4 py-2">
                <span className="min-w-0 truncate">{p.name}</span>
                <span className="font-medium">{pointsText(p.points)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {list.confirmed.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">Confirmed lately</h2>
          <ul aria-label="Confirmed lately" className="divide-y divide-stone-200 rounded-lg bg-white">
            {list.confirmed.map((c) => (
              <li key={c._id} className="px-4 py-3">
                <p className="break-words font-medium">{c.title}</p>
                <p className="text-sm text-stone-600">
                  {c.doneByName ?? "A removed Member"} earned {pointsText(c.points)}
                  {c.confirmedByName ? `, confirmed by ${c.confirmedByName}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

type Kid = { _id: Id<"members">; name: string };

function ChoreText({ c, who }: { c: Chore; who?: string }) {
  const details = [
    pointsText(c.points),
    who ?? c.assigneeName ?? (c.assigneeId ? "a removed Member" : "any Child"),
    ...(c.dueAt === undefined ? [] : [`due ${formatWhen(c.dueAt)}`]),
    ...(c.repeats === "never" ? [] : [REPEATS_NAMES[c.repeats].toLowerCase()]),
  ];
  return (
    <div className="min-w-0">
      <p className="break-words font-medium">{c.title}</p>
      <p className="text-sm text-stone-600">{details.join(" · ")}</p>
    </div>
  );
}

function OpenChore({
  c,
  viewer,
  busy,
  kids,
  run,
  notify,
}: {
  c: Chore;
  viewer: Doc<"members">;
  busy: boolean;
  kids: Kid[];
  run: (action: () => Promise<unknown>, done?: string) => Promise<void>;
  notify: Notify;
}) {
  const m = {
    edit: useMutation(api.chores.edit),
    remove: useMutation(api.chores.remove),
    markDone: useMutation(api.chores.markDone),
    confirm: useMutation(api.chores.confirm),
  };
  const { editing, edit, stop } = useEditing("Chore", c, notify);
  const isParent = viewer.role === "parent";
  const mineToDo = !isParent && (c.assigneeId === undefined || c.assigneeId === viewer._id);

  if (editing) {
    const { opened } = editing;
    return (
      <ChoreForm
        key={editing.loads}
        label={`Change ${opened.title}`}
        kids={kids}
        editing={editing}
        submitText="Save"
        onCancel={stop}
        onSubmit={async (values) => {
          // The version and assignee the form opened with, so a change made
          // while it is open is refused rather than overwritten.
          const result = await m.edit({ ...values, choreId: opened._id, version: opened.version, openedAssigneeId: opened.assigneeId ?? null });
          const proposed = result.edit?.status === "proposed" || result.assign?.status === "proposed";
          // The form closes, so the page says what came of it.
          notify(proposed ? "Sent to a Parent as a Proposal." : `${values.title.trim()} was saved.`);
          stop();
          return proposed ? { status: "proposed" } : { status: "applied" };
        }}
      />
    );
  }
  return (
    <>
      <ChoreText c={c} />
      <div className="flex flex-wrap gap-3">
        {mineToDo && (
          <button type="button" disabled={busy} className={`${primary} flex-1`} onClick={() => void run(() => m.markDone({ choreId: c._id }), "Marked done. A Parent confirms it.")}>
            Done
          </button>
        )}
        {isParent && c.assigneeId && (
          <button type="button" disabled={busy} className={`${primary} flex-1`} onClick={() => void run(() => m.confirm({ choreId: c._id }), `${c.assigneeName ?? "The Child"} earned ${pointsText(c.points)}.`)}>
            Confirm
          </button>
        )}
        <button type="button" disabled={busy} className={`${secondary} flex-1`} onClick={edit}>
          Edit
        </button>
        <button
          type="button"
          disabled={busy}
          className={`${secondary} flex-1`}
          onClick={() => {
            if (window.confirm(`Delete the Chore ${c.title}?`)) void run(() => m.remove({ choreId: c._id, version: c.version }));
          }}
        >
          Delete
        </button>
      </div>
    </>
  );
}

function AddChore({ kids, isParent }: { kids: Kid[]; isParent: boolean }) {
  const add = useMutation(api.chores.add);
  return (
    <div className="space-y-2 rounded-lg bg-white p-4">
      <h2 className="text-lg font-semibold">Add a Chore</h2>
      {!isParent && <p className="text-sm text-stone-600">A Parent approves it first.</p>}
      <ChoreForm label="Add a Chore" kids={kids} submitText="Add" onSubmit={(values) => add(values)} resetOnSuccess />
    </div>
  );
}

type Values = { title: string; points: number; assigneeId?: Id<"members">; dueAt?: number; repeats: Repeats; timeZone: string };

function ChoreForm({
  label,
  kids,
  editing,
  submitText,
  onSubmit,
  onCancel,
  resetOnSuccess,
}: {
  label: string;
  kids: Kid[];
  editing?: Editing<Chore>;
  submitText: string;
  onSubmit: (values: Values) => Promise<Outcome>;
  onCancel?: () => void;
  resetOnSuccess?: boolean;
}) {
  const initial = editing?.opened;
  const [title, setTitle] = useState(initial?.title ?? "");
  const [points, setPoints] = useState(String(initial?.points ?? 1));
  const [assigneeId, setAssigneeId] = useState<string>(initial?.assigneeId ?? "");
  const [due, setDue] = useState(toLocalInput(initial?.dueAt));
  const [repeats, setRepeats] = useState<Repeats>(initial?.repeats ?? "never");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // As chores.edit refuses it: a reassignment raises no version, and matters
  // only to a form that changes the assignee too.
  const now = editing?.now;
  const changed = now !== undefined && (now.version !== initial?.version || (now.assigneeId !== initial.assigneeId && assigneeId !== (initial.assigneeId ?? "")));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError(null);
    setDone(null);
    setPending(true);
    try {
      const dueAt = fromLocalInput(due);
      // A Chore keeps the time zone its due time was set in. One getting its
      // first due time takes this device's, not the zone it was added with.
      const keepsZone = initial !== undefined && (initial.dueAt !== undefined || dueAt === undefined);
      const result = await onSubmit({
        title,
        points: Number(points),
        assigneeId: (assigneeId || undefined) as Id<"members"> | undefined,
        dueAt,
        repeats,
        timeZone: keepsZone ? initial.timeZone : deviceTimeZone(),
      });
      setDone(result.status === "proposed" ? "Sent to a Parent as a Proposal." : `${title.trim()} was saved.`);
      if (resetOnSuccess) {
        setTitle("");
        setPoints("1");
        setAssigneeId("");
        setDue("");
        setRepeats("never");
      }
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label={label} className="space-y-3">
      {editing && editing.loads > 0 && <LoadedCurrent changed={changed} />}
      <label className="block">
        <span className="text-sm font-medium">Chore</span>
        <input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} readOnly={pending} className={input} />
      </label>
      <div className="flex gap-3">
        <label className="block w-24">
          <span className="text-sm font-medium">Points</span>
          <input required type="number" inputMode="numeric" min={1} max={1000} step={1} value={points} onChange={(e) => setPoints(e.target.value)} readOnly={pending} className={input} />
        </label>
        <label className="block min-w-0 flex-1">
          <span className="text-sm font-medium">For</span>
          <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} disabled={pending} className={`${input} bg-white`}>
            <option value="">Any Child</option>
            {kids.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className="text-sm font-medium">Due (optional)</span>
        <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} readOnly={pending} className={input} />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Repeats</span>
        <select value={repeats} onChange={(e) => setRepeats(e.target.value as Repeats)} disabled={pending} className={`${input} bg-white`}>
          {REPEATS.map((r) => (
            <option key={r} value={r}>
              {REPEATS_NAMES[r]}
            </option>
          ))}
        </select>
      </label>
      <SaveProblem what="Chore" changed={changed} pending={pending} error={error} onLoad={editing?.load}>
        {now && <ChoreText c={now} />}
      </SaveProblem>
      {done && !error && <p role="status" className="text-sm text-brand-700">{done}</p>}
      <div className="flex gap-3">
        <button type="submit" aria-disabled={pending} className={`${primary} min-h-12 flex-1`}>
          {pending ? "Saving…" : submitText}
        </button>
        {onCancel && (
          <button type="button" disabled={pending} onClick={onCancel} className={`${secondary} min-h-12 flex-1`}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
