// The one place that sends anything to Google Calendar. It sends six requests:
// - a GET for one page of a calendar's Events (Events: list,
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/list), or of
//   what there is of one series;
// - a GET for the occurrences of a series (Events: instances,
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/instances);
// - a GET for one Event, to learn what became of a write (Events: get,
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/get);
// - a POST that adds one Event, or one series (Events: insert,
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/insert);
// - a PATCH that changes some fields of one (Events: patch,
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/patch);
// - a DELETE for one (Events: delete,
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/delete).
//
// Whatever goes wrong becomes a CalendarRefusal or a WriteRefusal, or an error in
// words of our own. Google's words, and those of a failed request, hold the
// calendar's address, so none goes on, not as a cause either.
import { inTime } from "../../lib/inTime";
import { CalendarRefusal, WRITE_REFUSALS, WriteRefusal, type ReadFrom, type WriteRefusalKind } from "../types";

// Gives the access token to ask with. Called again with true when Google refused
// the one it gave: it then gets a new one, or gives the same when it has no other.
export type AccessToken = (isRefused: boolean) => Promise<string>;

const CALENDARS = "https://www.googleapis.com/calendar/v3/calendars";
// For one answer, from the token to its last byte.
const ANSWER_FOR_MS = 30_000;
// Trouble at Google that ends in a moment is no reason to tell the family that a
// read failed, or to hide a calendar for a day because it was not found once. So the
// same page is asked for again after each of these. "Use exponential backoff", which
// is said of a 404 too
// (https://developers.google.com/workspace/calendar/api/guides/errors).
const ASK_AGAIN_AFTER_MS = [1000, 4000];
// Asked to wait longer than this, it leaves that to the core.
const LONGEST_PAUSE_MS = 10_000;
// To learn what became of a write whose answer was lost.
const SETTLED_WITHIN_MS = 40_000;
const EVENTS_A_PAGE = 100;
// A page of the longest Events, with all their notes and guests, has some 5 MiB.
const MAX_PAGE_BYTES = 8 * 1024 * 1024;

// Only what mapping.ts reads, so that the rest never reaches the app.
const EVENT_FIELDS =
  "id,etag,status,htmlLink,updated,summary,description,location,start,end,recurrence,recurringEventId,originalStartTime,visibility,iCalUID,attendees(email,resource,responseStatus),attendeesOmitted,organizer/self,locked,eventType,extendedProperties/private";
const FIELDS = `kind,accessRole,nextPageToken,nextSyncToken,items(${EVENT_FIELDS})`;

const eventsAt = (externalId: string) => `${CALENDARS}/${encodeURIComponent(externalId)}/events`;
const eventAt = (externalId: string, id: string) => `${eventsAt(externalId)}/${encodeURIComponent(id)}`;
// Google knows some words, such as "primary", for the calendars of whoever signed
// in. A calendar that is shared has an address.
const isAddress = (externalId: string) => externalId.includes("@");

// Every request of one read has the same parameters, the token of a page apart:
// Google calls anything else undefined, and refuses a time beside a sync token
// (https://developers.google.com/workspace/calendar/api/guides/sync).
function addressOf(externalId: string, from: ReadFrom, page: string | undefined): string {
  const query = new URLSearchParams({
    singleEvents: "true",
    maxResults: String(EVENTS_A_PAGE),
    fields: FIELDS,
    ...("token" in from ? { syncToken: from.token } : { timeMin: new Date(from.startAt).toISOString(), timeMax: new Date(from.endAt).toISOString() }),
    ...(page !== undefined && { pageToken: page }),
  });
  return `${eventsAt(externalId)}?${query}`;
}

async function tokenFrom(accessToken: AccessToken, isRefused: boolean): Promise<string> {
  let token: unknown;
  try {
    token = await accessToken(isRefused);
  } catch (err) {
    if (err instanceof CalendarRefusal) throw err;
    throw new Error("The way into Google Calendar failed");
  }
  // One with other characters in it would be named in the error of the request.
  if (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token)) throw new Error("The way into Google Calendar gave no token");
  return token;
}

// version: what an Event has to be still for Google to do this to it ("If-Match",
// https://developers.google.com/workspace/calendar/api/guides/version-resources).
// onSend is called with true just before it leaves, and with false once a 401 says that
// it did nothing.
type Request = { method: "GET" | "POST" | "PATCH" | "DELETE"; address: string; body?: string; version?: string; onSend?: (isSent: boolean) => void };

