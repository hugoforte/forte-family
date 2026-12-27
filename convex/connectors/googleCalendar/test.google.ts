// A made-up Google Calendar for the tests, on nobody's network. It knows nothing
// of the Connector: each rule is from Google's own pages, read on December 26,
// 2026, and named beside it by its path under
// https://developers.google.com/workspace/calendar/api/. What those pages leave
// open is a setting here (`tells`, `tokenKeepsWindow`), so a test can try each
// way it may be. All calendars, Events and addresses are made up.
import { vi } from "vitest";

export type Fields = Record<string, unknown>;
type Stored = { id: string; fields: Fields; version: number; updated: number };
// An occurrence that was changed or deleted alone.
type Exception = { fields: Fields; isDeleted: boolean; version: number; updated: number };
type Item = { id: string; resource: Fields; from: number; to: number };
export type Role = "none" | "freeBusyReader" | "reader" | "writerWithoutPrivateAccess" | "writer" | "owner";

export type Asked = { method: string; url: URL; headers: Headers; body: unknown; redirect: string | undefined; signal: AbortSignal | null | undefined };

const DAY = 24 * 60 * 60_000;
const ORIGIN = "https://www.googleapis.com";

// --- Times. Written with Intl alone, so that a mistake in the app's own time
// functions is no mistake here as well.

const formats = new Map<string, { wall: Intl.DateTimeFormat; offset: Intl.DateTimeFormat }>();
function formatsFor(timeZone: string) {
  const known = formats.get(timeZone) ?? {
    wall: new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" }),
    offset: new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }),
  };
  formats.set(timeZone, known);
  return known;
}
const wallOf = (at: number, timeZone: string) => formatsFor(timeZone).wall.format(at).replace(" ", "T");
function offsetOf(at: number, timeZone: string): string {
  const name = formatsFor(timeZone).offset.formatToParts(at).find((p) => p.type === "timeZoneName")!.value;
  return name === "GMT" ? "Z" : name.slice(3);
}
// The moment of a wall-clock time such as 2027-02-02T16:00:00.
export function moment(wall: string, timeZone: string): number {
  const guess = Date.parse(`${wall}Z`);
  for (const near of [guess - DAY, guess + DAY]) {
    const at = Date.parse(wall + offsetOf(near, timeZone));
    if (wallOf(at, timeZone) === wall) return at;
  }
  throw new Error(`The clocks skip ${wall}`);
}
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

function ruleOf(text: string): { every: string; count?: number; until?: string } | null {
  const [, every, count, until] = /^RRULE:FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY);(?:COUNT=(\d+)|UNTIL=(\d{8}(?:T\d{6}Z)?))$/.exec(text) ?? [];
  return every ? { every, count: count === undefined ? undefined : Number(count), until } : null;
}

type Time = { date?: string; dateTime?: string; timeZone?: string };
const timeOf = (fields: Fields, key: string) => fields[key] as Time;

// --- Errors, as guides/errors shows them.

export const errorBody = (code: number, reason: string, message: string, domain = "global") => ({ error: { errors: [{ domain, reason, message }], code, message } });
export const answer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=UTF-8", ...headers } });
class Refused extends Error {
  readonly response: Response;
  constructor(code: number, reason: string, message: string, domain?: string) {
    super(message);
    this.response = answer(code, errorBody(code, reason, message, domain));
  }
}

// --- The `fields` parameter (guides/performance): names with commas between, a/b
// for a field within a field, and a(b,c) for more of them. An error in it is a 400.

type Selection = Map<string, Selection | null>;

function selectionOf(text: string): Selection {
  let at = 0;
  const wrong = () => new Refused(400, "invalidParameter", `Invalid field selection ${text.slice(at)}`);
  const list = (): Selection => {
    const selected: Selection = new Map();
    for (;;) {
      const name = /^\w+/.exec(text.slice(at))?.[0];
      if (!name) throw wrong();
      at += name.length;
      if (text[at] === "/") {
        at++;
        const inner = /^\w+/.exec(text.slice(at))?.[0];
        if (!inner) throw wrong();
        at += inner.length;
        selected.set(name, new Map([[inner, null]]));
      } else if (text[at] === "(") {
        at++;
        selected.set(name, list());
        if (text[at++] !== ")") throw wrong();
      } else selected.set(name, null);
      if (text[at] !== ",") return selected;
      at++;
    }
  };
  const selected = list();
  if (at !== text.length) throw wrong();
  return selected;
}

// Every field of v3/reference/events and of a page of v3/reference/events/list
// that a selection here may name.
const TIME = { date: 0, dateTime: 0, timeZone: 0 };
const PERSON = { id: 0, email: 0, displayName: 0, self: 0 };
const KNOWN = {
  kind: 0, etag: 0, summary: 0, description: 0, updated: 0, timeZone: 0, accessRole: 0, defaultReminders: 0, nextPageToken: 0, nextSyncToken: 0,
  items: {
    kind: 0, etag: 0, id: 0, status: 0, htmlLink: 0, created: 0, updated: 0, summary: 0, description: 0, location: 0, colorId: 0,
    creator: PERSON, organizer: PERSON, start: TIME, end: TIME, endTimeUnspecified: 0, recurrence: 0, recurringEventId: 0, originalStartTime: TIME,
    transparency: 0, visibility: 0, iCalUID: 0, sequence: 0,
    attendees: { ...PERSON, organizer: 0, resource: 0, optional: 0, responseStatus: 0, comment: 0, additionalGuests: 0 },
    attendeesOmitted: 0, extendedProperties: { private: 0, shared: 0 }, hangoutLink: 0, conferenceData: 0, anyoneCanAddSelf: 0, guestsCanInviteOthers: 0,
    guestsCanModify: 0, guestsCanSeeOtherGuests: 0, privateCopy: 0, locked: 0, reminders: 0, source: 0, workingLocationProperties: 0, outOfOfficeProperties: 0,
    focusTimeProperties: 0, attachments: 0, birthdayProperties: 0, eventType: 0,
  },
};

