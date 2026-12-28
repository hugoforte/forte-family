// A Member's devices for push notifications, and the Reminders sent to them.
// Turning notifications on is per device: the browser makes a subscription,
// and the Member it belongs to is whoever turned it on last. When the browser
// renews it, the app tells the server again (renew), and it stays with them.
import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { requireMember } from "./lib/access";
import { MAX_OPEN_CHORES } from "./lib/chores";
import { resyncDoseReminders } from "./lib/doseReminders";
import { choreRecipients, MAX_DEVICES, MAX_REMINDERS_PER_CHORE, notify, sendTo, syncReminder } from "./lib/notify";
import { beginMeetingRemindersAgain } from "./lib/meetingReminders";
import { isPushEndpoint, vapid } from "./lib/pushConfig";
import { beginAgain } from "./lib/taskReminders";

// A P-256 public key, uncompressed, and the auth secret (RFC 8291).
const P256DH_BYTES = 65;
const AUTH_BYTES = 16;

const subscription = { endpoint: v.string(), p256dh: v.string(), auth: v.string() };

function parseEndpoint(endpoint: string): string {
  if (!isPushEndpoint(endpoint)) throw new ConvexError("That is not a push address");
  return endpoint;
}

// A base64url key of the length web-push needs, so a bad one is refused here
// rather than failing every message later.
function parseKey(key: string, bytes: number): string {
  if (key.length > 200 || !/^[A-Za-z0-9_-]+=*$/.test(key)) throw new ConvexError("That is not a push key");
  const unpadded = key.replace(/=+$/, "");
  if (Math.floor((unpadded.length * 3) / 4) !== bytes || unpadded.length % 4 === 1) throw new ConvexError("That is not a push key");
  return key;
}

// The key a browser needs to subscribe, or null while push is off.
export const config = query({
  args: {},
  returns: v.object({ publicKey: v.union(v.string(), v.null()) }),
  handler: async (ctx) => {
    await requireMember(ctx);
    return { publicKey: vapid()?.publicKey ?? null };
  },
});

// Whether this device's subscription is the signed-in Member's.
export const isOn = query({
  args: { endpoint: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { endpoint }) => {
    const member = await requireMember(ctx);
    const row = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
      .first();
    return row?.memberId === member._id;
  },
});

type Device = { endpoint: string; p256dh: string; auth: string };

function parseDevice(args: Device): Device {
  return { endpoint: parseEndpoint(args.endpoint), p256dh: parseKey(args.p256dh, P256DH_BYTES), auth: parseKey(args.auth, AUTH_BYTES) };
}

async function rowsAt(ctx: MutationCtx, endpoint: string) {
  return await ctx.db
    .query("pushSubscriptions")
    .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
    .take(MAX_DEVICES);
}

// Saves the device as the Member's: in place when it is theirs already, so
// a retry waiting for it still finds it, else as a new row that takes the
// place of their oldest once they have MAX_DEVICES.
async function saveDevice(ctx: MutationCtx, memberId: Id<"members">, device: Device): Promise<void> {
  const rows = await rowsAt(ctx, device.endpoint);
  const mine = rows.find((r) => r.memberId === memberId);
  for (const row of rows) if (row !== mine) await ctx.db.delete("pushSubscriptions", row._id);
  if (mine) {
    if (mine.p256dh !== device.p256dh || mine.auth !== device.auth) await ctx.db.patch("pushSubscriptions", mine._id, { p256dh: device.p256dh, auth: device.auth });
    return;
  }
  const theirs = await ctx.db
    .query("pushSubscriptions")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .take(MAX_DEVICES);
  for (const old of theirs.slice(0, Math.max(0, theirs.length - MAX_DEVICES + 1))) await ctx.db.delete("pushSubscriptions", old._id);
  await ctx.db.insert("pushSubscriptions", { memberId, ...device });
}

// Turns this device on for the signed-in Member, taking it from whoever had it.
export const subscribe = mutation({
  args: subscription,
  returns: v.null(),
  handler: async (ctx, args) => {
    const member = await requireMember(ctx);
    await saveDevice(ctx, member._id, parseDevice(args));
    return null;
  },
});

