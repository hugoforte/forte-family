import { useEffect } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { syncDevice } from "../lib/push";

// Once the app opens, tells the server this device's push subscription again
// (syncDevice), so one the browser renewed keeps getting notifications.
export function DeviceSync({ memberId }: { memberId: Id<"members"> }) {
  const config = useQuery(api.push.config, {});
  const renew = useMutation(api.push.renew);
  const publicKey = config?.publicKey;
  useEffect(() => {
    if (!publicKey) return;
    syncDevice(memberId, publicKey, renew).catch((err: unknown) => console.error("Could not update this device's notifications", err));
  }, [memberId, publicKey, renew]);
  return null;
}
