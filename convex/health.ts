// The Health Area's public functions, for Members in the app. Whose Health a
// caller may open is decided in lib/healthAccess.ts, and health.test.ts calls
// every function here as every kind of caller.
//
// Convex logs the whole value when a validator refuses it (ADR-0012), so no
// validator here ever gets a health value: a change takes its arguments
// unchecked and lib/observations.ts, lib/visits.ts, lib/medications.ts,
// lib/documents.ts, lib/reportValues.ts, lib/shares.ts or lib/healthAsks.ts parses them,
// with refusals that never repeat what was sent; a read declares no `returns`.
import { paginationOptsValidator } from "convex/server";
import { ConvexError, v, type Validator } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalQuery, mutation, query, type ActionCtx } from "./_generated/server";
import { getCaller } from "./lib/access";
import {
  addDocument as addOneDocument,
  askedDocuments,
  documentOf,
  editDocument as editOneDocument,
  fileOf,
  listDocuments,
  proposedDocument as proposedDocumentChange,
  removeDocument as removeOneDocument,
  takeBackDocument as takeBackOneDocument,
  type AboutDocument,
  type AddDocument,
  type EditDocument,
} from "./lib/documents";
import { hasDoseReminders } from "./lib/doseReminders";
import { healthPeople, NO_SUCH_RECORD } from "./lib/healthAccess";
import { takeBackAsk as takeBackOneAsk, type TakeBackAsk } from "./lib/healthAsks";
import {
  addMedication as addOneMedication,
  askedMedications,
  correctDose as correctOneDose,
  dosesOf,
  editMedication as editOneMedication,
  listMedications,
  markDose as markOneDose,
  medicationOf,
  pastDosesOf,
  proposedDose as proposedDoseChange,
  proposedMedication as proposedMedicationChange,
  removeMedication as removeOneMedication,
  stopMedication as stopOneMedication,
  takeBackDose as takeBackOneDose,
  type AboutMedication,
  type AddMedication,
  type CorrectDose,
  type EditMedication,
  type MarkDose,
  type TakeBackDose,
} from "./lib/medications";
import {
  addObservation as add,
  editObservation as edit,
  latestObservations,
  listObservations,
  proposedChange,
  recentObservations,
  removeObservation as remove,
  trendOf,
  type AddObservation,
  type EditObservation,
  type RemoveObservation,
} from "./lib/observations";
import { memberValuesOf, proposedValuesOf, saveValues as saveAllValues, valuesOf, type SaveValues } from "./lib/reportValues";
import type { AddShare } from "./lib/shareRules";
import {
  addShare as addOneShare,
  leaveShare as leaveOneShare,
  proposedShareOf,
  sharedFileOf,
  sharedObservationsOf,
  sharedOf,
  sharedWith,
  sharesOf,
  stopShare as stopOneShare,
  toShareOf,
  type AboutShare,
} from "./lib/shares";
import {
  addVisit as addOneVisit,
  askedVisits,
  editVisit as editOneVisit,
  listVisits,
  proposedVisit as proposedVisitChange,
  removeVisit as removeOneVisit,
  visitOf,
  visitsSince as listVisitsSince,
  type AddVisit,
  type EditVisit,
  type RemoveVisit,
} from "./lib/visits";

// Arguments that the app's code sees as T and Convex does not check. A handler
// takes them as unknown, so the compiler lets it do nothing but parse them.
const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

const outcome = v.union(
  v.object({ status: v.literal("applied") }),
  v.object({ status: v.literal("proposed"), proposalId: v.id("proposals") }),
);

// Whose Health the caller may open, themselves first; nobody when their Access
// to Health is Off. The app shows Health where this names someone.
export const people = query({
  args: {},
  handler: async (ctx) => {
    const caller = await getCaller(ctx);
    return (await healthPeople(ctx, caller)).map(({ _id, name }, i) => ({ _id, name, isMe: i === 0 }));
  },
});

// One Member's newest Observation of each kind. Here and below, an id is any
// string, so that no id gets another refusal than the rest.
export const latest = query({
  args: { memberId: v.string() },
  handler: async (ctx, { memberId }) => await latestObservations(ctx, await getCaller(ctx), memberId),
});

// What a waiting Health Proposal is about. Its summary names the kind only.
export const proposed = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await proposedChange(ctx, await getCaller(ctx), proposalId),
});

