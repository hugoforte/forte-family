import { Fragment } from "react";
import { useConvexConnectionState, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import type { IconName } from "./Icon";
import { valueParts, type Value } from "../lib/health";

export type Person = FunctionReturnType<typeof api.health.people>[number];

// Where the rail, More and Home lead, in words that say nothing of anyone's
// Health.
export const HEALTH = { to: "/health", icon: "health", name: "Health", about: "Weight, sleep and more" } as const satisfies { icon: IconName; [key: string]: string };

// Whether the way to Health is shown: not to a Member whose Access to it is
// Off, and not until that is known.
export function useHasHealth(): boolean {
  return (useQuery(api.health.people, {}) ?? []).length > 0;
}

// A value as large as what matters on its card.
export function ObservationValue({ o, unit }: { o: Value; unit: WeightUnit }) {
  return (
    <p className="obs-value">
      {valueParts(o, unit).map((part, i) => (
        <Fragment key={part.unit}>
          {i > 0 && " "}
          <span className="obs-part">
            {part.number}
            {part.unit !== "" && <span className="meta">{part.unit === "%" ? "%" : ` ${part.unit}`}</span>}
          </span>
        </Fragment>
      ))}
    </p>
  );
}

// Said while the device has no connection. A change made then is kept by this
// page, neither saved nor refused, and sent once there is one.
export function NoConnection({ saving = false }: { saving?: boolean }) {
  const { isWebSocketConnected, connectionRetries } = useConvexConnectionState();
  // Not while the app connects for the first time.
  if (isWebSocketConnected || connectionRetries === 0) return null;
  return (
    <p role="status" className="form-msg status-msg lost-msg">
      {saving ? "No connection. This is saved as soon as there is one: keep this page open." : "No connection. What you see here may be out of date."}
    </p>
  );
}
