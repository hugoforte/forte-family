// Which links the app takes: one that is kept with a Recipe, and one whose page the
// backend reads (readPage.ts). Free of Node and of the database, so the form says the
// same as the backend. A refusal never repeats the link.
import { ConvexError } from "convex/values";

export const MAX_LINK = 2_000;
const NOT_A_LINK = "A link begins with https:// and the name of a site";

// A name of the internet as URL writes it: small letters, an international one as
// "xn--…", at least two parts, and a last part that begins with a letter. So it is no
// address in any spelling, no name of a machine nearby, and has no dot at its end.
const PART = "[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?";
const PUBLIC_NAME = new RegExp(String.raw`^(?:${PART}\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$`);

// The page that a link names, or null when it is not on the open web: https at its
// usual port, no name of a user, and a public name of a host.
export function pageOf(raw: string, from?: URL): URL | null {
  if (raw.length > MAX_LINK * 2) return null;
  let url: URL;
  try {
    url = new URL(raw, from);
  } catch {
    return null;
  }
  const { protocol, username, password, port, hostname } = url;
  return protocol === "https:" && username === "" && password === "" && port === "" && hostname.length <= 253 && PUBLIC_NAME.test(hostname) ? url : null;
}

// What sites add to a link to know who followed it from where.
const FOLLOWS = /^(?:utm_.*|_ga|_gl|_hs.*|mc_.id|igsh(?:id)?|.*clid|srsltid|__s)$/i;

// The link as it is kept: without the parts that follow people, and without a place on
// the page.
export function withoutTraces(page: URL): string {
  const kept = new URL(page);
  kept.hash = "";
  for (const name of [...kept.searchParams.keys()]) if (FOLLOWS.test(name)) kept.searchParams.delete(name);
  return kept.href;
}

export function parseLink(raw: unknown): string | undefined {
  const text = raw ?? "";
  if (typeof text !== "string") throw new ConvexError("A link must be text");
  if (text.trim() === "") return undefined;
  const page = pageOf(text.trim());
  if (!page) throw new ConvexError(NOT_A_LINK);
  const link = withoutTraces(page);
  if (link.length > MAX_LINK) throw new ConvexError(`A link is at most ${MAX_LINK} characters`);
  return link;
}

// "example.com", for whoever wants to know where a Recipe is from.
export const siteOf = (link: string): string => new URL(link).hostname.replace(/^www\./, "");