// Takes back what a Child asked for here, of any kind, that still waits.
export const takeBackAsk = mutation({
  args: unchecked<TakeBackAsk>(),
  returns: v.object({ status: v.literal("takenBack") }),
  handler: async (ctx, args: unknown) => await takeBackOneAsk(ctx, await getCaller(ctx), args),
});

// One Member's Observations, newest first, of one kind or of all.
export const observations = query({
  args: { memberId: v.string(), kind: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => await listObservations(ctx, await getCaller(ctx), args),
});

// One Member's Observations of one kind since a time, for a chart: all of them,
// or 1,000 spread evenly over that time.
export const trend = query({
  args: { memberId: v.string(), kind: v.string(), since: v.number() },
  handler: async (ctx, args) => await trendOf(ctx, await getCaller(ctx), args),
});

// The same for every kind at once and with fewer points, for the small charts,
// the Baselines and the Alerts.
export const recent = query({
  args: { memberId: v.string(), since: v.number() },
  handler: async (ctx, args) => await recentObservations(ctx, await getCaller(ctx), args),
});

export const addObservation = mutation({
  args: unchecked<AddObservation>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await add(ctx, await getCaller(ctx), args),
});

export const editObservation = mutation({
  args: unchecked<EditObservation>(),
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args: unknown) => await edit(ctx, await getCaller(ctx), args),
});

// A Child's waits as a Proposal, for a Parent to see what goes.
export const removeObservation = mutation({
  args: unchecked<RemoveObservation>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await remove(ctx, await getCaller(ctx), args),
});

// One Member's Visits before a time, newest first.
export const visits = query({
  args: { memberId: v.string(), before: v.number(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => await listVisits(ctx, await getCaller(ctx), args),
});

// One Member's Visits from a time on, soonest first. The app picks the time: a
// query that asked for it itself would never be answered from the cache.
export const visitsSince = query({
  args: { memberId: v.string(), since: v.number() },
  handler: async (ctx, args) => await listVisitsSince(ctx, await getCaller(ctx), args),
});

// One Visit as it is now, for the form that changes it.
export const visit = query({
  args: { visitId: v.string() },
  handler: async (ctx, { visitId }) => await visitOf(ctx, await getCaller(ctx), visitId),
});

// What a Child asked for about their Visits that still waits for a Parent.
export const visitsAsked = query({
  args: { memberId: v.string() },
  handler: async (ctx, { memberId }) => await askedVisits(ctx, await getCaller(ctx), memberId),
});

// What a waiting Proposal about a Visit is about.
export const proposedVisit = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await proposedVisitChange(ctx, await getCaller(ctx), proposalId),
});

// Each of these waits as a Proposal when a Child asks for it.
export const addVisit = mutation({
  args: unchecked<AddVisit>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await addOneVisit(ctx, await getCaller(ctx), args),
});

export const editVisit = mutation({
  args: unchecked<EditVisit>(),
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args: unknown) => await editOneVisit(ctx, await getCaller(ctx), args),
});

export const removeVisit = mutation({
  args: unchecked<RemoveVisit>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await removeOneVisit(ctx, await getCaller(ctx), args),
});

// One Member's Health Documents, newest first, and the room for more.
export const documents = query({
  args: { memberId: v.string() },
  handler: async (ctx, { memberId }) => await listDocuments(ctx, await getCaller(ctx), memberId),
});

// One Health Document as it is now, for the page that shows it.
export const document = query({
  args: { documentId: v.string() },
  handler: async (ctx, { documentId }) => await documentOf(ctx, await getCaller(ctx), documentId),
});

// What a Child asked for about them that still waits for a Parent.
export const documentsAsked = query({
  args: { memberId: v.string() },
  handler: async (ctx, { memberId }) => await askedDocuments(ctx, await getCaller(ctx), memberId),
});

// What a waiting Proposal about a Health Document is about.
export const proposedDocument = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await proposedDocumentChange(ctx, await getCaller(ctx), proposalId),
});

// The file of a Health Document, for whoever may open it at this moment. The
// only way to one: it gives the bytes, never a link (ADR-0012). An action,
// since Convex keeps the result of a mutation for a while, to answer the same
// request sent again, and a query cannot read a file.
export const file = action({
  args: { documentId: v.string() },
  handler: async (ctx, { documentId }): Promise<{ contentType: string; bytes: ArrayBuffer }> => await bytesOf(ctx, await ctx.runQuery(internal.health.whereFile, { documentId })),
});