function select(value: unknown, selection: Selection | null, known: unknown): unknown {
  if (selection === null) return value;
  for (const name of selection.keys()) {
    if (typeof known !== "object" || known === null || !(name in known)) throw new Refused(400, "invalidParameter", `Invalid field selection ${name}`);
  }
  // Read against what is known first, so that a wrong name is told on an empty page too.
  for (const [name, inner] of selection) if (inner) select({}, inner, (known as Fields)[name]);
  if (Array.isArray(value)) return value.map((v) => select(v, selection, known));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    [...selection].flatMap(([name, inner]) => {
      const of = (value as Fields)[name];
      return of === undefined ? [] : [[name, select(of, inner, (known as Fields)[name])]];
    }),
  );
}

// v3/reference/events/list: the parameters, and those that may not come with a
// sync token.
const PARAMETERS = [
  "alwaysIncludeEmail", "eventTypes", "iCalUID", "maxAttendees", "maxResults", "orderBy", "pageToken", "privateExtendedProperty", "q", "sharedExtendedProperty",
  "showDeleted", "showHiddenInvitations", "singleEvents", "syncToken", "timeMax", "timeMin", "timeZone", "updatedMin",
  // guides/performance
  "fields",
];
const NOT_WITH_A_TOKEN = ["iCalUID", "orderBy", "privateExtendedProperty", "q", "sharedExtendedProperty", "timeMin", "timeMax", "updatedMin"];
// "Must be an RFC3339 timestamp with mandatory time zone offset."
const RFC3339 = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
// v3/reference/events/insert and v3/reference/events/get, and guides/performance.
const INSERT_PARAMETERS = ["conferenceDataVersion", "eventLabelVersion", "maxAttendees", "sendNotifications", "sendUpdates", "supportsAttachments", "fields"];
const GET_PARAMETERS = ["alwaysIncludeEmail", "maxAttendees", "timeZone", "fields"];
// v3/reference/events/instances.
const INSTANCES_PARAMETERS = [...GET_PARAMETERS, "maxResults", "originalStart", "pageToken", "showDeleted", "timeMax", "timeMin"];
// v3/reference/events/patch and v3/reference/events/delete.
const PATCH_PARAMETERS = [...INSERT_PARAMETERS, "alwaysIncludeEmail"];
const DELETE_PARAMETERS = ["sendNotifications", "sendUpdates"];

// guides/performance, Patch: a field that is named takes the new value, "nested
// objects are merged", an array is replaced, and null deletes a field.
const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
function merged(old: unknown, change: Fields): Fields {
  const result: Fields = isObject(old) ? { ...old } : {};
  for (const [key, value] of Object.entries(change)) result[key] = value === null ? undefined : isObject(value) ? merged(result[key], value) : value;
  return result;
}

// guides/extended-properties, Limits: longer keys are "silently dropped", longer
// values "silently truncated".
const keptProperties = (properties: unknown) =>
  Object.fromEntries(
    Object.entries((properties ?? {}) as Record<string, string>)
      .filter(([key]) => key.length <= 44)
      .map(([key, value]) => [key, value.slice(0, 1024)]),
  );

export type Settings = {
  id: string;
  timeZone: string;
  role?: Role;
  // Whether a read of changes keeps to the time that the first read asked for. The
  // pages do not say.
  tokenKeepsWindow?: boolean;
  // Whether it tells of an Event that moved out of that time, where it keeps to it.
  // The pages do not say.
  tellsMovedOut?: boolean;
  // How it tells, in a read of changes with singleEvents, of occurrences that a
  // change to the whole series took away: each of them, the series by its own id, or
  // not at all. The pages do not say; v3/reference/events/list says that "all events
  // deleted" are told, and that singleEvents gives "not the underlying recurring
  // events".
  tells?: "occurrences" | "series" | "silent";
  // How many Events the pages have, one after the other and again; 0 is an empty one.
  // "The number of events in the resulting page may be less than this value, or none
  // at all, even if there are more" (v3/reference/events/list).
  pages?: number[];
  // Which of the two moments a new Event has whose local time comes twice, when it
  // names its time zone and no offset. The pages do not say.
  twice?: "first" | "second";
  // What it still says of an Event that was deleted: all of it, as "on the
  // organizer's calendar", or only what it guarantees: the id, and of an occurrence its
  // series and its first start (v3/reference/events, status).
  deletedKeeps?: "all" | "id";
  // What it says first to who asks for a version of an Event that is deleted: that it
  // is deleted, or that this version is no more. The pages do not say.
  deletedSays?: 410 | 412;
  // Whether its series has another version once an occurrence was changed or deleted
  // alone. The pages do not say.
  seriesGoesAlong?: boolean;
};