const send = async ({ method, address, body, version, onSend }: Request, token: string, stop: AbortSignal): Promise<Response> => {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    ...(body !== undefined && { "Content-Type": "application/json" }),
    ...(version !== undefined && { "If-Match": version }),
  };
  onSend?.(true);
  try {
    // A redirect would take the token to another address.
    return await fetch(address, { method, headers, body, redirect: "manual", signal: stop });
  } catch {
    throw new CalendarRefusal("unavailable");
  }
};

// inTime stops the request once this is over. Otherwise Convex would go on to take
// in the rest of an answer, and hold it, for as long as the action runs.
async function bytesOf(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    let part;
    try {
      part = await reader.read();
    } catch {
      throw new CalendarRefusal("unavailable");
    }
    if (part.done) break;
    parts.push(part.value);
    size += part.value.length;
    if (size > MAX_PAGE_BYTES) throw new Error("Google Calendar gave too long an answer");
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

async function jsonOf(response: Response): Promise<unknown> {
  const bytes = await bytesOf(response);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    // The error of JSON.parse quotes the text.
    throw new Error("Google Calendar gave an answer that is no JSON");
  }
}

// How long to leave Google alone: seconds, or an HTTP date (RFC 9110). Google's
// pages do not promise that it says so.
function waitOf(response: Response): number | undefined {
  const after = response.headers.get("Retry-After") ?? "";
  if (/^\d+$/.test(after)) return Number(after) * 1000;
  const until = / GMT$/.test(after) ? Date.parse(after) : Number.NaN;
  return Number.isNaN(until) ? undefined : Math.max(0, until - Date.now());
}

// Reasons for a 403, of
// https://developers.google.com/workspace/calendar/api/guides/errors,
// https://developers.google.com/webmaster-tools/v1/errors and
// https://docs.cloud.google.com/php/docs/reference/common-protos/latest/Api.ErrorReason.
// The app asked too often:
const TOO_OFTEN = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
  "dailyLimitExceeded",
  "concurrentLimitExceeded",
  "limitExceeded",
  "servingLimitExceeded",
  "RATE_LIMIT_EXCEEDED",
  "RESOURCE_EXHAUSTED",
  "RESOURCE_QUOTA_EXCEEDED",
]);
// The app itself may not ask, whichever the calendar:
const NOT_LET_IN = new Set([
  "accessNotConfigured",
  "accountDeleted",
  "accountDisabled",
  "accountUnverified",
  "insufficientAudience",
  "insufficientAuthorizedParty",
  "SERVICE_DISABLED",
  "BILLING_DISABLED",
  "CONSUMER_SUSPENDED",
  "CONSUMER_INVALID",
  "ACCESS_TOKEN_EXPIRED",
  "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
  "ACCESS_TOKEN_TYPE_UNSUPPORTED",
  "ACCOUNT_STATE_INVALID",
]);

const partsOf = (raw: unknown): Record<string, unknown> => (typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {});

// The reasons an error of Google's gives; null when the body is not in the form of
// Google's errors, so that something else on the way answered.
function reasonsOf(body: unknown): unknown[] | null {
  const { error } = partsOf(body);
  if (typeof error !== "object" || error === null) return null;
  const { errors, details, status } = partsOf(error);
  return [...[errors, details].flatMap((list) => (Array.isArray(list) ? list.map((e) => partsOf(e).reason) : [])), status];
}

async function refusalOf(response: Response, ofChanges: boolean): Promise<Error> {
  const { status } = response;
  if (status === 429 || status === 408 || status >= 500) return new CalendarRefusal("unavailable", waitOf(response));
  if (status === 401) return new CalendarRefusal("signInRefused");
  const other = new Error(`Google Calendar answered with HTTP ${status}`);
  if (![400, 403, 404, 410].includes(status)) return other;
  const body = await jsonOf(response).catch((err: unknown) => {
    if (err instanceof CalendarRefusal) throw err;
    return undefined;
  });
  const reasons = reasonsOf(body);
  const says = (known: ReadonlySet<unknown>) => reasons?.some((reason) => known.has(reason));
  // Without the token the request may do. If not, this same answer says so again.
  if (ofChanges && (status === 400 || status === 410)) return new CalendarRefusal("tokenEnded");
  if (status === 403 && says(TOO_OFTEN)) return new CalendarRefusal("unavailable", waitOf(response));
  if (status === 403 && says(NOT_LET_IN)) return new CalendarRefusal("signInRefused");
  // Any other reason of a 403 is about this calendar, or not known: the more
  // private way, in which the app shows none of it.
  if (reasons && (status === 403 || status === 404 || says(new Set(["deleted"])))) return new CalendarRefusal("notShared");
  return other;
}

