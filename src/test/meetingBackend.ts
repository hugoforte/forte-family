import { useEffect, useReducer } from "react";
import { act } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import type { AccessLevel } from "../../convex/lib/accessRules";
import { PARTS, type Part } from "../../convex/lib/familyMeetingRules";
import { isForEveryone, isTheirs, mayClear, mayDo, maySee, movedBy, parseAgendaItem, parseMeetingTime, versionAfter, type AgendaMove, type Deed, type MeetingTime, type ShownTo, type Viewer } from "../../convex/lib/meetingRules";
import type { Agenda, Ask, Days } from "../pages/openAgenda";
import { answerOfHeld, changeHeld, type Held, type OfMeetings, type StoredAction, type StoredItem, type StoredLine, type StoredMeeting } from "./heldMeeting";
import { dana, kim, mia, theo } from "./taskBackend";

// The agenda of a made-up Family in memory, for the tests of its pages: who sees what and
// who may do what comes from the same rules as in the backend. As Convex does, it takes
// the changes of a page one after the other, and holds them back while there is no
// connection.

export type Stored = { key: string; text: string; shownTo: string; status: string; addedBy?: string; version: number };
type StoredAsk = Ask & { by: string; key?: string };
const FAMILY = [dana, kim, theo, mia];

const START = {
  viewer: theo,
  signedIn: true,
  level: "act" as AccessLevel,
  items: [] as Stored[],
  asks: [] as StoredAsk[],
  // Whose Items a Parent deleted, until they read it.
  takenOff: [] as (string | undefined)[],
  days: undefined as Days | undefined,
  // The Meetings themselves (heldMeeting.ts).
  meetings: [] as StoredMeeting[],
  dealt: [] as StoredItem[],
  lines: [] as StoredLine[],
  // The Tasks that came of them, and the Access of the viewer to Tasks.
  actions: [] as StoredAction[],
  // The same of the Parents' Meetings.
  parents: { meetings: [], dealt: [], lines: [], actions: [] } as OfMeetings,
  tasksLevel: "act" as AccessLevel,
  // What the Standing Items answer, and those that a Parent turned off.
  week: {} as Partial<Record<Part, unknown>>,
  off: [] as Part[],
  calls: [] as [string, unknown][],
  // The queries that a page asked, by their names.
  asked: [] as string[],
  // The days for which it asked what is due.
  daysAsked: [] as unknown[],
  // Instead of the answer to a query, by its name: "loading", or an Error.
  answers: {} as Record<string, unknown>,
  // What the next change fails with.
  failure: null as Error | null,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
  // A change waits for this.
  line: Promise.resolve() as Promise<void>,
};
export const agenda = { ...START };
let made = 0;
let last: Promise<unknown> = Promise.resolve();
export function startAgenda(items: Stored[], over: Partial<typeof START> = {}) {
  made = 0;
  last = Promise.resolve();
  Object.assign(agenda, { ...START, answers: {}, calls: [], asked: [], daysAsked: [], asks: [], takenOff: [], line: Promise.resolve(), items, ...over });
}
export const stored = (key: string, text: string, over: Partial<Stored> = {}): Stored => ({ key, text, shownTo: "everyone", status: "open", version: 1, ...over });

const listeners = new Set<() => void>();
export const refresh = () => act(() => listeners.forEach((again) => again()));
function useLive() {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, []);
}

// Holds every change back from now on, until what it gives back is called.
export function holdLine(isLost = false): () => Promise<void> {
  let go = () => {};
  agenda.line = new Promise<void>((resolve) => (go = resolve));
  if (isLost) agenda.connection = { isWebSocketConnected: false, connectionRetries: 2 };
  refresh();
  return async () => {
    agenda.connection = START.connection;
    refresh();
    await act(async () => {
      go();
      await last;
    });
  };
}

// What another Member does meanwhile, on their own phone.
export function elsewhere(key: string, over: Partial<Stored> | null) {
  agenda.items = agenda.items.flatMap((one) => (one.key !== key ? [one] : over ? [{ ...one, ...over, version: one.version + 1 }] : []));
  refresh();
}
export function set(over: Partial<typeof START>) {
  Object.assign(agenda, over);
  refresh();
}

const viewerNow = (): Viewer => ({ memberId: agenda.viewer._id, role: agenda.viewer.role, level: agenda.viewer.role === "parent" ? "act" : agenda.level });

function shown(row: Stored) {
  const viewer = viewerNow();
  const [may, isYours] = [mayDo(viewer, row), isTheirs(viewer, row)];
  const from = viewer.role === "parent" && !isYours && row.status === "open" && !isForEveryone(row) ? FAMILY.find(({ _id }) => _id === row.addedBy)?.name : undefined;
  return { key: row.key, text: row.text, isYours, may, ...(may.length > 0 && { version: row.version }), ...(row.status === "apart" && { isApart: true as const }), ...(from && { from }) };
}
const inOrder = () => [...agenda.items].sort((a, b) => (a.key < b.key ? -1 : 1)).filter((row) => maySee(viewerNow(), row));

