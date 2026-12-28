// What a push notification carries and the VAPID keys that sign it. Shared by
// the Convex runtime (lib/notify.ts, push.ts) and the Node action that sends
// (pushNode.ts), so it imports nothing either side lacks.
import { v, type Infer } from "convex/values";
import { env } from "../_generated/server";

// url is a path in the app; the service worker opens nothing else. Of two with
// one tag a device shows the second in the place of the first.
export const pushMessageValidator = v.object({ title: v.string(), body: v.string(), url: v.string(), tag: v.optional(v.string()) });
export type PushMessage = Infer<typeof pushMessageValidator>;

// What a push about Tasks is about, to one Member (lib/taskReminders.ts): the
// Tasks due on a day, those due after one instant and up to another, or those
// given to them. Ids and times only: Convex keeps the arguments of a job, so the
// words are made when it is sent.
export const taskNoticeValidator = v.union(
  v.object({ kind: v.literal("morning"), day: v.number() }),
  v.object({ kind: v.literal("due"), after: v.number(), until: v.number() }),
  v.object({ kind: v.literal("given"), at: v.number(), taskIds: v.array(v.id("tasks")) }),
);
export type TaskNotice = Infer<typeof taskNoticeValidator>;

// The Family Meeting of a day, by its number (lib/meetingReminders.ts).
export const meetingNoticeValidator = v.object({ day: v.number() });
export type MeetingNotice = Infer<typeof meetingNoticeValidator>;

export type Vapid = { publicKey: string; privateKey: string; subject: string };

const MAX_ENDPOINT = 2000;
// The browsers' push services: Chrome and Android (FCM), Firefox (Mozilla
// autopush), Edge (Windows Push Notification Services) and Safari (Apple).
const PUSH_HOSTS = ["fcm.googleapis.com", "android.googleapis.com"];
const PUSH_HOST_SUFFIXES = [".push.services.mozilla.com", ".notify.windows.com", ".push.apple.com"];
// https:// and a plain host name, then a path or nothing. web-push reads the
// host with Node's older url.parse, which stops at characters the standard
// parser keeps in a host (; ' { and more), so only a host both read alike
// is taken: "evil.example;.push.apple.com" would otherwise send to evil.example.
const PLAIN_ENDPOINT = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\/\S*)?$/;

// Whether the server may send to this address: every message goes to the
// address a device gave, so anything but a browser's push service is refused
// rather than becoming a target for requests from Convex.
export function isPushEndpoint(endpoint: string): boolean {
  if (endpoint.length > MAX_ENDPOINT) return false;
  const host = PLAIN_ENDPOINT.exec(endpoint)?.[1];
  if (!host) return false;
  return PUSH_HOSTS.includes(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

// Unless all three are set, push is off.
export function vapid(): Vapid | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

// Whether the look at each quarter of an hour tells anybody anything. Not where made-up
// data is allowed: a restore drill puts the Family's data there for a while, and none of it
// may send a push.
export const sendsByItself = (): boolean => env.ALLOW_DEMO_SEED !== "true" && vapid() !== null;
