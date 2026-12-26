// @vitest-environment node
//
// That a push which gets no answer really ends, and is not sent a second time, seen
// from the side of the push service: a server on this machine that takes a message
// and then says nothing. web-push is the real one here; the other tests of pushes
// have a stand-in for it. Nothing here leaves this machine.
import { createECDH, randomBytes } from "node:crypto";
import http, { createServer, type Server } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import webpush from "web-push";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { familyWithParentAndChild, newTest } from "./test.setup";

// The time limit of a request runs in Node itself, where no made-up clock reaches,
// so it runs this many times as fast here. A second is still long for an answer from
// this machine.
const FASTER = 10;

type Got = { path: string; closed: boolean };
let server: Server;
let got: Got[];
// How the service answers a device, by the path of its address; nothing for no answer.
let answers: Record<string, number>;
let limits: (number | undefined)[];

const request = http.request;
beforeEach(async () => {
  got = [];
  answers = {};
  limits = [];
  server = createServer((req, res) => {
    const one: Got = { path: req.url!, closed: false };
    got.push(one);
    req.resume();
    res.on("close", () => (one.closed = true));
    const status = answers[one.path];
    if (status) res.writeHead(status).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  vi.spyOn(https, "request").mockImplementation(((options: http.RequestOptions, answered: (res: http.IncomingMessage) => void) => {
    limits.push(options.timeout);
    return request({ ...options, hostname: "127.0.0.1", port, timeout: options.timeout && options.timeout / FASTER }, answered);
  }) as typeof https.request);
  const keys = webpush.generateVAPIDKeys();
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "https://family.example.org");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const pathOf = (n: number) => `/fcm/send/${n}`;
function device(n: number) {
  const keys = createECDH("prime256v1");
  return { endpoint: `https://fcm.googleapis.com${pathOf(n)}`, p256dh: keys.generateKeys("base64url"), auth: randomBytes(16).toString("base64url") };
}
const message = { title: "Chore due", body: "Dishes is due now.", url: "/chores" };

describe("a push of Chores to a push service that never answers", () => {
  it("ends after 10 seconds, and is not sent again: the service may have the message", async () => {
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    await asChild.mutation(api.push.subscribe, device(1));
    await expect(t.action(internal.pushNode.send, { memberIds: [childId], message })).rejects.toThrow("A push failed for 1 of 1 devices on try 1: no answer");
    expect(limits).toEqual([10_000]);
    await expect.poll(() => got).toEqual([{ path: pathOf(1), closed: true }]);
    expect(await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).toEqual([]);
  });

  it("does not keep the next try from another device, whose service was busy", async () => {
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    for (const n of [1, 2, 3]) await asChild.mutation(api.push.subscribe, device(n));
    answers = { [pathOf(2)]: 503, [pathOf(3)]: 201 };
    await t.action(internal.pushNode.send, { memberIds: [childId], message }).catch(() => {});
    expect(got.map(({ path }) => path).sort()).toEqual([1, 2, 3].map(pathOf));
    const devices = await t.query(internal.push.subscriptionsFor, { memberIds: [childId] });
    const next = await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
    expect(next.map(({ args }) => args[0])).toEqual([expect.objectContaining({ message, attempt: 2, deviceIds: [devices.find((d) => d.endpoint.endsWith(pathOf(2)))!._id] })]);
  });
});