export class MadeUpGoogle {
  readonly asked: Asked[] = [];
  readonly settings: Required<Settings>;
  // The access tokens it takes now.
  readonly tokens = new Set(["ya29.made-up-token"]);
  // An answer in place of its own, for each request until it is taken away.
  instead: undefined | ((asked: Asked) => Response | undefined | Promise<Response | undefined>);
  // What becomes of its own answer on the way back, once it has done what was asked:
  // it gives another, or throws for one that is lost.
  onTheWay: undefined | ((asked: Asked, own: Response) => Response | Promise<Response>);
  // Each address that it wrote a mail to.
  readonly mailed: string[] = [];

  private readonly events = new Map<string, Stored>();
  // Those that were deleted, as they were.
  private readonly deleted = new Map<string, Stored>();
  private readonly exceptions = new Map<string, Exception>();
  // Each occurrence there ever was, by its series.
  private readonly former = new Map<string, Map<string, Time>>();
  private log: string[] = [];
  private oldestToken = 0;

  constructor(settings: Settings) {
    this.settings = { role: "reader", tokenKeepsWindow: true, tellsMovedOut: true, tells: "occurrences", pages: [], twice: "first", deletedKeeps: "all", deletedSays: 410, seriesGoesAlong: false, ...settings };
    vi.stubGlobal("fetch", this.fetch);
  }

  // --- What people do in it.

  // An Event, with the parts of v3/reference/events that it has. One with
  // `recurrence` is a series.
  put(id: string, fields: Fields): void {
    const before = this.events.get(id);
    this.events.set(id, { id, fields: { ...before?.fields, ...fields }, version: (before?.version ?? 0) + 1, updated: Date.now() });
    this.log.push(id);
    this.remember(id);
  }
  // Every Event there is, as it was put or added.
  all(): Fields[] {
    return [...this.events.values()].map(({ id, fields }) => ({ id, ...fields }));
  }
  remove(id: string): void {
    const before = this.events.get(id);
    this.events.delete(id);
    if (before) this.deleted.set(id, { ...before, version: before.version + 1, updated: Date.now() });
    for (const instance of this.former.get(id)?.keys() ?? []) this.exceptions.delete(instance);
    this.log.push(id);
  }
  // One occurrence alone, by its number from 0.
  putOccurrence(seriesId: string, n: number, fields: Fields): void {
    this.except(this.occurrence(seriesId, n), fields, false);
  }
  removeOccurrence(seriesId: string, n: number): void {
    this.except(this.occurrence(seriesId, n), {}, true);
  }
  private except(id: string, fields: Fields, isDeleted: boolean): void {
    const before = this.exceptions.get(id);
    this.exceptions.set(id, { fields: { ...before?.fields, ...fields }, isDeleted, version: (before?.version ?? 0) + 1, updated: Date.now() });
    this.log.push(id);
    const series = [...this.former].find(([, instances]) => instances.has(id))![0];
    if (this.settings.seriesGoesAlong) this.events.get(series)!.version++;
  }
  occurrence(seriesId: string, n: number): string {
    return [...this.former.get(seriesId)!.keys()][n];
  }
  // guides/sync: "Sometimes sync tokens are invalidated by the server".
  endTokens(): void {
    this.oldestToken = this.log.length + 1;
    this.log.push("");
  }

  // --- What it answers.

