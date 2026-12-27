import { useEffect, useReducer } from "react";
import { act } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import type { Doc } from "../../convex/_generated/dataModel";
import type { AccessLevel } from "../../convex/lib/accessRules";
import { decideTask, maySeeTask, parseShownTo, parseTask, saysWhoSees, sortAtOf, type Viewer } from "../../convex/lib/taskRules";

// The Tasks of a made-up Family in memory, for the tests of the pages: who sees
// a Task and what they may do with it comes from the same rules as in the
// backend, and an answer changes on the page as a live one does.

const member = (_id: string, name: string, role: "parent" | "child") => ({ _id, name, role }) as unknown as Doc<"members">;
export const dana = member("dana", "Dana Marlowe", "parent");
export const kim = member("kim", "Kim Marlowe", "parent");
export const theo = member("theo", "Theo Marlowe", "child");
export const mia = member("mia", "Mia Marlowe", "child");
const FAMILY = [dana, kim, theo, mia];

type Subtask = { id: string; title: string; done: boolean };
export type Stored = {
  _id: string;
  title: string;
  ownerId: string;
  assigneeId?: string;
  dueDay?: number;
  dueMinutes?: number;
  timeZone?: string;
  shownTo?: string;
  notes?: string;
  subtasks: Subtask[];
  doneAt?: number;
  doneById?: string;
  version: number;
};
type Asked = Record<string, unknown> & { taskId: string; subtaskId?: string; done: boolean; version: number; whose: string; limit: number };

const START = {
  signedIn: true,
  viewer: dana,
  // Each Member's Access to Tasks, "act" where it is not said.
  levels: {} as Record<string, AccessLevel>,
  tasks: [] as Stored[],
  // Instead of the answer to a query, by its name: "loading", or an Error.
  answers: {} as Record<string, unknown>,
  calls: [] as [string, unknown][],
  // How long the list was asked for, in turn.
  limits: [] as number[],
  failure: null as Error | null,
  // A change waits for this, when a test sets it.
  answer: null as Promise<void> | null,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
};
export const backend = { ...START };
export const startBackend = (tasks: Stored[]) => Object.assign(backend, { ...START, levels: {}, answers: {}, calls: [], limits: [], tasks });

export const task = (_id: string, title: string, over: Partial<Stored> = {}): Stored => ({ _id, title, ownerId: "dana", assigneeId: "dana", shownTo: "everyone", subtasks: [], version: 1, ...over });

// Asked again by every query on the page, as live ones are.
const listeners = new Set<() => void>();
export const refresh = () => act(() => listeners.forEach((again) => again()));
function useLive() {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, []);
}

const roleOf = (id: string) => FAMILY.find((m) => m._id === id)?.role;
const viewerNow = (): Viewer => ({ kind: "member", memberId: backend.viewer._id, role: backend.viewer.role, level: backend.levels[backend.viewer._id] ?? "act" });
const seen = () => backend.tasks.filter((t) => maySeeTask(viewerNow(), { ...t, ownerRole: roleOf(t.ownerId) }));
const refused = () => new ConvexError("There is no such Task, or you may not open it");

function rowOf(t: Stored) {
  const named = (id?: string) => FAMILY.filter((m) => m._id === id).map(({ _id, name }) => ({ _id, name }))[0];
  const { _id, title, dueDay, dueMinutes, timeZone, shownTo, doneAt } = t;
  return {
    _id,
    createdAt: backend.tasks.indexOf(t),
    title,
    owner: named(t.ownerId),
    assignee: named(t.assigneeId),
    dueDay,
    dueMinutes,
    timeZone,
    shownTo,
    hasNotes: t.notes !== undefined,
    subtasksTotal: t.subtasks.length,
    subtasksDone: t.subtasks.filter(({ done }) => done).length,
    isDone: doneAt !== undefined,
    doneAt,
    doneBy: named(t.doneById)?.name,
    tick: decideTask(viewerNow(), { ask: "tick", ...t }),
  };
}

function listOf({ whose, limit }: Asked) {
  if (backend.limits.at(-1) !== limit) backend.limits.push(limit);
  const me = backend.viewer._id;
  const isMine = (t: Stored) => (t.assigneeId ?? t.ownerId) === me;
  const isHere = (t: Stored) => (whose === "mine" ? isMine(t) : !(isMine(t) && t.ownerId === me && t.shownTo === "owner"));
  const all = seen().filter(isHere).sort((a, b) => sortAtOf(a) - sortAtOf(b));
  const open = all.filter((t) => t.doneAt === undefined);
  return {
    tasks: open.slice(0, limit).map(rowOf),
    more: open.length > limit,
    done: all.filter((t) => t.doneAt !== undefined).reverse().map(rowOf),
    add: decideTask(viewerNow(), { ask: "add" }),
  };
}