const askOnce = async (accessToken: AccessToken, request: Request, refusal: (response: Response) => Promise<Error>): Promise<unknown> =>
  await inTime(
    ANSWER_FOR_MS,
    () => new CalendarRefusal("unavailable"),
    async (stop) => {
      const token = await tokenFrom(accessToken, false);
      let response = await send(request, token, stop);
      if (response.status === 401) {
        request.onSend?.(false);
        const other = await tokenFrom(accessToken, true);
        if (other !== token) response = await send(request, other, stop);
      }
      // "An empty response body" (Events: delete).
      if (request.method === "DELETE" && (response.status === 200 || response.status === 204)) return undefined;
      if (response.status !== 200) throw await refusal(response);
      return await jsonOf(response);
    },
  );

// Asks, and again after each pause while the error is one that may pass, or after
// as long as Google asks to be left alone.
async function askInTries(ask: () => Promise<unknown>, mayPass: (err: unknown) => boolean): Promise<unknown> {
  for (const pause of ASK_AGAIN_AFTER_MS) {
    try {
      return await ask();
    } catch (err) {
      const waitMs = err instanceof CalendarRefusal || err instanceof NotDone ? (err.waitMs ?? 0) : 0;
      if (!mayPass(err) || waitMs > LONGEST_PAUSE_MS) throw err;
      await new Promise((resolve) => setTimeout(resolve, Math.max(pause, waitMs)));
    }
  }
  return await ask();
}

// The page as Google wrote it: JSON, and nothing is known of it yet. The core ends a
// read that takes too long over all its pages.
export async function askForPage(accessToken: AccessToken, externalId: string, from: ReadFrom, page: string | undefined): Promise<unknown> {
  if (!isAddress(externalId)) throw new CalendarRefusal("notShared");
  const address = addressOf(externalId, from, page);
  return await askInTries(
    async () => await askOnce(accessToken, { method: "GET", address }, async (response) => await refusalOf(response, "token" in from)),
    (err) => err instanceof CalendarRefusal && (err.kind === "unavailable" || err.kind === "notShared"),
  );
}

// --- Writing. ---------------------------------------------------------------

// Google's no to one request: this one did nothing. "isThere": it has an Event with
// that id already. "isOther": the Event is no longer the version that was named.
// "isGone": it is deleted.
type NoKind = WriteRefusalKind | "isThere" | "isOther" | "isGone";
class NotDone extends Error {
  readonly kind: NoKind;
  readonly waitMs: number | undefined;
  constructor(kind: NoKind, waitMs?: number) {
    super(kind);
    this.kind = kind;
    this.waitMs = waitMs;
  }
}

// https://developers.google.com/workspace/calendar/api/guides/errors
const NOS = new Map<number, NoKind>([
  [409, "isThere"],
  [410, "isGone"],
  [412, "isOther"],
]);

async function refusalOfWrite(response: Response): Promise<Error> {
  const { status } = response;
  const no = NOS.get(status);
  if (no) return new NotDone(no);
  const refusal = await refusalOf(response, false);
  // Google may have done it all the same: "an unexpected error occurred while
  // processing the request" (guides/errors, 500).
  if (status < 300 || status === 408 || status >= 500) return refusal;
  if (refusal instanceof CalendarRefusal && refusal.kind === "unavailable") return new NotDone("unavailable", refusal.waitMs);
  return new NotDone([401, 403, 404].includes(status) ? "notAllowed" : "notTaken");
}

// The answer to one write, or the last no. isLost: a request left, and nothing came
// back that says it did nothing.
type Tried = { answer: unknown } | { no: unknown; isLost: boolean };

// Sends one write, and the same again when the answer is lost or Google is busy. mayGo is
// asked right before each of these.
async function askToWrite(accessToken: AccessToken, request: Request, mayGo?: () => Promise<boolean>): Promise<Tried> {
  let isLost = false;
  const ask = async () => {
    if (mayGo && !(await mayGo())) throw new NotDone("isOther");
    let isSent = false;
    try {
      return await askOnce(accessToken, { ...request, onSend: (is) => void (isSent = is) }, refusalOfWrite);
    } catch (err) {
      if (!isSent || err instanceof NotDone) throw err;
      isLost = true;
      throw new CalendarRefusal("unavailable", err instanceof CalendarRefusal ? err.waitMs : undefined);
    }
  };
  try {
    return { answer: await askInTries(ask, (err) => (err instanceof CalendarRefusal || err instanceof NotDone) && err.kind === "unavailable") };
  } catch (no) {
    return { no, isLost };
  }
}

