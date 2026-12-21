import { useEffect } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { syncDevice } from "../lib/push";

// Once the app opens, tells the server this device's push subscription again
// (syncDevice), so one the browser renewed keeps getting notifications.
export function DeviceSync() {
  const config = useQuery(api.push.config, {});
  const subscribe = useMutation(api.push.subscribe);
  const publicKey = config?.publicKey;
  useEffect(() => {
    if (!publicKey) return;
    syncDevice(publicKey, subscribe).catch((err: unknown) => console.error("Could not update this device's notifications", err));
  }, [publicKey, subscribe]);
  return null;
}
