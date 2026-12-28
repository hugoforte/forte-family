import { useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { REPEATS, REPEATS_NAMES, type Repeats } from "../../convex/lib/repeat";
import { LoadedCurrent, SaveProblem, useEditing, type Editing, type Message, type Notify } from "../design/changedSince";
import { ChoresNav, ChoreText, Group, pointsText, saidOf, YourPoints, type Chore } from "../design/choresUi";
import { UnnamedOption } from "../design/familyNames";
import { useLastAnswer } from "../design/lastAnswer";
import { ShowErrorMessage } from "../design/notices";
import { useOutcome } from "../design/outcome";
import { userMessage } from "../lib/errors";
import { deviceTimeZone, fromLocalInput, toLocalInput } from "../lib/time";

type Outcome = { status: "applied" } | { status: "proposed" };

// Every Member with Access sees the Family's Chores and every Child's Points.
// A Child marks their own Chores done; a Parent confirms them.
export function Chores({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Chores</h1>
      </div>
      <ChoresNav />
      <ShowErrorMessage>
        <ChoresContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function ChoresContent({ viewer }: { viewer: Doc<"members"> }) {
  const list = useLastAnswer(api.chores.list, {});
  const confirm = useMutation(api.chores.confirm);
  const sendBack = useMutation(api.chores.sendBack);
  const isParent = viewer.role === "parent";
  const { outcome, isBusy, say, run } = useOutcome();

  if (!list) return null;
  // Every Child of the Family, by name, stands there with their Points.
  const kids = list.points;
  const waiting = list.chores.filter((c) => c.status === "done");
  const toDo = list.chores.filter((c) => c.status === "open");
  const mine = list.points.find((p) => p.memberId === viewer._id);

  return (
    <>
      {mine && <YourPoints points={mine.points} />}

      <div className="columns">
        <div className="col">
          <Group title="Waiting for a Parent" empty={isParent ? "Nothing to confirm." : "Nothing is waiting."} items={waiting} outcome={outcome}>
            {(c, place) => (
              <>
                <ChoreText c={c} who={c.doneByName} />
                {isParent && (
                  <div className="btn-row">
                    <button type="button" aria-disabled={isBusy} className="btn btn-primary" onClick={() => void run(place, () => confirm({ choreId: c._id }).then(() => `${c.doneByName ?? "The Child"} earned ${pointsText(c.points)}.`))}>
                      Confirm
                    </button>
                    <button type="button" aria-disabled={isBusy} className="btn btn-secondary" onClick={() => void run(place, () => sendBack({ choreId: c._id }).then(() => `${c.title} was sent back.`))}>
                      Send back
                    </button>
                  </div>
                )}
              </>
            )}
          </Group>

          <Group title="To do" empty="No Chores to do." items={toDo} outcome={outcome}>
            {(c, place) => <OpenChore c={c} viewer={viewer} isBusy={isBusy} kids={kids} run={(press) => void run(place, press)} notify={(message) => say(place, message)} />}
          </Group>
        </div>

        <div className="col">
          <AddChore kids={kids} isParent={isParent} />

          {list.points.length > 0 && (
            <div className="section">
              <h2>Points</h2>
              <ul aria-label="Points" className="list">
                {list.points.map((p) => (
                  <li key={p.memberId}>
                    <span className="row-main truncate">{p.name}</span>
                    <span className="number">{pointsText(p.points)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {list.confirmed.length > 0 && (
            <div className="section">
              <h2>Confirmed lately</h2>
              <ul aria-label="Confirmed lately" className="list">
                {list.confirmed.map((c) => (
                  <li key={c._id} className="stack">
                    <p className="row-title">{c.title}</p>
                    <p className="meta">
                      {c.doneByName ?? "A removed Member"} earned {pointsText(c.points)}
                      {c.confirmedByName ? `, confirmed by ${c.confirmedByName}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

type Kid = { memberId: Id<"members">; name: string };

function OpenChore({
  c,
  viewer,
  isBusy,
  kids,
  run,
  notify,
}: {
  c: Chore;
  viewer: Doc<"members">;
  isBusy: boolean;
  kids: Kid[];
  run: (press: () => Promise<Message>) => void;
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
          const status = result.edit?.status === "proposed" || result.assign?.status === "proposed" ? "proposed" : "applied";
          // The form closes, so the page says what came of it.
          notify(saidOf({ status }, `${values.title.trim()} was saved.`));
          stop();
          return { status };
        }}
      />
    );
  }
  return (
    <>
      <ChoreText c={c} />
      <div className="btn-row">
        {mineToDo && (
          <button type="button" aria-disabled={isBusy} className="btn btn-primary" onClick={() => run(async () => saidOf(await m.markDone({ choreId: c._id }), "Marked done. A Parent confirms it."))}>
            Done
          </button>
        )}
        {isParent && c.assigneeId && (
          <button type="button" aria-disabled={isBusy} className="btn btn-primary" onClick={() => run(() => m.confirm({ choreId: c._id }).then(() => `${c.assigneeName ?? "The Child"} earned ${pointsText(c.points)}.`))}>
            Confirm
          </button>
        )}
        <button type="button" aria-disabled={isBusy} className="btn btn-secondary" onClick={() => !isBusy && edit()}>
          Edit
        </button>
        <button
          type="button"
          aria-disabled={isBusy}
          className="btn btn-secondary"
          onClick={() => {
            if (!isBusy && window.confirm(`Delete the Chore ${c.title}?`)) run(async () => saidOf(await m.remove({ choreId: c._id, version: c.version }), `${c.title} was deleted.`));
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
    <div className="card gap-2">
      <h2>Add a Chore</h2>
      {!isParent && <p className="meta">A Parent approves it first.</p>}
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
      setDone(saidOf(result, `${title.trim()} was saved.`));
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
    <form onSubmit={submit} aria-label={label} className="form">
      {editing && editing.loads > 0 && <LoadedCurrent changed={changed} />}
      <label className="field">
        <span>Chore</span>
        <input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} readOnly={pending} className="input" />
      </label>
      <div className="field-row">
        <label className="field narrow w-24">
          <span>Points</span>
          <input required type="number" inputMode="numeric" min={1} max={1000} step={1} value={points} onChange={(e) => setPoints(e.target.value)} readOnly={pending} className="input" />
        </label>
        <label className="field">
          <span>For</span>
          <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} disabled={pending} className="select">
            <option value="">Any Child</option>
            {kids.map((c) => (
              <option key={c.memberId} value={c.memberId}>
                {c.name}
              </option>
            ))}
            {assigneeId !== "" && !kids.some((c) => c.memberId === assigneeId) && <UnnamedOption id={assigneeId} isLost={false} isGone />}
          </select>
        </label>
      </div>
      <label className="field">
        <span>Due (optional)</span>
        <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} readOnly={pending} className="input" />
      </label>
      <label className="field">
        <span>Repeats</span>
        <select value={repeats} onChange={(e) => setRepeats(e.target.value as Repeats)} disabled={pending} className="select">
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
      {done && !error && <p role="status" className="form-msg status-msg">{done}</p>}
      <div className="btn-row">
        <button type="submit" aria-disabled={pending} className="btn btn-primary btn-lg">
          {pending ? "Saving…" : submitText}
        </button>
        {onCancel && (
          <button type="button" disabled={pending} onClick={onCancel} className="btn btn-secondary btn-lg">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
