import { useEffect, useReducer } from "react";
import { act } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import type { AccessLevel } from "../../convex/lib/accessRules";
import { decideNote, isSameNote, maySeeNote, noteFinds, parseAddNote, parseChangeNote, type NoteFields } from "../../convex/lib/noteRules";
import { mayChooseWhoSees, type ShownTask, type Viewer } from "../../convex/lib/taskRules";
import type { Note, NoteList } from "../pages/openNote";
import { dana, kim, mia, theo } from "./taskBackend";

// The Notes of a made-up Family in memory, for the tests of their pages: who sees one and
// what they may do with it comes from the same rules as in the backend. As Convex does, it
// takes the changes of a page one after the other, and holds them back while there is no
// connection.

export type StoredNote = NoteFields & { _id: string; ownerId: string; version: number; changedAt: number; changedBy: string; key?: string; takenOffBy?: string };
const FAMILY = [dana, kim, theo, mia];

const START = {
  viewer: dana,
  signedIn: true,
  level: "act" as AccessLevel,
  notes: [] as StoredNote[],
  calls: [] as [string, unknown][],
  // Instead of the answer to a query, by its name: "loading", or an Error.
  answers: {} as Record<string, unknown>,
  // What the next change fails with.
  failure: null as Error | null,
  // It is made, and nobody hears of it.
  losesAnswer: false,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
  // A change waits for this.
  line: Promise.resolve() as Promise<void>,
};
export const kept = { ...START };
let made = 0;
let last: Promise<unknown> = Promise.resolve();
export function startNotes(notes: StoredNote[]) {
  made = 0;
  last = Promise.resolve();
  Object.assign(kept, { ...START, answers: {}, calls: [], notes, line: Promise.resolve() });
}

export const note = (_id: string, title: string, over: Partial<StoredNote> = {}): StoredNote => {
  const ownerId = over.ownerId ?? "dana";
  return { _id, title, text: "", shownTo: "everyone", ownerId, version: 1, changedAt: Date.now() - 2 * 60 * 60_000, changedBy: ownerId, ...over };
};

const listeners = new Set<() => void>();
export const refresh = () => act(() => listeners.forEach((again) => again()));
function useLive() {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, []);
}

const lastOn = new WeakMap<Promise<void>, Promise<unknown>>();
// Holds every change back from now on, until what it gives back is called.
export function holdLine(isLost = false): () => Promise<void> {
  let go = () => {};
  const line = new Promise<void>((resolve) => (go = resolve));
  kept.line = line;
  if (isLost) kept.connection = { isWebSocketConnected: false, connectionRetries: 2 };
  refresh();
  return async () => {
    kept.connection = START.connection;
    refresh();
    await act(async () => {
      go();
      await lastOn.get(line);
    });
  };
}

// What another Member does meanwhile: another version of a Note, or none of it any more.
export function elsewhere(_id: string, over: Partial<StoredNote> | null) {
  kept.notes = kept.notes.flatMap((one) => (one._id !== _id ? [one] : over ? [{ ...one, version: one.version + 1, changedBy: "kim", changedAt: Date.now(), ...over }] : []));
  refresh();
}

const viewerNow = (): Viewer => ({ kind: "member", memberId: kept.viewer._id, role: kept.viewer.role, level: kept.viewer.role === "parent" ? "act" : kept.level });
const named = (id: string) => FAMILY.filter((m) => m._id === id).map(({ _id, name, role }) => ({ _id, name, role }))[0];
const shown = ({ ownerId, shownTo }: StoredNote): ShownTask => ({ ownerId, ownerRole: named(ownerId)?.role, shownTo });
const seen = () => kept.notes.filter((one) => one.takenOffBy === undefined && maySeeNote(viewerNow(), shown(one)));
const NO_NOTE = "There is no such Note, or you may not open it";
const NO_CHANGES = "Access to Notes is See: no changes";

