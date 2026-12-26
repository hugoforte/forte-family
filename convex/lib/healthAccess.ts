// The only way to a Health table (ADR-0012). In Health, Access to the Area is
// half the question: every function here also asks whether the caller may open
// this one Member's Health, before it reads or writes a record.
// healthAccess.test.ts fails when any other file names a Health table.
//
// A record that is Shared opens in one other way, by its share (below). No
// function that opens a Member's Health looks at shares, so one record shared
// opens no more than itself.
//
// One answer for no: a record that is someone else's, is gone or never was
// gives the same refusal, so nobody learns that it exists. So does the Health
// of a removed Member, which stays in the database and opens for nobody.
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { FilterBuilder, NamedTableInfo, PaginationOptions, PaginationResult } from "convex/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { DataModel, Doc, Id } from "../_generated/dataModel";
import { MAX_MEMBERS } from "../members";
import { levelFor, requireAccess, type Caller } from "./access";
import { MAX_DOCUMENTS, MAX_FAMILY, MAX_WAITING, MB, type DocumentFields, type KeptFile } from "./documentRules";
import type { Schedule } from "./medicationRules";
import { OBSERVATION_KINDS, type ObservationFields } from "./observationRules";
import { EMPTIED_ARGS, MAX_WAITING_PER_PROPOSER } from "./proposals";
import { readResult, sameLine, VALUE_KIND, type ValueLine } from "./reportValueRules";
import type { AddShare, SharedWhat } from "./shareRules";
import type { VisitFields } from "./visitRules";

// Every table that holds Health. A new one is added here, or its test fails.
export const HEALTH_TABLES = ["observations", "visits", "medications", "doses", "doseCorrections", "doseReminders", "healthDocuments", "healthShares"] as const;

export const NO_SUCH_RECORD = "There is no such Health record, or you may not open it";

// Who may open whose: a Member their own, and a Parent a Child's (ADR-0010).
// Never a Parent the other Parent's.
function mayOpen(member: Doc<"members">, of: Doc<"members">): boolean {
  return member._id === of._id || (member.role === "parent" && of.role === "child");
}

// No Agent gets in, whatever its Access: what one reads leaves the Family for
// good.
function requireNoAgent(caller: Caller): Extract<Caller, { kind: "member" }> {
  if (caller.kind !== "member") throw new ConvexError("No Agent has Access to Health yet");
  return caller;
}

// Everyone whose Health the caller may open: themselves first, then the rest
// by name. Nobody for a Member whose Access to Health is Off.
export async function healthPeople(ctx: QueryCtx | MutationCtx, asking: Caller): Promise<Doc<"members">[]> {
  const caller = requireNoAgent(asking);
  if ((await levelFor(ctx, caller, "health")) === "off") return [];
  const me = caller.member;
  const others = (await ctx.db.query("members").take(MAX_MEMBERS)).filter((m) => m._id !== me._id && mayOpen(me, m));
  return [me, ...others.sort((a, b) => a.name.localeCompare(b.name))];
}

// The Member whose Health the caller asked for, once they may open it.
export async function openHealthOf(ctx: QueryCtx | MutationCtx, asking: Caller, memberId: string): Promise<Doc<"members">> {
  const caller = requireNoAgent(asking);
  await requireAccess(ctx, caller, "health", "read");
  const id = ctx.db.normalizeId("members", memberId);
  const member = id ? await ctx.db.get("members", id) : null;
  if (!member || !mayOpen(caller.member, member)) throw new ConvexError(NO_SUCH_RECORD);
  return member;
}

// An Observation that a Member typed of their own, or a Connector brought. One
// from a report has the lab's words as well (schema.ts): it is no part of the
// lists, the trends and the Baselines, and opens as no record of theirs.
export type OwnObservation = Doc<"observations"> & { value: number };
const isOwn = (o: Doc<"observations">): o is OwnObservation => o.text === undefined && o.value !== undefined;
// The same within a query, so that one from a report takes no place in it.
const hasNoText = (q: FilterBuilder<NamedTableInfo<DataModel, "observations">>) => q.eq(q.field("text"), undefined);

// One Member's Observations, newest first, of one kind or of all.
export async function readObservations(
  ctx: QueryCtx,
  caller: Caller,
  memberId: string,
  kind: string | undefined,
  paginationOpts: PaginationOptions,
): Promise<PaginationResult<OwnObservation>> {
  const member = await openHealthOf(ctx, caller, memberId);
  const table = ctx.db.query("observations");
  const rows =
    kind === undefined
      ? table.withIndex("by_member_at", (q) => q.eq("memberId", member._id))
      : table.withIndex("by_member_kind_at", (q) => q.eq("memberId", member._id).eq("kind", kind));
  const result = await rows.order("desc").filter(hasNoText).paginate(paginationOpts);
  return { ...result, page: result.page.filter(isOwn) };
}

// One Member's Observations of one kind since a time, oldest first and at most
// `limit` of them. Where there are more, the time is cut into `limit` equal
// parts and each part gives its newest one, so what is left out is spread
// evenly and no end of the time is missing. It reads at most twice as many as
// it gives, however many there are. `every` is how long a part is, in
// milliseconds, when some were left out.
export async function readSince(
  ctx: QueryCtx,
  caller: Caller,
  memberId: string,
  kind: string,
  since: number,
  limit: number,
): Promise<{ found: OwnObservation[]; every?: number }> {
  const member = await openHealthOf(ctx, caller, memberId);
  const newestFirst = (from: number, before: number) =>
    ctx.db
      .query("observations")
      .withIndex("by_member_kind_at", (q) => q.eq("memberId", member._id).eq("kind", kind).gte("at", from).lt("at", before))
      .order("desc")
      .filter(hasNoText);
  const newest = await newestFirst(since, Number.MAX_SAFE_INTEGER).take(limit + 1);
  if (newest.length <= limit) return { found: newest.reverse().filter(isOwn) };
  const every = Math.ceil((newest[0].at + 1 - since) / limit);
  const parts = await Promise.all(Array.from({ length: limit }, (_, i) => newestFirst(since + i * every, since + (i + 1) * every).first()));
  return { found: parts.filter((o) => o !== null).filter(isOwn), every };
}

// One Member's newest Observation of each of these kinds, in their order. A
// kind that has none is left out.
export async function readNewest(ctx: QueryCtx, caller: Caller, memberId: string, kinds: string[]): Promise<OwnObservation[]> {
  const member = await openHealthOf(ctx, caller, memberId);
  const newest = await Promise.all(
    kinds.map((kind) =>
      ctx.db
        .query("observations")
        .withIndex("by_member_kind_at", (q) => q.eq("memberId", member._id).eq("kind", kind))
        .order("desc")
        .filter(hasNoText)
        .first(),
    ),
  );
  return newest.filter((o) => o !== null).filter(isOwn);
}