function oneOf({ taskId }: Asked) {
  const t = seen().find(({ _id }) => _id === taskId);
  if (!t) return refused();
  const viewer = viewerNow();
  const ownerRole = roleOf(t.ownerId);
  return {
    ...rowOf(t),
    version: t.version,
    ownerRole,
    notes: t.notes,
    subtasks: t.subtasks,
    change: decideTask(viewer, { ask: "change", ...t, newAssigneeId: t.assigneeId }),
    remove: decideTask(viewer, { ask: "delete", ...t }),
    mayChooseWhoSees: saysWhoSees(viewer, { ownerId: t.ownerId, ownerRole }),
  };
}

function answerOf(name: string, args: Asked): unknown {
  if (name in backend.answers) return backend.answers[name] === "loading" ? undefined : backend.answers[name];
  if (name === "members:viewer") return backend.viewer;
  if (name === "members:list") return FAMILY;
  const isOff = viewerNow().level === "off";
  if (name === "tasks:isShown") return !isOff;
  if (name === "tasks:list") return isOff ? new ConvexError("No Access to Tasks") : listOf(args);
  if (name === "tasks:task") return isOff ? new ConvexError("No Access to Tasks") : oneOf(args);
  if (name === "chores:list") return { chores: [] };
  // What the rest of the app asks for is not under test here.
  return undefined;
}

let added = 0;
function apply(name: string, args: Asked): { status: "applied" | "proposed" } {
  const viewer = viewerNow();
  const me = backend.viewer._id;
  if (name === "tasks:add") {
    const fields = parseTask(args);
    const decision = decideTask(viewer, { ask: "add", assigneeId: fields.assigneeId });
    if (decision === "refuse") throw new ConvexError("You may not do this");
    if (decision === "propose") return { status: "proposed" };
    const subtasks = fields.subtasks.map(({ title }, i) => ({ id: `s${i}`, title, done: false }));
    backend.tasks = [...backend.tasks, { ...fields, _id: `added${++added}`, ownerId: me, shownTo: parseShownTo(args.shownTo), subtasks, version: 1 }];
    return { status: "applied" };
  }
  const t = seen().find(({ _id }) => _id === args.taskId);
  if (!t) throw refused();
  const put = (over: Partial<Stored> | null) => (backend.tasks = backend.tasks.flatMap((one) => (one._id !== t._id ? [one] : over ? [{ ...one, ...over }] : [])));
  if (name === "tasks:tick") {
    if (decideTask(viewer, { ask: "tick", ...t }) === "propose") return { status: "proposed" };
    if (args.subtaskId) put({ subtasks: t.subtasks.map((s) => (s.id === args.subtaskId ? { ...s, done: args.done } : s)) });
    // Whoever did it first stays the one who did.
    else if (args.done !== (t.doneAt !== undefined)) put(args.done ? { doneAt: Date.now(), doneById: me } : { doneAt: undefined, doneById: undefined });
    return { status: "applied" };
  }
  if (args.version !== t.version) throw new ConvexError("This Task changed since; look at it again");
  if (name === "tasks:remove") {
    if (decideTask(viewer, { ask: "delete", ...t }) === "propose") return { status: "proposed" };
    put(null);
    return { status: "applied" };
  }
  const { subtasks, ...fields } = parseTask(args);
  if (decideTask(viewer, { ask: "change", ...t, newAssigneeId: fields.assigneeId }) === "propose") return { status: "proposed" };
  const kept = subtasks.map(({ id, title }, i) => ({ id: id ?? `n${i}`, title, done: t.subtasks.find((s) => s.id === id)?.done ?? false }));
  put({ assigneeId: undefined, dueDay: undefined, dueMinutes: undefined, timeZone: undefined, notes: undefined, ...fields, subtasks: kept, ...(args.shownTo !== undefined && { shownTo: parseShownTo(args.shownTo) }), version: t.version + 1 });
  return { status: "applied" };
}

type Query = Parameters<typeof getFunctionName>[0];
type Queries = Record<string, { query: Query; args: Asked }>;

// What takes the place of the module convex/react.
export const convexReact = {
  useConvexAuth: () => {
    useLive();
    return { isLoading: false, isAuthenticated: backend.signedIn };
  },
  useAction: () => async () => null,
  useQuery: (query: Query, args: Asked) => {
    useLive();
    const answer = answerOf(getFunctionName(query), args);
    if (answer instanceof Error) throw answer;
    return answer;
  },
  // It hands an Error over rather than throwing it.
  useQueries: (queries: Queries) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, answerOf(getFunctionName(query), args)]));
  },
  usePaginatedQuery: () => ({ results: [], status: "LoadingFirstPage", loadMore: () => {} }),
  useMutation: (mutation: Query) => async (args: Asked) => {
    const name = getFunctionName(mutation);
    backend.calls.push([name, args]);
    await backend.answer;
    if (backend.failure) throw backend.failure;
    const result = apply(name, args);
    // The page has what changed before the change is answered.
    refresh();
    return result;
  },
  useConvexConnectionState: () => {
    useLive();
    return backend.connection;
  },
};
