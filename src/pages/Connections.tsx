import { useState, type FormEvent } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { input, primary, secondary } from "../design/choresUi";
import { ShowErrorMessage } from "../design/notices";
import { TrainingNav } from "../design/trainingUi";
import { userMessage } from "../lib/errors";
import { formatWhen } from "../lib/time";

type Available = FunctionReturnType<typeof api.connections.available>[number];

// A Member's own Connections to outside training services: sign in once,
// and their Workouts come in on their own. The sign-in is sealed and only
// the Member sees it.
export function Connections() {
  return (
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">Training</h1>
      <TrainingNav />
      <ShowErrorMessage>
        <ConnectionsContent />
      </ShowErrorMessage>
    </section>
  );
}

function ConnectionsContent() {
  const available = useQuery(api.connections.available, {});
  const mine = useQuery(api.connections.mine, {});
  const disconnect = useMutation(api.connections.disconnect);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!available || !mine) return null;
  const connected = new Set(mine.map((c) => c.connectorId));
  const open = available.filter((a) => !connected.has(a.id));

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
              <li key={c._id} className="space-y-2 rounded-lg bg-white p-4">
                <p className="break-words font-medium">
                  {c.name} <span className="font-normal text-stone-600">({c.account})</span>
                </p>
                <p className="text-sm text-stone-600">{c.lastPolledAt ? `Last brought in ${formatWhen(c.lastPolledAt)}` : "Bringing your Workouts in soon"}</p>
                {c.error && <p className="break-words text-sm text-red-700">{c.error}</p>}
                <button
                  type="button"
                  className={`${secondary} w-full`}
                  onClick={() => {
                    if (!window.confirm(`Disconnect ${c.name}? The Workouts it brought in stay.`)) return;
                    setMessage(null);
                    setError(null);
                    disconnect({ connectionId: c._id })
                      .then(() => setMessage(`${c.name} was disconnected.`))
                      .catch((err: unknown) => setError(userMessage(err)));
                  }}
                >
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {available.length === 0 ? (
        <p className="text-sm text-stone-600">No Connectors are turned on for this Family.</p>
      ) : (
        open.map((a) => <Connect key={a.id} connector={a} onConnected={() => setMessage(`${a.name} is connected. Your Workouts come in within the hour.`)} />)
      )}
    </div>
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
      <p className="text-sm text-stone-600">Your sign-in goes to {connector.name} once; what it gives back is kept sealed, and only you see or use it. Parents see in the Activity that you connected.</p>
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