// One Observation and whose it is. With a version, as the caller saw it then:
// only someone who may open it hears that it changed.
export async function openObservation(
  ctx: QueryCtx | MutationCtx,
  caller: Caller,
  observationId: string,
  version?: number,
): Promise<{ observation: OwnObservation; member: Doc<"members"> }> {
  const id = ctx.db.normalizeId("observations", observationId);
  const observation = id ? await ctx.db.get("observations", id) : null;
  // Asked about nobody when there is none, for the same refusals in the same order.
  const member = await openHealthOf(ctx, caller, observation?.memberId ?? "");
  if (!observation || !isOwn(observation)) throw new ConvexError(NO_SUCH_RECORD);
  if (version !== undefined && observation.version !== version) {
    throw new ConvexError("That Observation changed since; look at it again");
  }
  return { observation, member };
}

export async function insertObservation(
  ctx: MutationCtx,
  caller: Caller,
  memberId: string,
  fields: ObservationFields & { kind: string },
): Promise<Doc<"members">> {
  const member = await openHealthOf(ctx, caller, memberId);
  await ctx.db.insert("observations", { ...fields, memberId: member._id, version: 1 });
  return member;
}

export async function changeObservation(
  ctx: MutationCtx,
  caller: Caller,
  observationId: string,
  version: number,
  fields: ObservationFields,
): Promise<{ observation: OwnObservation; member: Doc<"members"> }> {
  const opened = await openObservation(ctx, caller, observationId, version);
  await ctx.db.patch("observations", opened.observation._id, {
    at: fields.at,
    value: fields.value,
    second: fields.second,
    version: opened.observation.version + 1,
  });
  await emptyStaleProposals(ctx, opened.observation);
  return opened;
}

export async function deleteObservation(
  ctx: MutationCtx,
  caller: Caller,
  observationId: string,
  version: number,
): Promise<{ observation: OwnObservation; member: Doc<"members"> }> {
  const opened = await openObservation(ctx, caller, observationId, version);
  await ctx.db.delete("observations", opened.observation._id);
  await emptyStaleProposals(ctx, opened.observation);
  return opened;
}

// One Member's Visits before a time, newest first.
export async function readVisits(ctx: QueryCtx, caller: Caller, memberId: string, before: number, paginationOpts: PaginationOptions): Promise<PaginationResult<Doc<"visits">>> {
  const member = await openHealthOf(ctx, caller, memberId);
  return await ctx.db
    .query("visits")
    .withIndex("by_member_at", (q) => q.eq("memberId", member._id).lt("at", before))
    .order("desc")
    .paginate(paginationOpts);
}

// One Member's Visits from a time on, soonest first, at most `limit` of them.
export async function readVisitsSince(ctx: QueryCtx, caller: Caller, memberId: string, since: number, limit: number): Promise<Doc<"visits">[]> {
  const member = await openHealthOf(ctx, caller, memberId);
  return await ctx.db
    .query("visits")
    .withIndex("by_member_at", (q) => q.eq("memberId", member._id).gte("at", since))
    .take(limit);
}

// One Visit and whose it is, as openObservation does it.
export async function openVisit(ctx: QueryCtx | MutationCtx, caller: Caller, visitId: string, version?: number): Promise<{ visit: Doc<"visits">; member: Doc<"members"> }> {
  const id = ctx.db.normalizeId("visits", visitId);
  const visit = id ? await ctx.db.get("visits", id) : null;
  const member = await openHealthOf(ctx, caller, visit?.memberId ?? "");
  if (!visit) throw new ConvexError(NO_SUCH_RECORD);
  if (version !== undefined && visit.version !== version) throw new ConvexError("That Visit changed since; look at it again");
  return { visit, member };
}

export async function insertVisit(ctx: MutationCtx, caller: Caller, memberId: string, fields: VisitFields): Promise<Doc<"members">> {
  const member = await openHealthOf(ctx, caller, memberId);
  await ctx.db.insert("visits", { ...fields, memberId: member._id, version: 1 });
  return member;
}

export async function changeVisit(ctx: MutationCtx, caller: Caller, visitId: string, version: number, { kind, with: who, at, note }: VisitFields): Promise<Doc<"members">> {
  const { visit, member } = await openVisit(ctx, caller, visitId, version);
  await ctx.db.patch("visits", visit._id, { kind, with: who, at, note, version: visit.version + 1 });
  await emptyStaleProposals(ctx, visit);
  return member;
}

export async function deleteVisit(ctx: MutationCtx, caller: Caller, visitId: string, version: number): Promise<Doc<"members">> {
  const { visit, member } = await openVisit(ctx, caller, visitId, version);
  await ctx.db.delete("visits", visit._id);
  await dropSharesOf(ctx, visit, "visit");
  await emptyStaleProposals(ctx, visit);
  return member;
}

// --- Health Documents, and their files. A file is stored and deleted here
// alone, in the transaction that writes or deletes its row, so neither is ever
// there without the other. No function gives out a link to one: whoever has a
// link of Convex's can open the file, signed in or not (documentFiles.test.ts).

export type HealthDocument = Doc<"healthDocuments">;
// Its status, once no Parent has to answer about it any more. Until then a
// Child's new one is "waiting".
export const KEPT = "kept";
const WAITING = "waiting";

// How much more the Family can keep. It counts every file, whoever's and
// waiting ones too, and gives out no more than the sum.
export async function readRoom(ctx: QueryCtx | MutationCtx): Promise<{ bytes: number }> {
  // All of them, also so that of two uploads at once the second one is counted
  // again after the first.
  const all = await ctx.db.query("healthDocuments").take(MAX_DOCUMENTS);
  if (all.length >= MAX_DOCUMENTS) return { bytes: 0 };
  return { bytes: Math.max(0, MAX_FAMILY - all.reduce((sum, { size }) => sum + size, 0)) };
}

// One Member's Health Documents, newest first, those that wait too.
export async function readDocuments(ctx: QueryCtx | MutationCtx, caller: Caller, memberId: string): Promise<HealthDocument[]> {
  const member = await openHealthOf(ctx, caller, memberId);
  return await ctx.db
    .query("healthDocuments")
    .withIndex("by_member_at", (q) => q.eq("memberId", member._id))
    .order("desc")
    .take(MAX_DOCUMENTS);
}

