import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { primary, secondary } from "../design/choresUi";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { BLOCKED, currentSubscription, forgetDeviceOwner, PushProblem, pushUnsupported, rememberDeviceOwner, subscribeDevice, unsubscribeDevice } from "../lib/push";

// Push notifications are turned on per device: a Chore due, a Chore done, Points
// earned and a Reward bought.
export function Notifications({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">Notifications</h1>
      <p className="text-stone-600">On this device: a Reminder when a Chore is due, and word when a Chore is done, Points are earned or a Reward is bought.</p>
      <ShowErrorMessage>
        <NotificationsContent memberId={viewer._id} />
      </ShowErrorMessage>
    </section>
  );
}

function problemText(err: unknown): string {
  return err instanceof PushProblem ? err.message : userMessage(err);
}

function NotificationsContent({ memberId }: { memberId: Id<"members"> }) {
  const config = useQuery(api.push.config, {});
  const unsupported = pushUnsupported();
  const [endpoint, setEndpoint] = useState<string | null | undefined>(undefined);
  const isOn = useQuery(api.push.isOn, endpoint ? { endpoint } : "skip");
  const subscribe = useMutation(api.push.subscribe);
  const unsubscribe = useMutation(api.push.unsubscribe);
  const sendTest = useMutation(api.push.sendTest);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (unsupported) return;
    let live = true;
    currentSubscription().then(
      (s) => live && setEndpoint(s?.endpoint ?? null),
      () => live && setEndpoint(null),
    );
    return () => {
      live = false;
    };
  }, [unsupported]);

  async function run(action: () => Promise<unknown>, done: string) {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await action();
      setMessage(done);
    } catch (err) {
      setError(problemText(err));
    } finally {
      setBusy(false);
    }
  }

  if (unsupported) return <p className="rounded-lg bg-white p-4">{unsupported}</p>;
  if (config === undefined || endpoint === undefined || (endpoint && isOn === undefined)) return null;
  if (config.publicKey === null) return <p className="rounded-lg bg-white p-4">Notifications are not set up for this Family yet.</p>;
  const publicKey = config.publicKey;
  const on = Boolean(endpoint && isOn);
  // Once the Member said no, only the device's settings can turn it back on.
  const blocked = !on && Notification.permission === "denied";

  return (
    <div className="space-y-4 rounded-lg bg-white p-4">
      <p className="text-lg">
        Notifications are <strong>{on ? "on" : "off"}</strong> for this device.
      </p>
      {blocked && <p className="text-sm text-stone-600">{BLOCKED}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {message && !error && <p role="status" className="text-sm text-brand-700">{message}</p>}
      <div className="flex flex-wrap gap-3">
        {on ? (
          <>
            <button type="button" disabled={busy} className={`${primary} flex-1`} onClick={() => void run(() => sendTest({}), "Sent. It arrives in a moment.")}>
              Send a test
            </button>
            <button
              type="button"
              disabled={busy}
              className={`${secondary} flex-1`}
              onClick={() =>
                void run(async () => {
                  // First, so a turn-off cut short never comes back on when the app opens.
                  forgetDeviceOwner();
                  await unsubscribe({ endpoint: endpoint! });
                  // The browser drops its subscription only once the server has.
                  await unsubscribeDevice();
                  setEndpoint(null);
                }, "Turned off for this device.")
              }
            >
              Turn off
            </button>
          </>
        ) : blocked ? null : (
          <button
            type="button"
            disabled={busy}
            className={`${primary} flex-1`}
            onClick={() =>
              void run(async () => {
                const device = await subscribeDevice(publicKey);
                await subscribe(device);
                rememberDeviceOwner(memberId);
                setEndpoint(device.endpoint);
              }, "Turned on for this device.")
            }
          >
            Turn on for this device
          </button>
        )}
      </div>
    </div>
  );
}
