// @vitest-environment node
//
// What a page on the open web can do to whoever reads it, and that readPage.ts lets
// none of it happen: each test has a made-up server on this machine that does the harm.
// In this made-up internet a host has the addresses that `hosts` gives it, and all of
// them are public but those in `inside`. Nothing here leaves this machine.
import { randomBytes } from "node:crypto";
import dns from "node:dns/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import https, { createServer, type RequestOptions, type Server } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERNET, isPublicAddress, MAX_PAGE_BYTES, MAX_REDIRECTS, PAGE_WITHIN_MS, PageRefusal, readPage, type Internet } from "./readPage";

type Answer = (response: ServerResponse, request: IncomingMessage) => void;
let pages: Record<string, Answer>;
let hosts: Record<string, string[]>;
let inside: string[];
let looked: string[];
let got: { host?: string; url: string; headers: IncomingMessage["headers"]; servername: unknown }[];
let connections: number;
let open: Set<Socket>;
let server: Server;
let internet: Internet;

// A key that both sides know, so that TLS needs no certificate. That a wrong
// certificate is refused is Node's part, and the last test sees that nobody turns it off.
const shared = { ciphers: "PSK", maxVersion: "TLSv1.2" } as const;
const psk = randomBytes(16);
const realTimeout = globalThis.setTimeout;
const realInterval = globalThis.setInterval;

const HERE = "127.0.0.1";
const html = (body: string): Answer => (response) => response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
const to = (location: string, status = 302): Answer => (response) => response.writeHead(status, { Location: location }).end();
const packed = (packing: string, bytes: Buffer): Answer => (response) => response.writeHead(200, { "Content-Type": "text/html", "Content-Encoding": packing }).end(bytes);

beforeEach(async () => {
  [pages, looked, got, connections, open, inside] = [{}, [], [], 0, new Set(), ["10.0.0.1"]];
  hosts = { "kitchen.example": [HERE], "www.kitchen.example": [HERE], "inside.example": ["10.0.0.1"] };
  server = createServer({ ...shared, pskCallback: () => psk }, (request, response) => {
    got.push({ host: request.headers.host, url: request.url!, headers: request.headers, servername: (request.socket as unknown as { servername: unknown }).servername });
    response.on("error", () => {});
    (pages[request.url!] ?? ((response) => response.writeHead(404).end()))(response, request);
  });
  server.on("connection", (socket) => {
    connections++;
    open.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => open.delete(socket));
  });
  server.on("tlsClientError", () => {});
  await new Promise<void>((resolve) => server.listen(0, HERE, resolve));
  internet = {
    addressesOf: async (host) => {
      looked.push(host);
      if (!hosts[host]) throw new Error(`no such host: ${host}`);
      return hosts[host];
    },
    isPublic: (address) => !inside.includes(address),
    port: (server.address() as AddressInfo).port,
    tls: { ...shared, pskCallback: () => ({ psk, identity: "made-up" }), checkServerIdentity: () => undefined } as RequestOptions,
  };
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  open.forEach((socket) => socket.destroy());
  await new Promise((resolve) => server.close(resolve));
});

const read = (link: string) => readPage(link, internet);
async function whyNot(link: string): Promise<string> {
  try {
    await read(link);
    return "it was read";
  } catch (err) {
    if (!(err instanceof PageRefusal)) throw err;
    // Whoever logs it tells nothing of the link.
    expect(`${err.message} ${err.stack?.split("\n")[0]} ${JSON.stringify(err)} ${err.cause}`).not.toMatch(/example|secret/);
    return err.why;
  }
}
const allClosed = async () => {
  for (let i = 0; i < 100 && open.size > 0; i++) await new Promise((resolve) => realTimeout(resolve, 10));
  return open.size === 0;
};