// One Health Document and whose it is, as openObservation does it.
export async function openDocument(ctx: QueryCtx | MutationCtx, caller: Caller, documentId: string, version?: number): Promise<{ document: HealthDocument; member: Doc<"members"> }> {
  const id = ctx.db.normalizeId("healthDocuments", documentId);
  const document = id ? await ctx.db.get("healthDocuments", id) : null;
  const member = await openHealthOf(ctx, caller, document?.memberId ?? "");
  if (!document) throw new ConvexError(NO_SUCH_RECORD);
  if (version !== undefined && document.version !== version) throw new ConvexError("That report changed since; look at it again");
  return { document, member };
}

// Stores a file with its row, waiting until keepDocument.
export async function storeDocument(ctx: MutationCtx, caller: Caller, memberId: string, fields: DocumentFields, file: KeptFile): Promise<{ documentId: Id<"healthDocuments">; version: number }> {
  if (caller.kind === "familyAgent") throw new ConvexError(NO_SUCH_RECORD);
  const theirs = await readDocuments(ctx, caller, memberId);
  const member = await openHealthOf(ctx, caller, memberId);
  const size = file.bytes.length;
  const isChild = caller.member.role === "child";
  const waiting = theirs.reduce((sum, other) => (other.status === WAITING ? sum + other.size : sum), 0);
  if (isChild && waiting + size > MAX_WAITING) throw new ConvexError(TOO_MUCH_WAITS);
  if (size > (await readRoom(ctx)).bytes) throw new ConvexError(isChild ? NO_ROOM_CHILD : NO_ROOM);
  const storageId = await ctx.storage.store(new Blob([file.bytes], { type: file.contentType }));
  // The same file a second time, say after a save that nobody saw end.
  const contentOf = async (id: Id<"_storage">) => (await ctx.db.system.get(id))?.sha256;
  const content = await contentOf(storageId);
  for (const other of theirs) {
    if (other.size === size && (await contentOf(other.storageId)) === content) throw new ConvexError("This file is already here: look for it in the list");
  }
  const version = 1;
  const documentId = await ctx.db.insert("healthDocuments", {
    ...fields,
    memberId: member._id,
    storageId,
    contentType: file.contentType,
    size,
    status: WAITING,
    uploadedById: caller.member._id,
    version,
  });
  return { documentId, version };
}
export const NO_ROOM = `There is no room left for this file. The whole Family can keep ${MAX_FAMILY / MB} MB of reports, those you cannot see too. Delete one that is no longer needed, or answer one that waits in Proposals.`;
export const NO_ROOM_CHILD = "There is no room left for this file. Ask a Parent to make some.";
export const TOO_MUCH_WAITS = "Your reports that wait for a Parent are as much as you can send for now. Send this one after a Parent has answered.";

export async function keepDocument(ctx: MutationCtx, caller: Caller, documentId: string, version: number): Promise<Doc<"members">> {
  const { document, member } = await openDocument(ctx, caller, documentId, version);
  await ctx.db.patch("healthDocuments", document._id, { status: KEPT });
  return member;
}

export async function changeDocument(ctx: MutationCtx, caller: Caller, documentId: string, version: number, { kind, title, from, at }: DocumentFields): Promise<Doc<"members">> {
  const { document, member } = await openDocument(ctx, caller, documentId, version);
  await ctx.db.patch("healthDocuments", document._id, { kind, title, from, at, version: document.version + 1 });
  // Its values are of its day.
  if (at !== document.at) for (const value of await readValues(ctx, document)) await ctx.db.patch("observations", value._id, { at });
  // What a Child typed in from its file stays true under another title.
  await emptyStaleProposals(ctx, document, (proposal) => !proposal.kind.startsWith("values."));
  return member;
}

// Its file and its values go with it, the file from the storage too.
export async function deleteDocument(ctx: MutationCtx, caller: Caller, documentId: string, version: number): Promise<Doc<"members">> {
  const { document, member } = await openDocument(ctx, caller, documentId, version);
  await deleteWithFile(ctx, document);
  await emptyStaleProposals(ctx, document);
  return member;
}

// A Child takes back a file of their own that no Parent has answered yet: its
// file, its row and the question go at once, so that nobody approves it.
export async function takeBackWaiting(ctx: MutationCtx, asking: Caller, documentId: string, version: number): Promise<Doc<"members">> {
  const caller = requireNoAgent(asking);
  const { document, member } = await openDocument(ctx, caller, documentId, version);
  if (document.status !== WAITING) throw new ConvexError("A Parent has said yes to this report by now. Ask to delete it instead.");
  if (caller.member._id !== member._id || member.role !== "child") throw new ConvexError("This report waits for a Parent. Decide about it in Proposals.");
  for (const proposal of await waitingAbout(ctx, document)) await ctx.db.delete("proposals", proposal._id);
  await deleteWithFile(ctx, document);
  return member;
}

// One that a Parent declined, or whose Member left the Family before an answer.
// The Parent who decides was asked for by then (proposals.ts).
export async function dropWaitingDocument(ctx: MutationCtx, documentId: string): Promise<void> {
  const id = ctx.db.normalizeId("healthDocuments", documentId);
  const document = id ? await ctx.db.get("healthDocuments", id) : null;
  if (document?.status === WAITING) await deleteWithFile(ctx, document);
}

async function deleteWithFile(ctx: MutationCtx, document: HealthDocument): Promise<void> {
  // Convex throws for a file that is not there, as after a restore without
  // files: the row still has to go.
  if (await ctx.db.system.get(document.storageId)) await ctx.storage.delete(document.storageId);
  for (const { _id } of await rowsFrom(ctx, document)) await ctx.db.delete("observations", _id);
  await dropSharesOf(ctx, document, "document");
  await ctx.db.delete("healthDocuments", document._id);
}

// The Observations that are from a Health Document, in the order they were
// written. Only for one that was opened above.
const rowsFrom = async (ctx: QueryCtx | MutationCtx, document: HealthDocument): Promise<Doc<"observations">[]> =>
  await ctx.db
    .query("observations")
    .withIndex("by_document", (q) => q.eq("documentId", document._id))
    .collect();

// A value that was typed in from a Health Document: an Observation of a kind of
// its own, with the lab's words. It goes with its report.
export type ReportValue = Doc<"observations"> & { documentId: string; name: string; text: string };
const isFromReport = (o: Doc<"observations">): o is ReportValue => o.kind === VALUE_KIND && o.documentId !== undefined && o.name !== undefined && o.text !== undefined;

