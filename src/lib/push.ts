// This device's push subscription, through the browser's Push API and the
// service worker in public/sw.js.

export type DeviceSubscription = { endpoint: string; p256dh: string; auth: string };

// What the Member can act on, as opposed to a fault.
export class PushProblem extends Error {}

export const BLOCKED = "Notifications are blocked for ForteFamily on this device. Allow them in the device's settings, then try again.";

// Why push cannot work here, or null when it can. An iPhone has the Push API
// only in an app added to the Home Screen.
export function pushUnsupported(): string | null {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return "This browser cannot show notifications. On an iPhone, add ForteFamily to the Home Screen and open it from there.";
  }
  return null;
}

// A VAPID public key, base64url as the server gives it, as the bytes the
// Push API takes.
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function toDevice(subscription: PushSubscription): DeviceSubscription {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error("The browser gave a push subscription without its keys");
  return { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth };
}

async function registration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js");
  return await navigator.serviceWorker.ready;
}

// This device's subscription, without asking for anything.
export async function currentSubscription(): Promise<DeviceSubscription | null> {
  const existing = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
  return existing ? toDevice(existing) : null;
}

// Asks the Member's permission, then subscribes this device. Throws a
// message for the page when the Member says no.
export async function subscribeDevice(publicKey: string): Promise<DeviceSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new PushProblem(BLOCKED);
  const reg = await registration();
  const subscription =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  return toDevice(subscription);
}

export async function unsubscribeDevice(): Promise<void> {
  const existing = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
  await existing?.unsubscribe();
}
