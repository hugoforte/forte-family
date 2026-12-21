"use node";
// Sends push notifications with web-push, which signs the VAPID token and
// encrypts each message for its device (RFC 8291); both need Node's crypto.
import webpush from "web-push";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { pushMessageValidator, vapid } from "./lib/pushConfig";

// A message older than this is no longer worth showing.
const TTL_SECONDS = 12 * 60 * 60;

export const send = internalAction({
  args: { memberIds: v.array(v.id("members")), message: pushMessageValidator },
  returns: v.null(),
  handler: async (ctx, { memberIds, message }) => {
    const keys = vapid();
    if (!keys) return null;
    const devices = await ctx.runQuery(internal.push.subscriptionsFor, { memberIds });
    const gone: (typeof devices)[number]["_id"][] = [];
    const failures: string[] = [];
    await Promise.all(
      devices.map(async (d) => {
        try {
          await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(message), {
            vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
            TTL: TTL_SECONDS,
          });
        } catch (err) {
          // 404 and 410: the device dropped the subscription for good.
          if (err instanceof webpush.WebPushError && (err.statusCode === 404 || err.statusCode === 410)) gone.push(d._id);
          // The endpoint is a bearer address for the device: keep it out of logs.
          else failures.push(err instanceof webpush.WebPushError ? `HTTP ${err.statusCode}` : err instanceof Error ? err.name : "unknown error");
        }
      }),
    );
    if (gone.length > 0) await ctx.runMutation(internal.push.forget, { ids: gone });
    if (failures.length > 0) {
      throw new Error(`Push "${message.title}" failed for ${failures.length} of ${devices.length} devices: ${failures.join(", ")}`);
    }
    return null;
  },
});