// The app, on opening, tells the server this device's subscription again
// (syncDevice in src/lib/push.ts). It never takes the device from another
// Member, and adds it only when the device says this Member turned it on
// (mayAdd): a renewed subscription has a new address. replaces is the
// address of a subscription the device just dropped for new VAPID keys.
// Says whether the device is now the signed-in Member's.
export const renew = mutation({
  args: { ...subscription, mayAdd: v.boolean(), replaces: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { mayAdd, replaces, ...args }) => {
    const member = await requireMember(ctx);
    const device = parseDevice(args);
    const rows = await rowsAt(ctx, device.endpoint);
    if (rows.some((r) => r.memberId !== member._id)) return false;
    if (rows.length === 0 && !mayAdd) return false;
    await saveDevice(ctx, member._id, device);
    if (replaces !== undefined && replaces !== device.endpoint) {
      for (const row of await rowsAt(ctx, replaces)) if (row.memberId === member._id) await ctx.db.delete("pushSubscriptions", row._id);
    }
    return true;
  },
});

// Turns this device off for the signed-in Member; says whether it was theirs.
export const unsubscribe = mutation({
  args: { endpoint: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { endpoint }) => {
    const member = await requireMember(ctx);
    const rows = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
      .take(MAX_DEVICES);
    let theirs = false;
    for (const row of rows) {
      if (row.memberId !== member._id) continue;
      await ctx.db.delete("pushSubscriptions", row._id);
      theirs = true;
    }
    return theirs;
  },
});

// A notification to the signed-in Member's own devices, to see it works.
export const sendTest = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const member = await requireMember(ctx);
    if (!vapid()) throw new ConvexError("Notifications are not set up for this Family");
    await sendTo(ctx, [member._id], { title: "ForteFamily", body: "Notifications are on.", url: "/notifications" });
    return null;
  },
});

export const subscriptionsFor = internalQuery({
  args: { memberIds: v.array(v.id("members")) },
  returns: v.array(v.object({ _id: v.id("pushSubscriptions"), ...subscription })),
  handler: async (ctx, { memberIds }) => {
    const rows = [];
    for (const memberId of memberIds) {
      rows.push(
        ...(await ctx.db
          .query("pushSubscriptions")
          .withIndex("by_member", (q) => q.eq("memberId", memberId))
          .take(MAX_DEVICES)),
      );
    }
    return rows.map((r) => ({ _id: r._id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth }));
  },
});

// Drops subscriptions the push service says are gone.
export const forget = internalMutation({
  args: { ids: v.array(v.id("pushSubscriptions")) },
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    for (const id of ids) if (await ctx.db.get("pushSubscriptions", id)) await ctx.db.delete("pushSubscriptions", id);
    return null;
  },
});

// Sets every open Chore's Reminder again, and every Dose's: after a restore,
// whose Backup has the Reminders but not their scheduled jobs. Those of Tasks
// and of the Family Meeting need no job, and begin again from now. Says how many
// open Chores there were.
export const resyncReminders = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const open = await ctx.db
      .query("chores")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .take(MAX_OPEN_CHORES);
    for (const chore of open) await syncReminder(ctx, chore._id);
    await resyncDoseReminders(ctx);
    await beginAgain(ctx);
    await beginMeetingRemindersAgain(ctx);
    return open.length;
  },
});

// A Chore's Reminder, at its due time. A Chore changed since was given a
// new Reminder or none (syncReminder), so this one checks it is still due,
// and that a Reminder row is still set for its time: a restore into the same
// deployment keeps jobs scheduled after the Backup, whose rows it took away.
export const remind = internalMutation({
  args: { choreId: v.id("chores"), at: v.number() },
  returns: v.null(),
  handler: async (ctx, { choreId, at }) => {
    const now = Date.now();
    const chore = await ctx.db.get("chores", choreId);
    const reminders = await ctx.db
      .query("reminders")
      .withIndex("by_chore", (q) => q.eq("choreId", choreId))
      .take(MAX_REMINDERS_PER_CHORE);
    const set = reminders.some((r) => r.at === at);
    for (const r of reminders) if (r.at <= now) await ctx.db.delete("reminders", r._id);
    if (!set || !chore || chore.status !== "open" || chore.dueAt === undefined || chore.dueAt > now) return null;
    await notify(ctx, await choreRecipients(ctx, chore), { title: "Chore due", body: `${chore.title} is due now.`, url: "/chores" });
    return null;
  },
});
