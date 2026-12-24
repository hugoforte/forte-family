import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { input, primary, secondary } from "../design/choresUi";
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
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">Training</h1>
      <TrainingNav />
      <ShowErrorMessage>
        <ConnectionsContent isParent={viewer.role === "parent"} />
      </ShowErrorMessage>
    </section>
  );
}

function ConnectionsContent({ isParent }: { isParent: boolean }) {
  const available = useQuery(api.connections.available, {});
  const mine = useQuery(api.connections.mine, {});
  const children = useQuery(api.connections.children, isParent ? {} : "skip");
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
    <div className="space-y-6">
      {message && <p role="status" className="text-sm text-brand-700">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Your Connections</h2>
        {mine.length === 0 ? (
          <p className="text-sm text-stone-600">None yet. A Connection brings your Workouts in from another service.</p>
        ) : (
          <ul aria-label="Your Connections" className="space-y-3">
            {mine.map((c) => (
              <ConnectionItem key={c._id} connection={c} notify={notify}>
                {c.paused && (
                  <>
                    <p className="text-sm text-stone-600">Paused: nothing comes in until you resume it. A Connection pauses when the Family's data is restored, and once when ForteFamily first asked for this.</p>
                    <button type="button" className={`${primary} w-full`} onClick={() => act(() => resume({ connectionId: c._id }).then(() => `${c.name} is resumed.`))}>
                      Resume
                    </button>
                  </>
                )}
                {c.refused.length > 0 && (
                  <ul aria-label={`Not brought in from ${c.name}`} className="space-y-2">
                    {c.refused.map((r) => (
                      <li key={r._id} className="space-y-2 rounded-md bg-stone-50 p-3">
                        <p className="break-words text-sm">
                          <span className="font-medium">{r.title}</span>: {r.reason}
                        </p>
                        <div className="flex gap-2">
                          {r.canRetry && (
                            <button
                              type="button"
                              className={`${secondary} flex-1`}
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
                          <button type="button" className={`${secondary} flex-1`} onClick={() => act(() => dismiss({ refusedId: r._id }).then(() => `${r.title} was dismissed.`))}>
                            Dismiss
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {c.moreRefused && <p className="text-sm text-stone-600">More Workouts were not brought in. They show here as you bring in or dismiss these.</p>}
              </ConnectionItem>
            ))}
          </ul>
        )}
      </div>
      {isParent && children && children.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Children's Connections</h2>
          <ul aria-label="Children's Connections" className="space-y-3">
            {children.map((c) => (
              <ConnectionItem key={c._id} connection={c} owner={c.memberName} notify={notify}>
                {c.paused && <p className="text-sm text-stone-600">Paused until {c.memberName} resumes it.</p>}
                {c.notBroughtIn && <p className="break-words text-sm">{notBroughtInText(c.notBroughtIn, c.memberName)}</p>}
              </ConnectionItem>
            ))}
          </ul>
        </div>
      )}
      {available.length === 0 ? (
        <p className="text-sm text-stone-600">No Connectors are turned on for this Family.</p>
      ) : (
        open.map((a) => <Connect key={a.id} connector={a} onConnected={() => setMessage(`${a.name} is connected. Your Workouts come in within the hour.`)} />)
      )}
    </div>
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
    <li className="space-y-2 rounded-lg bg-white p-4">
      <p className="break-words font-medium">
        {owner && `${owner}: `}
        {c.name} <span className="font-normal text-stone-600">({c.account})</span>
      </p>
      <p className="text-sm text-stone-600">{c.lastPolledAt ? `Last brought in ${formatWhen(c.lastPolledAt)}` : c.paused || owner ? "Nothing brought in yet" : "Bringing your Workouts in soon"}</p>
      {c.error && <p className="break-words text-sm text-red-700">{c.error}</p>}
      {children}
      <button
        type="button"
        className={`${secondary} w-full`}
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
    <form onSubmit={submit} aria-label={`Connect ${connector.name}`} className="space-y-3 rounded-lg bg-white p-4">
      <h2 className="text-lg font-semibold">Connect {connector.name}</h2>
      <p className="text-sm text-stone-600">Your sign-in goes to {connector.name} once; what it gives back is kept sealed, and only you use it. Parents see the Connection, never your sign-in, and can disconnect it.</p>
      {connector.fields.map((f) => (
        <label key={f.name} className="block">
          <span className="text-sm font-medium">{f.label}</span>
          <input
            required
            type={f.secret ? "password" : "text"}
            autoComplete={f.secret ? "current-password" : "username"}
            value={values[f.name] ?? ""}
            onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            readOnly={pending}
            className={input}
          />
        </label>
      ))}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={pending} className={`${primary} w-full`}>
        {pending ? "Connecting…" : `Connect ${connector.name}`}
      </button>
    </form>
  );
}
