// A Member's devices for push notifications, and the Reminders sent to them.
// Turning notifications on is per device: the browser makes a subscription,
// and the Member it belongs to is whoever turned it on last.
import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { requireMember } from "./lib/access";
import { choreRecipients, MAX_REMINDERS_PER_CHORE, notify, sendTo } from "./lib/notify";
import { vapid } from "./lib/pushConfig";

// A Member's phone, tablet and a computer or two; the oldest goes first.
export const MAX_DEVICES = 10;
const MAX_ENDPOINT = 2000;
const MAX_KEY = 200;

const subscription = { endpoint: v.string(), p256dh: v.string(), auth: v.string() };

function parseEndpoint(endpoint: string): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ConvexError("That is not a push address");
  }
  if (url.protocol !== "https:" || endpoint.length > MAX_ENDPOINT) throw new ConvexError("That is not a push address");
  return endpoint;
}

function parseKey(key: string): string {
  if (key.length === 0 || key.length > MAX_KEY || !/^[A-Za-z0-9_-]+=*$/.test(key)) throw new ConvexError("That is not a push key");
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

export const subscribe = mutation({
  args: subscription,
  returns: v.null(),
  handler: async (ctx, args) => {
    const member = await requireMember(ctx);
    const fields = { memberId: member._id, endpoint: parseEndpoint(args.endpoint), p256dh: parseKey(args.p256dh), auth: parseKey(args.auth) };
    const same = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", fields.endpoint))
      .take(MAX_DEVICES);
    for (const row of same) await ctx.db.delete("pushSubscriptions", row._id);
    const mine = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_member", (q) => q.eq("memberId", member._id))
      .take(MAX_DEVICES);
    for (const old of mine.slice(0, Math.max(0, mine.length - MAX_DEVICES + 1))) await ctx.db.delete("pushSubscriptions", old._id);
    await ctx.db.insert("pushSubscriptions", fields);
    return null;
  },
});

export const unsubscribe = mutation({
  args: { endpoint: v.string() },
  returns: v.null(),
  handler: async (ctx, { endpoint }) => {
    const member = await requireMember(ctx);
    const rows = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
      .take(MAX_DEVICES);
    for (const row of rows) if (row.memberId === member._id) await ctx.db.delete("pushSubscriptions", row._id);
    return null;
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

// A Chore's Reminder, at its due time. A Chore changed since was given a
// new Reminder or none (syncReminder), so this one checks it is still due.
export const remind = internalMutation({
  args: { choreId: v.id("chores") },
  returns: v.null(),
  handler: async (ctx, { choreId }) => {
    const now = Date.now();
    const chore = await ctx.db.get("chores", choreId);
    const reminders = await ctx.db
      .query("reminders")
      .withIndex("by_chore", (q) => q.eq("choreId", choreId))
      .take(MAX_REMINDERS_PER_CHORE);
    for (const r of reminders) if (r.at <= now) await ctx.db.delete("reminders", r._id);
    if (!chore || chore.status !== "open" || chore.dueAt === undefined || chore.dueAt > now) return null;
    await notify(ctx, await choreRecipients(ctx, chore), { title: "Chore due", body: `${chore.title} is due now.`, url: "/chores" });
    return null;
  },
});
