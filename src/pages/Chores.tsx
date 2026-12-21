import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { REPEATS, REPEATS_NAMES, type Repeats } from "../../convex/lib/repeat";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { deviceTimeZone, formatWhen, fromLocalInput, toLocalInput } from "../lib/time";

type List = FunctionReturnType<typeof api.chores.list>;
type Chore = List["chores"][number];
type Outcome = { status: "applied" } | { status: "proposed" };

const pointsText = (n: number) => `${n} ${n === 1 ? "Point" : "Points"}`;
const button = "min-h-11 rounded-lg px-4 font-medium disabled:opacity-60";
const primary = `${button} bg-brand-700 text-white`;
const secondary = `${button} border border-stone-300`;

// Every Member with Access sees the Family's Chores and every Child's Points.
// A Child marks their own Chores done; a Parent confirms them.
export function Chores({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">Chores</h1>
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
  const [message, setMessage] = useState<string | null>(null);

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

  if (!list || !members) return null;
  const kids = members.filter((m) => m.role === "child");
  const waiting = list.chores.filter((c) => c.status === "done");
  const toDo = list.chores.filter((c) => c.status === "open");
  const mine = list.points.find((p) => p.memberId === viewer._id);

  return (
    <div className="space-y-6">
      {mine && (
        <p className="rounded-lg bg-brand-50 p-4 text-lg">
          You have <strong>{pointsText(mine.points)}</strong>.
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {message && !error && <p role="status" className="text-sm text-brand-700">{message}</p>}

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
        {(c) => <OpenChore c={c} viewer={viewer} busy={busy} kids={kids} run={run} notify={setMessage} />}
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

function Group<T extends { _id: string }>({ title, empty, items, children }: { title: string; empty: string; items: T[]; children: (item: T) => ReactNode }) {
  return (
    <div className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {items.length === 0 && <p className="text-sm text-stone-600">{empty}</p>}
      <ul aria-label={title} className="space-y-3">
        {items.map((item) => (
          <li key={item._id} className="space-y-3 rounded-lg bg-white p-4">
            {children(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}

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
  notify: (message: string) => void;
}) {
  const m = {
    edit: useMutation(api.chores.edit),
    remove: useMutation(api.chores.remove),
    markDone: useMutation(api.chores.markDone),
    confirm: useMutation(api.chores.confirm),
  };
  const [editing, setEditing] = useState(false);
  const isParent = viewer.role === "parent";
  const mineToDo = !isParent && (c.assigneeId === undefined || c.assigneeId === viewer._id);

  if (editing) {
    return (
      <ChoreForm
        label={`Change ${c.title}`}
        kids={kids}
        initial={c}
        submitText="Save"
        onCancel={() => setEditing(false)}
        onSubmit={async (values) => {
          const result = await m.edit({ ...values, choreId: c._id, version: c.version });
          const proposed = result.edit?.status === "proposed" || result.assign?.status === "proposed";
          // The form closes, so the page says what came of it.
          notify(proposed ? "Sent to a Parent as a Proposal." : `${values.title.trim()} was saved.`);
          setEditing(false);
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
        <button type="button" disabled={busy} className={`${secondary} flex-1`} onClick={() => setEditing(true)}>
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
  initial,
  submitText,
  onSubmit,
  onCancel,
  resetOnSuccess,
}: {
  label: string;
  kids: Kid[];
  initial?: Chore;
  submitText: string;
  onSubmit: (values: Values) => Promise<Outcome>;
  onCancel?: () => void;
  resetOnSuccess?: boolean;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [points, setPoints] = useState(String(initial?.points ?? 1));
  const [assigneeId, setAssigneeId] = useState<string>(initial?.assigneeId ?? "");
  const [due, setDue] = useState(toLocalInput(initial?.dueAt));
  const [repeats, setRepeats] = useState<Repeats>(initial?.repeats ?? "never");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError(null);
    setDone(null);
    setPending(true);
    try {
      const result = await onSubmit({
        title,
        points: Number(points),
        assigneeId: (assigneeId || undefined) as Id<"members"> | undefined,
        dueAt: fromLocalInput(due),
        repeats,
        timeZone: initial?.timeZone ?? deviceTimeZone(),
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

  const input = "mt-1 block min-h-11 w-full rounded-md border border-stone-300 px-3";
  return (
    <form onSubmit={submit} aria-label={label} className="space-y-3">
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
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {done && !error && <p role="status" className="text-sm text-brand-700">{done}</p>}
      <div className="flex gap-3">
        <button type="submit" disabled={pending} className={`${primary} min-h-12 flex-1`}>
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
