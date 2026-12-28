// @vitest-environment node
//
// That a push which gets no answer really ends, and which one is sent a second time,
// seen from the side of the push service: a server on this machine that takes a
// message and then says nothing, or too little. web-push is the real one here; the
// other tests of pushes have a stand-in for it. Nothing here leaves this machine.
import { createECDH, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import https, { createServer, type RequestOptions, type Server } from "node:https";
import { createServer as createPlainServer, type AddressInfo, type Server as PlainServer, type Socket } from "node:net";
import webpush from "web-push";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MeetingNotice, PushMessage } from "./lib/pushConfig";
import { dayOf, minutesOfDay, weekdayOf } from "./lib/repeat";
import { familyWithParentAndChild, newTest } from "./test.setup";

// How the service answers a device, by the path of its address:
//   a status     that, and no more
//   "nothing"    it takes the message and says nothing
//   "drips"      201, and then a byte now and then without an end
//   "breaks off" 201, and the connection closes in the middle of the answer
//   "no way in"  the connection never comes up, so no message can be sent
type Answer = number | "nothing" | "drips" | "breaks off" | "no way in";
let answers: Record<string, Answer>;

type Got = { path: string; closed: boolean };
let got: Got[];
// What the sender has read of an answer so far, by the same path.
let read: Record<string, "its status" | "all of it">;
let server: Server;
// Takes a connection, and never says a word on it.
let deaf: PlainServer;
let sockets: Set<Socket>;

// A key that both sides know, so that TLS needs no certificate.
const shared = { ciphers: "PSK", maxVersion: "TLSv1.2" } as const;
const psk = randomBytes(16);

const portOf = (one: PlainServer) => (one.address() as AddressInfo).port;
const request = https.request;
const realInterval = globalThis.setInterval;
const realTimeout = globalThis.setTimeout;

beforeEach(async () => {
  got = [];
  read = {};
  answers = {};
  sockets = new Set();
  server = createServer({ ...shared, pskCallback: () => psk }, (req, res) => {
    const one: Got = { path: req.url!, closed: false };
    got.push(one);
    // Once the other side has read what there is and let go too.
    req.socket.on("close", () => (one.closed = true));
    req.resume();
    const answer = answers[one.path];
    if (typeof answer === "number") res.writeHead(answer).end();
    if (answer === "drips") {
      res.writeHead(201);
      const drops = realInterval(() => res.write(" "), 20);
      req.socket.on("close", () => clearInterval(drops));
    }
    if (answer === "breaks off") {
      res.writeHead(201, { "Content-Length": 2 });
      res.write(" ", () => req.socket.end());
    }
  });
  deaf = createPlainServer((socket) => void socket.resume());
  for (const one of [server, deaf]) {
    one.on("connection", (socket: Socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => one.listen(0, "127.0.0.1", resolve));
  }
  vi.spyOn(https, "request").mockImplementation(((options: RequestOptions, answered: (res: IncomingMessage) => void) =>
    request(
      {
        ...options,
        ...shared,
        hostname: "127.0.0.1",
        port: portOf(answers[options.path!] === "no way in" ? deaf : server),
        pskCallback: () => ({ psk, identity: "made-up" }),
        checkServerIdentity: () => undefined,
      } as RequestOptions,
      (res) => {
        read[options.path!] = "its status";
        res.on("end", () => (read[options.path!] = "all of it"));
        answered(res);
      },
    )) as typeof https.request);
  const keys = webpush.generateVAPIDKeys();
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "https://family.example.org");
  // The clock of the sender is made up here, and the sockets' is not.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const socket of sockets) socket.destroy();
  for (const one of [server, deaf]) await new Promise((resolve) => one.close(resolve));
});

const pathOf = (n: number) => `/fcm/send/${n}`;
function device(n: number) {
  const keys = createECDH("prime256v1");
  return { endpoint: `https://fcm.googleapis.com${pathOf(n)}`, p256dh: keys.generateKeys("base64url"), auth: randomBytes(16).toString("base64url") };
}
const message = { title: "Chore due", body: "Dishes is due now.", url: "/chores" };

// Looks until it is so. `expect.poll` would move the made-up clock on with each look,
// so on a busy PC the 10 seconds would be over before the test says so.
async function soon(look: () => void) {
  for (let n = 1; ; n++) {
    try {
      return look();
    } catch (err) {
      if (n === 2_000) throw err;
    }
    await new Promise<void>((resolve) => void realTimeout(resolve, 10));
  }
}
// For whole tests: on a busy PC it takes seconds alone to load web-push for the first.
const LIMIT = { timeout: 120_000 };

