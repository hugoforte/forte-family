// Health Documents (glossary): a Lab Report or a Body Scan, kept as a file with
// what a Member typed about it. Adding, changing and deleting one are kinds of
// change for applyOrPropose, as for Visits (visits.ts). healthAccess.ts says
// whose a caller may touch, and holds the table and the files.
//
// All that a summary, the Activity or an error says of one is that it is a
// Health Document: its title says what was tested.
import { ConvexError } from "convex/values";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import { keptFile, MAX_FILE, MB, parseDocument, sameDocument, type DocumentFields } from "./documentRules";
import {
  changeDocument,
  deleteDocument,
  dropWaitingDocument,
  keepDocument,
  KEPT,
  NO_SUCH_RECORD,
  openDocument,
  openHealthOf,
  readDocuments,
  readRoom,
  readValues,
  readWaiting,
  storeDocument,
  takeBackWaiting,
  waitingAbout,
  type HealthDocument,
} from "./healthAccess";
import { idOf, openProposal, recordHealthChange } from "./observations";
import { asObject, parseVersion } from "./parse";
import { applyOrPropose, EMPTIED_ARGS, type ProposalKind } from "./proposals";

// What a caller should send. The public functions take a change unchecked
// (health.ts says why), so it is unknown here until it is parsed below.
export type AddDocument = DocumentFields & { memberId: string; file: ArrayBuffer };
export type AboutDocument = { documentId: string; version: number };
export type EditDocument = DocumentFields & AboutDocument;

// One that waits for a Parent changes no more: the Parent decides about what
// the Child sent. And a Child asks about each of theirs once at a time, as
// about a Visit.
async function askedOnce(ctx: MutationCtx, args: AboutDocument, caller: Caller): Promise<void> {
  const { document, member } = await openDocument(ctx, caller, args.documentId, args.version);
  const isTheirOwn = member.role === "child" && caller.kind === "member" && caller.member._id === member._id;
  if (document.status !== KEPT && !isTheirOwn) throw new ConvexError("This report waits for a Parent. Decide about it in Proposals first.");
  if (document.status !== KEPT || (isTheirOwn && (await waitingAbout(ctx, document)).some(({ kind }) => Object.hasOwn(DOCUMENT_CHANGES, kind)))) {
    throw new ConvexError("You already asked a Parent about this report. It waits for their answer.");
  }
}

const parseAbout = (raw: unknown): AboutDocument => {
  const o = asObject(raw);
  return { documentId: idOf(o.documentId), version: parseVersion(o.version) };
};
const forWhom = async (ctx: MutationCtx, caller: Caller, { documentId }: AboutDocument) => (await openDocument(ctx, caller, documentId)).member.name;

// The file is stored already, and waits (addDocument below). Approved, or made
// by a Parent, it is kept; declined or taken back, it is gone (dropFileOf).
const add: ProposalKind<AboutDocument> = {
  area: "health",
  operation: "add",
  parse: parseAbout,
  summarize: async (args, ctx, caller) => `Add a Health Document for ${await forWhom(ctx, caller, args)}`,
  apply: async (ctx, { documentId, version }, proposer) => {
    await recordHealthChange(ctx, proposer, await keepDocument(ctx, proposer, documentId, version), "added a Health Document");
  },
};

const edit: ProposalKind<EditDocument> = {
  area: "health",
  operation: "edit",
  parse: (raw) => ({ ...parseAbout(raw), ...parseDocument(asObject(raw)) }),
  check: askedOnce,
  summarize: async (args, ctx, caller) => `Change a Health Document for ${await forWhom(ctx, caller, args)}`,
  apply: async (ctx, { documentId, version, ...fields }, proposer) => {
    await recordHealthChange(ctx, proposer, await changeDocument(ctx, proposer, documentId, version, fields), "changed a Health Document");
  },
};

const remove: ProposalKind<AboutDocument> = {
  area: "health",
  operation: "delete",
  parse: parseAbout,
  check: askedOnce,
  summarize: async (args, ctx, caller) => `Delete a Health Document for ${await forWhom(ctx, caller, args)}`,
  apply: async (ctx, { documentId, version }, proposer) => {
    await recordHealthChange(ctx, proposer, await deleteDocument(ctx, proposer, documentId, version), "deleted a Health Document");
  },
};

export const DOCUMENT_CHANGES = { "document.add": add, "document.edit": edit, "document.delete": remove } satisfies Record<string, ProposalKind<any>>;

// Takes away the file that a Proposal asked to add, once a Parent declined it
// (proposals.ts) or the Child took it back (healthAsks.ts).
export async function dropFileOf(ctx: MutationCtx, proposal: Doc<"proposals">): Promise<void> {
  if (proposal.kind !== "document.add" || proposal.args === EMPTIED_ARGS) return;
  await dropWaitingDocument(ctx, parseAbout(JSON.parse(proposal.args)).documentId);
}

// --- What the public functions do (health.ts), for any caller. --------------

const fieldsOf = ({ kind, title, from, at }: DocumentFields): DocumentFields => ({ kind, title, from, at });
// What the app gets of one: never where its file is stored.
const shown = (document: HealthDocument) => ({
  _id: document._id,
  ...fieldsOf(document),
  isPicture: document.contentType !== "application/pdf",
  isWaiting: document.status !== KEPT,
  version: document.version,
});