// The values of one Health Document, in the order they were typed. Only for one
// that was opened above.
export async function readValues(ctx: QueryCtx | MutationCtx, document: HealthDocument): Promise<ReportValue[]> {
  return (await rowsFrom(ctx, document)).filter(isFromReport).filter(({ memberId }) => memberId === document.memberId);
}

// One Member's values from every report of theirs, at most `limit`, those of
// the newest report first, each with the day of its report.
export async function readMemberValues(ctx: QueryCtx, caller: Caller, memberId: string, limit: number): Promise<{ value: ReportValue; at: number }[]> {
  const member = await openHealthOf(ctx, caller, memberId);
  const days = new Map<string, number>((await readDocuments(ctx, caller, memberId)).map(({ _id, at }) => [_id, at]));
  const rows = await ctx.db
    .query("observations")
    .withIndex("by_member_kind_at", (q) => q.eq("memberId", member._id).eq("kind", VALUE_KIND))
    .order("desc")
    .take(limit);
  return rows.filter(isFromReport).flatMap((value) => {
    const at = days.get(value.documentId);
    return at === undefined ? [] : [{ value, at }];
  });
}

// Makes the values of a Health Document these: a line with an id is one that is
// there, one without is new, and what has no line goes.
export async function putValues(ctx: MutationCtx, caller: Caller, documentId: string, lines: ValueLine[]): Promise<Doc<"members">> {
  const { document, member } = await openDocument(ctx, caller, documentId);
  const now = await readValues(ctx, document);
  for (const value of now) if (!lines.some(({ id }) => id === value._id)) await ctx.db.delete("observations", value._id);
  for (const line of lines) {
    const { name, result, unit, range } = line;
    const { text, value } = readResult(result);
    const fields = { name, text, value, unit, rangeText: range };
    const there = now.find(({ _id }) => _id === line.id);
    if (!there) await ctx.db.insert("observations", { ...fields, memberId: member._id, kind: VALUE_KIND, at: document.at, documentId: document._id, version: 1 });
    else if (!sameLine({ name: there.name, result: there.text, unit: there.unit, range: there.rangeText }, line)) {
      await ctx.db.patch("observations", there._id, { ...fields, version: there.version + 1 });
    }
  }
  await emptyStaleProposals(ctx, document, (proposal) => proposal.kind.startsWith("values."));
  return member;
}

// What other files may hold of these tables, once it was opened here.
export type Medication = Doc<"medications">;
export type Dose = Doc<"doses">;
export type DoseCorrection = Doc<"doseCorrections">;

// How many Medications one Member takes at most, and how many stopped ones are
// read.
export const MAX_MEDICATIONS = 50;
// How many Doses go with a Medication that is deleted. Convex writes at most
// 16,000 records in one change, and this is 3 years of 6 a day.
export const MAX_DOSES_DELETED = 7000;

// One Member's Medications: those they take in the order they were added, and
// those stopped since a time, the last one first.
export async function readMedications(ctx: QueryCtx, caller: Caller, memberId: string, stoppedSince: number): Promise<{ taken: Doc<"medications">[]; stopped: Doc<"medications">[] }> {
  const member = await openHealthOf(ctx, caller, memberId);
  const [taken, stopped] = await Promise.all([
    ctx.db
      .query("medications")
      .withIndex("by_member_stopped", (q) => q.eq("memberId", member._id).eq("stoppedAt", undefined))
      .take(MAX_MEDICATIONS),
    ctx.db
      .query("medications")
      .withIndex("by_member_stopped", (q) => q.eq("memberId", member._id).gte("stoppedAt", stoppedSince))
      .order("desc")
      .take(MAX_MEDICATIONS + 1),
  ]);
  return { taken, stopped };
}

// Every Medication of one Member, also each that was stopped, however long ago:
// a few for each year. For what was due then, so all of them count.
export async function readAllMedications(ctx: QueryCtx, caller: Caller, memberId: string): Promise<Doc<"medications">[]> {
  const member = await openHealthOf(ctx, caller, memberId);
  return await ctx.db
    .query("medications")
    .withIndex("by_member_stopped", (q) => q.eq("memberId", member._id))
    .collect();
}

// One Medication and whose it is, as openObservation does it.
export async function openMedication(ctx: QueryCtx | MutationCtx, caller: Caller, medicationId: string, version?: number): Promise<{ medication: Doc<"medications">; member: Doc<"members"> }> {
  const id = ctx.db.normalizeId("medications", medicationId);
  const medication = id ? await ctx.db.get("medications", id) : null;
  const member = await openHealthOf(ctx, caller, medication?.memberId ?? "");
  if (!medication) throw new ConvexError(NO_SUCH_RECORD);
  if (version !== undefined && medication.version !== version) throw new ConvexError("That Medication changed since; look at it again");
  return { medication, member };
}

// Whose it would be, once there is room for one more.
export async function roomForMedication(ctx: QueryCtx | MutationCtx, caller: Caller, memberId: string): Promise<Doc<"members">> {
  const member = await openHealthOf(ctx, caller, memberId);
  const taken = await ctx.db
    .query("medications")
    .withIndex("by_member_stopped", (q) => q.eq("memberId", member._id).eq("stoppedAt", undefined))
    .take(MAX_MEDICATIONS);
  if (taken.length >= MAX_MEDICATIONS) throw new ConvexError(`A Member has at most ${MAX_MEDICATIONS} Medications; stop one first`);
  return member;
}

export async function insertMedication(
  ctx: MutationCtx,
  caller: Caller,
  memberId: string,
  fields: Pick<Doc<"medications">, "name" | "schedules">,
): Promise<{ medicationId: Id<"medications">; member: Doc<"members"> }> {
  const member = await roomForMedication(ctx, caller, memberId);
  return { medicationId: await ctx.db.insert("medications", { ...fields, memberId: member._id, version: 1 }), member };
}

export async function changeMedication(
  ctx: MutationCtx,
  caller: Caller,
  medicationId: string,
  version: number,
  change: Partial<Pick<Doc<"medications">, "name" | "schedules" | "stoppedAt">>,
): Promise<Doc<"members">> {
  const { medication, member } = await openMedication(ctx, caller, medicationId, version);
  await ctx.db.patch("medications", medication._id, { ...change, version: medication.version + 1 });
  await emptyStaleProposals(ctx, medication);
  return member;
}

