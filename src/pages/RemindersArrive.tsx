import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { Person } from "../design/healthUi";
import { ShowNothingOnError } from "../design/notices";
import { useThisDevice } from "../lib/thisDevice";
import { nameOf } from "./ObservationFields";

type Reach = FunctionReturnType<typeof api.health.medications>["reach"];

// Where a Member's Reminders of Doses go, and what to do when none can arrive.
// They go to the Member who takes the Medication and to nobody else, so a
// Parent reads here that a Child has no device for them.
export function RemindersArrive({ person, people, reach }: { person: Person; people: Person[]; reach: Reach }) {
  const who = nameOf(person, people);
  if (!reach.isSetUp) return <Problem>Notifications are not set up for this Family yet, so no Reminder arrives.</Problem>;
  if (person.isMe) {
    return (
      // It must not take away the form around it, with what is typed there.
      <ShowNothingOnError what="note on Reminders">
        <OnMyDevices hasDevice={reach.hasDevice} />
      </ShowNothingOnError>
    );
  }
  if (!reach.mayOpen) return <Problem>Access to Health is Off for {who}, so no Reminder arrives.</Problem>;
  if (!reach.hasDevice) {
    return (
      <Problem>
        {who} has no device with notifications on, so no Reminder arrives, and none comes to you instead. {who} can turn them on in the app, under More, Notifications.
      </Problem>
    );
  }
  return <p className="meta">Reminders go to the devices of {who}, not to yours.</p>;
}

function OnMyDevices({ hasDevice }: { hasDevice: boolean }) {
  const { device } = useThisDevice();
  if (!device || device.isOn) return null;
  if (hasDevice) return <p className="meta">Notifications are off on this device, so your Reminders arrive on your other devices only.</p>;
  return (
    <Problem
      action={
        !device.problem && (
          <Link to="/notifications" className="text-link">
            Turn them on
          </Link>
        )
      }
    >
      Notifications are off on this device, so no Reminder arrives. {device.problem}
    </Problem>
  );
}

const Problem = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="card warn">
    <p className="meta">{children}</p>
    {action}
  </div>
);