// Below this the page says how much is left for the Family. Above it, only that
// there is room, since every file fits: a number that went down by three would
// tell the other Parent that someone just kept a file.
const SAYS_ROOM_BELOW = MAX_FILE;

// One Member's Health Documents, newest first, and the room for more.
export async function listDocuments(ctx: QueryCtx, caller: Caller, memberId: string) {
  const documents = (await readDocuments(ctx, caller, memberId)).map(shown);
  const { bytes } = await readRoom(ctx);
  return {
    documents,
    // In whole MB, so that no file can be told by its size.
    megabytesLeft: bytes < SAYS_ROOM_BELOW ? Math.floor(bytes / MB) : undefined,
    // A preview or a dev deployment is no place for a real report.
    isMadeUpOnly: env.ALLOW_DEMO_SEED === "true",
  };
}

export async function documentOf(ctx: QueryCtx, caller: Caller, documentId: string) {
  return shown((await openDocument(ctx, caller, documentId)).document);
}

// Where the file of a Health Document is, for the one function that reads it
// for the caller (health.file). It never leaves the backend.
export async function fileOf(ctx: QueryCtx, caller: Caller, documentId: string): Promise<{ storageId: Id<"_storage">; contentType: string }> {
  const { storageId, contentType } = (await openDocument(ctx, caller, documentId)).document;
  return { storageId, contentType };
}

// What a Child asked for that waits for a Parent, oldest first, as askedVisits
// gives it for Visits.
export type DocumentAsk = { proposalId: Id<"proposals">; ask: "add" | "change" | "delete"; documentId: string; then?: DocumentFields };
export async function askedDocuments(ctx: QueryCtx, caller: Caller, memberId: string): Promise<DocumentAsk[]> {
  return (await readWaiting(ctx, caller, memberId)).flatMap(({ _id: proposalId, kind, args }): DocumentAsk[] => {
    if (!Object.hasOwn(DOCUMENT_CHANGES, kind)) return [];
    const raw: unknown = JSON.parse(args);
    const { documentId } = parseAbout(raw);
    if (kind === "document.edit") return [{ proposalId, ask: "change", documentId, then: fieldsOf(edit.parse(raw)) }];
    return [{ proposalId, ask: kind === "document.add" ? "add" : "delete", documentId }];
  });
}

// What a waiting Proposal about a Health Document is about, as proposedVisit
// says it of one about a Visit, and which one, to open its file.
export async function proposedDocument(ctx: QueryCtx, caller: Caller, proposalId: string): Promise<{ documentId: string; now?: DocumentFields; then?: DocumentFields; values: number } | null> {
  const proposal = await openProposal(ctx, caller, proposalId);
  if (!Object.hasOwn(DOCUMENT_CHANGES, proposal.kind)) throw new ConvexError(NO_SUCH_RECORD);
  if (proposal.args === EMPTIED_ARGS) return null;
  const raw: unknown = JSON.parse(proposal.args);
  const { documentId, version } = parseAbout(raw);
  const { document } = await openDocument(ctx, caller, documentId, version);
  const now = fieldsOf(document);
  // How many values go with it, or get its new day.
  const values = (await readValues(ctx, document)).length;
  if (proposal.kind === "document.add") return { documentId, then: now, values };
  return proposal.kind === "document.edit" ? { documentId, now, then: fieldsOf(edit.parse(raw)), values } : { documentId, now, values };
}

// The file, its row and, for a Child, the Proposal are stored in one
// transaction, or none of them is: there is no upload that nobody saved, and no
// link to upload to that someone else could use.
export async function addDocument(ctx: MutationCtx, caller: Caller, args: unknown) {
  const o = asObject(args);
  const memberId = idOf(o.memberId);
  // Whoever may not open this Health hears nothing about the file.
  await openHealthOf(ctx, caller, memberId);
  const { documentId, version } = await storeDocument(ctx, caller, memberId, parseDocument(o), keptFile(o.file));
  return await applyOrPropose(ctx, caller, "document.add", { documentId, version });
}

// A save that changes nothing makes no Proposal and no Activity.
export async function editDocument(ctx: MutationCtx, caller: Caller, args: unknown) {
  const parsed = edit.parse(args);
  const { document } = await openDocument(ctx, caller, parsed.documentId, parsed.version);
  if (sameDocument(document, parsed)) return { status: "unchanged" as const };
  return await applyOrPropose(ctx, caller, "document.edit", args);
}

// A Child takes back a report that still waits, as if it had not been sent: the
// same as healthAsks.ts, for one that is open on the page.
export async function takeBackDocument(ctx: MutationCtx, caller: Caller, args: unknown): Promise<{ status: "takenBack" }> {
  const { documentId, version } = parseAbout(args);
  await recordHealthChange(ctx, caller, await takeBackWaiting(ctx, caller, documentId, version), "took back a Health Document that waited");
  return { status: "takenBack" };
}

export async function removeDocument(ctx: MutationCtx, caller: Caller, args: unknown) {
  return await applyOrPropose(ctx, caller, "document.delete", args);
}