// Its Doses go with it, and what was corrected or asked about them.
export async function deleteMedication(ctx: MutationCtx, caller: Caller, medicationId: string, version: number): Promise<Doc<"members">> {
  const { medication, member } = await openMedication(ctx, caller, medicationId, version);
  const doses = await ctx.db
    .query("doses")
    .withIndex("by_medication_due", (q) => q.eq("medicationId", medication._id))
    .take(MAX_DOSES_DELETED + 1);
  const corrections = await ctx.db
    .query("doseCorrections")
    .withIndex("by_medication_dose_at", (q) => q.eq("medicationId", medication._id))
    .take(MAX_DOSES_DELETED + 1);
  if (doses.length + corrections.length > MAX_DOSES_DELETED) throw new ConvexError("That Medication has too many Doses to delete at once; stop it instead");
  for (const { _id } of corrections) await ctx.db.delete("doseCorrections", _id);
  for (const dose of doses) await ctx.db.delete("doses", dose._id);
  await ctx.db.delete("medications", medication._id);
  await dropSharesOf(ctx, medication, "medication");
  await emptyStaleProposals(ctx, medication);
  const gone = new Set<unknown>(doses.map(({ _id }) => _id));
  for (const proposal of await waitingOf(ctx, member._id)) if (gone.has(recordOf(proposal))) await ctx.db.patch("proposals", proposal._id, { args: EMPTIED_ARGS });
  return member;
}

// The marked Doses of one Medication that were due from one instant on and
// before another. Only for a Medication that was opened or read above.
export async function readDosesDue(ctx: QueryCtx | MutationCtx, medication: Doc<"medications">, from: number, until: number): Promise<Doc<"doses">[]> {
  return await ctx.db
    .query("doses")
    .withIndex("by_medication_due", (q) => q.eq("medicationId", medication._id).gte("dueAt", from).lt("dueAt", until))
    .collect();
}

// The Doses of one Medication that were taken as needed, newest first: those
// from a time on, at most `limit`, and always the last one. And the mark that
// was taken back last, among those that are newer.
export async function readDosesAsNeeded(ctx: QueryCtx | MutationCtx, medication: Doc<"medications">, from: number, limit: number): Promise<{ found: Doc<"doses">[]; takenBack?: Doc<"doses"> }> {
  const found: Doc<"doses">[] = [];
  let takenBack: Doc<"doses"> | undefined;
  const newestFirst = ctx.db
    .query("doses")
    .withIndex("by_medication_due", (q) => q.eq("medicationId", medication._id).eq("dueAt", undefined))
    .order("desc");
  for await (const dose of newestFirst) {
    if (dose.status !== "taken") {
      if (!takenBack || dose.at > takenBack.at) takenBack = dose;
      continue;
    }
    if (found.length > 0 && dose.at < from) break;
    found.push(dose);
    if (found.length >= limit) break;
  }
  return { found, takenBack };
}

// The Doses of one Medication that were taken as needed from one instant on and
// before another. Such a row is made when the Dose is marked, and changes only
// when that is taken back, so when it was made finds it in the index.
export async function readDosesTaken(ctx: QueryCtx, medication: Doc<"medications">, from: number, until: number): Promise<Doc<"doses">[]> {
  const rows = await ctx.db
    .query("doses")
    .withIndex("by_medication_due", (q) => q.eq("medicationId", medication._id).eq("dueAt", undefined).gte("_creationTime", from).lt("_creationTime", until))
    .collect();
  return rows.filter((dose) => dose.status === "taken");
}

// One marked Dose, and whose it is.
export async function openDose(ctx: QueryCtx | MutationCtx, caller: Caller, doseId: string): Promise<Doc<"doses">> {
  const id = ctx.db.normalizeId("doses", doseId);
  const dose = id ? await ctx.db.get("doses", id) : null;
  await openHealthOf(ctx, caller, dose?.memberId ?? "");
  if (!dose) throw new ConvexError(NO_SUCH_RECORD);
  return dose;
}

// Marks a Dose, in the row it has or in a new one.
export async function putDose(ctx: MutationCtx, by: Id<"members">, medication: Doc<"medications">, dose: Doc<"doses"> | undefined, mark: { dueAt?: number; amount?: string; status: string }): Promise<void> {
  const marked = { status: mark.status, amount: mark.amount, at: Date.now(), byId: by };
  if (dose) await ctx.db.patch("doses", dose._id, marked);
  else await ctx.db.insert("doses", { memberId: medication.memberId, medicationId: medication._id, dueAt: mark.dueAt, ...marked });
}

// When a Dose was, for its corrections (schema.ts).
const doseAtOf = ({ dueAt, _creationTime }: Doc<"doses">): number => dueAt ?? _creationTime;

// The corrections of one Medication's Doses from one instant on and before
// another, by Dose and the oldest first. Only for a Medication that was opened
// or read above.
export async function readCorrections(ctx: QueryCtx | MutationCtx, medicationId: Id<"medications">, from: number, until: number): Promise<Map<Id<"doses">, DoseCorrection[]>> {
  const rows = await ctx.db
    .query("doseCorrections")
    .withIndex("by_medication_dose_at", (q) => q.eq("medicationId", medicationId).gte("doseAt", from).lt("doseAt", until))
    .collect();
  const found = new Map<Id<"doses">, DoseCorrection[]>();
  for (const row of rows.sort((a, b) => a._creationTime - b._creationTime)) found.set(row.doseId, [...(found.get(row.doseId) ?? []), row]);
  return found;
}

// Those of one Dose that was opened or read above.
export async function readCorrectionsOf(ctx: QueryCtx | MutationCtx, dose: Doc<"doses">): Promise<DoseCorrection[]> {
  const at = doseAtOf(dose);
  return (await readCorrections(ctx, dose.medicationId, at, at + 1)).get(dose._id) ?? [];
}

// Adds one, and leaves the mark as it is. What a Child asked about the same
// Dose can no longer be answered.
export async function putCorrection(ctx: MutationCtx, by: Id<"members">, dose: Doc<"doses">, status: string): Promise<void> {
  await ctx.db.insert("doseCorrections", { memberId: dose.memberId, medicationId: dose.medicationId, doseId: dose._id, doseAt: doseAtOf(dose), status, at: Date.now(), byId: by });
  await emptyStaleProposals(ctx, dose);
}

// The name of whoever marked a Dose or corrected it, for someone who may open it.
export async function whoMarked(ctx: QueryCtx, caller: Caller, { byId }: Pick<Doc<"doses">, "byId">): Promise<{ name?: string; isMe: boolean }> {
  const member = await ctx.db.get("members", byId);
  return { name: member?.name, isMe: caller.kind === "member" && caller.member._id === byId };
}

