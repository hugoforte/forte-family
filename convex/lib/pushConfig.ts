// What a push notification carries and the VAPID keys that sign it. Shared by
// the Convex runtime (lib/notify.ts, push.ts) and the Node action that sends
// (pushNode.ts), so it imports nothing either side lacks.
import { v, type Infer } from "convex/values";
import { env } from "../_generated/server";

// url is a path in the app; the service worker opens nothing else.
export const pushMessageValidator = v.object({ title: v.string(), body: v.string(), url: v.string() });
export type PushMessage = Infer<typeof pushMessageValidator>;

export type Vapid = { publicKey: string; privateKey: string; subject: string };

// Unless all three are set, push is off.
export function vapid(): Vapid | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}