function agendaNow(): Agenda {
  const { level, role, memberId } = viewerNow();
  return {
    ...(agenda.days && { days: agenda.days }),
    maySetDay: role === "parent",
    add: level === "see" ? "refuse" : level === "suggest" ? "propose" : "allow",
    open: inOrder().filter((row) => isForEveryone(row) && row.status === "open").map(shown),
    first: inOrder().filter((row) => !isForEveryone(row)).map(shown),
    asks: agenda.asks.filter(({ by }) => by === memberId).map(({ by: _by, key: _key, ...ask }) => ask),
    ...(agenda.takenOff.includes(memberId) && { takenOff: true }),
  } as Agenda;
}

// A Child reads that there is no such Meeting, whatever they ask.
const ofParents = (): Held => {
  if (agenda.viewer.role !== "parent") throw new ConvexError("There is no such Meeting");
  return { ...agenda.parents, items: agenda.items, tasksLevel: agenda.tasksLevel, childOf: (id) => FAMILY.find(({ _id, role }) => _id === id && role === "child")?.name };
};
function changeOfParents(what: string, args: Sent): unknown {
  const held = ofParents();
  const answer = changeHeld(held, viewerNow(), what, args as never);
  const { meetings, dealt, lines, actions, items } = held;
  Object.assign(agenda, { items, parents: { meetings, dealt, lines, actions } });
  return answer;
}

function answerOf(name: string, args: Record<string, unknown> = {}): unknown {
  if (name in agenda.answers) return agenda.answers[name] === "loading" ? undefined : agenda.answers[name];
  if (name === "members:viewer") return agenda.viewer;
  if (name === "members:list") return FAMILY;
  if (name === "meetings:isShown") return viewerNow().level !== "off";
  if (!/^(meetings|familyMeeting|parentsMeeting|meetingParts):/.test(name)) return undefined;
  if (viewerNow().level === "off") return new ConvexError("No Access to Meetings");
  const [module, what] = name.split(":");
  if (name === "meetingParts:settings") return agenda.viewer.role === "parent" ? { off: agenda.off } : new ConvexError(ONLY_A_PARENT);
  if (module === "meetingParts") return agenda.off.includes(what as Part) ? null : (agenda.week[what as Part] ?? null);
  if (module !== "meetings") {
    try {
      return answerOfHeld(module === "parentsMeeting" ? ofParents() : agenda, viewerNow(), (id) => FAMILY.find(({ _id }) => _id === id)?.name, what, args);
    } catch (err) {
      return err;
    }
  }
  if (name === "meetings:agenda") return agendaNow();
  if (name === "meetings:talked") return { items: inOrder().filter(({ status }) => status === "talked").map(shown), more: false };
  if (name === "meetings:asked") {
    const ask = agenda.asks.find(({ proposalId }) => proposalId === args.proposalId);
    return ask ? { kind: ask.kind, text: ask.text, shownTo: ask.shownTo, ...(ask.was && { was: ask.was }) } : new ConvexError("This Proposal is not about the agenda, or was decided already");
  }
  return undefined;
}