// --- Reminders of Doses. No caller asks for these: a job does, or a change to
// a Medication that was opened above. They give out no more than ids and times
// (lib/doseReminders.ts), and a Medication only to work out its next Dose.

export type DoseReminder = Doc<"doseReminders">;
// For the arguments of a job, which names no Health table itself.
export const medicationIdValidator = v.id("medications");
type NextDose = Pick<DoseReminder, "at" | "jobId">;

// The Reminder of one Medication, or null while its Reminders are off.
export async function readReminder(ctx: QueryCtx | MutationCtx, medicationId: Id<"medications">): Promise<DoseReminder | null> {
  return await ctx.db
    .query("doseReminders")
    .withIndex("by_medication", (q) => q.eq("medicationId", medicationId))
    .first();
}

// One Member's Reminders that are set for a time before this one.
export async function readRemindersUntil(ctx: MutationCtx, memberId: Id<"members">, until: number): Promise<DoseReminder[]> {
  return await ctx.db
    .query("doseReminders")
    .withIndex("by_member_at", (q) => q.eq("memberId", memberId).gte("at", 0).lt("at", until))
    .collect();
}

export async function readAllReminders(ctx: MutationCtx): Promise<DoseReminder[]> {
  return await ctx.db.query("doseReminders").collect();
}

// The Medication that a Reminder is about.
export async function reminded(ctx: MutationCtx, medicationId: Id<"medications">): Promise<Medication | null> {
  return await ctx.db.get("medications", medicationId);
}

export async function putReminder(ctx: MutationCtx, medication: Medication, reminder: DoseReminder | null, next: NextDose): Promise<void> {
  if (reminder) await moveReminder(ctx, reminder, next);
  else await ctx.db.insert("doseReminders", { memberId: medication.memberId, medicationId: medication._id, ...next });
}

export async function moveReminder(ctx: MutationCtx, reminder: DoseReminder, next: NextDose): Promise<void> {
  await ctx.db.patch("doseReminders", reminder._id, next);
}

export async function dropReminder(ctx: MutationCtx, reminder: DoseReminder): Promise<void> {
  await ctx.db.delete("doseReminders", reminder._id);
}

type RecordOf = { _id: Id<"observations"> | Id<"visits"> | Id<"medications"> | Id<"doses"> | Id<"healthDocuments">; memberId: Id<"members"> };

// A waiting Proposal about a record that has changed or gone can never be
// applied, so what it asked for is emptied at once. It stays in the queue for
// a Parent to decline.
async function emptyStaleProposals(ctx: MutationCtx, record: RecordOf, isStale = (_: Doc<"proposals">) => true): Promise<void> {
  for (const proposal of (await waitingOf(ctx, record.memberId)).filter((proposal) => recordOf(proposal) === record._id && isStale(proposal))) {
    await ctx.db.patch("proposals", proposal._id, { args: EMPTIED_ARGS });
  }
}

// The waiting Proposals about one Member's Health that still ask for
// something, oldest first. Only the Member themselves ever proposes a change
// to their own record: a Parent makes theirs directly, and no Agent gets in.
async function waitingOf(ctx: QueryCtx | MutationCtx, memberId: Id<"members">): Promise<Doc<"proposals">[]> {
  const waiting = await ctx.db
    .query("proposals")
    .withIndex("by_proposer_status", (q) => q.eq("proposerKind", "member").eq("proposerId", memberId).eq("status", "pending"))
    .take(MAX_WAITING_PER_PROPOSER);
  return waiting.filter((proposal) => proposal.area === "health" && proposal.args !== EMPTIED_ARGS);
}

// Those that ask for a change to one record. To share it changes nothing of it.
export async function waitingAbout(ctx: QueryCtx | MutationCtx, record: RecordOf): Promise<Doc<"proposals">[]> {
  return (await waitingOf(ctx, record.memberId)).filter((proposal) => recordOf(proposal) === record._id && !asksToShare(proposal));
}
export const asksToShare = ({ kind }: Pick<Doc<"proposals">, "kind">): boolean => kind.startsWith("share.");
function recordOf(proposal: Doc<"proposals">): unknown {
  const { observationId, visitId, medicationId, doseId, documentId, of } = JSON.parse(proposal.args) as Record<string, unknown>;
  return observationId ?? visitId ?? medicationId ?? doseId ?? documentId ?? of;
}

// Those of one Member whose Health the caller may open.
export async function readWaiting(ctx: QueryCtx, caller: Caller, memberId: string): Promise<Doc<"proposals">[]> {
  return await waitingOf(ctx, (await openHealthOf(ctx, caller, memberId))._id);
}

// --- Sharing. A share is about one kind of Observation or one record, and one
// Member it is shared with. It opens to that Member alone, and only what
// partOf gives of it: to read, by the share's own id, through the functions
// below. Whoever shares a record is its Owner. A Parent shares nothing of a
// Child's: the Child asks, and a Parent says yes.

export type Share = Doc<"healthShares">;
// For the arguments of a job, which names no Health table itself.
export const shareIdValidator = v.id("healthShares");

// How many shares one Member has at most, and how many shared with them are read.
export const MAX_SHARES = 200;
export const MAX_SHARED_WITH = 500;

// All that another Member reads of what is Shared: a Visit without its note, a
// Medication without its marks and Reminders, and a Health Document without
// what was typed in from its file. Of a kind, readShared gives the values.
export type Seen =
  | { what: "kind"; kind: string }
  | { what: "visit"; kind: string; with: string; at: number }
  | { what: "medication"; name: string; schedules: Schedule[]; stoppedAt?: number }
  | { what: "document"; kind: string; title: string; from?: string; at: number };
type Part = { seen: Seen; version?: number; file?: { storageId: Id<"_storage">; contentType: string } };

// What there is of a Member's to share under this name, or null.
async function partOf(ctx: QueryCtx | MutationCtx, ownerId: Id<"members">, what: string, of: string): Promise<Part | null> {
  if (what === "kind") return Object.hasOwn(OBSERVATION_KINDS, of) ? { seen: { what, kind: of } } : null;
  if (what === "visit") {
    const id = ctx.db.normalizeId("visits", of);
    const visit = id && (await ctx.db.get("visits", id));
    if (!visit || visit.memberId !== ownerId) return null;
    return { seen: { what, kind: visit.kind, with: visit.with, at: visit.at }, version: visit.version };
  }
  if (what === "medication") {
    const id = ctx.db.normalizeId("medications", of);
    const medication = id && (await ctx.db.get("medications", id));
    if (!medication || medication.memberId !== ownerId) return null;
    const { name, schedules, stoppedAt, version } = medication;
    // As it is taken now, or from a day ahead: not how it was before, nor when
    // that ended.
    const now = Date.now();
    const current = schedules.filter(({ until }) => until === undefined || until > now);
    const shown = stoppedAt === undefined && current.length > 0 ? current : schedules.slice(-1);
    return { seen: { what, name, schedules: shown.map((schedule) => (schedule.from <= now ? { ...schedule, from: 0 } : schedule)), stoppedAt }, version };
  }
  if (what === "document") {
    const id = ctx.db.normalizeId("healthDocuments", of);
    const document = id && (await ctx.db.get("healthDocuments", id));
    if (!document || document.memberId !== ownerId || document.status !== KEPT) return null;
    const { kind, title, from, at, version, storageId, contentType } = document;
    return { seen: { what, kind, title, from, at }, version, file: { storageId, contentType } };
  }
  return null;
}

