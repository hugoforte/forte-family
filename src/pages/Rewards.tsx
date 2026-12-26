import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { formatMoney, toMajorUnits, toMinorUnits, type Money } from "../../convex/lib/money";
import { LoadedCurrent, PageMessage, SaveProblem, useEditing, type Editing, type Message, type Notify } from "../design/changedSince";
import { ChoresNav, Group, pointsText, YourPoints } from "../design/choresUi";
import { Empty } from "../design/Empty";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { formatWhen } from "../lib/time";

type List = FunctionReturnType<typeof api.rewards.list>;
type Reward = List["rewards"][number];
type Purchase = List["waiting"][number];
type Outcome = { status: "applied" } | { status: "proposed" };
type Kid = { _id: Id<"members">; name: string };

const PROPOSED = "Sent to a Parent as a Proposal.";

// A Child spends Points on Rewards; a Parent gives what was bought, or
// refunds it. A Reward with money is an Allowance.
export function Rewards({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Rewards</h1>
      </div>
      <ChoresNav />
      <ShowErrorMessage>
        <RewardsContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function rewardText(r: { title: string; points: number; allowance?: Money }) {
  return [pointsText(r.points), ...(r.allowance ? [`${formatMoney(r.allowance)} Allowance`] : [])].join(" · ");
}

function RewardsContent({ viewer }: { viewer: Doc<"members"> }) {
  const list = useQuery(api.rewards.list, {});
  const chores = useQuery(api.chores.list, {});
  const members = useQuery(api.members.list, {});
  const m = {
    give: useMutation(api.rewards.give),
    refund: useMutation(api.rewards.refund),
  };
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
        setMessage(PROPOSED);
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

  if (!list || !chores || !members) return null;
  const kids = members.filter((k) => k.role === "child");
  const currency = familyCurrency(
    list.rewards.map((r) => r.allowance),
    [...list.waiting, ...list.recent].map((p) => p.allowance),
  );
  const mine = chores.points.find((p) => p.memberId === viewer._id);
  const balance = mine?.points ?? 0;

  return (
    <>
      {mine && <YourPoints points={balance} />}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      {!error && <PageMessage message={message} />}

      <div className="columns">
        <div className="col">
          <Group title="Waiting for a Parent" empty={isParent ? "Nothing to give." : "Nothing is waiting."} items={list.waiting}>
            {(p) => (
              <>
                <PurchaseText p={p} />
                {isParent && (
                  <div className="btn-row">
                    <button type="button" disabled={busy} className="btn btn-primary" onClick={() => void run(() => m.give({ purchaseId: p._id }), `${p.title} was given.`)}>
                      Give
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className="btn btn-secondary"
                      onClick={() => {
                        if (window.confirm(`Give ${p.memberName ?? "the Child"} back ${pointsText(p.points)} instead of ${p.title}?`)) {
                          void run(() => m.refund({ purchaseId: p._id }), `${pointsText(p.points)} went back to ${p.memberName ?? "the Child"}.`);
                        }
                      }}
                    >
                      Refund
                    </button>
                  </div>
                )}
              </>
            )}
          </Group>

          <Group title="Rewards" empty="No Rewards yet." items={list.rewards}>
            {(r) => (
              <RewardItem r={r} canBuy={!isParent && mine !== undefined} balance={balance} busy={busy} run={run} notify={notify} currency={currency} />
            )}
          </Group>
        </div>

        <div className="col">
          <AddReward isParent={isParent} currency={currency} />

          <PointsHistory viewer={viewer} kids={kids} />

          {list.recent.length > 0 && (
            <div className="section">
              <h2>Given or refunded lately</h2>
              <ul aria-label="Given or refunded lately" className="list">
                {list.recent.map((p) => (
                  <li key={p._id} className="stack">
                    <p className="row-title">{p.title}</p>
                    <p className="meta">
                      {p.memberName ?? "A removed Member"} · {p.status === "given" ? "given" : "refunded"}
                      {p.decidedByName ? ` by ${p.decidedByName}` : ""}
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

function PurchaseText({ p }: { p: Purchase }) {
  return (
    <div className="min-w-0">
      <p className="row-title">{p.title}</p>
      <p className="meta">
        {[p.memberName ?? "A removed Member", rewardText(p), `bought ${formatWhen(p.at)}`].join(" · ")}
      </p>
    </div>
  );
}

function RewardSummary({ r }: { r: Reward }) {
  return (
    <div className="min-w-0">
      <p className="row-title">{r.title}</p>
      <p className="meta">{rewardText(r)}</p>
    </div>
  );
}

function RewardItem({
  r,
  canBuy,
  balance,
  busy,
  run,
  notify,
  currency,
}: {
  r: Reward;
  canBuy: boolean;
  balance: number;
  busy: boolean;
  run: (action: () => Promise<unknown>, done?: string) => Promise<void>;
  notify: Notify;
  currency: string;
}) {
  const m = {
    buy: useMutation(api.rewards.buy),
    edit: useMutation(api.rewards.edit),
    remove: useMutation(api.rewards.remove),
  };
  const { editing, edit, stop } = useEditing("Reward", r, notify);

  if (editing) {
    const { opened } = editing;
    return (
      <RewardForm
        key={editing.loads}
        label={`Change ${opened.title}`}
        editing={editing}
        defaultCurrency={currency}
        submitText="Save"
        onCancel={stop}
        onSubmit={async (values) => {
          // The version the form opened with, so a change made while it is
          // open is refused rather than overwritten.
          const result = await m.edit({ ...values, rewardId: opened._id, version: opened.version });
          // The form closes, so the page says what came of it.
          notify(result.status === "proposed" ? PROPOSED : result.status === "unchanged" ? "Nothing changed." : `${values.title.trim()} was saved.`);
          stop();
          return result.status === "proposed" ? result : { status: "applied" };
        }}
      />
    );
  }
  const short = r.points - balance;
  return (
    <>
      <RewardSummary r={r} />
      {canBuy && short > 0 && <p className="meta">{pointsText(short)} to go.</p>}
      <div className="btn-row">
        {canBuy && (
          <button
            type="button"
            disabled={busy || short > 0}
            className="btn btn-primary"
            onClick={() => {
              if (window.confirm(`Buy ${r.title} for ${pointsText(r.points)}?`)) {
                void run(() => m.buy({ rewardId: r._id, version: r.version }), `You bought ${r.title}. A Parent gives it to you.`);
              }
            }}
          >
            Buy
          </button>
        )}
        <button type="button" disabled={busy} className="btn btn-secondary" onClick={edit}>
          Edit
        </button>
        <button
          type="button"
          disabled={busy}
          className="btn btn-secondary"
          onClick={() => {
            if (window.confirm(`Delete the Reward ${r.title}?`)) void run(() => m.remove({ rewardId: r._id, version: r.version }));
          }}
        >
          Delete
        </button>
      </div>
    </>
  );
}

// The Family's currency, as its Allowances use it: the one most of its
// Rewards use (the first alphabetically on a tie), else the one most of its
// recent Purchases used, and USD before any Allowance names one.
export function familyCurrency(rewards: (Money | undefined)[], purchases: (Money | undefined)[]): string {
  return mostUsedCurrency(rewards) ?? mostUsedCurrency(purchases) ?? "USD";
}

function mostUsedCurrency(allowances: (Money | undefined)[]): string | null {
  const counts = new Map<string, number>();
  for (const a of allowances) if (a) counts.set(a.currency, (counts.get(a.currency) ?? 0) + 1);
  let best: string | null = null;
  for (const [code, n] of counts) {
    const most = best === null ? 0 : counts.get(best)!;
    if (n > most || (n === most && code < best!)) best = code;
  }
  return best;
}

function AddReward({ isParent, currency }: { isParent: boolean; currency: string }) {
  const add = useMutation(api.rewards.add);
  return (
    <div className="card gap-2">
      <h2>Add a Reward</h2>
      {!isParent && <p className="meta">A Parent approves it first.</p>}
      <RewardForm label="Add a Reward" submitText="Add" defaultCurrency={currency} onSubmit={(values) => add(values)} resetOnSuccess />
    </div>
  );
}

type Values = { title: string; points: number; allowance?: Money };

function RewardForm({
  label,
  editing,
  defaultCurrency,
  submitText,
  onSubmit,
  onCancel,
  resetOnSuccess,
}: {
  label: string;
  editing?: Editing<Reward>;
  defaultCurrency: string;
  submitText: string;
  onSubmit: (values: Values) => Promise<Outcome>;
  onCancel?: () => void;
  resetOnSuccess?: boolean;
}) {
  const initial = editing?.opened;
  const changed = editing !== undefined && editing.now.version !== editing.opened.version;
  const [title, setTitle] = useState(initial?.title ?? "");
  const [points, setPoints] = useState(String(initial?.points ?? 10));
  const [amount, setAmount] = useState(initial?.allowance ? toMajorUnits(initial.allowance) : "");
  // Set when the form opens, so a Reward someone else saves meanwhile never
  // changes it under the Member; kept after an Add, for the next one.
  const [currency, setCurrency] = useState(initial?.allowance?.currency ?? defaultCurrency);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError(null);
    setDone(null);
    const code = currency.trim().toUpperCase();
    let allowance: Money | undefined;
    if (amount.trim() !== "") {
      try {
        allowance = { amount: toMinorUnits(amount, code), currency: code };
      } catch (err) {
        setError(userMessage(err));
        return;
      }
    }
    setPending(true);
    try {
      const result = await onSubmit({ title, points: Number(points), allowance });
      setDone(result.status === "proposed" ? PROPOSED : `${title.trim()} was saved.`);
      if (resetOnSuccess) {
        setTitle("");
        setPoints("10");
        setAmount("");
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
        <span>Reward</span>
        <input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} readOnly={pending} className="input" />
      </label>
      <label className="field w-32">
        <span>Costs Points</span>
        <input required type="number" inputMode="numeric" min={1} max={100000} step={1} value={points} onChange={(e) => setPoints(e.target.value)} readOnly={pending} className="input" />
      </label>
      <div className="field-row">
        <label className="field">
          <span>Allowance (optional)</span>
          <input inputMode="decimal" maxLength={12} value={amount} onChange={(e) => setAmount(e.target.value)} readOnly={pending} placeholder="None" className="input" />
        </label>
        <label className="field narrow w-24">
          <span>Currency</span>
          <input required={amount.trim() !== ""} maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value)} readOnly={pending} className="input uppercase" />
        </label>
      </div>
      <SaveProblem what="Reward" changed={changed} pending={pending} error={error} onLoad={editing?.load}>
        {editing && <RewardSummary r={editing.now} />}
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

// A Child sees their own Points history; a Parent picks a Child's.
function PointsHistory({ viewer, kids }: { viewer: Doc<"members">; kids: Kid[] }) {
  const isChild = viewer.role === "child";
  const [picked, setPicked] = useState<string>("");
  // The Child picked while still a Child here, else the first: the list can
  // change while the page is open.
  const shown = kids.some((k) => k._id === picked) ? picked : (kids[0]?._id ?? "");
  const memberId = (isChild ? viewer._id : shown) as Id<"members">;
  const history = useQuery(api.chores.pointsHistory, memberId ? { memberId } : "skip");
  if (!isChild && kids.length === 0) return null;

  return (
    <div className="section">
      <h2>Points history</h2>
      {!isChild && (
        <label className="field">
          <span>Child</span>
          <select value={shown} onChange={(e) => setPicked(e.target.value)} className="select">
            {kids.map((k) => (
              <option key={k._id} value={k._id}>
                {k.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {history && history.length === 0 && <Empty icon="chores">No Points yet.</Empty>}
      {history && history.length > 0 && (
        <ul aria-label="Points history" className="list">
          {history.map((h) => (
            <li key={h._id}>
              <span className="row-main">
                <span className="subline">{h.note}</span>
                <span className="meta subline">
                  {formatWhen(h.at)}
                  {h.byName ? ` · ${h.byName}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className={`number subline ${h.amount < 0 ? "points-minus" : "points-plus"}`}>
                  {h.amount > 0 ? "+" : ""}
                  {h.amount}
                </span>
                <span className="meta subline">{pointsText(h.balanceAfter)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
