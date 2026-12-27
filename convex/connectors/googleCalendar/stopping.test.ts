// @vitest-environment node
//
// That a request which is stopped really ends, seen from the side that sends: a
// server on this machine goes on with its answer until nobody takes it any more.
// The other tests see only that the Connector gave up, and an answer that is left
// without a stop goes on to fill the memory. The server sends a few MB at most and
// then waits, and it never ends an answer by itself: a slow machine would take that
// for a stop that came too late. Nothing here leaves this machine.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchOnThisMachine } from "../../test.offline";
import { CalendarRefusal } from "../types";
import { googleCalendar } from ".";

// The clock of the Connector is made up here, and the server's is not.
const realTimeout = globalThis.setTimeout;
const moments = (ms: number) => new Promise<void>((resolve) => void realTimeout(resolve, ms));

type Answer = { status?: number; headers?: Record<string, string>; part: (n: number) => Uint8Array; parts: number };
// `end` comes once the other side has gone, and never when it does not go.
type Sent = { parts: number; end: Promise<"stopped"> };

let server: Server;
let sent: Sent[];
let first: Answer;
// The part of an answer at which the Connector gets a fault in place of it.
let breaksAt: number | undefined;

// Writes one part after the other, whether or not they are read.
async function send(response: ServerResponse, { status = 200, headers, part, parts }: Answer, count: Sent): Promise<"stopped"> {
  let isStopped = false;
  const stopped = new Promise<"stopped">((resolve) => response.on("close", () => ((isStopped = true), resolve("stopped"))));
  response.on("error", () => {});
  response.writeHead(status, { "Content-Type": "application/json", ...headers });
  for (; count.parts < parts && !isStopped; count.parts++) {
    response.write(part(count.parts));
    await moments(5);
  }
  return await stopped;
}

beforeEach(async () => {
  sent = [];
  server = createServer((_: IncomingMessage, response) => {
    // Whatever is asked after the first request is refused for good.
    if (sent.length > 0) return void response.writeHead(418).end();
    const count: Sent = { parts: 0, end: Promise.resolve("stopped") };
    sent.push(count);
    count.end = send(response, first, count);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  breaksAt = undefined;
  // As in Convex: an answer that is only left, or canceled, is taken in all the same,
  // and nothing but the signal of the request ends that. Node would end some itself.
  vi.stubGlobal("fetch", async (address: string, init: RequestInit) => {
    const response = await fetchOnThisMachine(address.replace("https://www.googleapis.com", `http://127.0.0.1:${port}`), init);
    if (!response.body) return response;
    const [given, taken] = response.body.tee();
    taken.pipeTo(new WritableStream()).catch(() => {});
    let n = 0;
    const breaking = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, control) {
        if (n++ === breaksAt) throw new TypeError("made-up fault");
        control.enqueue(chunk);
      },
    });
    return new Response(given.pipeThrough(breaking), { status: response.status });
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const read = () => googleCalendar(async () => "made-up-token").read({ externalId: "made-up@calendar.example.com", timeZone: "America/New_York" }, { token: "made-up" }, undefined);
const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => "none",
    (err: unknown) => (err instanceof CalendarRefusal ? err.kind : "fault"),
  );
const until = async (is: () => boolean) => {
  for (let n = 0; !is() && n < 400; n++) await moments(5);
  expect(is()).toBe(true);
};

const spaces = (size: number) => new Uint8Array(size).fill(0x20);
// 256 KiB of an answer in some 300 bytes, so that much is little on its way.
const packed = gzipSync(spaces(256 * 1024));

describe("the answer to a request", () => {
  it("is sent no further once its time is over", async () => {
    first = { part: () => spaces(16 * 1024), parts: 120 };
    const failure = failureOf(read());
    await until(() => sent[0]?.parts > 5);
    await vi.advanceTimersByTimeAsync(29_000);
    const before = sent[0].parts;
    await until(() => sent[0].parts > before + 3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await sent[0].end).toBe("stopped");
    // The next try, which ends it.
    await vi.advanceTimersByTimeAsync(1000);
    expect(await failure).toBe("fault");
  });

  it("is sent no further once it is too long", async () => {
    // 32 parts are 8 MiB.
    first = { headers: { "Content-Encoding": "gzip" }, part: () => packed, parts: 60 };
    expect(await failureOf(read())).toBe("fault");
    expect(await sent[0].end).toBe("stopped");
    expect(sent[0].parts).toBeGreaterThan(32);
  });

  it("is sent no further after a fault in the middle of it", async () => {
    first = { part: () => spaces(16 * 1024), parts: 60 };
    breaksAt = 5;
    const failure = failureOf(read());
    await until(() => sent[0]?.parts > 5);
    expect(await sent[0].end).toBe("stopped");
    breaksAt = undefined;
    await vi.advanceTimersByTimeAsync(1000);
    expect(await failure).toBe("fault");
  });

  it("is sent no further when its status says enough", async () => {
    for (const status of [401, 418]) {
      sent = [];
      first = { status, part: () => spaces(1024), parts: 60 };
      expect(await failureOf(read())).toBe(status === 401 ? "signInRefused" : "fault");
      expect([status, await sent[0].end]).toEqual([status, "stopped"]);
    }
  });
});