// There is a Family Meeting in half an hour, and the Child wants its Reminder.
async function meetingSoon(t: ReturnType<typeof newTest>, memberId: Id<"members">) {
  const at = Date.now() + 30 * 60_000;
  const [day, minutes] = [dayOf(at, "UTC"), minutesOfDay(at, "UTC")];
  await t.run(async (ctx) => {
    await ctx.db.insert("meetingSettings", { weekday: weekdayOf(day), minutes, timeZone: "UTC", leftOut: [], version: 1 });
    await ctx.db.insert("meetingReminders", { memberId, isOn: true });
  });
  return { meeting: { day } };
}

// Sends the message to a Child's devices, one for each answer.
const sending = async (...given: Answer[]) => await sendingWhat(async () => ({ message }), given);

async function sendingWhat(what: (t: ReturnType<typeof newTest>, childId: Id<"members">) => Promise<{ message: PushMessage } | { meeting: MeetingNotice }>, given: Answer[]) {
  const t = newTest();
  const { asChild, childId } = await familyWithParentAndChild(t);
  for (const [i, answer] of given.entries()) {
    await asChild.mutation(api.push.subscribe, device(i + 1));
    answers[pathOf(i + 1)] = answer;
  }
  const devices = await t.query(internal.push.subscriptionsFor, { memberIds: [childId] });
  let end: string | undefined;
  void t.action(internal.pushNode.send, { memberIds: [childId], ...(await what(t, childId)) }).then(
    () => (end = "done"),
    (err: Error) => (end = err.message),
  );
  return {
    end: () => end,
    // The devices that get it again, by their number.
    again: async () => {
      const jobs = await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
      return jobs.map(({ args: [{ attempt, deviceIds }] }) => ({
        attempt,
        devices: (deviceIds as string[]).map((id) => Number(devices.find((d) => d._id === id)!.endpoint.split("/").at(-1))),
      }));
    },
  };
}

describe("the Reminder of the Family Meeting", LIMIT, () => {
  it("is sent again only to a service that cannot have it: two of one Meeting are one too many", async () => {
    const push = await sendingWhat(meetingSoon, ["nothing", "no way in", 201]);
    await soon(() => expect(got.map(({ path }) => path).sort()).toEqual([pathOf(1), pathOf(3)]));
    await soon(() => expect(read).toEqual({ [pathOf(3)]: "all of it" }));
    // The one that answered is over, and the other two still wait.
    await soon(() => expect(got.find(({ path }) => path === pathOf(3))!.closed && sockets.size).toBe(2));
    await vi.advanceTimersByTimeAsync(10_000);
    await soon(() => expect(push.end()).toContain("A push failed for 1 of 3 devices on try 1: no answer"));
    expect(await push.again()).toEqual([{ attempt: 2, devices: [2] }]);
  });
});

describe("a push of Chores", LIMIT, () => {
  it.each(["nothing", "drips", "breaks off"] as const)("ends after 10 seconds when the push service answers so: %s, and is not sent again, for the service may have it", async (answer) => {
    const push = await sending(answer);
    await soon(() => expect(got.length).toBe(1));
    if (answer !== "nothing") await soon(() => expect(read).toEqual({ [pathOf(1)]: "its status" }));
    if (answer === "breaks off") await soon(() => expect(got[0].closed).toBe(true));
    await vi.advanceTimersByTimeAsync(9_900);
    expect(push.end()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(100);
    await soon(() => expect(push.end()).toContain("A push failed for 1 of 1 devices on try 1: no answer"));
    await soon(() => expect(got).toEqual([{ path: pathOf(1), closed: true }]));
    expect(await push.again()).toEqual([]);
  });

  it("is sent again when the connection never came up: the service cannot have it", async () => {
    const push = await sending("no way in");
    await soon(() => expect(sockets.size).toBe(1));
    await vi.advanceTimersByTimeAsync(10_000);
    await soon(() => expect(push.end()).toBe("done"));
    await soon(() => expect(sockets.size).toBe(0));
    expect(await push.again()).toEqual([{ attempt: 2, devices: [1] }]);
  });

  it("has its next try at a busy push service, also when others never answer", async () => {
    const push = await sending("nothing", 503, 201, "drips");
    await soon(() => expect(read).toEqual({ [pathOf(2)]: "all of it", [pathOf(3)]: "all of it", [pathOf(4)]: "its status" }));
    await soon(() => expect(got.length).toBe(4));
    await vi.advanceTimersByTimeAsync(10_000);
    await soon(() => expect(push.end()).toContain("A push failed for 2 of 4 devices on try 1: no answer, no answer"));
    expect(await push.again()).toEqual([{ attempt: 2, devices: [2] }]);
  });
});
