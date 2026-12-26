"use node";
// Sends push notifications with web-push, which signs the VAPID token and
// encrypts each message for its device (RFC 8291); both need Node's crypto.
import webpush from "web-push";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { isPushEndpoint, pushMessageValidator, vapid, type PushMessage } from "./lib/pushConfig";

// A message older than this is no longer worth showing.
const TTL_SECONDS = 12 * 60 * 60;
// A push service that is busy or down (429, 5xx, no answer) gets the message
// again later, to the devices that missed it: Convex does not retry actions.
export const MAX_ATTEMPTS = 4;
export const RETRY_AFTER_MS = 30_000;
// How long a Reminder of a Dose or before an Event waits for a push service's answer.
// The next try begins once every device has its answer, so one that never answers
// would keep it from the others.
const ANSWER_WITHIN_MS = 10_000;

const retryable = (err: unknown) => !(err instanceof webpush.WebPushError) || err.statusCode === 429 || err.statusCode >= 500;

export const send = internalAction({
  args: {
    memberIds: v.array(v.id("members")),
    // Absent for a Reminder before an Event.
    message: v.optional(pushMessageValidator),
    // On a retry: only these devices, and how many tries came before.
    deviceIds: v.optional(v.array(v.id("pushSubscriptions"))),
    attempt: v.optional(v.number()),
    // For a Reminder of Doses: the Doses of the one Member that it is about,
    // by when they were due. It goes out only while one is still to be taken.
    doses: v.optional(v.object({ from: v.number(), until: v.number() })),
    // For a Reminder before an Event: which one. What it says, and whether it is
    // still to be said, is asked before each try.
    eventReminderId: v.optional(v.id("eventReminders")),
  },
  returns: v.null(),
  handler: async (ctx, { memberIds, message, deviceIds, attempt = 1, doses, eventReminderId }) => {
    const keys = vapid();
    if (!keys) return null;
    let ttl = TTL_SECONDS;
    if (doses) {
      const until = await ctx.runQuery(internal.doseReminders.sendUntil, { memberId: memberIds[0], ...doses });
      ttl = until === null ? 0 : Math.floor((until - Date.now()) / 1000);
      if (ttl <= 0) return null;
    }
    let shown: PushMessage | undefined = message;
    if (eventReminderId) {
      const told: { message: PushMessage; until: number } | null = await ctx.runQuery(internal.eventReminders.toTell, { eventReminderId });
      if (!told) return null;
      ttl = Math.floor((told.until - Date.now()) / 1000);
      if (ttl <= 0) return null;
      shown = told.message;
    }
    if (!shown) throw new Error("A push needs a message, or what to ask for one");
    const devices = (await ctx.runQuery(internal.push.subscriptionsFor, { memberIds })).filter((d) => !deviceIds || deviceIds.includes(d._id));
    const gone: (typeof devices)[number]["_id"][] = [];
    const again: (typeof devices)[number]["_id"][] = [];
    const failures: string[] = [];
    await Promise.all(
      devices.map(async (d) => {
        // Checked again here: a row saved before the check existed may hold
        // any address, and it is never sent to.
        if (!isPushEndpoint(d.endpoint)) {
          gone.push(d._id);
          return;
        }
        try {
          await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(shown), {
            vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
            TTL: ttl,
            // A phone that sleeps gets it now, not with its next look.
            ...(doses || eventReminderId ? { urgency: "high" as const, timeout: ANSWER_WITHIN_MS } : {}),
          });
        } catch (err) {
          // 404 and 410: the device dropped the subscription for good.
          if (err instanceof webpush.WebPushError && (err.statusCode === 404 || err.statusCode === 410)) gone.push(d._id);
          else if (retryable(err) && attempt < MAX_ATTEMPTS) again.push(d._id);
          // The endpoint is a bearer address for the device, and the message
          // names Members and their Chores: keep both out of logs.
          else failures.push(err instanceof webpush.WebPushError ? `HTTP ${err.statusCode}` : err instanceof Error ? err.name : "unknown error");
        }
      }),
    );
    if (gone.length > 0) await ctx.runMutation(internal.push.forget, { ids: gone });
    if (again.length > 0) {
      await ctx.scheduler.runAfter(RETRY_AFTER_MS * 2 ** (attempt - 1), internal.pushNode.send, { memberIds, message, deviceIds: again, attempt: attempt + 1, doses, eventReminderId });
    }
    if (failures.length > 0) {
      throw new Error(`A push failed for ${failures.length} of ${devices.length} devices on try ${attempt}: ${failures.join(", ")}`);
    }
    return null;
  },
});