const hasHealth = async (ctx: QueryCtx | MutationCtx, member: Doc<"members">): Promise<boolean> => (await levelFor(ctx, { kind: "member", member }, "health")) !== "off";

// The job that a share names, and that job while the share holds by it.
async function jobOf(ctx: QueryCtx | MutationCtx, share: Share) {
  const id = share.jobId ? ctx.db.system.normalizeId("_scheduled_functions", share.jobId) : null;
  return id ? await ctx.db.system.get(id) : null;
}
async function holdOf(ctx: QueryCtx | MutationCtx, share: Share) {
  const job = await jobOf(ctx, share);
  return job && job.state.kind === "pending" ? job : null;
}

// Whether the other Member sees it now, and if not, why. A share rests while
// either of the two has no Access to Health: one whose Owner can neither see
// nor stop it opens nothing.
export type ShareState = "seen" | "takenOff" | "restored" | "theirAccessIsOff" | "ownersAccessIsOff";
async function stateOf(ctx: QueryCtx | MutationCtx, share: Share, owner: Doc<"members">, other: Doc<"members">): Promise<ShareState> {
  if (share.jobId === undefined) return "takenOff";
  if (!(await holdOf(ctx, share))) return "restored";
  if (!(await hasHealth(ctx, owner))) return "ownersAccessIsOff";
  return (await hasHealth(ctx, other)) ? "seen" : "theirAccessIsOff";
}

// What one share opens to the Member it is shared with, or null.
async function openedBy(ctx: QueryCtx, me: Doc<"members">, share: Share | null): Promise<{ share: Share; owner: Doc<"members">; part: Part } | null> {
  if (!share || share.withId !== me._id) return null;
  const owner = await ctx.db.get("members", share.ownerId);
  if (!owner || (await stateOf(ctx, share, owner, me)) !== "seen") return null;
  const part = await partOf(ctx, owner._id, share.what, share.of);
  return part && { share, owner, part };
}

// The one record that a share opens to the caller, as they may see it.
export async function openShare(ctx: QueryCtx, asking: Caller, shareId: string): Promise<{ share: Share; owner: Doc<"members">; part: Part }> {
  const caller = requireNoAgent(asking);
  await requireAccess(ctx, caller, "health", "read");
  const id = ctx.db.normalizeId("healthShares", shareId);
  const opened = await openedBy(ctx, caller.member, id ? await ctx.db.get("healthShares", id) : null);
  if (!opened) throw new ConvexError(NO_SUCH_RECORD);
  return opened;
}

// The values of a kind that is shared with the caller, newest first: those both
// measured and added since it was, and never one from a report. The time alone
// would open one that was there before: it is to the minute, can lie ahead, and
// can be changed.
export async function readShared(ctx: QueryCtx, caller: Caller, shareId: string, paginationOpts: PaginationOptions): Promise<PaginationResult<OwnObservation>> {
  const { share, owner, part } = await openShare(ctx, caller, shareId);
  const { from } = share;
  if (part.seen.what !== "kind" || from === undefined) throw new ConvexError(NO_SUCH_RECORD);
  const { kind } = part.seen;
  const result = await ctx.db
    .query("observations")
    .withIndex("by_member_kind_at", (q) => q.eq("memberId", owner._id).eq("kind", kind).gte("at", from))
    .order("desc")
    .filter((q) => q.and(hasNoText(q), q.gt(q.field("_creationTime"), share._creationTime)))
    .paginate(paginationOpts);
  return { ...result, page: result.page.filter(isOwn) };
}

// All that is shared with the caller, the newest share first.
export async function readSharedWith(ctx: QueryCtx, asking: Caller): Promise<{ share: Share; owner: Doc<"members">; part: Part }[]> {
  const caller = requireNoAgent(asking);
  if (!(await hasHealth(ctx, caller.member))) return [];
  const shares = await ctx.db
    .query("healthShares")
    .withIndex("by_with", (q) => q.eq("withId", caller.member._id))
    .order("desc")
    .take(MAX_SHARED_WITH);
  return (await Promise.all(shares.map((share) => openedBy(ctx, caller.member, share)))).filter((opened) => opened !== null);
}

// What one Member shares, the oldest share first, for whoever may open their
// Health: with whom, who said yes, and whether it is seen now.
export async function readShares(ctx: QueryCtx, caller: Caller, memberId: string): Promise<{ share: Share; other: Doc<"members">; by: Doc<"members"> | null; state: ShareState; part: Part }[]> {
  const owner = await openHealthOf(ctx, caller, memberId);
  const shares = (await sharesBy(ctx, owner._id)).sort((a, b) => a._creationTime - b._creationTime);
  const found = await Promise.all(
    shares.map(async (share) => {
      const [other, by, part] = await Promise.all([ctx.db.get("members", share.withId), ctx.db.get("members", share.byId), partOf(ctx, owner._id, share.what, share.of)]);
      return other && part ? { share, other, by, part, state: await stateOf(ctx, share, owner, other) } : null;
    }),
  );
  return found.filter((one) => one !== null);
}
const sharesBy = async (ctx: QueryCtx | MutationCtx, ownerId: Id<"members">): Promise<Share[]> =>
  await ctx.db
    .query("healthShares")
    .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
    .take(MAX_SHARES);

export const SHARES_THEIR_OWN = "Each Member shares their own Health. A Child asks for it on their own page, and a Parent says yes.";

