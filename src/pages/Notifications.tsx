import { useId, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { BLOCKED, forgetDeviceOwner, PushProblem, rememberDeviceOwner, subscribeDevice, unsubscribeDevice } from "../lib/push";
import { useThisDevice } from "../lib/thisDevice";
import { MeetingReminder } from "./MeetingReminder";
import { TaskReminders } from "./TaskReminders";

// Push notifications are turned on per device: a Reminder, a Chore done, Points
// earned and a Reward bought. A device can be shared, so the page does not say
// that a Reminder can be about a Dose.
export function Notifications({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <div className="page-head gap-6">
        <h1>Notifications</h1>
        <p className="lede">On this device: your Reminders, such as a Chore that is due, and word when a Chore is done, Points are earned or a Reward is bought.</p>
      </div>
      <ShowErrorMessage>
        <NotificationsContent memberId={viewer._id} />
      </ShowErrorMessage>
      <TaskReminders />
      <MeetingReminder />
    </section>
  );
}

function problemText(err: unknown): string {
  return err instanceof PushProblem ? err.message : userMessage(err);
}

function NotificationsContent({ memberId }: { memberId: Id<"members"> }) {
  const { device, setEndpoint } = useThisDevice();
  const subscribe = useMutation(api.push.subscribe);
  const unsubscribe = useMutation(api.push.unsubscribe);
  const sendTest = useMutation(api.push.sendTest);
  const endsId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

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

  if (!device) return null;
  const { publicKey, endpoint, isOn: on, problem } = device;
  if (problem && problem !== BLOCKED) return <p className="card">{problem}</p>;
  if (publicKey === null) return <p className="card">Notifications are not set up for this Family yet.</p>;
  const blocked = problem === BLOCKED;
  const isTurnedOnElsewhere = endpoint !== null && !on && !blocked;

  return (
    <div className="card gap-4">
      <p className="state-line">
        Notifications are <strong>{on ? "on" : "off"}</strong> for this device.
      </p>
      {blocked && <p className="meta">{BLOCKED}</p>}
      {/* A device is one Member's at a time. Notifications were turned on here, and they are not
          the viewer's: nobody's by now perhaps, so it says “if”. */}
      {isTurnedOnElsewhere && (
        <p id={endsId} className="meta">
          If somebody else in the Family gets their notifications on this device, those end when you turn yours on.
        </p>
      )}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      {message && !error && <p role="status" className="form-msg status-msg">{message}</p>}
      <div className="btn-row">
        {on ? (
          <>
            <button type="button" disabled={busy} className="btn btn-primary" onClick={() => void run(() => sendTest({}), "Sent. It arrives in a moment.")}>
              Send a test
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn btn-secondary"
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
            aria-describedby={isTurnedOnElsewhere ? endsId : undefined}
            className="btn btn-primary"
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
