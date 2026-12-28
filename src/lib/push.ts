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

function sameBytes(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false;
  const view = new Uint8Array(a);
  return view.every((byte, i) => byte === b[i]);
}

function toDevice(subscription: PushSubscription): DeviceSubscription {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error("The browser gave a push subscription without its keys");
  return { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth };
}

async function existingSubscription(): Promise<PushSubscription | null> {
  return (await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription()) ?? null;
}

// This device's subscription, without asking for anything.
export async function currentSubscription(): Promise<DeviceSubscription | null> {
  const existing = await existingSubscription();
  return existing ? toDevice(existing) : null;
}

// Asks the Member's permission, then subscribes this device. A subscription
// made for other VAPID keys (rotated since) is replaced, since the push
// service refuses every message to it.
export async function subscribeDevice(publicKey: string): Promise<DeviceSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new PushProblem(BLOCKED);
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  const key = keyBytes(publicKey);
  let subscription = await reg.pushManager.getSubscription();
  if (subscription && !sameBytes(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return toDevice(subscription);
}

// Which Member turned notifications on on this device, kept on the device:
// set when they turn it on, cleared before it is turned off or they sign out,
// so a half-done turn-off or sign-out never comes back on by itself.
const OWNER_KEY = "forteFamily.pushOwner";

export function rememberDeviceOwner(memberId: string): void {
  try {
    localStorage.setItem(OWNER_KEY, memberId);
  } catch (err) {
    console.error("Could not remember who turned notifications on here", err);
  }
}

export function forgetDeviceOwner(): void {
  try {
    localStorage.removeItem(OWNER_KEY);
  } catch (err) {
    console.error("Could not forget who turned notifications on here", err);
  }
}

function deviceOwner(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

export type Renew = (args: DeviceSubscription & { mayAdd: boolean; replaces?: string }) => Promise<boolean>;

// When the app opens: tells the server this device's subscription again, as
// the browser may have renewed it (the worker's pushsubscriptionchange), and
// moves one made for VAPID keys rotated since to the current ones. Only for
// the Member this device says turned it on; one turned on before the device
// kept that is adopted if the server already has it as theirs. Never asks
// for permission.
export async function syncDevice(memberId: string, publicKey: string, renew: Renew): Promise<void> {
  if (pushUnsupported() || Notification.permission !== "granted") return;
  let subscription = await existingSubscription();
  if (!subscription) return;
  const owner = deviceOwner();
  if (owner !== null && owner !== memberId) return;
  const ours = owner === memberId;
  let replaces: string | undefined;
  const key = keyBytes(publicKey);
  if (!sameBytes(subscription.options.applicationServerKey, key)) {
    // Dropping a subscription the server may not know as ours would turn the
    // device off for good, so only for one this device says is ours.
    if (!ours) return;
    replaces = subscription.endpoint;
    await subscription.unsubscribe();
    const reg = await navigator.serviceWorker.ready;
    subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  }
  const isOurs = await renew({ ...toDevice(subscription), mayAdd: ours, ...(replaces ? { replaces } : {}) });
  if (isOurs) rememberDeviceOwner(memberId);
  else if (ours) forgetDeviceOwner();
}

export async function unsubscribeDevice(): Promise<void> {
  await (await existingSubscription())?.unsubscribe();
}

// How long signing out waits for the server. Offline, a Convex mutation
// neither resolves nor rejects until the connection is back.
export const SIGN_OUT_WAIT_MS = 3000;

// Before a Member signs out: this device stops getting their notifications,
// so the next Member to sign in on it sees none of them. `forget` tells the
// server and says whether the device was the Member's. Rejects if the server
// does not answer in time, so signing out never waits on it for long. The
// server then goes on sending, so the browser stops taking what it sends, if
// the device says that this Member turned it on.
export async function forgetDeviceOnSignOut(memberId: string, forget: (args: { endpoint: string }) => Promise<boolean>): Promise<void> {
  if (pushUnsupported()) return;
  const isTheirs = deviceOwner() === memberId;
  forgetDeviceOwner();
  const existing = await existingSubscription();
  if (!existing) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The server did not answer within ${SIGN_OUT_WAIT_MS} ms`)), SIGN_OUT_WAIT_MS);
  });
  // Another tab may have turned notifications on meanwhile. For another Member they
  // stay on. For the one who leaves they do not.
  const mustStop = (wasTheirs: boolean) => {
    const owner = deviceOwner();
    if (owner === memberId) forgetDeviceOwner();
    return owner === memberId || (wasTheirs && owner === null);
  };
  try {
    const isForgotten = await Promise.race([forget({ endpoint: existing.endpoint }), timeout]);
    if (mustStop(isForgotten)) await existing.unsubscribe();
  } catch (err) {
    // Not waited for: without a connection a browser may take its time.
    if (mustStop(isTheirs)) existing.unsubscribe().catch((why: unknown) => console.error("The browser may still take notifications of the Member who left", why));
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