// What the caller may share of their own, with whom, and with whom it already
// is: every Member who may not open their Health anyway and has Access to it.
export async function openToShare(ctx: QueryCtx | MutationCtx, asking: Caller, { memberId, what, of, version }: Pick<AddShare, "memberId" | "of" | "version"> & { what: SharedWhat }): Promise<{ owner: Doc<"members">; part: Part; people: { member: Doc<"members">; share: Share | null }[] }> {
  const caller = requireNoAgent(asking);
  const owner = await openHealthOf(ctx, caller, memberId);
  if (caller.member._id !== owner._id) throw new ConvexError(SHARES_THEIR_OWN);
  const part = await partOf(ctx, owner._id, what, of);
  if (!part) throw new ConvexError(NO_SUCH_RECORD);
  if (version !== undefined && part.version !== version) throw new ConvexError(CHANGED_SINCE);
  const shares = (await sharesBy(ctx, owner._id)).filter((share) => share.what === what && share.of === of);
  const people = [];
  for (const member of await ctx.db.query("members").take(MAX_MEMBERS)) {
    if (mayOpen(member, owner) || !(await hasHealth(ctx, member))) continue;
    const share = shares.find(({ withId }) => withId === member._id);
    // One that a restore or the other Member ended is not shared: it is shared
    // anew.
    people.push({ member, share: share && (await holdOf(ctx, share)) ? share : null });
  }
  return { owner, part, people: people.sort((a, b) => a.member.name.localeCompare(b.member.name)) };
}

// What a Child asked to share, and with whom, for whoever may open the Child's
// Health. With a version, as openToShare.
export async function openAsk(ctx: QueryCtx, caller: Caller, { memberId, what, of, version, withIds }: AddShare): Promise<{ seen: Seen; with: (Doc<"members"> | null)[] }> {
  const owner = await openHealthOf(ctx, caller, memberId);
  const part = await partOf(ctx, owner._id, what, of);
  if (!part) throw new ConvexError(NO_SUCH_RECORD);
  if (version !== undefined && part.version !== version) throw new ConvexError(CHANGED_SINCE);
  const others = withIds.map(async (id) => {
    const withId = ctx.db.normalizeId("members", id);
    return withId && (await ctx.db.get("members", withId));
  });
  return { seen: part.seen, with: await Promise.all(others) };
}
const CHANGED_SINCE = "What this shares changed since; look at it again";

// Shares it with each of these Members it is not yet shared with. All of them,
// or none.
export async function putShares(ctx: MutationCtx, caller: Caller, args: AddShare, byId: Id<"members">): Promise<Doc<"members">> {
  const { owner, people } = await openToShare(ctx, caller, args);
  const { what, of, withIds } = args;
  const others = withIds.map((id) => people.find(({ member }) => member._id === id));
  if (!others.every((other) => other !== undefined)) throw new ConvexError(CANNOT_SHARE_WITH);
  const now = Date.now();
  for (const { member, share } of others) {
    if (share) continue;
    const rows = await sharesBy(ctx, owner._id);
    const ended = rows.filter((old) => old.what === what && old.of === of && old.withId === member._id);
    for (const old of ended) await dropShare(ctx, old);
    if (rows.length - ended.length >= MAX_SHARES) throw new ConvexError(`You share ${MAX_SHARES} things, which is as many as fit. Stop sharing one first.`);
    // An Observation's time is to the minute: one typed in right after counts.
    const from = what === "kind" ? { from: Math.floor(now / 60_000) * 60_000 } : {};
    await holdShare(ctx, await ctx.db.insert("healthShares", { ownerId: owner._id, what, of, withId: member._id, ...from, byId }));
  }
  return owner;
}
export const CANNOT_SHARE_WITH = "Someone you chose has left the Family or has no Access to Health now. Look at the list again.";

// Stops one share at once, for its Owner and for a Parent of a Child: whoever
// may open the Health it is of, also where they may change nothing in it.
export async function deleteShare(ctx: MutationCtx, caller: Caller, shareId: string): Promise<Doc<"members">> {
  const id = ctx.db.normalizeId("healthShares", shareId);
  const share = id ? await ctx.db.get("healthShares", id) : null;
  const owner = await openHealthOf(ctx, caller, share?.ownerId ?? "");
  if (!share) throw new ConvexError(NO_SUCH_RECORD);
  await dropShare(ctx, share);
  return owner;
}

// Takes what is shared with the caller off their own list. The row stays, and
// tells its Owner so: a share that went without a word would look like a fault.
export async function endShareWithMe(ctx: MutationCtx, caller: Caller, shareId: string): Promise<void> {
  const { share } = await openShare(ctx, caller, shareId);
  await letGoOf(ctx, share);
  await ctx.db.patch("healthShares", share._id, { jobId: undefined });
}

async function dropShare(ctx: MutationCtx, share: Share): Promise<void> {
  await letGoOf(ctx, share);
  await ctx.db.delete("healthShares", share._id);
}
async function letGoOf(ctx: MutationCtx, share: Share): Promise<void> {
  const job = await holdOf(ctx, share);
  if (job) await ctx.scheduler.cancel(job._id);
}

// The shares of a record that goes.
async function dropSharesOf(ctx: MutationCtx, { _id, memberId }: { _id: string; memberId: Id<"members"> }, what: SharedWhat): Promise<void> {
  for (const share of await sharesBy(ctx, memberId)) if (share.what === what && share.of === _id) await dropShare(ctx, share);
}

// Those of a Member who leaves the Family (members.ts), and those with them.
export async function dropSharesOfMember(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  for (const share of await sharesBy(ctx, memberId)) await dropShare(ctx, share);
  const withThem = await ctx.db
    .query("healthShares")
    .withIndex("by_with", (q) => q.eq("withId", memberId))
    .collect();
  for (const share of withThem) await dropShare(ctx, share);
}

// How long a share holds before its job gives the next one, as the consent of a
// Connection does (connections.ts): under the 24.8 days that a JavaScript timer
// can wait, which convex-test uses.
const HOLDS_FOR = 20 * 24 * 60 * 60_000;

async function holdShare(ctx: MutationCtx, shareId: Id<"healthShares">): Promise<void> {
  const jobId = await ctx.scheduler.runAfter(HOLDS_FOR, internal.healthShares.hold, { shareId, due: Date.now() + HOLDS_FOR });
  await ctx.db.patch("healthShares", shareId, { jobId });
}

// Run by that job (healthShares.ts), which gives the next one. A job that a
// restore left behind is not the one its share names, which `due` tells.
export async function holdShareOn(ctx: MutationCtx, shareId: Id<"healthShares">, due: number): Promise<void> {
  const share = await ctx.db.get("healthShares", shareId);
  const job = share && (await jobOf(ctx, share));
  if ((job?.args[0] as { due?: number } | undefined)?.due === due) await holdShare(ctx, shareId);
}
