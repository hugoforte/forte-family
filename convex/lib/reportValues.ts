// The values of a Health Document (glossary): Lab Results, and the figures of a
// Body Scan, typed in from its file. Each is an Observation with the report it
// is from. They are saved together, as the lines of one form, in one
// transaction: all of them or none. healthAccess.ts says whose a caller may
// touch, and holds the tables.
//
// They count in no trend, Baseline or Alert: another lab measures in another
// way, and what is usual for a Member is not what is well (ADR-0012).
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import type { DocumentFields } from "./documentRules";
import { KEPT, NO_SUCH_RECORD, openDocument, putValues, readMemberValues, readValues, waitingAbout, type HealthDocument, type ReportValue } from "./healthAccess";
import { idOf, openProposal, recordHealthChange } from "./observations";
import { asObject, parseVersion } from "./parse";
import { applyOrPropose, EMPTIED_ARGS, type ProposalKind } from "./proposals";
import { MAX_VALUES, parseLine, sameLine, type ValueLine } from "./reportValueRules";

// Every line of the report as it is to be, and the values that the form opened
// with: each of those that has no line any more goes.
export type SaveValues = { documentId: string; seen: { id: string; version: number }[]; lines: ValueLine[] };

const KIND = "values.save";

function listOf(raw: unknown): unknown[] {
  if (!Array.isArray(raw)) throw new ConvexError("The values of a report are a list");
  if (raw.length > MAX_VALUES) throw new ConvexError(`A report has at most ${MAX_VALUES} values`);
  return raw;
}

function parse(raw: unknown): SaveValues {
  const o = asObject(raw);
  const documentId = idOf(o.documentId);
  const seen = listOf(o.seen).map((value) => {
    const { id, version } = asObject(value);
    return { id: idOf(id), version: parseVersion(version) };
  });
  const lines = listOf(o.lines).map((value) => {
    const line = asObject(value);
    const { name, result, unit, range } = parseLine(line);
    return { ...(line.id === undefined ? {} : { id: idOf(line.id) }), name, result, unit, range };
  });
  const known = lines.flatMap(({ id }) => (id === undefined ? [] : [id]));
  if (new Set(known).size < known.length || !known.every((id) => seen.some((value) => value.id === id))) throw new ConvexError(NO_SUCH_RECORD);
  return { documentId, seen, lines };
}

const lineOf = ({ _id, name, text, unit, rangeText }: ReportValue): ValueLine & { id: string } => ({ id: _id, name, result: text, unit, range: rangeText });

const save: ProposalKind<SaveValues> = {
  area: "health",
  operation: "edit",
  parse,
  check: async (ctx, { documentId, seen }, caller) => {
    const { document, member } = await openDocument(ctx, caller, documentId);
    if (document.status !== KEPT) throw new ConvexError("This report waits for a Parent. Its values can be typed in once a Parent said yes to it.");
    await requireAsSeen(ctx, document, seen);
    const isTheirOwn = member.role === "child" && caller.kind === "member" && caller.member._id === member._id;
    if (isTheirOwn && (await waitingAbout(ctx, document)).some(({ kind }) => kind === KIND)) {
      throw new ConvexError("You already sent the values of this report to a Parent. They wait for an answer.");
    }
  },
  summarize: async ({ documentId, seen }, ctx, caller) =>
    `${seen.length === 0 ? "Add" : "Change"} the values of a Health Document for ${(await openDocument(ctx, caller, documentId)).member.name}`,
  apply: async (ctx, { documentId, seen, lines }, proposer) => {
    const { document } = await openDocument(ctx, proposer, documentId);
    if (document.status !== KEPT) throw new ConvexError(NO_SUCH_RECORD);
    await requireAsSeen(ctx, document, seen);
    await recordHealthChange(ctx, proposer, await putValues(ctx, proposer, documentId, lines), "changed the values of a Health Document");
  },
};

// Nobody saves over values they did not see.
async function requireAsSeen(ctx: QueryCtx | MutationCtx, document: HealthDocument, seen: SaveValues["seen"]): Promise<void> {
  const now = await readValues(ctx, document);
  if (now.length !== seen.length || !now.every(({ _id, version }) => seen.some((value) => value.id === _id && value.version === version))) {
    throw new ConvexError("The values of this report changed since; look at them again");
  }
}

export const VALUE_CHANGES = { [KIND]: save } satisfies Record<string, ProposalKind<any>>;

// --- What the public functions do (health.ts), for any caller. --------------

const shown = (value: ReportValue) => ({ ...lineOf(value), version: value.version });

// The values of one Health Document, in the order they were typed, and what a
// Child asked to make of them that still waits.
export async function valuesOf(ctx: QueryCtx, caller: Caller, documentId: string) {
  const { document } = await openDocument(ctx, caller, documentId);
  const waiting = (await waitingAbout(ctx, document)).find(({ kind }) => kind === KIND);
  return {
    values: (await readValues(ctx, document)).map(shown),
    asked: waiting && { proposalId: waiting._id as Id<"proposals">, lines: parse(JSON.parse(waiting.args)).lines },
  };
}

// How many of one Member's values are given at most: 40 lines from each of 25
// reports.
export const MAX_MEMBER_VALUES = 1000;

// One Member's values from every report, those of the newest report first and
// each report's in the order they were typed, and whether there are older ones
// than these.
export async function memberValuesOf(ctx: QueryCtx, caller: Caller, memberId: string) {
  const found = await readMemberValues(ctx, caller, memberId, MAX_MEMBER_VALUES + 1);
  const newest = found.slice(0, MAX_MEMBER_VALUES);
  // Two reports of one day each stay together.
  const place = new Map([...new Set(newest.map(({ value }) => value.documentId))].map((documentId, i) => [documentId, i]));
  newest.sort((a, b) => place.get(a.value.documentId)! - place.get(b.value.documentId)! || a.value._creationTime - b.value._creationTime);
  return {
    values: newest.map(({ value, at }) => ({ ...lineOf(value), documentId: value.documentId, at })),
    more: found.length > MAX_MEMBER_VALUES,
  };
}

// What a waiting Proposal about the values of a report is about, for whoever
// decides it, and which file to open beside it. Null once nothing is left to
// show, as proposedDocument says it.
export async function proposedValuesOf(
  ctx: QueryCtx,
  caller: Caller,
  proposalId: string,
): Promise<{ documentId: string; document: DocumentFields; now: ValueLine[]; then: ValueLine[] } | null> {
  const proposal = await openProposal(ctx, caller, proposalId);
  if (proposal.kind !== KIND) throw new ConvexError(NO_SUCH_RECORD);
  if (proposal.args === EMPTIED_ARGS) return null;
  const { documentId, seen, lines } = parse(JSON.parse(proposal.args));
  const { document } = await openDocument(ctx, caller, documentId);
  await requireAsSeen(ctx, document, seen);
  const { kind, title, from, at } = document;
  return { documentId, document: { kind, title, from, at }, now: (await readValues(ctx, document)).map(lineOf), then: lines };
}

// A save that changes nothing makes no Proposal and no Activity.
export async function saveValues(ctx: MutationCtx, caller: Caller, args: unknown) {
  const { documentId, lines } = parse(args);
  const now = (await readValues(ctx, (await openDocument(ctx, caller, documentId)).document)).map(lineOf);
  if (now.length === lines.length && lines.every((line) => now.some((value) => value.id === line.id && sameLine(value, line)))) return { status: "unchanged" as const };
  return await applyOrPropose(ctx, caller, KIND, args);
}