// For a no after which nothing was done.
function refusalFor(no: unknown): WriteRefusal {
  if (no instanceof WriteRefusal) return no;
  if (no instanceof NotDone) return new WriteRefusal(WRITE_REFUSALS.find((kind) => kind === no.kind) ?? "notTaken");
  // The way in failed, so nothing was sent.
  return new WriteRefusal(no instanceof CalendarRefusal && no.kind !== "unavailable" ? "notAllowed" : "unavailable");
}

// One Event as Google has it now, "cancelled" too.
async function eventNow(accessToken: AccessToken, externalId: string, id: string): Promise<unknown> {
  const address = `${eventAt(externalId, id)}?${new URLSearchParams({ fields: EVENT_FIELDS })}`;
  // It is there, or was, so whatever goes wrong may pass.
  return await askInTries(
    async () => await askOnce(accessToken, { method: "GET", address }, async (response) => await refusalOf(response, false)),
    () => true,
  );
}

// Adds an Event, which has an id of the app's own: "it also prevents duplicate event
// creation if the operation fails at some point after it is successfully executed in
// the Calendar backend"
// (https://developers.google.com/workspace/calendar/api/guides/create-events). So a
// request whose answer is lost is sent again, and when Google then has the Event
// already, that is the one, and isLater. Gives it as Google wrote it.
export async function addEvent(accessToken: AccessToken, externalId: string, event: { id: string }): Promise<{ now: unknown; isLater?: boolean }> {
  if (!isAddress(externalId)) throw new WriteRefusal("notAllowed");
  // Nobody gets a mail. Google's default writes to guests, who are never named here.
  const address = `${eventsAt(externalId)}?${new URLSearchParams({ sendUpdates: "none", fields: EVENT_FIELDS })}`;
  const tried = await askToWrite(accessToken, { method: "POST", address, body: JSON.stringify(event) });
  if ("answer" in tried) return { now: tried.answer };
  const isThere = tried.no instanceof NotDone && tried.no.kind === "isThere";
  if (!isThere && !tried.isLost) throw refusalFor(tried.no);
  if (!isThere) throw new WriteRefusal("notKnown");
  try {
    return { now: await eventNow(accessToken, externalId, event.id), isLater: true };
  } catch {
    throw new WriteRefusal("notKnown");
  }
}

// An entity tag (RFC 9110). In place of one, "*" would write over any version.
const isVersion = (version: string) => /^(W\/)?"[\x21\x23-\x7e]*"$/.test(version);

// Changes one Event with a PATCH of `body`, or deletes it when there is none, as long
// as it is still `version`. `now` is what Google gives of it: nothing after a DELETE,
// and nothing when it cannot be asked. isIn tells from the Event as it is now whether
// this same edit arrived before; so an answer that was lost is settled by a read, and
// what that gives is isLater. mayGo says before each try whether it is still right to send
// it, where the version alone does not tell.
export async function editEvent(accessToken: AccessToken, externalId: string, id: string, version: string | undefined, body: object | undefined, isIn: (now: unknown) => boolean, mayGo?: () => Promise<boolean>): Promise<{ isDone: boolean; now?: unknown; isLater?: boolean }> {
  if (!isAddress(externalId)) throw new WriteRefusal("notAllowed");
  if (version !== undefined && !isVersion(version)) throw new WriteRefusal("notTaken");
  const method = body === undefined ? "DELETE" : "PATCH";
  const address = `${eventAt(externalId, id)}?${new URLSearchParams({ sendUpdates: "none", ...(body && { fields: EVENT_FIELDS }) })}`;
  const tried = await askToWrite(accessToken, { method, address, version, body: body && JSON.stringify(body) }, mayGo);
  if ("answer" in tried) return { isDone: true, now: tried.answer };
  const no = tried.no instanceof NotDone ? tried.no.kind : undefined;
  // "The event has already been deleted, so no further action is necessary" (guides/errors).
  if (no === "isGone" && !body) return { isDone: true };
  const isOther = no === "isOther" || no === "isGone";
  if (!isOther && !tried.isLost) throw refusalFor(tried.no);
  let now: unknown;
  try {
    now = await inTime(
      SETTLED_WITHIN_MS,
      () => new CalendarRefusal("unavailable"),
      async () => await eventNow(accessToken, externalId, id),
    );
  } catch {
    if (tried.isLost) throw new WriteRefusal("notKnown");
    return { isDone: false };
  }
  if (isIn(now)) return { isDone: true, now, isLater: true };
  // The same version as before the write: it did not arrive.
  if (!isOther && versionOf(now) === version) throw refusalFor(tried.no);
  return { isDone: false, now };
}

