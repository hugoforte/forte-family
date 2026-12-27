"use node";
// Reads one page of the open web that a person gave the link of. Whoever wrote that
// page is a stranger, and so is whoever answers for its name: this is the one place
// that asks them anything (ADR-0017).
//
// - It connects only to an address that it has looked at itself. The name is looked up
//   here, every address of it has to be public, and the connection goes to one of those
//   addresses and not to the name. So nothing looks the name up a second time. The other
//   end is compared once more before anything is sent.
// - A redirect is followed here and not by Node, and checked from the start.
// - Whatever goes wrong is a PageRefusal, with a reason of our own and nothing of the
//   link or the page.
import dns from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import https, { type RequestOptions } from "node:https";
import { BlockList, isIPv4, isIPv6 } from "node:net";
import type { Duplex } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { TLSSocket } from "node:tls";
import { createBrotliDecompress, createGunzip } from "node:zlib";
import { inTime } from "./inTime";
import { pageOf } from "./pageLink";

// For all of it: each name, each redirect, and the page to its last byte.
export const PAGE_WITHIN_MS = 10_000;
// Of what is sent, and again of what it unpacks to.
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 4;

export type WhyNot = "link" | "address" | "connection" | "redirects" | "status" | "type" | "packing" | "size" | "time";
export class PageRefusal extends Error {
  constructor(readonly why: WhyNot) {
    super(`The page was not read: ${why}`);
  }
}

// --- Which addresses are public. ----------------------------------------------------

// The special blocks of https://www.iana.org/assignments/iana-ipv4-special-registry,
// and multicast.
const NOT_PUBLIC_4 = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.31.196.0/24", "192.52.193.0/24",
  "192.88.99.0/24", "192.168.0.0/16", "192.175.48.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
];
// Of IPv6 only 2000::/3 is given out to the public. The rest holds all that is local,
// and IPv4 in the clothes of IPv6 (::ffff:0:0/96, 64:ff9b::/96). Of 2000::/3 these are
// special in https://www.iana.org/assignments/iana-ipv6-special-registry: protocols
// with Teredo, documentation, and 6to4, which also holds an address of IPv4.
const PUBLIC_6 = ["2000::/3"];
const NOT_PUBLIC_6 = ["2001::/23", "2001:db8::/32", "2002::/16", "2620:4f:8000::/48", "3fff::/20"];

function blocks(type: "ipv4" | "ipv6", list: readonly string[]): (address: string) => boolean {
  const all = new BlockList();
  for (const block of list) {
    const [start, length] = block.split("/");
    all.addSubnet(start, Number(length), type);
  }
  return (address) => all.check(address, type);
}
const isSpecial4 = blocks("ipv4", NOT_PUBLIC_4);
const isGivenOut6 = blocks("ipv6", PUBLIC_6);
const isSpecial6 = blocks("ipv6", NOT_PUBLIC_6);

export function isPublicAddress(address: string): boolean {
  if (isIPv4(address)) return !isSpecial4(address);
  // With a zone ("%eth0") it is one of this machine's own network.
  return isIPv6(address) && !address.includes("%") && isGivenOut6(address) && !isSpecial6(address);
}

// "2606:4700::1" can be written in more than one way.
function isSameAddress(one: string, other: string): boolean {
  if (isIPv4(one) || isIPv4(other)) return one === other;
  return isIPv6(one) && isIPv6(other) && blocks("ipv6", [`${one}/128`])(other);
}

// --- The way out. ------------------------------------------------------------------

// The internet, which is a made-up one in the tests, on their own machine.
export type Internet = {
  addressesOf: (host: string) => Promise<string[]>;
  isPublic: (address: string) => boolean;
  port: number;
  tls?: RequestOptions;
};
export const INTERNET: Internet = {
  addressesOf: async (host) => (await dns.lookup(host, { all: true })).map(({ address }) => address),
  isPublic: isPublicAddress,
  port: 443,
};

// All that is said of whoever asks. It says what this is, and not whose.
const HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; RecipeReader/1.0)", Accept: "text/html,application/xhtml+xml", "Accept-Encoding": "gzip, br" };