  readonly fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const asked: Asked = { method: init.method ?? "GET", url: new URL(String(input)), headers: new Headers(init.headers), body: init.body, redirect: init.redirect, signal: init.signal };
    this.asked.push(asked);
    // As Convex says it, with the whole address.
    const failed = () => new TypeError(`fetch to ${asked.url.href} failed`);
    const stopped = new Promise<never>((_, reject) => init.signal?.addEventListener("abort", () => reject(failed())));
    stopped.catch(() => {});
    const own = () => {
      try {
        return this.answerTo(asked);
      } catch (err) {
        if (err instanceof Refused) return err.response;
        throw err;
      }
    };
    const answered = async () => {
      const given = (await this.instead?.(asked)) ?? own();
      return this.onTheWay ? await this.onTheWay(asked, given) : given;
    };
    try {
      return await Promise.race([answered(), stopped]);
    } catch (err) {
      throw err instanceof TypeError ? failed() : err;
    }
  };

  private answerTo({ method, url, headers, body }: Asked): Response {
    const { id: calendarId, role } = this.settings;
    const path = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+)(\/instances)?)?$/.exec(url.pathname);
    const isInstances = path?.[3] !== undefined;
    if (method !== "GET" && isInstances) throw new Refused(404, "notFound", "Not Found");
    const isAdd = method === "POST" && path?.[2] === undefined;
    const isEdit = (method === "PATCH" || method === "DELETE") && path?.[2] !== undefined;
    if (method !== "GET" && !isAdd && !isEdit) throw new Refused(405, "httpMethodNotAllowed", "Method Not Allowed");
    // guides/errors: "Invalid authorization header."
    if (!this.tokens.has(/^Bearer (\S+)$/.exec(headers.get("Authorization") ?? "")?.[1] ?? "")) throw new Refused(401, "authError", "Invalid Credentials");
    // guides/errors: 404 "when accessing a calendar that the user can not access".
    if (url.origin !== ORIGIN || !path || decodeURIComponent(path[1]) !== calendarId || role === "none") throw new Refused(404, "notFound", "Not Found");
    const query = url.searchParams;
    const parameters = isAdd ? INSERT_PARAMETERS : method === "PATCH" ? PATCH_PARAMETERS : method === "DELETE" ? DELETE_PARAMETERS : path[2] === undefined ? PARAMETERS : isInstances ? INSTANCES_PARAMETERS : GET_PARAMETERS;
    for (const name of query.keys()) if (!parameters.includes(name)) throw new Refused(400, "invalidParameter", `Unknown name ${name}`);
    const fields = query.get("fields");
    const chosen = (value: unknown, known: unknown) => answer(200, fields === null ? value : select(value, selectionOf(fields), known));
    if (isAdd) return chosen(this.insert(query, headers, body), KNOWN.items);
    if (method === "PATCH") return chosen(this.patch(decodeURIComponent(path[2]), query, headers, body), KNOWN.items);
    if (method === "DELETE") {
      this.delete(decodeURIComponent(path[2]), query, headers);
      // v3/reference/events/delete: "an empty response body".
      return new Response(null, { status: 204 });
    }
    if (isInstances) return chosen(this.instancesPage(decodeURIComponent(path[2]), query), KNOWN);
    if (path[2] !== undefined) return chosen(this.one(decodeURIComponent(path[2])), KNOWN.items);
    if (query.get("singleEvents") !== "true" && query.has("iCalUID")) return chosen(this.unexpandedPage(query), KNOWN);
    return chosen(this.pageOf(query), KNOWN);
  }

  // v3/reference/events/instances: the occurrences of one series, the cancelled ones only
  // with showDeleted.
  private instancesPage(id: string, query: URLSearchParams): Fields {
    const series = this.events.get(id);
    if (!series?.fields.recurrence) throw new Refused(404, "notFound", "Not Found");
    if (query.has("timeMin") || query.has("timeMax") || query.has("originalStart")) throw new Error("This made-up Google gives all of a series");
    return this.shortPage(this.occurrencesNow(series, query.get("showDeleted") === "true"), query);
  }
  private occurrencesNow(series: Stored, showDeleted: boolean): Fields[] {
    return this.instancesOf(series).flatMap(({ id }) => {
      const isDeleted = this.exceptions.get(id)?.isDeleted === true;
      return isDeleted && !showDeleted ? [] : [this.one(id)];
    });
  }

  // guides/recurringevents: "The events.list() request by default only returns single
  // events, recurring events, and exceptions; instances that are not exceptions are not
  // returned." v3/reference/events/list, showDeleted: "Cancelled instances of recurring
  // events (but not the underlying recurring event) will still be included if showDeleted
  // and singleEvents are both False", and iCalUID to look for one alone. v3/reference/events,
  // iCalUID: the occurrences "all share the same icalUIDs".
  private unexpandedPage(query: URLSearchParams): Fields {
    const showDeleted = query.get("showDeleted") === "true";
    if (query.has("syncToken") || query.has("timeMin") || query.has("timeMax")) throw new Error("This made-up Google looks for one iCalUID in all of its days");
    const items = [...this.events.values()].flatMap((stored): Fields[] => {
      const occurrences = stored.fields.recurrence ? this.instancesOf(stored).map(({ id }) => id) : [];
      const exceptions = occurrences.filter((id) => this.exceptions.has(id));
      return [this.one(stored.id), ...exceptions.map((id) => ({ ...this.one(id), iCalUID: this.one(stored.id).iCalUID }))];
    });
    const deleted = showDeleted ? [...this.deleted.keys()].map((id) => this.one(id)) : [];
    return this.shortPage([...items, ...deleted].filter((item) => item.iCalUID === query.get("iCalUID") && (showDeleted || item.status !== "cancelled")), query);
  }

  private shortPage(items: Fields[], query: URLSearchParams): Fields {
    const { pages, role, timeZone } = this.settings;
    const token = query.get("pageToken");
    const { from, page } = token === null ? { from: 0, page: 0 } : (readToken(token, "short") as { from: number; page: number });
    const most = Math.min(Number(query.get("maxResults") ?? 250), 2500);
    const next = from + (pages.length === 0 ? most : Math.min(most, pages[page % pages.length]));
    return {
      kind: "calendar#events",
      timeZone,
      accessRole: role,
      ...(next < items.length ? { nextPageToken: writeToken("short", { from: next, page: page + 1 }) } : { nextSyncToken: writeToken("sync", { upTo: this.log.length }) }),
      items: items.slice(from, next),
    };
  }

  // One Event or occurrence, whether it is there or deleted, and how it is kept.
  private find(id: string): { isDeleted: boolean; fields: Fields; item: Item; keep: (fields: Fields, isDeleted: boolean) => void } {
    const stored = this.events.get(id) ?? this.deleted.get(id);
    if (stored) {
      const isDeleted = !this.events.has(id);
      const keep = (fields: Fields, isDeleted: boolean) => {
        this.events.set(id, { ...stored, fields: {} });
        this.deleted.delete(id);
        this.put(id, fields);
        if (isDeleted) this.remove(id);
      };
      return { isDeleted, fields: stored.fields, item: this.itemOf(id, stored.fields, stored.version, stored.updated), keep };
    }
    const found = [...this.events.values()].flatMap((s) => (s.fields.recurrence ? this.instancesOf(s).map((instance) => ({ ...instance, series: s })) : [])).find((o) => o.id === id);
    if (!found) throw new Refused(404, "notFound", "Not Found");
    const exception = this.exceptions.get(id);
    const fields = { ...found.fields, ...exception?.fields };
    const item = this.itemOf(id, fields, ...this.versionOf(found.series, exception));
    return { isDeleted: exception?.isDeleted === true, fields, item, keep: (fields, isDeleted) => this.except(id, fields, isDeleted) };
  }
  // An occurrence has another version when its series has.
  private versionOf(series: Stored, exception: Exception | undefined): [number, number] {
    return [series.version * 1000 + (exception?.version ?? 0), Math.max(series.updated, exception?.updated ?? 0)];
  }

  // v3/reference/events/get. "The get method always returns" a cancelled Event
  // (v3/reference/events, status).
  private one(id: string): Fields {
    const { isDeleted, item } = this.find(id);
    if (!isDeleted) return this.asSeen(item.resource);
    const { recurringEventId, originalStartTime } = item.resource;
    return { ...(this.settings.deletedKeeps === "all" ? this.asSeen(item.resource) : { id, ...(recurringEventId !== undefined && { recurringEventId, originalStartTime }) }), status: "cancelled" };
  }

  // concepts/sharing: only a writer and an owner. The pages do not name the reason.
  private mayWrite(): void {
    if (this.settings.role !== "writer" && this.settings.role !== "owner" && this.settings.role !== "writerWithoutPrivateAccess") throw new Refused(403, "forbidden", "Forbidden", "calendar");
  }
  private fieldsIn(headers: Headers, body: unknown): Fields {
    if (!/^application\/json\b/.test(headers.get("Content-Type") ?? "")) throw new Refused(400, "parseError", "This API does not support parsing form-encoded input.");
    return JSON.parse(String(body)) as Fields;
  }
  // sendUpdates: "The default is externalOnly", and all of these are.
  private tellGuests(query: URLSearchParams, fields: Fields): void {
    if (query.get("sendUpdates") !== "none") this.mailed.push(...((fields.attendees ?? []) as { email: string }[]).map((guest) => guest.email));
  }

  // guides/version-resources: "If-Match", and 412 when "the entity's ETag has changed".
  private toEdit(id: string, headers: Headers) {
    this.mayWrite();
    const found = this.find(id);
    const version = headers.get("If-Match");
    const isOther = version !== null && version !== "*" && version !== found.item.resource.etag;
    const gone = () => new Refused(410, "deleted", "Resource has been deleted");
    if (found.isDeleted && isOther && this.settings.deletedSays === 410) throw gone();
    if (isOther) throw new Refused(412, "conditionNotMet", "Precondition Failed");
    // guides/errors: 403, "Shared properties can only be changed by the organizer".
    if ((found.item.resource.organizer as Fields).self !== true) throw new Refused(403, "forbiddenForNonOrganizer", "Shared properties can only be changed by the organizer of the event.", "calendar");
    return { ...found, gone };
  }

  // v3/reference/events/patch.
  private patch(id: string, query: URLSearchParams, headers: Headers, body: unknown): Fields {
    const { isDeleted, fields, keep, item, gone } = this.toEdit(id, headers);
    if (fields.recurrence) throw new Error("Nothing here changes a whole series");
    const { status = isDeleted ? "cancelled" : "confirmed", ...change } = this.fieldsIn(headers, body);
    if (isDeleted && status !== "confirmed") throw gone();
    // guides/recurringevents shows it for an occurrence alone.
    if (status === "cancelled" && item.resource.recurringEventId === undefined) throw new Error("This made-up Google cancels only an occurrence by its status");
    const all = merged(fields, change);
    const [start, end] = ["start", "end"].map((key) => this.stored(JSON.parse(JSON.stringify(all[key])) as Time));
    this.checkTimes(start, end);
    this.tellGuests(query, fields);
    const own = isObject(all.extendedProperties) ? { extendedProperties: { private: keptProperties(all.extendedProperties.private), shared: keptProperties(all.extendedProperties.shared) } } : {};
    // Of an occurrence, only what was named is its own from now on.
    const named = item.resource.recurringEventId === undefined ? all : Object.fromEntries(Object.keys(change).map((key) => [key, all[key]]));
    const times = { ...(named.start !== undefined && { start }), ...(named.end !== undefined && { end }) };
    keep({ ...named, ...times, ...(named.extendedProperties !== undefined && own) }, status === "cancelled");
    return this.one(id);
  }

  // v3/reference/events/delete.
  private delete(id: string, query: URLSearchParams, headers: Headers): void {
    const { isDeleted, fields, item, gone } = this.toEdit(id, headers);
    // guides/errors: 410 for one that "has already been deleted".
    if (isDeleted) throw gone();
    if (item.resource.recurringEventId !== undefined) throw new Error("What a DELETE does to one occurrence, Google's pages do not say");
    this.tellGuests(query, fields);
    this.remove(id);
  }

  // v3/reference/events/insert.
  private insert(query: URLSearchParams, headers: Headers, body: unknown): Fields {
    this.mayWrite();
    const { id, ...fields } = this.fieldsIn(headers, body);
    // v3/reference/events, id: "lowercase letters a-v and digits 0-9", "between 5 and
    // 1024 characters", "unique per calendar". Without one the server makes its own.
    if (typeof id !== "string") throw new Error("This made-up Google makes no id of its own");
    if (!/^[a-v0-9]{5,1024}$/.test(id)) throw new Refused(400, "invalid", "Invalid resource id value.");
    // guides/errors: 409, "An instance with the given ID already exists".
    if (this.events.has(id) || this.deleted.has(id)) throw new Refused(409, "duplicate", "The requested identifier already exists.");
    const [start, end] = ["start", "end"].map((key) => this.stored(timeOf(fields, key)));
    this.checkTimes(start, end);
    if (fields.recurrence !== undefined) this.checkSeries(fields);
    this.tellGuests(query, fields);
    const { private: own, shared } = (fields.extendedProperties ?? {}) as Fields;
    this.put(id, { ...fields, start, end, ...(fields.extendedProperties !== undefined && { extendedProperties: { private: keptProperties(own), shared: keptProperties(shared) } }) });
    return this.one(id);
  }

  // v3/reference/events, start.timeZone: "For recurring events this field is required".
  // RFC 5545, 3.3.10, UNTIL: "the same value type as the DTSTART property", and "a date
  // with UTC time" for one with a time zone. concepts/events-calendars: not both COUNT and
  // UNTIL. What Google says to a wrong one its pages do not tell; here it is a 400.
  private checkSeries(fields: Fields): void {
    const [start, end] = [timeOf(fields, "start"), timeOf(fields, "end")];
    if (!start.timeZone || !end.timeZone) throw new Refused(400, "required", "Missing time zone definition for start time.");
    const rules = fields.recurrence as string[];
    const isRule = Array.isArray(rules) && rules.length === 1 && ruleOf(rules[0]) !== null;
    const until = isRule ? ruleOf(rules[0])!.until : undefined;
    if (!isRule || (until !== undefined && /^\d{8}$/.test(until) !== (start.date !== undefined))) throw new Refused(400, "invalid", "Invalid recurrence rule.");
  }

  private checkTimes(start: Time, end: Time): void {
    if ((start.date === undefined) !== (end.date === undefined)) throw new Refused(400, "invalid", "Invalid start or end time.");
    if (Date.parse(start.date ?? start.dateTime!) >= Date.parse(end.date ?? end.dateTime!)) throw new Refused(400, "timeRangeEmpty", "The specified time range is empty.", "calendar");
  }

  // v3/reference/events: "A time zone offset is required unless a time zone is
  // explicitly specified in timeZone."
  private stored(time: Time | undefined): Time {
    const required = () => new Refused(400, "required", "Missing start or end time.");
    if (!time || (time.date === undefined) === (time.dateTime === undefined)) throw required();
    if (time.date !== undefined) {
      if (Number.isNaN(Date.parse(`${time.date}T00:00:00Z`))) throw required();
      return { date: time.date };
    }
    if (RFC3339.test(time.dateTime!)) return time;
    if (!time.timeZone || !RFC3339.test(`${time.dateTime}Z`)) throw required();
    try {
      formatsFor(time.timeZone);
    } catch {
      throw new Refused(400, "invalid", "Invalid time zone definition for start time.");
    }
    const guess = Date.parse(`${time.dateTime}Z`);
    const moments = [guess - DAY, guess + DAY].map((near) => Date.parse(time.dateTime + offsetOf(near, time.timeZone!))).filter((at) => wallOf(at, time.timeZone!) === time.dateTime);
    if (moments.length === 0) throw new Error(`The clocks skip ${time.dateTime}: what Google does then, its pages do not say`);
    const at = this.settings.twice === "first" ? Math.min(...moments) : Math.max(...moments);
    return { ...time, dateTime: new Date(at).toISOString() };
  }

  private pageOf(query: URLSearchParams): Fields {
    const { timeZone, role } = this.settings;
    const [timeMin, timeMax, syncToken, pageToken] = ["timeMin", "timeMax", "syncToken", "pageToken"].map((name) => query.get(name));
    for (const time of [timeMin, timeMax]) if (time !== null && !RFC3339.test(time)) throw new Refused(400, "badRequest", "Bad Request");
    if (timeMin && timeMax && Date.parse(timeMin) >= Date.parse(timeMax)) throw new Refused(400, "timeRangeEmpty", "The specified time range is empty.", "calendar");
    // guides/sync: "The response code for list queries containing disallowed
    // restrictions is 400."
    if (syncToken !== null && NOT_WITH_A_TOKEN.some((name) => query.has(name))) throw new Refused(400, "badRequest", "Sync token cannot be used with other query restrictions.", "calendar");
    if (query.get("singleEvents") !== "true" && role !== "freeBusyReader") throw new Error("This made-up Google expands every series");
    // Beyond the first page: "the exact same list query", and "append the pageToken"
    // (guides/sync).
    const base = new URLSearchParams([...query].filter(([name]) => name !== "pageToken")).toString();
    // Everything but how much to read is to be as it was at first
    // (v3/reference/events/list).
    const kept = new URLSearchParams([...query].filter(([name]) => !["pageToken", "syncToken", "timeMin", "timeMax"].includes(name))).toString();

    let list: { ids: string[]; upTo: number; min: number; max: number; from: number; page: number };
    if (pageToken !== null) {
      const token = readToken(pageToken, "page");
      if (token.base !== base) throw new Refused(400, "invalid", "Invalid Value");
      list = token.list as typeof list;
    } else {
      let [min, max] = [timeMin ? Date.parse(timeMin) : -Infinity, timeMax ? Date.parse(timeMax) : Infinity];
      let since: number | undefined;
      if (syncToken !== null) {
        const token = readToken(syncToken, "sync") as { upTo: number; min: number | null; max: number | null; kept: string };
        // guides/errors: 410 for a sync token that is "no longer valid".
        if (token.upTo < this.oldestToken) throw new Refused(410, "fullSyncRequired", "Sync token is no longer valid, a full sync is required.", "calendar");
        if (token.kept !== kept) throw new Error("Not the same parameters as at first: what Google does then, its pages call undefined");
        since = token.upTo;
        [min, max] = [token.min ?? -Infinity, token.max ?? Infinity];
      }
      const ids = (since === undefined ? this.within(min, max) : this.changedSince(since, min, max)).map(({ id }) => id);
      list = { ids, upTo: this.log.length, min, max, from: 0, page: 0 };
    }

    // "By default the value is 250 events. The page size can never be larger than
    // 2500" (v3/reference/events/list).
    const most = Math.min(Number(query.get("maxResults") ?? 250), 2500);
    const { pages } = this.settings;
    const size = pages.length === 0 ? most : Math.min(most, pages[list.page % pages.length]);
    const next = list.from + size;
    const live = new Map(this.live().map((item) => [item.id, item]));
    const items = list.ids.slice(list.from, next).flatMap((id) => this.itemNow(id, live, syncToken !== null));
    return {
      kind: "calendar#events",
      etag: `"p${this.log.length}"`,
      summary: "A made-up calendar",
      updated: new Date(Date.now()).toISOString(),
      timeZone,
      accessRole: role,
      defaultReminders: [],
      // guides/sync: "the nextSyncToken field is present only on the very last page",
      // and what is new "while you are paginating" is not missed: it counts from the
      // first page.
      ...(next < list.ids.length
        ? { nextPageToken: writeToken("page", { base, list: { ...list, from: next, page: list.page + 1 } }) }
        : { nextSyncToken: writeToken("sync", { upTo: list.upTo, min: list.min, max: list.max, kept }) }),
      items,
    };
  }

  // "Lower bound (exclusive) for an event's end time", "upper bound (exclusive) for
  // an event's start time", and by default "an unspecified, stable order"
  // (v3/reference/events/list): here by the id read backward.
  private within(min: number, max: number): Item[] {
    const backward = (id: string) => [...id].reverse().join("");
    return this.live()
      .filter(({ from, to }) => to > min && from < max)
      .sort((a, b) => (backward(a.id) < backward(b.id) ? -1 : 1));
  }

  private changedSince(since: number, min: number, max: number): { id: string }[] {
    const { tokenKeepsWindow, tellsMovedOut, tells } = this.settings;
    const live = new Map(this.live().map((item) => [item.id, item]));
    const told = new Set<string>();
    const tell = (id: string) => {
      const item = live.get(id);
      const isOut = item && !(item.to > min && item.from < max);
      if (!isOut || !tokenKeepsWindow || tellsMovedOut) told.add(id);
    };
    for (const id of new Set(this.log.slice(since))) {
      const series = this.former.get(id);
      if (!series) {
        if (id) tell(id);
        continue;
      }
      const isDeleted = !this.events.has(id);
      if (isDeleted && tells === "series") told.add(id);
      for (const instance of series.keys()) {
        const item = live.get(instance);
        // An occurrence of a changed series that was never in the time asked for has
        // not moved out of it.
        if (item && (!tokenKeepsWindow || (item.to > min && item.from < max))) told.add(instance);
        if (!item && tells === "occurrences") told.add(instance);
      }
    }
    return [...told].map((id) => ({ id }));
  }

  // The item for an id as it is at this moment. One that is gone is told in a read
  // of changes: "Deleted events are only guaranteed to have the id field populated",
  // and an occurrence of a series that goes on "the id, recurringEventId and
  // originalStartTime" (v3/reference/events, status).
  private itemNow(id: string, live: Map<string, Item>, ofChanges: boolean): Fields[] {
    const item = live.get(id);
    if (item) return [this.asSeen(item.resource)];
    if (!ofChanges) return [];
    const series = [...this.former].find(([, instances]) => instances.has(id));
    if (!series || !this.events.has(series[0])) return [{ id, status: "cancelled" }];
    return [{ id, status: "cancelled", recurringEventId: series[0], originalStartTime: series[1].get(id) }];
  }

  // v3/reference/events/list, accessRole: private Events appear to a reader and a
  // writerWithoutPrivateAccess, "but event details will be hidden". Who sees only
  // free and busy sees no details of any (concepts/sharing).
  private asSeen(resource: Fields): Fields {
    const { role } = this.settings;
    const isPrivate = resource.visibility === "private" || resource.visibility === "confidential";
    // "public": "visible to everyone with at least freeBusyReader access" (the same).
    const isHidden = (role === "freeBusyReader" && resource.visibility !== "public") || (isPrivate && (role === "reader" || role === "writerWithoutPrivateAccess"));
    if (!isHidden) return resource;
    const { kind, etag, id, status, start, end, updated, visibility, recurringEventId, originalStartTime, iCalUID, eventType } = resource;
    return { kind, etag, id, status, start, end, updated, recurringEventId, originalStartTime, iCalUID, eventType, ...(role !== "freeBusyReader" && { visibility }) };
  }

  // --- Its Events, each series as its occurrences ("singleEvents": "expand recurring
  // events into instances", v3/reference/events/list).

  private live(): Item[] {
    return [...this.events.values()].flatMap((stored) => {
      if (!stored.fields.recurrence) return [this.itemOf(stored.id, stored.fields, stored.version, stored.updated)];
      return this.instancesOf(stored).flatMap(({ id, fields }) => {
        const exception = this.exceptions.get(id);
        if (exception?.isDeleted) return [];
        return [this.itemOf(id, { ...fields, ...exception?.fields }, ...this.versionOf(stored, exception))];
      });
    });
  }

  private remember(id: string): void {
    const stored = this.events.get(id);
    if (!stored?.fields.recurrence) return;
    const former = this.former.get(id) ?? new Map<string, Time>();
    for (const { id: instance, fields } of this.instancesOf(stored)) former.set(instance, timeOf(fields, "originalStartTime"));
    this.former.set(id, former);
  }

  // concepts/events-calendars: here only RRULE:FREQ= with a COUNT or an UNTIL, which is
  // "inclusive". RFC 5545, 3.3.10: an "invalid date (e.g., February 30)" is ignored and
  // does not count; 3.8.5.3: "the same exact duration will apply to all the members".
  // guides/recurringevents: an instance has recurringEventId and originalStartTime,
  // and no recurrence. Its id is "opaque" (v3/reference/events).
  private instancesOf({ id, fields }: Stored): { id: string; fields: Fields }[] {
    const { every, count, until } = ruleOf((fields.recurrence as string[])[0])!;
    const { recurrence: _, ...own } = fields;
    const [start, end] = [timeOf(fields, "start"), timeOf(fields, "end")];
    const nth = (date: string, n: number): string | undefined => {
      if (every === "DAILY" || every === "WEEKLY") return addDays(date, n * (every === "DAILY" ? 1 : 7));
      const [year, month, day] = date.split("-").map(Number);
      const months = year * 12 + month - 1 + n * (every === "MONTHLY" ? 1 : 12);
      const later = [String(Math.floor(months / 12)), String((months % 12) + 1).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
      const at = Date.parse(`${later}T00:00:00Z`);
      return !Number.isNaN(at) && new Date(at).toISOString().startsWith(later) ? later : undefined;
    };
    const wall = start.date ? undefined : wallOf(Date.parse(start.dateTime!), start.timeZone!);
    const length = start.date ? (Date.parse(end.date!) - Date.parse(start.date)) / DAY : Date.parse(end.dateTime!) - Date.parse(start.dateTime!);
    const instances: { id: string; fields: Fields }[] = [];
    for (let n = 0; n < 20_000 && instances.length < (count ?? Infinity); n++) {
      const date = nth(start.date ?? wall!.slice(0, 10), n);
      if (date === undefined) continue;
      const at = wall === undefined ? undefined : moment(date + wall.slice(10), start.timeZone!);
      // 20270330, or 20270331T035959Z.
      const key = (at === undefined ? date : `${new Date(at).toISOString().slice(0, 19)}Z`).replace(/[-:]/g, "");
      if (until !== undefined && key > until) break;
      const original: Time = at === undefined ? { date } : { ...start, dateTime: new Date(at).toISOString() };
      const last: Time = at === undefined ? { date: addDays(date, length) } : { ...end, dateTime: new Date(at + length).toISOString() };
      instances.push({ id: `${id}_${key}`, fields: { ...own, start: original, end: last, recurringEventId: id, originalStartTime: this.shown(original), iCalUID: own.iCalUID ?? `${id}@calendar.example.com` } });
    }
    return instances;
  }

  // v3/reference/events: a time has an offset, or names its zone; timeZone of a list
  // is "the time zone used in the response", which is the calendar's by default.
  private shown(time: Time): Time {
    if (!time.dateTime) return time;
    const at = Date.parse(time.dateTime);
    if (Number.isNaN(at)) return time;
    const { timeZone } = this.settings;
    return { dateTime: wallOf(at, timeZone) + offsetOf(at, timeZone), ...(time.timeZone && { timeZone: time.timeZone }) };
  }

  private itemOf(id: string, fields: Fields, version: number, updated: number): Item {
    const { timeZone } = this.settings;
    const [start, end] = [timeOf(fields, "start"), timeOf(fields, "end")];
    const at = (time: Time) => (time.date ? moment(`${time.date}T00:00:00`, timeZone) : Date.parse(time.dateTime!));
    const resource = {
      kind: "calendar#event",
      etag: `"${version}"`,
      id,
      status: "confirmed",
      // As in the answer that guides/recurringevents shows.
      htmlLink: `https://www.google.com/calendar/event?eid=${id}`,
      created: "2026-01-01T00:00:00.000Z",
      updated: new Date(updated).toISOString(),
      creator: { email: "robin@example.com" },
      organizer: { email: this.settings.id, displayName: "A made-up calendar", self: true },
      iCalUID: `${id}@calendar.example.com`,
      sequence: 0,
      reminders: { useDefault: true },
      // guides/event-types: "All events are returned with an eventType."
      eventType: "default",
      ...fields,
      start: this.shown(start),
      end: this.shown(end),
    };
    return { id, resource, from: at(start), to: at(end) };
  }
}

// Opaque to a client. Infinity becomes null on the way.
const writeToken = (kind: string, value: object) => btoa(JSON.stringify({ kind, ...value }));
function readToken(text: string, kind: string): Fields {
  try {
    const token = JSON.parse(atob(text)) as Fields;
    if (token.kind === kind) return token;
  } catch {
    // Not one of its own.
  }
  throw new Refused(400, "invalid", "Invalid Value");
}