export const versionOf = (event: unknown): string | undefined => {
  const { etag } = partsOf(event);
  return typeof etag === "string" ? etag : undefined;
};

// An Event as Google has it before the app writes to it, also one that was deleted: "the
// get method always returns them" (Events, status). Nothing was written yet, whatever
// goes wrong here.
export async function eventToEdit(accessToken: AccessToken, externalId: string, id: string): Promise<unknown> {
  if (!isAddress(externalId)) throw new WriteRefusal("notAllowed");
  try {
    return await eventNow(accessToken, externalId, id);
  } catch (err) {
    // "They will eventually disappear" (the same).
    if (err instanceof CalendarRefusal && err.kind === "notShared") throw new WriteRefusal("gone");
    throw refusalFor(err);
  }
}

// --- A whole series. --------------------------------------------------------

// A series that the app added is short (MAX_TIMES in lib/calendarRepeats.ts), and "the
// number of events in the resulting page may be less" than was asked for.
const MAX_PAGES_OF_SERIES = 10;

// Every item of a short list.
async function itemsAt(accessToken: AccessToken, address: string, query: Record<string, string>): Promise<unknown[]> {
  const items: unknown[] = [];
  let page: unknown;
  for (let n = 0; n < MAX_PAGES_OF_SERIES; n++) {
    const url = `${address}?${new URLSearchParams({ ...query, ...(typeof page === "string" && { pageToken: page }) })}`;
    const body = partsOf(
      await askInTries(
        async () => await askOnce(accessToken, { method: "GET", address: url }, async (response) => await refusalOf(response, false)),
        (err) => err instanceof CalendarRefusal,
      ),
    );
    if (body.kind !== "calendar#events" || !Array.isArray(body.items ?? [])) throw new Error("Google Calendar gave something else than Events");
    items.push(...((body.items ?? []) as unknown[]));
    page = body.nextPageToken;
    if (page === undefined) return items;
  }
  throw new Error("The pages of a series do not end");
}

const inShort = async <T>(work: () => Promise<T>): Promise<T> => await inTime(SETTLED_WITHIN_MS, () => new CalendarRefusal("unavailable"), work);

// The occurrences of a series, as Google wrote them.
export const occurrencesAt = async (accessToken: AccessToken, externalId: string, id: string): Promise<unknown[]> =>
  await inShort(() => itemsAt(accessToken, `${eventAt(externalId, id)}/instances`, { fields: `kind,nextPageToken,items(${EVENT_FIELDS})` }));

// Whether a series, as Google gave it, is alone: nobody changed or deleted one of its
// occurrences. A list that does not expand a series "only returns single events, recurring
// events, and exceptions; instances that are not exceptions are not returned"
// (https://developers.google.com/workspace/calendar/api/guides/recurringevents), also
// cancelled ones with showDeleted (Events: list), and "in recurring events, all occurrences
// of one event have different ids while they all share the same icalUIDs" (Events, iCalUID).
// So where there is an exception, the list for that iCalUID has more than the series. It has
// to have the series too: from one without it nothing can be told.
export async function isWithoutExceptions(accessToken: AccessToken, externalId: string, series: unknown): Promise<boolean> {
  const { id, iCalUID } = partsOf(series);
  if (typeof iCalUID !== "string" || iCalUID === "") return false;
  try {
    const items = await inShort(() => itemsAt(accessToken, eventsAt(externalId), { iCalUID, singleEvents: "false", showDeleted: "true", fields: "kind,nextPageToken,items(id,etag,status)" }));
    return items.length === 1 && partsOf(items[0]).id === id && partsOf(items[0]).status !== "cancelled" && versionOf(items[0]) === versionOf(series);
  } catch (err) {
    throw refusalFor(err);
  }
}
