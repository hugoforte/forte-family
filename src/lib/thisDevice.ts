import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { BLOCKED, currentSubscription, pushUnsupported } from "./push";

export type ThisDevice = {
  // The key to subscribe with; null while the Family has no push set up.
  publicKey: string | null;
  // The address of this device's subscription, whoever turned it on.
  endpoint: string | null;
  isOn: boolean;
  // Why it cannot be turned on here, in words that say what to do.
  problem: string | null;
};

// Whether this device shows the signed-in Member's notifications. Undefined
// until that is known.
export function useThisDevice(): { device: ThisDevice | undefined; setEndpoint: (endpoint: string | null) => void } {
  const config = useQuery(api.push.config, {});
  const unsupported = pushUnsupported();
  const [endpoint, setEndpoint] = useState<string | null | undefined>(undefined);
  const isMine = useQuery(api.push.isOn, endpoint ? { endpoint } : "skip");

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

  if (unsupported) return { device: { publicKey: null, endpoint: null, isOn: false, problem: unsupported }, setEndpoint };
  if (config === undefined || endpoint === undefined || (endpoint && isMine === undefined)) return { device: undefined, setEndpoint };
  const isOn = Boolean(endpoint && isMine);
  // Once the Member said no, only the device's settings can turn it back on.
  const isBlocked = !isOn && Notification.permission === "denied";
  return { device: { publicKey: config.publicKey, endpoint, isOn, problem: isBlocked ? BLOCKED : null }, setEndpoint };
}