type Sent = { key: string; version: number; deed: AgendaMove; text: string; shownTo: ShownTo; proposalId: string; day: number; isLeftOut: boolean } & MeetingTime;
function apply(name: string, args: Sent): unknown {
  const viewer = viewerNow();
  const what = name.slice("meetings:".length);
  if (what === "takeBackAsk") {
    if (!agenda.asks.some(({ proposalId }) => proposalId === args.proposalId)) throw new ConvexError("This Proposal was answered already");
    agenda.asks = agenda.asks.filter(({ proposalId }) => proposalId !== args.proposalId);
    return { status: "takenBack" };
  }
  if (what === "sawTakenOff") {
    agenda.takenOff = agenda.takenOff.filter((by) => by !== viewer.memberId);
    return { status: "applied" };
  }
  if (what === "setDay" || what === "clearDay") {
    if (args.version !== (agenda.days?.version ?? 0)) throw new ConvexError("The day of the Family Meeting changed since. Look at it again");
    agenda.days = what === "clearDay" ? undefined : ({ ...parseMeetingTime(args), leftOut: [], version: args.version + 1 } as unknown as Days);
    return { status: "applied" };
  }
  if (what === "leaveOut") {
    const rest = agenda.days!.leftOut.filter((day) => day !== args.day);
    agenda.days = { ...agenda.days!, leftOut: args.isLeftOut ? [...rest, args.day] : rest };
    return { status: "applied" };
  }
  if (viewer.level === "see") throw new ConvexError("No Access to change this");
  const ask = (asked: Omit<StoredAsk, "proposalId" | "by">) => {
    agenda.asks = [...agenda.asks, { ...asked, proposalId: `ask${++made}`, by: viewer.memberId } as StoredAsk];
    return { status: "proposed" };
  };
  if (what === "clearAgents") {
    const seen = (args as unknown as { items: { key: string; version: number }[] }).items;
    agenda.items = agenda.items.filter((row) => !seen.some(({ key, version }) => key === row.key && version === row.version && mayClear(row, mayDo(viewer, row))));
    return { status: "applied" };
  }
  if (what === "add") {
    const fields = parseAgendaItem(args);
    if (viewer.level === "suggest") return ask({ kind: "add", ...fields });
    agenda.items = [...agenda.items, stored(`new${++made}`, fields.text, { shownTo: fields.shownTo, addedBy: viewer.memberId })];
    return { status: "applied" };
  }
  const was = agenda.items.find(({ key }) => key === args.key);
  if (!was || !maySee(viewer, was)) throw new ConvexError("This is not on the agenda any more");
  if (was.version !== args.version) throw new ConvexError("This changed since. Look at it again");
  const deed: Deed = what === "move" ? args.deed : (what as Deed);
  if (!mayDo(viewer, was).includes(deed)) throw new ConvexError("That cannot be done with it now");
  if (viewer.level === "suggest") return deed === "change" ? ask({ kind: "change", key: was.key, ...parseAgendaItem(args), was: was.text }) : ask({ kind: "takeOff", key: was.key, text: was.text, shownTo: was.shownTo });
  if (deed === "settle") agenda.takenOff = [...agenda.takenOff, was.addedBy];
  const next = deed === "takeOff" ? null : deed === "change" ? { ...was, ...parseAgendaItem(args) } : movedBy(was, deed as AgendaMove);
  agenda.items = agenda.items.flatMap((one) => (one !== was ? [one] : next ? [{ ...next, version: versionAfter(was, next.text !== was.text) }] : []));
  return { status: "applied" };
}

const ONLY_A_PARENT = "Only a Parent chooses what the Family Meeting shows";
function changePart({ part, isOn }: { part: Part; isOn: boolean }): unknown {
  if (agenda.viewer.role !== "parent") throw new ConvexError(ONLY_A_PARENT);
  agenda.off = [...agenda.off.filter((one) => one !== part), ...(isOn ? [] : [part])];
  return { status: "applied" };
}
function changeOfFamily(what: string, args: Sent): unknown {
  const held: Held = Object.assign(agenda, { hasWeek: PARTS.some((part) => agenda.week[part] && !agenda.off.includes(part)) });
  return changeHeld(held, viewerNow(), what, args as never);
}

type Query = Parameters<typeof getFunctionName>[0];
function send(mutation: Query, args: Sent): Promise<unknown> {
  const name = getFunctionName(mutation);
  agenda.calls.push([name, args]);
  const run = Promise.all([last, agenda.line]).then(() => {
    const { failure } = agenda;
    agenda.failure = null;
    if (failure) throw failure;
    const [module, what] = name.split(":");
    const answer = module === "meetings" ? apply(name, args) : module === "familyMeeting" ? changeOfFamily(what, args) : module === "parentsMeeting" ? changeOfParents(what, args) : module === "meetingParts" ? changePart(args as never) : null;
    // The page has what changed before the change is answered.
    refresh();
    return answer;
  });
  last = run.catch(() => {});
  return run;
}

// What takes the place of the module convex/react.
export const convexReact = {
  useConvexAuth: () => {
    useLive();
    return { isLoading: false, isAuthenticated: agenda.signedIn };
  },
  useAction: () => async () => null,
  useConvex: () => ({ query: async () => undefined }),
  useQuery: (query: Query, args?: Record<string, unknown> | "skip") => {
    useLive();
    if (args === "skip") return undefined;
    agenda.asked.push(getFunctionName(query));
    const answer = answerOf(getFunctionName(query), args);
    if (answer instanceof Error) throw answer;
    return answer;
  },
  useQueries: (queries: Record<string, { query: Query; args?: Record<string, unknown> }>) => {
    useLive();
    return Object.fromEntries(
      Object.entries(queries).map(([key, { query, args }]) => {
        agenda.asked.push(getFunctionName(query));
        if (args?.day !== undefined) agenda.daysAsked.push(args.day);
        return [key, answerOf(getFunctionName(query), args)];
      }),
    );
  },
  useMutation: (mutation: Query) => (args: Sent) => send(mutation, args),
  usePaginatedQuery: () => ({ results: [], status: "LoadingFirstPage", loadMore: () => {} }),
  useConvexConnectionState: () => {
    useLive();
    return agenda.connection;
  },
};