function answerOf(name: string, args: Record<string, unknown> = {}): unknown {
  if (name in kept.answers) return kept.answers[name] === "loading" ? undefined : kept.answers[name];
  if (name === "members:viewer") return kept.viewer;
  if (name === "members:list") return FAMILY;
  const isOff = viewerNow().level === "off";
  if (name === "notes:isShown") return !isOff;
  if (name.startsWith("notes:") && isOff) return new ConvexError("No Access to Notes");
  if (name === "notes:list") {
    return {
      notes: seen().map((one) => ({ _id: one._id, title: one.title, finds: noteFinds(one.text), shownTo: one.shownTo, owner: named(one.ownerId) })),
      takenOff: kept.notes.filter((one) => one.takenOffBy === kept.viewer._id).map((one) => ({ _id: one._id, ...(one.shownTo === "everyone" && { title: one.title }) })),
      add: decideNote(viewerNow()),
    } as unknown as NoteList;
  }
  if (name === "notes:note") {
    const one = seen().find(({ _id }) => _id === args.noteId);
    if (!one) return new ConvexError(NO_NOTE);
    const { _id, version, title, text, shownTo, changedAt } = one;
    return { _id, version, title, text, shownTo, owner: named(one.ownerId), changedAt, changedBy: named(one.changedBy), change: decideNote(viewerNow(), shown(one)), mayChooseWhoSees: mayChooseWhoSees(viewerNow(), shown(one)) } as unknown as Note;
  }
  // What the rest of the app asks for is not under test here.
  return undefined;
}

function apply(name: string, args: Record<string, unknown>): unknown {
  const by = kept.viewer._id;
  if (name === "notes:add") {
    const { key, ...fields } = parseAddNote(args);
    if (decideNote(viewerNow()) === "refuse") throw new ConvexError(NO_CHANGES);
    const there = kept.notes.find((one) => one.ownerId === by && one.key === key);
    if (there && there.takenOffBy === undefined && isSameNote(there, fields)) return { status: "applied", noteId: there._id };
    if (there) throw new ConvexError("This Note was added before, and was changed or deleted since. Look at your Notes before you add it again");
    if (decideNote(viewerNow()) === "propose") return { status: "proposed" };
    const noteId = `note${++made}`;
    kept.notes = [...kept.notes, note(noteId, fields.title, { ...fields, key, ownerId: by, changedAt: Date.now() })];
    return { status: "applied", noteId };
  }
  if (name === "notes:bringBack") {
    if (decideNote(viewerNow()) === "refuse") throw new ConvexError(NO_CHANGES);
    if (!kept.notes.some((one) => one._id === args.noteId && one.takenOffBy === by)) throw new ConvexError("This can no longer be brought back");
    kept.notes = kept.notes.map((one) => (one._id === args.noteId ? { ...one, takenOffBy: undefined } : one));
    return null;
  }
  const was = seen().find(({ _id }) => _id === args.noteId);
  if (!was) throw new ConvexError(NO_NOTE);
  const decision = decideNote(viewerNow(), shown(was));
  if (name === "notes:change" && decision !== "refuse" && isSameNote(was, parseChangeNote(args))) return { status: "applied" };
  if (was.version !== args.version) throw new ConvexError("This Note changed since. Look at it again");
  if (decision === "refuse") throw new ConvexError(NO_CHANGES);
  if (decision === "propose") return { status: "proposed" };
  const put = (next: StoredNote) => void (kept.notes = kept.notes.map((one) => (one === was ? next : one)));
  if (name === "notes:remove") put({ ...was, takenOffBy: by });
  else {
    const { title, text, shownTo } = parseChangeNote(args);
    put({ ...was, title, text, shownTo, version: was.version + 1, changedBy: by, changedAt: Date.now() });
  }
  return { status: "applied" };
}

type Query = Parameters<typeof getFunctionName>[0];
function send(mutation: Query, args: Record<string, unknown>): Promise<unknown> {
  const name = getFunctionName(mutation);
  kept.calls.push([name, args]);
  const run = Promise.all([last, kept.line]).then(() => {
    const { failure, losesAnswer } = kept;
    Object.assign(kept, { failure: null, losesAnswer: false });
    if (failure) throw failure;
    const answer = apply(name, args);
    // The page has what changed before the change is answered.
    refresh();
    if (losesAnswer) throw new Error("Server Error");
    return answer;
  });
  last = run.catch(() => {});
  lastOn.set(kept.line, last);
  return run;
}

// What takes the place of the module convex/react.
export const convexReact = {
  useConvexAuth: () => {
    useLive();
    return { isLoading: false, isAuthenticated: kept.signedIn };
  },
  useAction: () => async () => null,
  useConvex: () => ({ query: async () => undefined }),
  useQuery: (query: Query, args?: Record<string, unknown>) => {
    useLive();
    const answer = answerOf(getFunctionName(query), args);
    if (answer instanceof Error) throw answer;
    return answer;
  },
  useQueries: (queries: Record<string, { query: Query; args: Record<string, unknown> }>) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, answerOf(getFunctionName(query), args)]));
  },
  useMutation: (mutation: Query) => (args: Record<string, unknown>) => send(mutation, args),
  usePaginatedQuery: () => ({ results: [], status: "LoadingFirstPage", loadMore: () => {} }),
  useConvexConnectionState: () => {
    useLive();
    return kept.connection;
  },
};
