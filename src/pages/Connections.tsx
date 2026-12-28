import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { Empty } from "../design/Empty";
import { useLastAnswer } from "../design/lastAnswer";
import { ShowErrorMessage } from "../design/notices";
import { TrainingNav } from "../design/trainingUi";
import { userMessage } from "../lib/errors";
import { formatWhen } from "../lib/time";

type Available = FunctionReturnType<typeof api.connections.available>[number];
type Shown = FunctionReturnType<typeof api.connections.children>[number];
type Notify = { setMessage: (m: string | null) => void; setError: (e: string | null) => void };

// A Member's own Connections to outside training services: sign in once,
// and their Workouts come in on their own. The sign-in is sealed and only
// the Member sees it. A Parent also sees and can disconnect each Child's.
export function Connections({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <div className="page-head">
        <h1>Training</h1>
      </div>
      <TrainingNav />
      <ShowErrorMessage>
        <ConnectionsContent isParent={viewer.role === "parent"} />
      </ShowErrorMessage>
    </section>
  );
}

function ConnectionsContent({ isParent }: { isParent: boolean }) {
  const available = useLastAnswer(api.connections.available, {});
  const mine = useLastAnswer(api.connections.mine, {});
  const children = useLastAnswer(api.connections.children, isParent ? {} : "skip");
  const resume = useMutation(api.connections.resume);
  const retry = useMutation(api.connections.retryRefused);
  const dismiss = useMutation(api.connections.dismissRefused);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!available || !mine) return null;
  const connected = new Set(mine.map((c) => c.connectorId));
  const open = available.filter((a) => !connected.has(a.id));
  const notify = { setMessage, setError };
  const act = (run: () => Promise<string>) => {
    setMessage(null);
    setError(null);
    run()
      .then(setMessage)
      .catch((err: unknown) => setError(userMessage(err)));
  };

  return (
    <>
      {message && <p role="status" className="form-msg status-msg">{message}</p>}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <div className="section gap-3">
        <h2>Your Connections</h2>
        {mine.length === 0 ? (
          <Empty icon="plug">None yet. A Connection brings your Workouts in from another service.</Empty>
        ) : (
          <ul aria-label="Your Connections" className="cards">
            {mine.map((c) => (
              <ConnectionItem key={c._id} connection={c} notify={notify}>
                {c.paused && (
                  <>
                    <p className="meta">Paused: nothing comes in until you resume it. A Connection pauses when the Family's data is restored, and once when ForteFamily first asked for this.</p>
                    <button type="button" className="btn btn-primary btn-block" onClick={() => act(() => resume({ connectionId: c._id }).then(() => `${c.name} is resumed.`))}>
                      Resume
                    </button>
                  </>
                )}
                {c.refused.length > 0 && (
                  <ul aria-label={`Not brought in from ${c.name}`} className="cards gap-2">
                    {c.refused.map((r) => (
                      <li key={r._id} className="card secondary compact">
                        <p className="note">
                          <span className="row-title">{r.title}</span>: {r.reason}
                        </p>
                        <div className="btn-row gap-2">
                          {r.canRetry && (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() =>
                                act(() =>
                                  retry({ refusedId: r._id }).then((res) => {
                                    if (res.status === "refused") throw new ConvexError(`${r.title} was not brought in: ${res.reason}`);
                                    return `${r.title} was brought in.`;
                                  }),
                                )
                              }
                            >
                              Try again
                            </button>
                          )}
                          <button type="button" className="btn btn-secondary" onClick={() => act(() => dismiss({ refusedId: r._id }).then(() => `${r.title} was dismissed.`))}>
                            Dismiss
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {c.moreRefused && <p className="meta">More Workouts were not brought in. They show here as you bring in or dismiss these.</p>}
              </ConnectionItem>
            ))}
          </ul>
        )}
      </div>
      {isParent && children && children.length > 0 && (
        <div className="section gap-3">
          <h2>Children's Connections</h2>
          <ul aria-label="Children's Connections" className="cards">
            {children.map((c) => (
              <ConnectionItem key={c._id} connection={c} owner={c.memberName} notify={notify}>
                {c.paused && <p className="meta">Paused until {c.memberName} resumes it.</p>}
                {c.notBroughtIn && <p className="note">{notBroughtInText(c.notBroughtIn, c.memberName)}</p>}
              </ConnectionItem>
            ))}
          </ul>
        </div>
      )}
      {available.length === 0 ? (
        <Empty icon="plug">No Connectors are turned on for this Family.</Empty>
      ) : (
        open.map((a) => <Connect key={a.id} connector={a} onConnected={() => setMessage(`${a.name} is connected. Your Workouts come in within the hour.`)} />)
      )}
    </>
  );
}

// The Workouts a Child's Connection could not bring in, told to a Parent.
function notBroughtInText({ title, reason, more }: NonNullable<Shown["notBroughtIn"]>, child: string): string {
  return more
    ? `Some Workouts were not brought in. The first is ${title}: ${reason}. ${child} finds them on their own Connections page.`
    : `${title} was not brought in: ${reason}. ${child} finds it on their own Connections page.`;
}

// One Connection: its state, Disconnect, and what else its viewer may do
// with it. owner names the Child for a Parent.
function ConnectionItem({ connection: c, owner, notify, children }: { connection: Omit<Shown, "memberId" | "memberName">; owner?: string; notify: Notify; children: ReactNode }) {
  const disconnect = useMutation(api.connections.disconnect);
  const whose = owner ? `${owner}'s ${c.name}` : c.name;
  return (
    <li className="card gap-2">
      <p className="row-title">
        {owner && `${owner}: `}
        {c.name} <span className="meta">({c.account})</span>
      </p>
      <p className="meta">{c.lastPolledAt ? `Last brought in ${formatWhen(c.lastPolledAt)}` : c.paused || owner ? "Nothing brought in yet" : "Bringing your Workouts in soon"}</p>
      {c.error && <p className="alert-text">{c.error}</p>}
      {children}
      <button
        type="button"
        className="btn btn-secondary btn-block"
        onClick={() => {
          if (!window.confirm(`Disconnect ${whose}? The Workouts it brought in stay.`)) return;
          notify.setMessage(null);
          notify.setError(null);
          disconnect({ connectionId: c._id })
            .then(() => notify.setMessage(`${whose} was disconnected.`))
            .catch((err: unknown) => notify.setError(userMessage(err)));
        }}
      >
        Disconnect
      </button>
    </li>
  );
}

function Connect({ connector, onConnected }: { connector: Available; onConnected: () => void }) {
  const connect = useAction(api.connections.connect);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      await connect({ connectorId: connector.id, fields: values });
      setValues({});
      onConnected();
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <form onSubmit={submit} aria-label={`Connect ${connector.name}`} className="card form">
      <h2>Connect {connector.name}</h2>
      <p className="meta">Your sign-in goes to {connector.name} once; what it gives back is kept sealed, and only you use it. Parents see the Connection, never your sign-in, and can disconnect it.</p>
      {connector.fields.map((f) => (
        <label key={f.name} className="field">
          <span>{f.label}</span>
          <input
            required
            type={f.secret ? "password" : "text"}
            autoComplete={f.secret ? "current-password" : "username"}
            value={values[f.name] ?? ""}
            onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            readOnly={pending}
            className="input"
          />
        </label>
      ))}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <button type="submit" disabled={pending} className="btn btn-primary btn-block">
        {pending ? "Connecting…" : `Connect ${connector.name}`}
      </button>
    </form>
  );
}