async function addressOf(host: string, net: Internet): Promise<string> {
  const addresses = await net.addressesOf(host).catch(() => []);
  if (addresses.length === 0 || !addresses.every(net.isPublic)) throw new PageRefusal("address");
  return addresses.find((address) => isIPv4(address)) ?? addresses[0];
}

const ask = async (page: URL, address: string, net: Internet, stop: AbortSignal): Promise<IncomingMessage> =>
  await new Promise((resolve, reject) => {
    const fail = () => reject(new PageRefusal("connection"));
    const request = https.request(
      {
        ...net.tls,
        method: "GET",
        // With an address for a host Node has nothing to look up. The certificate is
        // checked for the name.
        host: address,
        servername: page.hostname,
        port: net.port,
        path: `${page.pathname}${page.search}`,
        headers: { Host: page.hostname, ...HEADERS },
        // One connection for one request, shared with nothing and by way of no proxy.
        agent: new https.Agent({ keepAlive: false, maxCachedSessions: 0 }),
        // Also ends a request that begins after the time is over.
        signal: stop,
      },
      resolve,
    );
    request.on("error", fail).on("close", fail);
    // Nothing is sent before this end(), so nothing without a look at the other end.
    request.on("socket", (socket: TLSSocket) =>
      socket.once("secureConnect", () => {
        const { remoteAddress } = socket;
        if (remoteAddress !== undefined && isSameAddress(remoteAddress, address) && net.isPublic(remoteAddress)) request.end();
        else request.destroy();
      }),
    );
  });

// --- The answer. --------------------------------------------------------------------

async function* withinSize(parts: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  let size = 0;
  for await (const part of parts) {
    size += part.length;
    if (size > MAX_PAGE_BYTES) throw new PageRefusal("size");
    yield part;
  }
}

const UNPACK = new Map<string, () => Duplex>([["gzip", createGunzip], ["br", createBrotliDecompress]]);

async function bytesOf(response: IncomingMessage, stop: AbortSignal): Promise<Buffer> {
  const packing = response.headers["content-encoding"]?.trim().toLowerCase() || "identity";
  const unpack = UNPACK.get(packing);
  if (packing !== "identity" && !unpack) throw new PageRefusal("packing");
  const parts: Buffer[] = [];
  const keep = async (all: AsyncIterable<Buffer>) => {
    for await (const part of all) parts.push(part);
  };
  try {
    // What is packed is counted twice: a page can also send without an end what unpacks
    // to nothing.
    await pipeline(unpack ? [response, withinSize, unpack(), withinSize, keep] : [response, withinSize, keep], { signal: stop });
  } catch (err) {
    throw err instanceof PageRefusal ? err : new PageRefusal("connection");
  }
  return Buffer.concat(parts);
}

// In the letters that the answer names, or the page itself at its beginning.
function textOf(bytes: Buffer, type: string): string {
  const named = /charset\s{0,5}=\s{0,5}["']?([\w-]{1,40})/i;
  const [, letters = "utf-8"] = named.exec(type) ?? named.exec(bytes.subarray(0, 1024).toString("latin1")) ?? [];
  try {
    return new TextDecoder(letters).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

// The page behind a link, and the page that it was in the end.
export async function readPage(link: string, net: Internet = INTERNET): Promise<{ page: URL; html: string }> {
  return await inTime(
    PAGE_WITHIN_MS,
    () => new PageRefusal("time"),
    async (stop) => {
      let page = pageOf(link);
      for (let redirects = 0; page; redirects++) {
        const response = await ask(page, await addressOf(page.hostname, net), net, stop);
        // The connection may still break when nobody reads the answer any more.
        response.on("error", () => {});
        const { statusCode = 0, headers } = response;
        if ([301, 302, 303, 307, 308].includes(statusCode)) {
          response.destroy();
          if (redirects === MAX_REDIRECTS) throw new PageRefusal("redirects");
          page = pageOf(headers.location ?? "", page);
          continue;
        }
        const type = headers["content-type"] ?? "";
        const why = statusCode !== 200 ? "status" : /^\s*(?:text\/html|application\/xhtml\+xml)\s*(?:;|$)/i.test(type) ? null : "type";
        if (why) throw new PageRefusal(why);
        return { page, html: textOf(await bytesOf(response, stop), type) };
      }
      throw new PageRefusal("link");
    },
  );
}
