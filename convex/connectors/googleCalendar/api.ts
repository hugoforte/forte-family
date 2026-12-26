// The one place that sends anything to Google Calendar. It sends three requests:
// - a GET for one page of a calendar's Events (Events: list,
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/list);
// - a POST that adds one Event (Events: insert,
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/insert);
// - a GET for that Event, when Google says that it has it already (Events: get,
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/get).
//
// Whatever goes wrong becomes a CalendarRefusal or an AddRefusal, or an error in
// words of our own. Google's words, and those of a failed request, hold the
// calendar's address, so none goes on, not as a cause either.
import { inTime } from "../../lib/inTime";
import { AddRefusal, CalendarRefusal, type AddRefusalKind, type ReadFrom } from "../types";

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
const EVENTS_A_PAGE = 100;
// A page of the longest Events, with all their notes and guests, has some 5 MiB.
const MAX_PAGE_BYTES = 8 * 1024 * 1024;

// Only what mapping.ts reads, so that the rest never reaches the app.
const EVENT_FIELDS =
  "id,etag,status,htmlLink,updated,summary,description,location,start,end,recurrence,recurringEventId,originalStartTime,visibility,iCalUID,attendees(email,resource,responseStatus),attendeesOmitted,organizer/self,locked,eventType,extendedProperties/private";
const FIELDS = `kind,accessRole,nextPageToken,nextSyncToken,items(${EVENT_FIELDS})`;

const eventsAt = (externalId: string) => `${CALENDARS}/${encodeURIComponent(externalId)}/events`;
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

// A GET, or with a body a POST. onSend is called with true just before it leaves, and
// with false once a 401 says that it did nothing.
type Request = { address: string; body?: string; onSend?: (isSent: boolean) => void };

const send = async ({ address, body, onSend }: Request, token: string, stop: AbortSignal): Promise<Response> => {
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body !== undefined && { "Content-Type": "application/json" }) };
  onSend?.(true);
  try {
    // A redirect would take the token to another address.
    return await fetch(address, { method: body === undefined ? "GET" : "POST", headers, body, redirect: "manual", signal: stop });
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
      const waitMs = err instanceof CalendarRefusal || err instanceof NotAdded ? (err.waitMs ?? 0) : 0;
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
    async () => await askOnce(accessToken, { address }, async (response) => await refusalOf(response, "token" in from)),
    (err) => err instanceof CalendarRefusal && (err.kind === "unavailable" || err.kind === "notShared"),
  );
}

// --- Adding an Event. -------------------------------------------------------

// Google's no to one request: this one added nothing. "isThere": it has an Event
// with that id already.
class NotAdded extends Error {
  readonly kind: AddRefusalKind | "isThere";
  readonly waitMs: number | undefined;
  constructor(kind: AddRefusalKind | "isThere", waitMs?: number) {
    super(kind);
    this.kind = kind;
    this.waitMs = waitMs;
  }
}

async function refusalOfAdd(response: Response): Promise<Error> {
  const { status } = response;
  if (status === 409) return new NotAdded("isThere");
  const refusal = await refusalOf(response, false);
  // Google may have added it all the same: "an unexpected error occurred while
  // processing the request" (guides/errors, 500).
  if (status < 300 || status === 408 || status >= 500) return refusal;
  if (refusal instanceof CalendarRefusal && refusal.kind === "unavailable") return new NotAdded("unavailable", refusal.waitMs);
  return new NotAdded([401, 403, 404].includes(status) ? "notAllowed" : "notTaken");
}

// Adds an Event, which has an id of the app's own: "it also prevents duplicate event
// creation if the operation fails at some point after it is successfully executed in
// the Calendar backend"
// (https://developers.google.com/workspace/calendar/api/guides/create-events). So a
// request whose answer is lost is sent again, and when Google then has the Event
// already, that is the one. Gives it as Google wrote it.
export async function addEvent(accessToken: AccessToken, externalId: string, event: { id: string }): Promise<unknown> {
  if (!isAddress(externalId)) throw new AddRefusal("notAllowed");
  // Nobody gets a mail. Google's default writes to guests, who are never named here.
  const address = `${eventsAt(externalId)}?${new URLSearchParams({ sendUpdates: "none", fields: EVENT_FIELDS })}`;
  const body = JSON.stringify(event);
  // A request left, and nothing came back that says it did nothing.
  let mayBeThere = false;
  const ask = async () => {
    let isSent = false;
    try {
      return await askOnce(accessToken, { address, body, onSend: (is) => void (isSent = is) }, refusalOfAdd);
    } catch (err) {
      if (!isSent || err instanceof NotAdded) throw err;
      mayBeThere = true;
      throw new CalendarRefusal("unavailable", err instanceof CalendarRefusal ? err.waitMs : undefined);
    }
  };
  try {
    return await askInTries(ask, (err) => (err instanceof CalendarRefusal || err instanceof NotAdded) && err.kind === "unavailable");
  } catch (err) {
    if (err instanceof NotAdded && err.kind === "isThere") return await addedBefore(accessToken, externalId, event.id);
    if (mayBeThere) throw new AddRefusal("notKnown");
    if (err instanceof NotAdded) throw new AddRefusal(err.kind as AddRefusalKind);
    // The way in failed, so nothing was sent.
    throw new AddRefusal(err instanceof CalendarRefusal && err.kind !== "unavailable" ? "notAllowed" : "unavailable");
  }
}

async function addedBefore(accessToken: AccessToken, externalId: string, id: string): Promise<unknown> {
  const address = `${eventsAt(externalId)}/${encodeURIComponent(id)}?${new URLSearchParams({ fields: EVENT_FIELDS })}`;
  try {
    // It is there, so whatever goes wrong may pass.
    return await askInTries(
      async () => await askOnce(accessToken, { address }, async (response) => await refusalOf(response, false)),
      () => true,
    );
  } catch {
    throw new AddRefusal("notKnown");
  }
}