async function bytesOf(ctx: ActionCtx, { storageId, contentType }: { storageId: Id<"_storage">; contentType: string }): Promise<{ contentType: string; bytes: ArrayBuffer }> {
  const stored = await ctx.storage.get(storageId);
  // Deleted in this very moment.
  if (!stored) throw new ConvexError(NO_SUCH_RECORD);
  return { contentType, bytes: await stored.arrayBuffer() };
}

// For `file` alone, which asks as its own caller.
export const whereFile = internalQuery({
  args: { documentId: v.string() },
  handler: async (ctx, { documentId }) => await fileOf(ctx, await getCaller(ctx), documentId),
});

// Each of these waits as a Proposal when a Child asks for it. The file comes
// with the rest, in one request of a signed-in Member.
export const addDocument = mutation({
  args: unchecked<AddDocument>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await addOneDocument(ctx, await getCaller(ctx), args),
});

export const editDocument = mutation({
  args: unchecked<EditDocument>(),
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args: unknown) => await editOneDocument(ctx, await getCaller(ctx), args),
});

export const removeDocument = mutation({
  args: unchecked<AboutDocument>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await removeOneDocument(ctx, await getCaller(ctx), args),
});

// A Child's own that still waits for a Parent.
export const takeBackDocument = mutation({
  args: unchecked<AboutDocument>(),
  returns: v.object({ status: v.literal("takenBack") }),
  handler: async (ctx, args: unknown) => await takeBackOneDocument(ctx, await getCaller(ctx), args),
});

// The values that were typed in from the file of one Health Document.
export const values = query({
  args: { documentId: v.string() },
  handler: async (ctx, { documentId }) => await valuesOf(ctx, await getCaller(ctx), documentId),
});

// One Member's values from every report, each with the one it is from.
export const memberValues = query({
  args: { memberId: v.string() },
  handler: async (ctx, { memberId }) => await memberValuesOf(ctx, await getCaller(ctx), memberId),
});

// What a waiting Proposal about the values of a report is about.
export const proposedValues = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await proposedValuesOf(ctx, await getCaller(ctx), proposalId),
});

// All lines of one report at once. It waits as a Proposal when a Child asks.
export const saveValues = mutation({
  args: unchecked<SaveValues>(),
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args: unknown) => await saveAllValues(ctx, await getCaller(ctx), args),
});

// Whether the caller themselves has Reminders of Doses, for the page that a
// Reminder opens.
export const hasReminders = query({
  args: {},
  handler: async (ctx) => await hasDoseReminders(ctx, await getCaller(ctx)),
});

// What an app says that shows the days of a Medication taken every few days. One
// from before that says nothing, and reads them as words (lib/medications.ts).
const knowsEvery = v.optional(v.boolean());

// One Member's Medications: those they take, and those they stopped.
export const medications = query({
  args: { memberId: v.string(), knowsEvery },
  handler: async (ctx, { memberId, knowsEvery }) => await listMedications(ctx, await getCaller(ctx), memberId, knowsEvery),
});

// One Medication as it is now, for the form that changes it.
export const medication = query({
  args: { medicationId: v.string(), knowsEvery },
  handler: async (ctx, { medicationId, knowsEvery }) => await medicationOf(ctx, await getCaller(ctx), medicationId, knowsEvery),
});

// One Member's Doses of a few days, with who marked each. The app picks the
// days, as it does for Visits.
export const doses = query({
  args: { memberId: v.string(), from: v.number(), until: v.number() },
  handler: async (ctx, args) => await dosesOf(ctx, await getCaller(ctx), args),
});

// The same for the weeks before, a stopped Medication's too. The app asks for a
// few weeks at a time, and for those before them when the Member does.
export const pastDoses = query({
  args: { memberId: v.string(), from: v.number(), until: v.number() },
  handler: async (ctx, args) => await pastDosesOf(ctx, await getCaller(ctx), args),
});

// What a Child asked for about their Medications that still waits for a Parent.
export const medicationsAsked = query({
  args: { memberId: v.string(), knowsEvery },
  handler: async (ctx, { memberId, knowsEvery }) => await askedMedications(ctx, await getCaller(ctx), memberId, knowsEvery),
});

// What a waiting Proposal about a Medication is about.
export const proposedMedication = query({
  args: { proposalId: v.string(), knowsEvery },
  handler: async (ctx, { proposalId, knowsEvery }) => await proposedMedicationChange(ctx, await getCaller(ctx), proposalId, knowsEvery),
});