describe("an address", () => {
  it.each([
    // This machine, the network around it, and where a cloud keeps its keys.
    "0.0.0.0", "0.1.2.3", "127.0.0.1", "127.255.255.254", "10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "169.254.100.1", "100.64.0.1", "100.127.255.255",
    // Made for something else.
    "192.0.0.1", "192.0.2.1", "198.18.0.1", "198.19.255.255", "198.51.100.7", "203.0.113.9", "192.88.99.1", "192.31.196.1", "192.52.193.1", "192.175.48.1", "224.0.0.1", "239.1.1.1", "240.0.0.1", "255.255.255.255",
    // IPv6: this machine, its network, groups, documentation.
    "::", "::1", "0:0:0:0:0:0:0:1", "fe80::1", "fe80::1%eth0", "2606:4700::1%eth0", "fec0::1", "fc00::1", "fd12:3456::1", "ff02::1", "100::1", "2001:db8::1", "3fff::1", "2620:4f:8000::1", "5f00::1", "4000::1",
    // An address of IPv4 inside one of IPv6: mapped, compatible, NAT64, 6to4, Teredo.
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:8.8.8.8", "::127.0.0.1", "::ffff:0:127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::127.0.0.1", "64:ff9b:1::1", "2002:7f00:1::", "2002:a00:1::1", "2001:0:4136:e378:8000:63bf:80ff:fffe", "2001:10::1", "2001:20::1",
    // No address at all.
    "", "localhost", "127.1", "0x7f.0.0.1", "2130706433", "0177.0.0.1", "[::1]", "1.2.3.4.5",
  ])("%s is not public", (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(["1.1.1.1", "8.8.8.8", "9.255.255.255", "11.0.0.1", "100.63.255.255", "100.128.0.1", "126.255.255.255", "128.0.0.1", "169.253.1.1", "172.15.255.255", "172.32.0.1", "192.167.1.1", "192.169.1.1", "198.17.1.1", "198.20.1.1", "223.255.255.255", "2606:4700::1111", "2a00:1450:4001:81b::200e", "2001:4860:4860::8888", "2003::1"])("%s is public", (address) =>
    expect(isPublicAddress(address)).toBe(true),
  );
});

describe("a page", () => {
  it("is read from the address that was looked at, by its name", async () => {
    pages["/pie?for=4&a=b"] = html("<p>Pie: ½ cup</p>");
    const { html: text, page } = await read("https://Kitchen.example/pie?for=4&a=b#steps");
    expect(text).toBe("<p>Pie: ½ cup</p>");
    expect(page.href).toBe("https://kitchen.example/pie?for=4&a=b#steps");
    expect(looked).toEqual(["kitchen.example"]);
    expect(got).toMatchObject([{ host: "kitchen.example", servername: "kitchen.example" }]);
    expect(await allClosed()).toBe(true);
  });

  // Not every machine that asks has a way out by IPv6.
  it("is read by IPv4 when its name has both", async () => {
    hosts["both.example"] = ["::1", HERE];
    pages["/a"] = html("a");
    expect((await read("https://both.example/a")).html).toBe("a");
  });

  it("hears nothing of who asks", async () => {
    pages["/a"] = (response) => response.writeHead(302, { Location: "/b", "Set-Cookie": "who=you" }).end();
    pages["/b"] = html("b");
    await read("https://kitchen.example/a");
    expect(got.map(({ headers }) => headers)).toEqual([1, 2].map(() => ({ host: "kitchen.example", connection: "close", "user-agent": "Mozilla/5.0 (compatible; RecipeReader/1.0)", accept: "text/html,application/xhtml+xml", "accept-encoding": "gzip, br" })));
  });

  it("may come packed, and in other letters than ours", async () => {
    pages["/gzip"] = packed("gzip", gzipSync("<p>gzip ½</p>"));
    pages["/br"] = packed("BR", brotliCompressSync("<p>br ½</p>"));
    pages["/latin"] = (response) => response.writeHead(200, { "Content-Type": "text/html; charset=ISO-8859-1" }).end(Buffer.from("crème ½", "latin1"));
    pages["/meta"] = (response) => response.writeHead(200, { "Content-Type": "text/html" }).end(Buffer.from('<meta charset="windows-1252">crème', "latin1"));
    pages["/none"] = (response) => response.writeHead(200, { "Content-Type": "application/xhtml+xml; charset=nonsense" }).end("crème");
    const texts = [];
    for (const path of Object.keys(pages)) texts.push((await read(`https://kitchen.example${path}`)).html);
    expect(texts).toEqual(["<p>gzip ½</p>", "<p>br ½</p>", "crème ½", '<meta charset="windows-1252">crème', "crème"]);
  });

  it("is found by way of a few redirects, each looked at from the start", async () => {
    pages["/old"] = to("https://www.kitchen.example/new", 301);
    pages["/new"] = to("../pie", 308);
    pages["/pie"] = html("pie");
    const { page } = await read("https://kitchen.example/old");
    expect(page.href).toBe("https://www.kitchen.example/pie");
    expect(looked).toEqual(["kitchen.example", "www.kitchen.example", "www.kitchen.example"]);
  });
});

describe("the way inside", () => {
  it.each([
    "http://kitchen.example/", "ftp://kitchen.example/", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,pie", "//kitchen.example/", "kitchen.example", "",
    "https://kitchen.example:8443/", "https://kitchen.example:80/", "https://kitchen.example:22/",
    "https://secret@kitchen.example/", "https://a:secret@kitchen.example/", "https://:secret@kitchen.example/",
    "https://localhost/", "https://kitchen/", "https://kitchen.example./", "https://localhost./", "https://.example/", "https://a..example/",
    // Addresses, in each way that a browser takes one.
    "https://127.0.0.1/", "https://2130706433/", "https://0x7f000001/", "https://0x7f.1/", "https://0177.0.0.1/", "https://127.1/", "https://127.0.0.1./", "https://1.1.1.1/", "https://１２７.0.0.1/", "https://127。0。0。1/", "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://[::ffff:7f00:1]/", "https://[64:ff9b::7f00:1]/", "https://[2606:4700::1111]/",
  ])("“%s” is no link to a page", async (link) => {
    expect(await whyNot(link)).toBe("link");
    expect([looked, connections]).toEqual([[], 0]);
  });

  it("is not a name that leads there, or that has one address there beside a public one", async () => {
    hosts["both.example"] = [HERE, "10.0.0.1"];
    hosts["empty.example"] = [];
    for (const host of ["inside.example", "both.example", "empty.example", "none.example"]) expect(await whyNot(`https://${host}/secret`)).toBe("address");
    expect(connections).toBe(0);
  });

  it("is not a name that changes its address between two looks", async () => {
    pages["/a"] = to("/b");
    pages["/b"] = html("b");
    // One request has one look, and the next request another one.
    internet.addressesOf = async (host) => (looked.push(host), looked.length === 1 ? [HERE] : ["10.0.0.1"]);
    expect(await whyNot("https://kitchen.example/a")).toBe("address");
    expect(looked).toHaveLength(2);
    expect(got.map(({ url }) => url)).toEqual(["/a"]);
  });

  it("is not another machine at the end of the line than the one that was asked for", async () => {
    pages["/a"] = html("a");
    hosts["kitchen.example"] = ["127.0.0.9"];
    const request = https.request;
    vi.spyOn(https, "request").mockImplementation(((options: RequestOptions, answered: () => void) => request({ ...options, host: HERE }, answered)) as unknown as typeof https.request);
    expect(await whyNot("https://kitchen.example/a")).toBe("connection");
    // It took the connection, and heard nothing.
    expect(connections).toBe(1);
    expect(got).toEqual([]);
    expect(await allClosed()).toBe(true);
  });

  it("is asked nothing before it has shown who it is", async () => {
    pages["/a"] = html("a");
    const request = https.request;
    const ended: boolean[] = [];
    vi.spyOn(https, "request").mockImplementation(((options: RequestOptions, answered: () => void) => {
      const asked = request(options, answered);
      // After all that listens to the connection, which is there before its certificate.
      return asked.on("socket", (socket) => socket.once("connect", () => process.nextTick(() => ended.push(asked.writableEnded))));
    }) as unknown as typeof https.request);
    expect((await read("https://kitchen.example/a")).html).toBe("a");
    expect(ended).toEqual([false]);
  });

  it.each(["http://kitchen.example/b", "https://10.0.0.1/", "https://inside.example/", "https://localhost/", "https://[::1]/", "https://a:secret@kitchen.example/b", "https://kitchen.example:8443/b", "file:///etc/passwd", "//inside.example/b", "https://"])("is not a redirect to “%s”", async (location) => {
    pages["/a"] = to(location);
    pages["/b"] = html("b");
    expect(["link", "address"]).toContain(await whyNot("https://kitchen.example/a"));
    expect(got).toHaveLength(1);
    expect(await allClosed()).toBe(true);
  });

  it("is not a redirect that says nowhere, which asks the same page no second time", async () => {
    pages["/none"] = (response) => response.writeHead(302).end();
    pages["/empty"] = to("");
    for (const path of ["/none", "/empty"]) {
      got = [];
      expect(await whyNot(`https://kitchen.example${path}`)).toBe("link");
      expect(got).toHaveLength(1);
    }
    expect(await allClosed()).toBe(true);
  });

  it("is an international name only as it is looked up", async () => {
    hosts["xn--kche-0ra.example"] = [HERE];
    pages["/"] = html("Küche");
    expect((await read("https://Küche.example/")).html).toBe("Küche");
    expect(got[0].host).toBe("xn--kche-0ra.example");
  });
});

describe("a page that harms", () => {
  it("does not lead on without an end", async () => {
    pages["/a"] = to("/a");
    expect(await whyNot("https://kitchen.example/a")).toBe("redirects");
    expect(got).toHaveLength(MAX_REDIRECTS + 1);
  });

  // Goes on until nobody takes it any more, and says how much that was.
  const endless = (part: Buffer, headers: Record<string, string>, status = 200) => {
    const sent = { bytes: 0 };
    const answer: Answer = (response) => {
      response.writeHead(status, { "Content-Type": "text/html", ...headers });
      const go = () => {
        while (!response.destroyed && sent.bytes < 64 * 1024 * 1024) {
          sent.bytes += part.length;
          if (!response.write(part)) return void response.once("drain", go);
        }
      };
      go();
    };
    return { sent, answer };
  };

  it("is cut off when it never ends", async () => {
    const { sent, answer } = endless(Buffer.alloc(64 * 1024, "a"), {});
    pages["/a"] = answer;
    expect(await whyNot("https://kitchen.example/a")).toBe("size");
    expect(await allClosed()).toBe(true);
    expect(sent.bytes).toBeLessThan(32 * 1024 * 1024);
  });

  it("is not read where it says no more than where to look, or that it is not there", async () => {
    const [moved, gone] = [endless(Buffer.alloc(64 * 1024, "a"), { Location: "/b" }, 302), endless(Buffer.alloc(64 * 1024, "a"), {}, 404)];
    pages = { "/a": moved.answer, "/b": gone.answer };
    expect(await whyNot("https://kitchen.example/a")).toBe("status");
    expect(await allClosed()).toBe(true);
    expect(moved.sent.bytes + gone.sent.bytes).toBeLessThan(32 * 1024 * 1024);
  });

  it.each([
    ["gzip", gzipSync(Buffer.alloc(200 * 1024 * 1024))],
    ["br", brotliCompressSync(Buffer.alloc(200 * 1024 * 1024), { params: { 1: 1 } })],
  ])("is cut off when it unpacks to very much: %s", async (packing, bomb) => {
    expect(bomb.length).toBeLessThan(MAX_PAGE_BYTES);
    pages["/a"] = packed(packing, bomb);
    const before = process.memoryUsage().arrayBuffers;
    expect(await whyNot("https://kitchen.example/a")).toBe("size");
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(50 * 1024 * 1024);
  });

  it("is cut off when it unpacks to nothing, without an end", async () => {
    const { sent, answer } = endless(Buffer.concat(Array.from({ length: 2000 }, () => gzipSync(""))), { "Content-Encoding": "gzip" });
    pages["/a"] = answer;
    expect(await whyNot("https://kitchen.example/a")).toBe("size");
    expect(await allClosed()).toBe(true);
    expect(sent.bytes).toBeLessThan(32 * 1024 * 1024);
  });

  it("may be as long as it may be", async () => {
    pages["/a"] = html("a".repeat(MAX_PAGE_BYTES));
    pages["/b"] = html("a".repeat(MAX_PAGE_BYTES + 1));
    expect((await read("https://kitchen.example/a")).html).toHaveLength(MAX_PAGE_BYTES);
    expect(await whyNot("https://kitchen.example/b")).toBe("size");
  });

  // The time runs in these by hand, and the server's own does not.
  const afterTheTime = async (link: string, seen: () => boolean = () => got.length > 0): Promise<string> => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const why = whyNot(link);
    while (!seen()) await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(PAGE_WITHIN_MS);
    return await why;
  };

  it("has ten seconds in all: for an answer that never comes, or that comes byte by byte", async () => {
    pages["/never"] = () => {};
    pages["/drips"] = (response) => {
      response.writeHead(200, { "Content-Type": "text/html" });
      const drops = realInterval(() => response.write("a"), 5);
      response.on("close", () => clearInterval(drops));
    };
    for (const path of ["/never", "/drips"]) {
      got = [];
      expect(await afterTheTime(`https://kitchen.example${path}`)).toBe("time");
      vi.useRealTimers();
      expect(await allClosed()).toBe(true);
    }
  });

  it("is not asked any more when the time was over before its name was found", async () => {
    let found = (_: string[]) => {};
    internet.addressesOf = async (host) => (looked.push(host), await new Promise<string[]>((resolve) => (found = resolve)));
    expect(await afterTheTime("https://kitchen.example/a", () => looked.length > 0)).toBe("time");
    vi.useRealTimers();
    found([HERE]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(got).toEqual([]);
    expect(await allClosed()).toBe(true);
  });

  it("is no page when it says that it is something else, or is not there", async () => {
    for (const type of ["application/json", "image/png", "text/plain", "text/htmlx", "application/pdf; a=text/html", ""]) {
      pages["/a"] = (response) => response.writeHead(200, type ? { "Content-Type": type } : {}).end("<p>a</p>");
      expect(await whyNot("https://kitchen.example/a")).toBe("type");
    }
    for (const status of [201, 204, 206, 300, 304, 401, 403, 404, 429, 500, 503]) {
      pages["/a"] = (response) => response.writeHead(status, { "Content-Type": "text/html" }).end();
      expect(await whyNot("https://kitchen.example/a")).toBe("status");
    }
    expect(await allClosed()).toBe(true);
  });

  it("is refused when it breaks off, or is packed in another way than it says", async () => {
    pages["/breaks"] = (response) => {
      response.writeHead(200, { "Content-Type": "text/html", "Content-Length": 100 });
      response.write("a", () => response.destroy());
    };
    pages["/half"] = packed("gzip", gzipSync("a".repeat(1000)).subarray(0, 20));
    pages["/lies"] = packed("gzip", Buffer.from("<p>not packed</p>"));
    pages["/closes"] = (response) => void response.destroy();
    for (const path of Object.keys(pages)) expect(await whyNot(`https://kitchen.example${path}`)).toBe("connection");
    for (const packing of ["zip", "gzip, gzip", "constructor"]) {
      pages["/a"] = packed(packing, Buffer.from("a"));
      expect(await whyNot("https://kitchen.example/a")).toBe("packing");
    }
    expect(await allClosed()).toBe(true);
  });
});

describe("the real internet", () => {
  it("is asked at its usual port, with the certificate checked, and gives only public addresses", async () => {
    expect(INTERNET).toEqual({ addressesOf: expect.any(Function), isPublic: isPublicAddress, port: 443 });
    const asked: RequestOptions[] = [];
    vi.spyOn(https, "request").mockImplementation(((options: RequestOptions) => {
      asked.push(options);
      throw new Error("no way out of a test");
    }) as unknown as typeof https.request);
    await expect(readPage("https://kitchen.example/a", { ...INTERNET, addressesOf: async () => ["1.1.1.1"] })).rejects.toThrow();
    // Neither of the two is there to turn the check of the certificate off.
    expect(asked).toMatchObject([{ host: "1.1.1.1", servername: "kitchen.example", port: 443 }]);
    expect(Object.keys(asked[0]).sort()).toEqual(["agent", "headers", "host", "method", "path", "port", "servername", "signal"]);
    // All of them, so that one inside is seen beside a public one.
    const look = vi.spyOn(dns, "lookup");
    expect(await INTERNET.addressesOf("localhost")).toContain("127.0.0.1");
    expect(look.mock.calls).toEqual([["localhost", { all: true }]]);
  });
});