// Each of these four waits as a Proposal when a Child asks for it.
export const addMedication = mutation({
  args: unchecked<AddMedication>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await addOneMedication(ctx, await getCaller(ctx), args),
});

export const editMedication = mutation({
  args: unchecked<EditMedication>(),
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args: unknown) => await editOneMedication(ctx, await getCaller(ctx), args),
});

export const stopMedication = mutation({
  args: unchecked<AboutMedication>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await stopOneMedication(ctx, await getCaller(ctx), args),
});

export const removeMedication = mutation({
  args: unchecked<AboutMedication>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await removeOneMedication(ctx, await getCaller(ctx), args),
});

// Marks a Dose, a Child's own too, or says that it was marked already.
export const markDose = mutation({
  args: unchecked<MarkDose>(),
  returns: v.object({ status: v.union(v.literal("marked"), v.literal("already")) }),
  handler: async (ctx, args: unknown) => await markOneDose(ctx, await getCaller(ctx), args),
});

export const takeBackDose = mutation({
  args: unchecked<TakeBackDose>(),
  returns: v.object({ status: v.literal("takenBack") }),
  handler: async (ctx, args: unknown) => await takeBackOneDose(ctx, await getCaller(ctx), args),
});

// Corrects a mark that can no longer be taken back. The first one stays.
export const correctDose = mutation({
  args: unchecked<CorrectDose>(),
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args: unknown) => await correctOneDose(ctx, await getCaller(ctx), args),
});

// What a waiting Proposal about the mark of a Dose is about.
export const proposedDose = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await proposedDoseChange(ctx, await getCaller(ctx), proposalId),
});

// --- Sharing (lib/shares.ts). None of the functions above opens anything
// because it is shared.

// What one Member shares, with whom and since when, and what a Child asked to.
export const shares = query({
  args: { memberId: v.string() },
  handler: async (ctx, { memberId }) => await sharesOf(ctx, await getCaller(ctx), memberId),
});

// What sharing one kind or one record would show, and to whom it can be shown.
// `of`: the kind of Observation, or the record's id.
export const toShare = query({
  args: { memberId: v.string(), what: v.string(), of: v.string() },
  handler: async (ctx, args) => await toShareOf(ctx, await getCaller(ctx), args),
});

export const proposedShare = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await proposedShareOf(ctx, await getCaller(ctx), proposalId),
});

export const addShare = mutation({
  args: unchecked<AddShare>(),
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args: unknown) => await addOneShare(ctx, await getCaller(ctx), args),
});

export const stopShare = mutation({
  args: unchecked<AboutShare>(),
  returns: v.object({ status: v.literal("stopped") }),
  handler: async (ctx, args: unknown) => await stopOneShare(ctx, await getCaller(ctx), args),
});

// Takes what is shared with the caller off their own list, which ends it.
export const leaveShare = mutation({
  args: unchecked<AboutShare>(),
  returns: v.object({ status: v.literal("left") }),
  handler: async (ctx, args: unknown) => await leaveOneShare(ctx, await getCaller(ctx), args),
});

// All that others share with the caller. `asked`, here and below: any number, so
// that the page asks a new question. To one it asked before, its Convex client
// gives the answer it kept, for a moment after a lost connection too.
export const sharedWithMe = query({
  args: { asked: v.optional(v.number()) },
  handler: async (ctx) => await sharedWith(ctx, await getCaller(ctx)),
});

// The one record of a share, for the Member it is shared with and nobody else.
export const shared = query({
  args: { shareId: v.string(), asked: v.optional(v.number()) },
  handler: async (ctx, { shareId }) => await sharedOf(ctx, await getCaller(ctx), shareId),
});

// The values of a kind that is shared, newest first.
export const sharedObservations = query({
  args: { shareId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => await sharedObservationsOf(ctx, await getCaller(ctx), args),
});

// The file of a report that is shared, as `file` gives it to its Owner.
export const sharedFile = action({
  args: { shareId: v.string() },
  handler: async (ctx, { shareId }): Promise<{ contentType: string; bytes: ArrayBuffer }> => await bytesOf(ctx, await ctx.runQuery(internal.health.whereSharedFile, { shareId })),
});

// For `sharedFile` alone, which asks as its own caller.
export const whereSharedFile = internalQuery({
  args: { shareId: v.string() },
  handler: async (ctx, { shareId }) => await sharedFileOf(ctx, await getCaller(ctx), shareId),
});
