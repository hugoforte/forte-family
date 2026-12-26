// Every public Health function, called by every kind of caller about every
// kind of record. A new function is added to FUNCTIONS, or to ABOUT_NO_RECORD
// with tests of its own, or the first test here fails. All Members and values
// are made up.
import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS } from "./lib/accessRules";
import { addDocument, askedDocuments, documentOf, editDocument, fileOf, listDocuments, proposedDocument, removeDocument, takeBackDocument } from "./lib/documents";
import { healthPeople, NO_SUCH_RECORD, readSince, SHARES_THEIR_OWN } from "./lib/healthAccess";
import { takeBackAsk } from "./lib/healthAsks";
import {
  addObservation,
  editObservation,
  latestObservations,
  listObservations,
  OBSERVATIONS_PAGE,
  proposedChange,
  RECENT_POINTS,
  recentObservations,
  removeObservation,
  TREND_POINTS,
  trendOf,
} from "./lib/observations";
import {
  addMedication,
  askedMedications,
  correctDose,
  dosesOf,
  editMedication,
  listMedications,
  markDose,
  medicationOf,
  pastDosesOf,
  proposedDose,
  proposedMedication,
  removeMedication,
  stopMedication,
  takeBackDose,
} from "./lib/medications";
import { OBSERVATION_KINDS } from "./lib/observationRules";
import { MAX_WAITING_PER_PROPOSER } from "./lib/proposals";
import { memberValuesOf, proposedValuesOf, saveValues, valuesOf } from "./lib/reportValues";
import { addShare, proposedShareOf, sharesOf, stopShare, toShareOf } from "./lib/shares";
import { addVisit, askedVisits, editVisit, listVisits, MAX_VISITS_SINCE, proposedVisit, removeVisit, visitOf, VISITS_PAGE, visitsSince } from "./lib/visits";
import { describeActivity } from "../src/lib/activity";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation" | "action">;
// proposalId, visitProposalId, medicationProposalId, documentProposalId and
// valuesProposalId: a waiting Proposal to delete the Observation, the Visit, the
// Medication, the Health Document and its value, in the tests that ask for them,
// doseProposalId one to correct the old Dose, and shareProposalId one to share
// the Visit. waitingId: a Health Document that waits, in the test that asks for
// it. shareId: a share of the Member's Weight, in the tests that ask for it, and
// shareWithId who a record of theirs can be shared with.
type Target = {
  memberId: string;
  observationId: string;
  visitId: string;
  medicationId: string;
  doseId: string;
  oldDoseId: string;
  documentId: string;
  waitingId: string;
  valueId: string;
  shareId: string;
  shareWithId: string;
  proposalId: string;
  visitProposalId: string;
  medicationProposalId: string;
  doseProposalId: string;
  documentProposalId: string;
  valuesProposalId: string;
  shareProposalId: string;
};
const NO_PROPOSALS = { shareProposalId: "", proposalId: "", visitProposalId: "", medicationProposalId: "", doseProposalId: "", documentProposalId: "", valuesProposalId: "" };

const AT = Date.UTC(2026, 0, 15, 8, 0);
// Values no other text in the database holds, so a leak is found by its digits.
const VALUE = 61.237;
const TYPED = 62.519;
const DIGITS = /61[.,]?237|62[.,]?519/;
const VISIT = { kind: "doctor", with: "Dr. Ada 61.237", at: AT, note: "Ferritin 61.237.\nCome back in June." };
const TYPED_VISIT = { kind: "dentist", with: "Dr. Bo 62.519", at: AT + 60_000, note: "Gap of 62.519 mm." };
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const MEDICATION = { name: "Tablet 61.237", amount: "61.237 mg", times: [8 * 60], days: EVERY_DAY, timeZone: "UTC" };
const TYPED_MEDICATION = { name: "Drops 62.519", amount: "62.519 ml", times: [8 * 60, 20 * 60], days: EVERY_DAY, timeZone: "America/New_York" };
const DOCUMENT = { kind: "labReport", title: "Ferritin 61.237", from: "Lab 61.237", at: AT };
const TYPED_DOCUMENT = { kind: "bodyScan", title: "Bone 62.519", from: "Imaging 62.519", at: AT + 60_000 };
const LINE = { name: "Ferritin 61.237", result: "61.237", unit: "61.237 ng", range: "over 61.237" };
const TYPED_LINE = { name: "Iron 62.519", result: "<62.519", unit: "62.519 ug", range: "under 62.519" };
// The file of the Health Document of each Member, and one to add.
const fileFor = (memberId: string) => `%PDF-1.4 61.237 of ${memberId}`;
const asBytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
// 8:00 yesterday, when each Medication here had a Dose that is marked. Today's is not.
const DUE = Math.floor(Date.now() / DAY) * DAY - DAY + 8 * HOUR;
// And one of ten days before, whose mark can only be corrected.
const OLD_DUE = DUE - 10 * DAY;
const page = { numItems: 10, cursor: null };

type HealthFunction = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, target: Target) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, target: Target) => Promise<unknown>;
  // What a Parent, and a Child at Act, get for a record they may open.
  // "refused" with the words of `refused`.
  parent: "read" | "applied" | "marked" | "takenBack" | "refused" | "stopped";
  refused?: string;
  child: "read" | "applied" | "proposed" | "marked" | "takenBack" | "stopped";
  // What a Child at Suggest gets for a change, where it is no Proposal, and
  // what one at See gets, where it is no refusal.
  suggested?: string;
  atSee?: string;
  // What a Parent hears about a Child's, where only the Owner does it.
  ofChild?: string;
  // What one that reads shows of the record.
  shows?: (target: Target) => object;
  // Asks about a waiting Proposal, so each record needs one.
  ofProposals?: true;
  // Asks about a Health Document that waits.
  ofWaiting?: true;
  // Asks about a share.
  ofShares?: true;
};

const add = ({ memberId }: Target) => ({ memberId, kind: "weight", at: AT, value: TYPED });
const edit = ({ observationId }: Target) => ({ observationId, version: 1, at: AT, value: TYPED });
const remove = ({ observationId }: Target) => ({ observationId, version: 1 });
const addOne = ({ memberId }: Target) => ({ memberId, ...TYPED_VISIT });
const editOne = ({ visitId }: Target) => ({ visitId, version: 1, ...TYPED_VISIT });
const removeOne = ({ visitId }: Target) => ({ visitId, version: 1 });
const addMed = ({ memberId }: Target) => ({ memberId, ...TYPED_MEDICATION });
const editMed = ({ medicationId }: Target) => ({ medicationId, version: 1, starts: "now" as const, ...TYPED_MEDICATION });
const aboutMed = ({ medicationId }: Target) => ({ medicationId, version: 1 });
const mark = ({ medicationId }: Target) => ({ medicationId, dueAt: DUE + DAY, status: "taken" as const });
const takeBack = ({ doseId }: Target) => ({ doseId, at: AT });
const correct = ({ oldDoseId }: Target) => ({ doseId: oldDoseId, at: AT, status: "missed" as const });
const takeBackDoc = ({ waitingId }: Target) => ({ documentId: waitingId, version: 1 });
const addDoc = ({ memberId }: Target) => ({ memberId, ...TYPED_DOCUMENT, file: asBytes("%PDF-1.4 62.519") });
const editDoc = ({ documentId }: Target) => ({ documentId, version: 1, ...TYPED_DOCUMENT });
const aboutDoc = ({ documentId }: Target) => ({ documentId, version: 1 });
const saveAll = ({ documentId, valueId }: Target) => ({ documentId, seen: [{ id: valueId, version: 1 }], lines: [{ id: valueId, ...TYPED_LINE }, LINE] });
const shareOne = ({ memberId, visitId, shareWithId }: Target) => ({ memberId, what: "visit" as const, of: visitId, version: 1, withIds: [shareWithId] });
const MARKS_NONE = "Your changes to Health wait for a Parent, so a Parent marks your Doses";

const FUNCTIONS: Record<string, HealthFunction> = {
  "health:observations": {
    call: (as, { memberId }) => as.query(api.health.observations, { memberId, paginationOpts: page }),
    core: (ctx, caller, { memberId }) => listObservations(ctx, caller, { memberId, paginationOpts: page }),
    parent: "read",
    child: "read",
    shows: ({ observationId }) => ({ page: [{ _id: observationId, value: VALUE }] }),
  },
  "health:latest": {
    call: (as, { memberId }) => as.query(api.health.latest, { memberId }),
    core: (ctx, caller, { memberId }) => latestObservations(ctx, caller, memberId),
    parent: "read",
    child: "read",
    shows: ({ observationId }) => [{ _id: observationId, value: VALUE }],
  },
  "health:trend": {
    call: (as, { memberId }) => as.query(api.health.trend, { memberId, kind: "weight", since: AT }),
    core: (ctx, caller, { memberId }) => trendOf(ctx, caller, { memberId, kind: "weight", since: AT }),
    parent: "read",
    child: "read",
    shows: ({ observationId }) => ({ points: [{ _id: observationId, value: VALUE }] }),
  },
  "health:recent": {
    call: (as, { memberId }) => as.query(api.health.recent, { memberId, since: AT }),
    core: (ctx, caller, { memberId }) => recentObservations(ctx, caller, { memberId, since: AT }),
    parent: "read",
    child: "read",
    shows: ({ observationId }) => [{ kind: "weight", points: [{ _id: observationId, value: VALUE }] }],
  },
  "health:proposed": {
    call: (as, { proposalId }) => as.query(api.health.proposed, { proposalId }),
    core: (ctx, caller, { proposalId }) => proposedChange(ctx, caller, proposalId),
    parent: "read",
    child: "read",
    shows: () => ({ kind: "weight", now: { at: AT, value: VALUE } }),
    ofProposals: true,
  },
  "health:addObservation": {
    call: (as, target) => as.mutation(api.health.addObservation, add(target)),
    core: (ctx, caller, target) => addObservation(ctx, caller, add(target)),
    parent: "applied",
    child: "applied",
  },
  "health:editObservation": {
    call: (as, target) => as.mutation(api.health.editObservation, edit(target)),
    core: (ctx, caller, target) => editObservation(ctx, caller, edit(target)),
    parent: "applied",
    child: "applied",
  },
  "health:removeObservation": {
    call: (as, target) => as.mutation(api.health.removeObservation, remove(target)),
    core: (ctx, caller, target) => removeObservation(ctx, caller, remove(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:visits": {
    call: (as, { memberId }) => as.query(api.health.visits, { memberId, before: AT + 1, paginationOpts: page }),
    core: (ctx, caller, { memberId }) => listVisits(ctx, caller, { memberId, before: AT + 1, paginationOpts: page }),
    parent: "read",
    child: "read",
    shows: ({ visitId }) => ({ page: [{ _id: visitId, ...VISIT }] }),
  },
  "health:visitsSince": {
    call: (as, { memberId }) => as.query(api.health.visitsSince, { memberId, since: AT }),
    core: (ctx, caller, { memberId }) => visitsSince(ctx, caller, { memberId, since: AT }),
    parent: "read",
    child: "read",
    shows: ({ visitId }) => ({ visits: [{ _id: visitId, ...VISIT }], more: false }),
  },
  "health:visit": {
    call: (as, { visitId }) => as.query(api.health.visit, { visitId }),
    core: (ctx, caller, { visitId }) => visitOf(ctx, caller, visitId),
    parent: "read",
    child: "read",
    shows: ({ visitId }) => ({ _id: visitId, ...VISIT, version: 1 }),
  },
  "health:visitsAsked": {
    call: (as, { memberId }) => as.query(api.health.visitsAsked, { memberId }),
    core: (ctx, caller, { memberId }) => askedVisits(ctx, caller, memberId),
    parent: "read",
    child: "read",
    shows: ({ visitId, visitProposalId }) => [{ proposalId: visitProposalId, ask: "delete", visitId }],
    ofProposals: true,
  },
  "health:proposedVisit": {
    call: (as, { visitProposalId: proposalId }) => as.query(api.health.proposedVisit, { proposalId }),
    core: (ctx, caller, { visitProposalId }) => proposedVisit(ctx, caller, visitProposalId),
    parent: "read",
    child: "read",
    shows: () => ({ now: VISIT }),
    ofProposals: true,
  },
  "health:addVisit": {
    call: (as, target) => as.mutation(api.health.addVisit, addOne(target)),
    core: (ctx, caller, target) => addVisit(ctx, caller, addOne(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:editVisit": {
    call: (as, target) => as.mutation(api.health.editVisit, editOne(target)),
    core: (ctx, caller, target) => editVisit(ctx, caller, editOne(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:removeVisit": {
    call: (as, target) => as.mutation(api.health.removeVisit, removeOne(target)),
    core: (ctx, caller, target) => removeVisit(ctx, caller, removeOne(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:medications": {
    call: (as, { memberId }) => as.query(api.health.medications, { memberId }),
    core: (ctx, caller, { memberId }) => listMedications(ctx, caller, memberId),
    parent: "read",
    child: "read",
    shows: ({ medicationId }) => ({ taken: [{ _id: medicationId, name: MEDICATION.name, remind: true, version: 1 }], stopped: [], reach: { isSetUp: false, hasDevice: false } }),
  },
  "health:medication": {
    call: (as, { medicationId }) => as.query(api.health.medication, { medicationId }),
    core: (ctx, caller, { medicationId }) => medicationOf(ctx, caller, medicationId),
    parent: "read",
    child: "read",
    shows: ({ medicationId }) => ({ _id: medicationId, name: MEDICATION.name, schedules: [{ amount: MEDICATION.amount }] }),
  },
  "health:doses": {
    call: (as, { memberId }) => as.query(api.health.doses, { memberId, from: DUE, until: DUE + 1 }),
    core: (ctx, caller, { memberId }) => dosesOf(ctx, caller, { memberId, from: DUE, until: DUE + 1 }),
    parent: "read",
    child: "read",
    shows: ({ medicationId, doseId }) => ({ scheduled: [{ medicationId, name: MEDICATION.name, dueAt: DUE, dose: { _id: doseId } }], mayMark: true }),
  },
  "health:pastDoses": {
    call: (as, { memberId }) => as.query(api.health.pastDoses, { memberId, from: DUE, until: DUE + 1 }),
    core: (ctx, caller, { memberId }) => pastDosesOf(ctx, caller, { memberId, from: DUE, until: DUE + 1 }),
    parent: "read",
    child: "read",
    shows: ({ medicationId, doseId }) => ({ scheduled: [{ medicationId, name: MEDICATION.name, dueAt: DUE, dose: { _id: doseId } }], olderUntil: DUE, mayMark: true }),
  },
  "health:medicationsAsked": {
    call: (as, { memberId }) => as.query(api.health.medicationsAsked, { memberId }),
    core: (ctx, caller, { memberId }) => askedMedications(ctx, caller, memberId),
    parent: "read",
    child: "read",
    shows: ({ medicationId, medicationProposalId }) => [{ proposalId: medicationProposalId, ask: "delete", medicationId }],
    ofProposals: true,
  },
  "health:proposedMedication": {
    call: (as, { medicationProposalId: proposalId }) => as.query(api.health.proposedMedication, { proposalId }),
    core: (ctx, caller, { medicationProposalId }) => proposedMedication(ctx, caller, medicationProposalId),
    parent: "read",
    child: "read",
    shows: () => ({ now: MEDICATION }),
    ofProposals: true,
  },
  "health:addMedication": {
    call: (as, target) => as.mutation(api.health.addMedication, addMed(target)),
    core: (ctx, caller, target) => addMedication(ctx, caller, addMed(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:editMedication": {
    call: (as, target) => as.mutation(api.health.editMedication, editMed(target)),
    core: (ctx, caller, target) => editMedication(ctx, caller, editMed(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:stopMedication": {
    call: (as, target) => as.mutation(api.health.stopMedication, aboutMed(target)),
    core: (ctx, caller, target) => stopMedication(ctx, caller, aboutMed(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:removeMedication": {
    call: (as, target) => as.mutation(api.health.removeMedication, aboutMed(target)),
    core: (ctx, caller, target) => removeMedication(ctx, caller, aboutMed(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:markDose": {
    call: (as, target) => as.mutation(api.health.markDose, mark(target)),
    core: (ctx, caller, target) => markDose(ctx, caller, mark(target)),
    parent: "marked",
    child: "marked",
    suggested: MARKS_NONE,
  },
  "health:takeBackDose": {
    call: (as, target) => as.mutation(api.health.takeBackDose, takeBack(target)),
    core: (ctx, caller, target) => takeBackDose(ctx, caller, takeBack(target)),
    parent: "takenBack",
    child: "takenBack",
    suggested: MARKS_NONE,
  },
  "health:correctDose": {
    call: (as, target) => as.mutation(api.health.correctDose, correct(target)),
    core: (ctx, caller, target) => correctDose(ctx, caller, correct(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:proposedDose": {
    call: (as, { doseProposalId: proposalId }) => as.query(api.health.proposedDose, { proposalId }),
    core: (ctx, caller, { doseProposalId }) => proposedDose(ctx, caller, doseProposalId),
    parent: "read",
    child: "read",
    shows: ({ oldDoseId }) => ({ name: MEDICATION.name, dueAt: OLD_DUE, dose: { _id: oldDoseId, status: "taken" }, then: "missed" }),
    ofProposals: true,
  },
  "health:documents": {
    call: (as, { memberId }) => as.query(api.health.documents, { memberId }),
    core: (ctx, caller, { memberId }) => listDocuments(ctx, caller, memberId),
    parent: "read",
    child: "read",
    shows: ({ documentId }) => ({ documents: [{ _id: documentId, ...DOCUMENT }] }),
  },
  "health:document": {
    call: (as, { documentId }) => as.query(api.health.document, { documentId }),
    core: (ctx, caller, { documentId }) => documentOf(ctx, caller, documentId),
    parent: "read",
    child: "read",
    shows: ({ documentId }) => ({ _id: documentId, ...DOCUMENT, version: 1 }),
  },
  "health:file": {
    call: async (as, { documentId }) => {
      const { contentType, bytes } = await as.action(api.health.file, { documentId });
      return { contentType, text: new TextDecoder().decode(bytes) };
    },
    core: (ctx, caller, { documentId }) => fileOf(ctx, caller, documentId),
    parent: "read",
    child: "read",
    shows: ({ memberId }) => ({ contentType: "application/pdf", text: fileFor(memberId) }),
  },
  "health:documentsAsked": {
    call: (as, { memberId }) => as.query(api.health.documentsAsked, { memberId }),
    core: (ctx, caller, { memberId }) => askedDocuments(ctx, caller, memberId),
    parent: "read",
    child: "read",
    shows: ({ documentId, documentProposalId }) => [{ proposalId: documentProposalId, ask: "delete", documentId }],
    ofProposals: true,
  },
  "health:proposedDocument": {
    call: (as, { documentProposalId: proposalId }) => as.query(api.health.proposedDocument, { proposalId }),
    core: (ctx, caller, { documentProposalId }) => proposedDocument(ctx, caller, documentProposalId),
    parent: "read",
    child: "read",
    shows: ({ documentId }) => ({ documentId, now: DOCUMENT }),
    ofProposals: true,
  },
  "health:addDocument": {
    call: (as, target) => as.mutation(api.health.addDocument, addDoc(target)),
    core: (ctx, caller, target) => addDocument(ctx, caller, addDoc(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:editDocument": {
    call: (as, target) => as.mutation(api.health.editDocument, editDoc(target)),
    core: (ctx, caller, target) => editDocument(ctx, caller, editDoc(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:removeDocument": {
    call: (as, target) => as.mutation(api.health.removeDocument, aboutDoc(target)),
    core: (ctx, caller, target) => removeDocument(ctx, caller, aboutDoc(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:takeBackDocument": {
    call: (as, target) => as.mutation(api.health.takeBackDocument, takeBackDoc(target)),
    core: (ctx, caller, target) => takeBackDocument(ctx, caller, takeBackDoc(target)),
    parent: "refused",
    refused: "This report waits for a Parent. Decide about it in Proposals.",
    child: "takenBack",
    // What takes something back is never refused to whoever may see it.
    suggested: "takenBack",
    atSee: "takenBack",
    ofWaiting: true,
  },
  "health:takeBackAsk": {
    call: (as, { proposalId }) => as.mutation(api.health.takeBackAsk, { proposalId }),
    core: (ctx, caller, { proposalId }) => takeBackAsk(ctx, caller, { proposalId }),
    parent: "refused",
    refused: "This waits for a Parent. Decide about it in Proposals.",
    child: "takenBack",
    suggested: "takenBack",
    atSee: "takenBack",
    ofProposals: true,
  },
  "health:values": {
    call: (as, { documentId }) => as.query(api.health.values, { documentId }),
    core: (ctx, caller, { documentId }) => valuesOf(ctx, caller, documentId),
    parent: "read",
    child: "read",
    shows: ({ valueId, valuesProposalId }) => ({ values: [{ id: valueId, ...LINE, version: 1 }], asked: { proposalId: valuesProposalId, lines: [] } }),
    ofProposals: true,
  },
  "health:memberValues": {
    call: (as, { memberId }) => as.query(api.health.memberValues, { memberId }),
    core: (ctx, caller, { memberId }) => memberValuesOf(ctx, caller, memberId),
    parent: "read",
    child: "read",
    shows: ({ valueId, documentId }) => ({ values: [{ id: valueId, ...LINE, documentId, at: AT }], more: false }),
  },
  "health:proposedValues": {
    call: (as, { valuesProposalId: proposalId }) => as.query(api.health.proposedValues, { proposalId }),
    core: (ctx, caller, { valuesProposalId }) => proposedValuesOf(ctx, caller, valuesProposalId),
    parent: "read",
    child: "read",
    shows: ({ documentId, valueId }) => ({ documentId, document: DOCUMENT, now: [{ id: valueId, ...LINE }], then: [] }),
    ofProposals: true,
  },
  "health:saveValues": {
    call: (as, target) => as.mutation(api.health.saveValues, saveAll(target)),
    core: (ctx, caller, target) => saveValues(ctx, caller, saveAll(target)),
    parent: "applied",
    child: "proposed",
  },
  "health:shares": {
    call: (as, { memberId }) => as.query(api.health.shares, { memberId }),
    core: (ctx, caller, { memberId }) => sharesOf(ctx, caller, memberId),
    parent: "read",
    child: "read",
    shows: ({ shareId, shareProposalId }) => ({
      shares: [{ of: "weight", seen: { what: "kind", kind: "weight" }, with: [{ shareId, state: "seen" }] }],
      asked: [{ proposalId: shareProposalId, seen: { what: "visit", with: VISIT.with }, with: [expect.any(String)] }],
    }),
    ofProposals: true,
    ofShares: true,
  },
  "health:toShare": {
    call: (as, { memberId, visitId }) => as.query(api.health.toShare, { memberId, what: "visit", of: visitId }),
    core: (ctx, caller, { memberId, visitId }) => toShareOf(ctx, caller, { memberId, what: "visit", of: visitId }),
    parent: "read",
    ofChild: SHARES_THEIR_OWN,
    child: "read",
    shows: ({ shareWithId }) => ({ seen: { what: "visit", with: VISIT.with }, version: 1, people: expect.arrayContaining([expect.objectContaining({ _id: shareWithId, isSharedWith: false })]), isAsked: false }),
  },
  "health:proposedShare": {
    call: (as, { shareProposalId: proposalId }) => as.query(api.health.proposedShare, { proposalId }),
    core: (ctx, caller, { shareProposalId }) => proposedShareOf(ctx, caller, shareProposalId),
    parent: "read",
    child: "read",
    shows: () => ({ seen: { what: "visit", with: VISIT.with, at: AT }, with: [expect.any(String)] }),
    ofProposals: true,
  },
  "health:addShare": {
    call: (as, target) => as.mutation(api.health.addShare, shareOne(target)),
    core: (ctx, caller, target) => addShare(ctx, caller, shareOne(target)),
    parent: "applied",
    ofChild: SHARES_THEIR_OWN,
    child: "proposed",
  },
  "health:stopShare": {
    call: (as, { shareId }) => as.mutation(api.health.stopShare, { shareId }),
    core: (ctx, caller, { shareId }) => stopShare(ctx, caller, { shareId }),
    parent: "stopped",
    child: "stopped",
    // What takes something back is never refused to whoever may see it.
    suggested: "stopped",
    atSee: "stopped",
    ofShares: true,
  },
};

// Those that take no Member and no record. They have tests of their own.
const ABOUT_NO_RECORD = ["health:people", "health:hasReminders", "health:sharedWithMe"];

// Those that open a share, to the Member it is shared with and to nobody who may
// open the record anyway. healthShares.test.ts calls each as every kind of caller.
const BY_SHARE = ["health:shared", "health:sharedObservations", "health:sharedFile", "health:leaveShare"];

// Those that run by themselves, for a Reminder or a share. No
// caller reaches them, and doseReminders.test.ts and healthShares.test.ts say
// what they give out.
const INTERNAL = ["doseReminders:mend", "doseReminders:remind", "doseReminders:sendUntil", "healthShares:hold"];

// Run by a public one, as that one's own caller.
const ASKED_BY_PUBLIC: Record<string, (target: Target) => Record<string, string>> = {
  "health:whereFile": ({ documentId }) => ({ documentId }),
  // This share is of a Weight, with somebody else, and is no way to a file.
  "health:whereSharedFile": ({ shareId }) => ({ shareId }),
};

// Whose Health each caller may open: a Parent their own and each Child's, a
// Child their own. Everyone else, nobody's.
const PEOPLE = ["pat", "alex", "sam", "robin"] as const;
const MAY_OPEN: Record<(typeof PEOPLE)[number], readonly string[]> = {
  pat: ["pat", "sam", "robin"],
  alex: ["alex", "sam", "robin"],
  sam: ["sam"],
  robin: ["robin"],
};
const NOBODY = ["removedParent", "removedChild", "stranger", "signedOut"] as const;

// Pat and Alex are Parents, Sam and Robin Children; one more of each was
// removed. Each has one Weight and one Visit, and the last three targets have
// none. With proposals, a deletion of each waits too, a Parent's and a removed
// Member's among them, which no function makes: whose they are must not matter.
async function family(t: T, { proposals = false, waiting = false, shares = false } = {}) {
  const { parentId: pat, childId: sam, asParent, asChild, asStranger } = await familyWithParentAndChild(t);
  const ids = await t.run(async (ctx) => {
    const member = async (name: string, role: "parent" | "child") =>
      await ctx.db.insert("members", { name, email: `${name.toLowerCase()}@example.org`, role, workosUserId: `user_${name.toLowerCase()}` });
    return { alex: await member("Alex", "parent"), robin: await member("Robin", "child"), max: await member("Max", "parent"), kim: await member("Kim", "child") };
  });
  const weight = async (memberId: Id<"members">) => await t.run(async (ctx) => ctx.db.insert("observations", { memberId, kind: "weight", at: AT, value: VALUE, version: 1 }));
  const visit = async (memberId: Id<"members">) => await t.run(async (ctx) => ctx.db.insert("visits", { memberId, ...VISIT, version: 1 }));
  const { name, ...timing } = MEDICATION;
  const medication = async (memberId: Id<"members">) => await t.run(async (ctx) => ctx.db.insert("medications", { memberId, name, schedules: [{ ...timing, from: AT - 30 * DAY }], version: 1 }));
  const dose = async (memberId: Id<"members">, medicationId: Id<"medications">, dueAt = DUE) =>
    await t.run(async (ctx) => ctx.db.insert("doses", { memberId, medicationId, dueAt, status: "taken", at: AT, byId: memberId }));
  const document = async (memberId: Id<"members">, file = fileFor(memberId), status = "kept") =>
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([file], { type: "application/pdf" }));
      return await ctx.db.insert("healthDocuments", { memberId, ...DOCUMENT, storageId, contentType: "application/pdf", size: file.length, status, uploadedById: memberId, version: 1 });
    });
  const value = async (memberId: Id<"members">, documentId: string) => {
    const { name, result: text, unit, range: rangeText } = LINE;
    return await t.run(async (ctx) => ctx.db.insert("observations", { memberId, kind: "reportValue", at: AT, documentId, name, text, value: VALUE, unit, rangeText, version: 1 }));
  };
  const target = async (memberId: Id<"members">) => {
    const medicationId = await medication(memberId);
    const documentId = await document(memberId);
    await t.run(async (ctx) => ctx.db.insert("doseReminders", { memberId, medicationId, at: DUE + 2 * DAY }));
    return { memberId, observationId: await weight(memberId), visitId: await visit(memberId), medicationId, doseId: await dose(memberId, medicationId), oldDoseId: await dose(memberId, medicationId, OLD_DUE), documentId, waitingId: waiting ? await document(memberId, "%PDF-1.4 waits", "waiting") : "", valueId: await value(memberId, documentId), shareId: "", shareWithId: { [pat]: ids.alex, [ids.alex]: pat, [sam]: ids.robin, [ids.robin]: sam }[memberId] ?? pat, ...NO_PROPOSALS };
  };
  const targets = {
    pat: await target(pat),
    alex: await target(ids.alex),
    sam: await target(sam),
    robin: await target(ids.robin),
    removedParent: await target(ids.max),
    removedChild: await target(ids.kim),
  };
  const gone = await weight(sam);
  const goneVisit = await visit(sam);
  const goneMedication = await medication(sam);
  const goneDose = await dose(sam, goneMedication);
  const goneOldDose = await dose(sam, goneMedication, OLD_DUE);
  const goneDocument = await document(sam, "%PDF-1.4 gone");
  await t.run(async (ctx) => {
    await ctx.storage.delete((await ctx.db.get("healthDocuments", goneDocument))!.storageId);
    await ctx.db.delete("healthDocuments", goneDocument);
    await ctx.db.delete("observations", gone);
    await ctx.db.delete("visits", goneVisit);
    await ctx.db.delete("medications", goneMedication);
    await ctx.db.delete("doses", goneDose);
    await ctx.db.delete("doses", goneOldDose);
  });
  await asParent.mutation(api.members.remove, { memberId: ids.max });
  await asParent.mutation(api.members.remove, { memberId: ids.kim });
  // Of the removed ones too, whose shares went with them: whose they are must
  // not matter.
  if (shares) for (const target of Object.values(targets)) target.shareId = await share(t, target.memberId, "kind", "weight", target.shareWithId);
  if (proposals) {
    for (const target of Object.values(targets)) {
      const { memberId, observationId, visitId, medicationId, oldDoseId, documentId, valueId } = target;
      const waiting = async (kind: string, args: object, summary: string) =>
        await t.run(async (ctx) =>
          ctx.db.insert("proposals", { area: "health", kind, args: JSON.stringify(args), summary, proposerKind: "member", proposerId: memberId, status: "pending" }),
        );
      target.proposalId = await waiting("observation.delete", { observationId, version: 1 }, "Delete a Weight");
      target.visitProposalId = await waiting("visit.delete", { visitId, version: 1 }, "Delete a Visit");
      target.medicationProposalId = await waiting("medication.delete", { medicationId, version: 1 }, "Delete a Medication");
      target.doseProposalId = await waiting("dose.correct", { doseId: oldDoseId, at: AT, status: "missed" }, "Correct the mark of a Dose");
      target.documentProposalId = await waiting("document.delete", { documentId, version: 1 }, "Delete a Health Document");
      target.valuesProposalId = await waiting("values.save", { documentId, seen: [{ id: valueId, version: 1 }], lines: [] }, "Change the values of a Health Document");
      target.shareProposalId = await waiting("share.add", shareOne(target), "Share a part of Health");
    }
  }
  const as = {
    pat: asParent,
    alex: t.withIdentity({ subject: "user_alex" }),
    sam: asChild,
    robin: t.withIdentity({ subject: "user_robin" }),
    removedParent: t.withIdentity({ subject: "user_max" }),
    removedChild: t.withIdentity({ subject: "user_kim" }),
    stranger: asStranger,
    signedOut: t as As,
  };
  return {
    as,
    targets: {
      ...targets,
      gone: { memberId: ids.kim, observationId: gone, visitId: goneVisit, medicationId: goneMedication, doseId: goneDose, oldDoseId: goneOldDose, documentId: goneDocument, waitingId: goneDocument, valueId: gone, shareId: gone, shareWithId: pat, ...NO_PROPOSALS },
      // An id of another Health table among them.
      anotherTable: {
        memberId: targets.pat.observationId,
        observationId: targets.pat.visitId,
        visitId: targets.pat.observationId,
        medicationId: targets.pat.doseId,
        doseId: targets.pat.medicationId,
        oldDoseId: targets.pat.medicationId,
        documentId: targets.pat.visitId,
        waitingId: targets.pat.visitId,
        valueId: targets.pat.valueId,
        shareId: targets.pat.visitId,
        shareWithId: targets.pat.visitId,
        shareProposalId: pat,
        proposalId: pat,
        visitProposalId: pat,
        medicationProposalId: pat,
        doseProposalId: pat,
        documentProposalId: pat,
        valuesProposalId: pat,
      },
      noIdAtAll: {
        memberId: "no such id",
        observationId: "",
        visitId: "",
        medicationId: "",
        doseId: "",
        oldDoseId: "",
        documentId: "",
        waitingId: "",
        valueId: "",
        shareId: "",
        shareWithId: "",
        shareProposalId: "no such id",
        proposalId: "no such id",
        visitProposalId: "no such id",
        medicationProposalId: "no such id",
        doseProposalId: "no such id",
        documentProposalId: "no such id",
        valuesProposalId: "no such id",
      },
    } as Record<string, Target>,
  };
}

// A share as it stands once it was made, of anything and with anyone.
async function share(t: T, ownerId: string, what: string, of: string, withId: string) {
  return await t.run(async (ctx) => {
    const owner = ownerId as Id<"members">;
    const shareId = await ctx.db.insert("healthShares", { ownerId: owner, what, of, withId: withId as Id<"members">, ...(what === "kind" && { from: AT }), byId: owner });
    const jobId = await ctx.scheduler.runAfter(20 * DAY, internal.healthShares.hold, { shareId, due: Date.now() + 20 * DAY });
    await ctx.db.patch("healthShares", shareId, { jobId });
    return shareId;
  });
}

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    return err instanceof ConvexError ? err.data : (err as Error).message;
  }
  return "no refusal";
}

const everything = async (t: T) =>
  await t.run(async (ctx) => ({
    observations: await ctx.db.query("observations").collect(),
    visits: await ctx.db.query("visits").collect(),
    medications: await ctx.db.query("medications").collect(),
    doses: await ctx.db.query("doses").collect(),
    doseCorrections: await ctx.db.query("doseCorrections").collect(),
    doseReminders: await ctx.db.query("doseReminders").collect(),
    healthDocuments: await ctx.db.query("healthDocuments").collect(),
    healthShares: await ctx.db.query("healthShares").collect(),
    files: await ctx.db.system.query("_storage").collect(),
    proposals: await ctx.db.query("proposals").collect(),
    activity: await ctx.db.query("activity").collect(),
    earlierVersions: await ctx.db.query("earlierVersions").collect(),
    aiWork: await ctx.db.query("aiWork").collect(),
    jobs: await ctx.db.system.query("_scheduled_functions").collect(),
  }));

const needs = (fn: HealthFunction) => ({ proposals: fn.ofProposals, waiting: fn.ofWaiting, shares: fn.ofShares });

// The Convex functions of every file about Health, in a folder too: Convex
// makes one of any file's export, those in lib/ included.
// lib/healthAccess.test.ts keeps any other file from reaching Health.
const modules = import.meta.glob<Record<string, unknown>>(["./**/health*.ts", "./**/health/**/*.ts", "./**/observation*.ts", "./**/visit*.ts", "./**/medication*.ts", "./**/dose*.ts", "./**/document*.ts", "./**/report*.ts", "./**/share*.ts", "!./**/*.test.ts"], { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; isMutation?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(modules).flatMap(([path, exports]) =>
  Object.entries(exports)
    .filter(([, f]) => (f as Registered).isPublic === true || (f as Registered).isInternal === true)
    .map(([name, f]) => ({ name: `${path.slice(2, -3)}:${name}`, f: f as Registered })),
);
const publicFunctions = functions.filter(({ f }) => f.isPublic === true);

// What a hand-made request might send for a change. Each lacks something that
// every change needs, or has it in the wrong shape.
const BROKEN: unknown[] = [
  {},
  { "62.519": true },
  { value: 62.519 },
  { constructor: "62.519", toString: "62.519" },
  { memberId: 62.519, observationId: 62.519, kind: 62.519, version: 62.519, at: 62.519, value: "62.519" },
  { memberId: ["62.519"], observationId: { id: "62.519" }, kind: ["weight"], version: "1", at: null, value: { kg: 62.519 } },
  { memberId: "62.519".repeat(1000), observationId: "62.519".repeat(1000), kind: "weight", version: 1, at: AT, value: 62.519 },
  { visitId: 62.519, version: 1, ...TYPED_VISIT },
  { memberId: { id: "62.519" }, visitId: "62.519".repeat(1000), version: 1, ...TYPED_VISIT },
  { medicationId: 62.519, doseId: 62.519, version: 1, starts: "now", dueAt: DUE, status: "taken", at: AT, ...TYPED_MEDICATION },
  { memberId: 62.519, medicationId: 62.519, version: 1, starts: "now", ...TYPED_MEDICATION, days: [], every: { days: 62.519, first: "62.519" } },
  { memberId: { id: "62.519" }, medicationId: "62.519".repeat(1000), doseId: "62.519".repeat(1000), version: 1, starts: "62.519", dueAt: "62.519", status: "62.519", at: "62.519", ...TYPED_MEDICATION },
  { documentId: 62.519, version: 1, ...TYPED_DOCUMENT, file: "%PDF-62.519" },
  { memberId: { id: "62.519" }, documentId: "62.519".repeat(1000), version: 1, ...TYPED_DOCUMENT, file: { bytes: 62.519 } },
  { documentId: "62.519", seen: "62.519", lines: [{ ...TYPED_LINE, id: 62.519 }] },
  { documentId: "62.519", seen: [], lines: [{ ...TYPED_LINE, result: 62.519 }] },
  { documentId: "62.519", seen: ["62.519"], lines: ["62.519"] },
  { memberId: 62.519, what: "visit", of: "62.519".repeat(1000), version: 1, withIds: [62.519], shareId: 62.519 },
  { memberId: "62.519", what: "62.519", of: "62.519", withIds: ["62.519"], shareId: { id: "62.519" } },
  { memberId: "62.519", what: "kind", of: "62.519", withIds: "62.519", shareId: "62.519".repeat(1000) },
  { memberId: "62.519", what: "document", of: "62.519", version: "62.519", withIds: ["62.519"], shareId: "62.519" },
];

describe("every Health function", () => {
  // An internal one takes its caller from whichever code runs it, so none of
  // the tests below can say who gets in: each is named on its own.
  it("is public, and in the table above", () => {
    expect(functions.map((p) => p.name).sort()).toEqual([...Object.keys(FUNCTIONS), ...ABOUT_NO_RECORD, ...BY_SHARE, ...INTERNAL, ...Object.keys(ASKED_BY_PUBLIC)].sort());
    expect(functions.filter((f) => !publicFunctions.includes(f)).map((f) => f.name).sort()).toEqual([...INTERNAL, ...Object.keys(ASKED_BY_PUBLIC)].sort());
  });

  it("that a public one runs opens nothing to anyone who may not open the record", async () => {
    const t = newTest();
    const { as, targets } = await family(t, { shares: true });
    for (const [name, argsOf] of Object.entries(ASKED_BY_PUBLIC)) {
      const ask = async (who: As, whose: string) => await refusal(who.query(makeFunctionReference<"query">(name), argsOf(targets[whose])));
      for (const [person, whose] of [["alex", "pat"], ["sam", "robin"], ["sam", "pat"], ["pat", "gone"]] as const) expect(await ask(as[person], whose)).toBe(NO_SUCH_RECORD);
      expect(await ask(as.signedOut, "pat")).toMatch(/^Not signed in/);
    }
  });

  // Convex keeps a job's arguments, and logs them when it refuses them.
  it("that is internal takes and gives ids and times, and no text", () => {
    for (const { name, f } of functions) {
      if (!INTERNAL.includes(name)) continue;
      expect([name, f.exportArgs()]).toEqual([name, expect.not.stringMatching(/"type":"(string|any|record|bytes)"/)]);
      expect([name, f.exportReturns()]).toEqual([name, expect.not.stringMatching(/"type":"(string|any|record|bytes|object)"/)]);
    }
  });

  it("that makes a change refuses arguments it cannot read, in words that never repeat them", async () => {
    const t = newTest();
    const { as } = await family(t);
    const start = await everything(t);
    for (const { name, f } of publicFunctions) {
      if (!f.isMutation) continue;
      for (const [i, args] of BROKEN.entries()) {
        // A ConvexError is a refusal of our own; anything else is a fault that
        // got past the parsing.
        const err = await as.pat.mutation(makeFunctionReference<"mutation">(name), args as never).then(() => "no refusal", (e: unknown) => e);
        expect([name, i, err]).toEqual([name, i, expect.any(ConvexError)]);
        expect([name, i, String((err as ConvexError<string>).data)]).toEqual([name, i, expect.not.stringMatching(DIGITS)]);
      }
    }
    expect(await everything(t)).toEqual(start);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex no health value to check, going in or out", () => {
    for (const { name, f } of publicFunctions) {
      if (f.isMutation) {
        expect([name, f.exportArgs()]).toEqual([name, '{"type":"any"}']);
        // What a change answers is a status and an id, never a value.
        expect([name, f.exportReturns()]).toEqual([name, expect.not.stringMatching(/"type":"(number|bigint|string|any|record|bytes)"/)]);
      } else {
        expect([name, f.exportReturns()]).toEqual([name, "null"]);
        const args = Object.keys((JSON.parse(f.exportArgs()) as { value: object }).value);
        expect([name, args.filter((arg) => !["memberId", "visitId", "medicationId", "documentId", "kind", "since", "before", "from", "until", "paginationOpts", "proposalId", "knowsEvery", "shareId", "what", "of", "asked"].includes(arg))]).toEqual([name, []]);
      }
    }
  });

  for (const [name, fn] of Object.entries(FUNCTIONS)) {
    describe(name, () => {
      for (const person of PEOPLE) {
        it(`opens ${MAY_OPEN[person].join(", ")} to ${person}, and gives one answer for everyone and everything else`, async () => {
          const role = person === "pat" || person === "alex" ? "parent" : "child";
          const t = newTest();
          const { as, targets } = await family(t, needs(fn));
          const start = await everything(t);
          for (const [whose, target] of Object.entries(targets)) {
            if (MAY_OPEN[person].includes(whose)) continue;
            expect([whose, await refusal(fn.call(as[person], target))]).toEqual([whose, NO_SUCH_RECORD]);
          }
          // A refusal leaves nothing behind either: no Proposal, no Activity.
          expect(await everything(t)).toEqual(start);
          for (const whose of MAY_OPEN[person]) {
            const refused = whose !== person && fn.ofChild !== undefined ? fn.ofChild : fn[role] === "refused" ? fn.refused : undefined;
            const result = await (refused !== undefined ? refusal(fn.call(as[person], targets[whose])) : fn.call(as[person], targets[whose]));
            if (refused !== undefined) expect([whose, result]).toEqual([whose, refused]);
            else if (fn[role] === "read") expect(result).toMatchObject(fn.shows!(targets[whose]));
            else expect([whose, result]).toEqual([whose, expect.objectContaining({ status: fn[role] })]);
          }
        });
      }

      it("opens nothing to a removed Member, a stranger or someone signed out, their own old record included", async () => {
        const t = newTest();
        const { as, targets } = await family(t, needs(fn));
        const start = await everything(t);
        for (const who of NOBODY) {
          for (const [whose, target] of Object.entries(targets)) {
            expect([who, whose, await refusal(fn.call(as[who], target))]).toEqual([who, whose, "Not signed in, or not a Member of this Family"]);
          }
        }
        expect(await everything(t)).toEqual(start);
      });

      it("opens nothing to any Agent, whatever its Access", async () => {
        const t = newTest();
        const { as, targets } = await family(t, needs(fn));
        for (const level of ACCESS_LEVELS) {
          for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
            const memberId = (kind === "parentsAgent" ? targets.pat : targets.sam).memberId as Id<"members">;
            const subject = kind === "familyAgent" ? { kind: "familyAgent" as const } : { kind: "agent" as const, memberId };
            await as.pat.mutation(api.access.set, { subject, area: "health", level });
            const start = await everything(t);
            const answers = new Set<unknown>();
            for (const target of Object.values(targets)) {
              const asked = t.run(async (ctx) => {
                const member = await ctx.db.get("members", memberId);
                const caller: Caller = kind === "familyAgent" ? { kind } : { kind: "agent", member: member! };
                return await fn.core(ctx, caller, target);
              });
              answers.add(await refusal(asked));
            }
            // One answer, which says nothing of the record.
            expect([kind, level, answers.size]).toEqual([kind, level, 1]);
            expect([...answers][0]).toMatch(/Access to Health/);
            expect(await everything(t)).toEqual(start);
          }
        }
      });

      it("gives a Child what their Access allows, for their own Health only", async () => {
        const reads = fn.parent === "read";
        const expected = {
          off: "No Access to Health",
          see: reads ? "read" : (fn.atSee ?? "Access to Health is See: no changes"),
          suggest: reads ? "read" : (fn.suggested ?? "proposed"),
          act: fn.child,
        };
        for (const level of ACCESS_LEVELS) {
          const t = newTest();
          const { as, targets } = await family(t, needs(fn));
          await as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: targets.sam.memberId as Id<"members"> }, area: "health", level });
          for (const [whose, target] of Object.entries(targets)) {
            const others = level === "off" || (level === "see" && !reads);
            if (whose !== "sam") {
              const answer = await refusal(fn.call(as.sam, target));
              // What the Child lacks is said alike for every record.
              if (others && answer !== NO_SUCH_RECORD) expect([level, whose, answer]).toEqual([level, whose, expected[level]]);
              else expect([level, whose, answer]).toEqual([level, whose, NO_SUCH_RECORD]);
            }
          }
          const own = await fn.call(as.sam, targets.sam).then(
            (result) => (reads ? "read" : (result as { status: string }).status),
            (err: ConvexError<string>) => err.data,
          );
          expect([level, own]).toEqual([level, expected[level]]);
        }
      });
    });
  }
});

// All that every Member has, shared with every other one. It opens by a share
// alone (healthShares.test.ts), and never by whose it is.
describe("a record that is Shared", () => {
  for (const [name, fn] of Object.entries(FUNCTIONS)) {
    it(`opens to nobody else through ${name}, nor to an Agent`, async () => {
      const t = newTest();
      const { as, targets } = await family(t, needs(fn));
      for (const owner of PEOPLE) {
        for (const other of PEOPLE) {
          if (owner === other) continue;
          const { memberId, visitId, medicationId, documentId } = targets[owner];
          for (const [what, of] of [["kind", "weight"], ["visit", visitId], ["medication", medicationId], ["document", documentId]]) await share(t, memberId, what, of, targets[other].memberId);
        }
      }
      await as.pat.mutation(api.access.set, { subject: { kind: "familyAgent" }, area: "health", level: "act" });
      const start = await everything(t);
      for (const person of PEOPLE) {
        for (const [whose, target] of Object.entries(targets)) {
          if (MAY_OPEN[person].includes(whose)) continue;
          expect([person, whose, await refusal(fn.call(as[person], target))]).toEqual([person, whose, NO_SUCH_RECORD]);
        }
      }
      for (const target of Object.values(targets)) {
        expect(await refusal(t.run(async (ctx) => await fn.core(ctx, { kind: "familyAgent" }, target)))).toBe("No Agent has Access to Health yet");
      }
      expect(await everything(t)).toEqual(start);
    });
  }
});

describe("health.observations", () => {
  it("shows one Member's, newest first, of one kind or all, a page at a time", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const memberId = targets.sam.memberId;
    await as.sam.mutation(api.health.addObservation, { memberId, kind: "bloodPressure", at: AT + 60_000, value: 112, second: 70 });
    await as.sam.mutation(api.health.addObservation, { memberId, kind: "weight", at: AT - 60_000, value: 60 });
    const all = await as.pat.query(api.health.observations, { memberId, paginationOpts: page });
    expect(all.page).toEqual([
      { _id: expect.any(String), kind: "bloodPressure", at: AT + 60_000, value: 112, second: 70, version: 1 },
      { _id: targets.sam.observationId, kind: "weight", at: AT, value: VALUE, second: undefined, version: 1 },
      { _id: expect.any(String), kind: "weight", at: AT - 60_000, value: 60, second: undefined, version: 1 },
    ]);
    const weights = await as.sam.query(api.health.observations, { memberId, kind: "weight", paginationOpts: page });
    expect(weights.page.map((o) => o.value)).toEqual([VALUE, 60]);
    const second = await as.sam.query(api.health.observations, { memberId, paginationOpts: { numItems: 2, cursor: null } });
    expect(second.page).toHaveLength(2);
    const last = await as.sam.query(api.health.observations, { memberId, paginationOpts: { numItems: 2, cursor: second.continueCursor } });
    expect(last.page.map((o) => o.value)).toEqual([60]);
  });

  it("gives at most a page, however many are asked for", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const memberId = targets.pat.memberId as Id<"members">;
    await t.run(async (ctx) => {
      for (let i = 0; i < OBSERVATIONS_PAGE + 5; i++) await ctx.db.insert("observations", { memberId, kind: "pulse", at: AT + i, value: 60, version: 1 });
    });
    const result = await as.pat.query(api.health.observations, { memberId, paginationOpts: { numItems: 10_000, cursor: null } });
    expect(result.page).toHaveLength(OBSERVATIONS_PAGE);
    expect(result.isDone).toBe(false);
  });
});

// Sam's pulse, `every` milliseconds up to AT, each value its place in time.
async function many(t: T, kinds: string[], n: number, every: number) {
  const f = await family(t);
  const memberId = f.targets.sam.memberId as Id<"members">;
  await t.run(async (ctx) => {
    for (const kind of kinds) for (let i = 0; i < n; i++) await ctx.db.insert("observations", { memberId, kind, at: AT - (n - 1 - i) * every, value: i, version: 1 });
  });
  return { ...f, memberId };
}

describe("health.trend", () => {
  it("gives one Member's Observations of one kind since a time, oldest first", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const memberId = targets.sam.memberId;
    const add = async (kind: string, at: number, value: number, second?: number) => await as.sam.mutation(api.health.addObservation, { memberId, kind, at, value, second });
    await add("weight", AT + DAY, 60);
    await add("weight", AT - DAY, 59);
    await add("weight", AT - DAY - 60_000, 58);
    await add("bloodPressure", AT, 112, 70);
    expect(await as.pat.query(api.health.trend, { memberId, kind: "weight", since: AT - DAY })).toEqual({
      points: [
        { _id: expect.any(String), at: AT - DAY, value: 59 },
        { _id: targets.sam.observationId, at: AT, value: VALUE },
        { _id: expect.any(String), at: AT + DAY, value: 60 },
      ],
    });
    expect((await as.sam.query(api.health.trend, { memberId, kind: "bloodPressure", since: AT })).points).toMatchObject([{ value: 112, second: 70 }]);
    expect((await as.sam.query(api.health.trend, { memberId, kind: "pulse", since: 0 })).points).toEqual([]);
    expect((await as.sam.query(api.health.trend, { memberId, kind: "nothing", since: 0 })).points).toEqual([]);
    for (const since of [0, -Infinity, NaN]) expect((await as.sam.query(api.health.trend, { memberId, kind: "weight", since })).points).toHaveLength(4);
    expect((await as.sam.query(api.health.trend, { memberId, kind: "weight", since: Infinity })).points).toEqual([]);
  });

  it("gives all of them up to its limit, and says nothing was left out", async () => {
    const t = newTest();
    const { as, memberId } = await many(t, ["pulse"], TREND_POINTS, 8 * HOUR);
    const { points, every } = await as.sam.query(api.health.trend, { memberId, kind: "pulse", since: AT - 365 * DAY });
    expect(points.map((p) => p.value)).toEqual(Array.from({ length: TREND_POINTS }, (_, i) => i));
    expect(every).toBeUndefined();
  });

  // A pulse every 4 hours for a year: 2,190 of them.
  it("spreads what it gives over the whole time where there are thousands", { timeout: 30_000 }, async () => {
    const t = newTest();
    const { as, memberId } = await many(t, ["pulse"], 2190, 4 * HOUR);
    const { points, every } = await as.sam.query(api.health.trend, { memberId, kind: "pulse", since: AT - 365 * DAY });
    expect(points.length).toBeLessThanOrEqual(TREND_POINTS);
    expect(points.length).toBeGreaterThan(0.99 * TREND_POINTS);
    expect(every! / HOUR).toBeCloseTo(8.76);
    expect(points).toEqual(points.toSorted((a, b) => a.at - b.at));
    // The newest is there, and so is the first day of the year.
    expect(points.at(-1)).toMatchObject({ at: AT, value: 2189 });
    expect(points[0].at).toBeLessThan(AT - 364 * DAY);
    // No stretch of the year is thinner than the rest.
    expect(Math.max(...points.slice(1).map((p, i) => p.at - points[i].at))).toBeLessThanOrEqual(12 * HOUR);
  });

  it("keeps the few old ones where the rest are close together", { timeout: 30_000 }, async () => {
    const t = newTest();
    const { as, memberId } = await many(t, ["pulse"], TREND_POINTS + 1, 60_000);
    await t.run(async (ctx) => void (await ctx.db.insert("observations", { memberId, kind: "pulse", at: AT - 300 * DAY, value: 77, version: 1 })));
    const { points } = await as.sam.query(api.health.trend, { memberId, kind: "pulse", since: AT - 365 * DAY });
    expect(points[0]).toMatchObject({ value: 77 });
    expect(points.at(-1)).toMatchObject({ at: AT });
  });
});

describe("health.recent", () => {
  it("gives each kind that has any since a time, in the order of the kinds", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const memberId = targets.sam.memberId;
    const add = async (kind: string, at: number, value: number, second?: number) => await as.sam.mutation(api.health.addObservation, { memberId, kind, at, value, second });
    await add("pulse", AT, 70);
    await add("bloodPressure", AT + HOUR, 112, 70);
    await add("bloodPressure", AT, 110, 68);
    await add("sleep", AT - 1 * HOUR, 480);
    expect(await as.pat.query(api.health.recent, { memberId, since: AT })).toEqual([
      { kind: "weight", points: [{ _id: targets.sam.observationId, at: AT, value: VALUE }] },
      {
        kind: "bloodPressure",
        points: [
          { _id: expect.any(String), at: AT, value: 110, second: 68 },
          { _id: expect.any(String), at: AT + HOUR, value: 112, second: 70 },
        ],
      },
      { kind: "pulse", points: [{ _id: expect.any(String), at: AT, value: 70 }] },
    ]);
  });

  it("reads no more than Convex lets one query read, were there thousands of every kind", () => {
    // One more than its limit, and then each part: about 4,096 ranges of an
    // index and 32,000 records are the most.
    expect(Object.keys(OBSERVATION_KINDS).length * (1 + RECENT_POINTS)).toBeLessThan(4000);
    expect(Object.keys(OBSERVATION_KINDS).length * (1 + 2 * RECENT_POINTS)).toBeLessThan(30_000);
  });

  // Each 8 times a day for 90 days.
  it("gives some of each day where there are thousands", { timeout: 30_000 }, async () => {
    const t = newTest();
    const kinds = ["pulse", "sleep"];
    const { as, memberId } = await many(t, kinds, 720, 3 * HOUR);
    const [one, ...recent] = await as.sam.query(api.health.recent, { memberId, since: AT - 90 * DAY });
    // The one Weight that Sam has too.
    expect(one).toMatchObject({ kind: "weight", points: [{ value: VALUE }] });
    expect(recent.map(({ kind }) => kind)).toEqual(kinds);
    for (const { points } of recent) {
      expect(points.length).toBeLessThanOrEqual(RECENT_POINTS);
      for (let day = 0; day < 90; day++) expect(points.filter((p) => Math.floor((AT - p.at) / DAY) === day).length).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("health.people", () => {
  const people = async (as: As) => (await as.query(api.health.people, {})).map(({ name, isMe }) => (isMe ? `${name} (me)` : name));

  it("names whose Health the caller may open, their own first and then by name", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    await t.run(async (ctx) => ctx.db.insert("members", { name: "abe", email: "abe@example.org", role: "child" }));
    expect(await people(as.pat)).toEqual(["Pat (me)", "abe", "Robin", "Sam"]);
    expect(await people(as.alex)).toEqual(["Alex (me)", "abe", "Robin", "Sam"]);
    expect(await people(as.sam)).toEqual(["Sam (me)"]);
    // A name and an id, and nothing else of the Member.
    expect(await as.sam.query(api.health.people, {})).toEqual([{ _id: targets.sam.memberId, name: "Sam", isMe: true }]);
  });

  it("names those, and only those, whose Health opens", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    for (const person of PEOPLE) {
      const named = (await as[person].query(api.health.people, {})).map((p) => p._id as string);
      for (const { memberId } of Object.values(targets)) {
        const answer = await refusal(as[person].query(api.health.latest, { memberId }));
        expect([person, memberId, answer === "no refusal"]).toEqual([person, memberId, named.includes(memberId)]);
      }
    }
  });

  it("names nobody to a Child with Health Off, and refuses everyone who is no Member", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    for (const level of ACCESS_LEVELS) {
      await as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: targets.sam.memberId as Id<"members"> }, area: "health", level });
      expect([level, await people(as.sam)]).toEqual([level, level === "off" ? [] : ["Sam (me)"]]);
    }
    for (const who of NOBODY) expect([who, await refusal(people(as[who]))]).toEqual([who, "Not signed in, or not a Member of this Family"]);
  });

  it("names nobody to an Agent, whatever its Access", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const memberId = targets.pat.memberId as Id<"members">;
    await as.pat.mutation(api.access.set, { subject: { kind: "agent", memberId }, area: "health", level: "act" });
    const asked = t.run(async (ctx) => healthPeople(ctx, { kind: "agent", member: (await ctx.db.get("members", memberId))! }));
    expect(await refusal(asked)).toMatch(/No Agent has Access to Health/);
  });
});

describe("health.latest", () => {
  it("shows the newest Observation of each kind, in the order of the kinds, whenever it was added", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const memberId = targets.sam.memberId;
    const typed = async (kind: string, at: number, value: number, second?: number) => await as.sam.mutation(api.health.addObservation, { memberId, kind, at, value, second });
    await typed("sleep", AT, 500);
    await typed("bloodPressure", AT, 112, 70);
    // Added last, and older: not the latest.
    await typed("weight", AT - 60_000, 60);
    expect(await as.pat.query(api.health.latest, { memberId })).toEqual([
      { _id: targets.sam.observationId, kind: "weight", at: AT, value: VALUE, version: 1 },
      { _id: expect.any(String), kind: "bloodPressure", at: AT, value: 112, second: 70, version: 1 },
      { _id: expect.any(String), kind: "sleep", at: AT, value: 500, version: 1 },
    ]);
  });
});

describe("health.proposed", () => {
  async function proposing(t: T, level: "act" | "suggest") {
    const f = await family(t);
    const memberId = f.targets.sam.memberId as Id<"members">;
    await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId }, area: "health", level });
    const proposalId = async (made: Promise<{ status: string; proposalId?: string }>) => (await made).proposalId!;
    return { ...f, memberId, observationId: f.targets.sam.observationId, proposalId };
  }

  it("shows either Parent, and the Child, the record that a waiting deletion is about", async () => {
    const t = newTest();
    const { as, observationId, proposalId } = await proposing(t, "act");
    const id = await proposalId(as.sam.mutation(api.health.removeObservation, { observationId, version: 1 }));
    for (const who of [as.pat, as.alex, as.sam]) {
      expect(await who.query(api.health.proposed, { proposalId: id })).toEqual({ kind: "weight", now: { at: AT, value: VALUE } });
    }
    expect(await refusal(as.robin.query(api.health.proposed, { proposalId: id }))).toBe(NO_SUCH_RECORD);
  });

  it("shows what a Child who may only suggest typed, beside the record it would change", async () => {
    const t = newTest();
    const { as, memberId, observationId, proposalId } = await proposing(t, "suggest");
    const added = await proposalId(as.sam.mutation(api.health.addObservation, { memberId, kind: "bloodPressure", at: AT, value: 112, second: 70 }));
    const changed = await proposalId(as.sam.mutation(api.health.editObservation, { observationId, version: 1, at: AT + 60_000, value: TYPED }));
    expect(await as.pat.query(api.health.proposed, { proposalId: added })).toEqual({ kind: "bloodPressure", then: { at: AT, value: 112, second: 70 } });
    expect(await as.pat.query(api.health.proposed, { proposalId: changed })).toEqual({
      kind: "weight",
      now: { at: AT, value: VALUE },
      then: { at: AT + 60_000, value: TYPED },
    });
  });

  it("never shows another version than its own, also when the change did not empty it", async () => {
    const t = newTest();
    const { as, observationId, proposalId } = await proposing(t, "act");
    const id = await proposalId(as.sam.mutation(api.health.removeObservation, { observationId, version: 1 }));
    await t.run(async (ctx) => await ctx.db.patch("observations", observationId as Id<"observations">, { value: TYPED, version: 2 }));
    expect(await refusal(as.pat.query(api.health.proposed, { proposalId: id }))).toBe("That Observation changed since; look at it again");
  });

  it("shows nothing once the record changed or the Proposal is decided", async () => {
    const t = newTest();
    const { as, memberId, observationId, proposalId } = await proposing(t, "act");
    const stale = await proposalId(as.sam.mutation(api.health.removeObservation, { observationId, version: 1 }));
    await as.sam.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED });
    expect(await as.pat.query(api.health.proposed, { proposalId: stale })).toBeNull();
    expect(await refusal(as.robin.query(api.health.proposed, { proposalId: stale }))).toBe(NO_SUCH_RECORD);
    const decided = (await proposalId(as.sam.mutation(api.health.removeObservation, { observationId, version: 2 }))) as Id<"proposals">;
    await approve(as.pat, decided);
    expect(await as.pat.query(api.health.proposed, { proposalId: decided })).toBeNull();
    expect((await as.pat.query(api.health.latest, { memberId })).length).toBe(0);
  });

  it("is about Health only: another Area's Proposal gets the one answer for no", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const memberId = targets.sam.memberId as Id<"members">;
    const id = await t.run(async (ctx) =>
      ctx.db.insert("proposals", { area: "choresAndRewards", kind: "chore.add", args: '{"title":"Dishes"}', summary: "Add", proposerKind: "member", proposerId: memberId, status: "pending" }),
    );
    expect(await refusal(as.pat.query(api.health.proposed, { proposalId: id }))).toBe(NO_SUCH_RECORD);
  });
});

describe("a change to an Observation", () => {
  it("is kept with a new version, and a stale version is refused, only to those who may open it", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const { observationId } = targets.sam;
    await as.sam.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED });
    expect(await t.run(async (ctx) => ctx.db.get("observations", observationId as Id<"observations">))).toMatchObject({ value: TYPED, version: 2 });
    const stale = { observationId, version: 1, at: AT, value: 63 };
    const changed = "That Observation changed since; look at it again";
    expect(await refusal(as.sam.mutation(api.health.editObservation, stale))).toBe(changed);
    expect(await refusal(as.pat.mutation(api.health.removeObservation, { observationId, version: 1 }))).toBe(changed);
    expect(await refusal(as.robin.mutation(api.health.editObservation, stale))).toBe(NO_SUCH_RECORD);
    expect(await refusal(as.robin.mutation(api.health.removeObservation, { observationId, version: 1 }))).toBe(NO_SUCH_RECORD);
  });

  it("is checked against the record's own kind", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const { observationId } = targets.pat;
    expect(await refusal(as.pat.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: 701 }))).toBe("Weight is a number from 0.2 to 700 kg");
    expect(await refusal(as.pat.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: 70, second: 60 }))).toBe("Weight is one number, not two");
  });

  it("that changes nothing does nothing", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const start = await everything(t);
    const same = { observationId: targets.sam.observationId, version: 1, at: AT, value: VALUE };
    expect(await as.sam.mutation(api.health.editObservation, same)).toEqual({ status: "unchanged" });
    expect(await everything(t)).toEqual(start);
  });

  it("is refused with words that never repeat what was sent, whatever its shape", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const start = await everything(t);
    const { memberId, observationId } = targets.pat;
    const sent: unknown[] = [
      { memberId, kind: "weight", at: AT, value: "62.519" },
      { memberId, kind: "weight", at: AT, value: 62519 },
      { memberId, kind: "weight", at: "62.519", value: 62 },
      { memberId, kind: "62.519", at: AT, value: 62 },
      { memberId, kind: "pulse", at: AT, value: 62.519 },
      { memberId: 62.519, kind: "weight", at: AT, value: 62 },
      { observationId: 62.519, version: 1, at: AT, value: 62 },
      { observationId, version: 62.519, at: AT, value: 62 },
      { observationId, version: 1, at: AT, value: ["62.519"] },
      { memberId, observationId, version: 1, kind: "weight", at: AT, value: { kg: 62.519 }, note: "62.519" },
      { "62.519": true },
      {},
    ];
    for (const args of sent) {
      const calls = [api.health.addObservation, api.health.editObservation];
      // A delete needs no more than an id and a version, so those with both are good.
      if ((args as Target).observationId !== observationId) calls.push(api.health.removeObservation as never);
      for (const fn of calls) {
        const answer = await refusal(as.pat.mutation(fn, args as never));
        expect(`${JSON.stringify(args)}: ${String(answer)}`).not.toContain("no refusal");
        expect(String(answer)).not.toMatch(DIGITS);
      }
    }
    expect(await everything(t)).toEqual(start);
  });
});

describe("what the other Parent can see of a Parent's own Health", () => {
  it("is nothing: no line in the Activity, no Proposal, no notification", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const see = async () => ({
      activity: await as.alex.query(api.activity.recent, {}),
      proposals: await as.alex.query(api.proposals.pending, {}),
      members: await as.alex.query(api.members.list, {}),
      access: await as.alex.query(api.access.forFamily, {}),
      jobs: (await everything(t)).jobs,
    });
    const before = await see();
    const { memberId, observationId } = targets.pat;
    await as.pat.mutation(api.health.addObservation, { memberId, kind: "weight", at: AT, value: TYPED });
    await as.pat.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED });
    await as.pat.mutation(api.health.removeObservation, { observationId, version: 2 });
    expect(await see()).toEqual(before);
  });
});

describe("a Child's Health in the Activity", () => {
  it("is a line with the kind and no value, by the Child or a Parent", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const { memberId, observationId } = targets.sam;
    const before = (await everything(t)).activity.length;
    await as.sam.mutation(api.health.addObservation, { memberId, kind: "bloodPressure", at: AT, value: 112, second: 70 });
    await as.pat.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED });
    await as.alex.mutation(api.health.removeObservation, { observationId, version: 2 });
    const after = await everything(t);
    expect(after.activity.slice(before).map(({ action, actorName, subjectName, area, summary }) => [action, actorName, subjectName, area, summary])).toEqual([
      ["health.changed", "Sam", "Sam", "health", "added a Blood pressure"],
      ["health.changed", "Pat", "Sam", "health", "changed a Weight for Sam"],
      ["health.changed", "Alex", "Sam", "health", "deleted a Weight for Sam"],
    ]);
    const shown = JSON.stringify(await as.pat.query(api.activity.recent, {}));
    expect(shown).not.toMatch(DIGITS);
    expect(shown).not.toContain(String(AT));
    expect(after.jobs).toEqual([]);
    // Nothing to put back: an earlier version would keep the value.
    expect(after.earlierVersions).toEqual([]);
  });

  it("tells a Parent from a Child of the same name", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    await t.run(async (ctx) => ctx.db.patch("members", targets.pat.memberId as Id<"members">, { name: "Sam" }));
    await as.pat.mutation(api.health.addObservation, add(targets.sam));
    await as.sam.mutation(api.health.addObservation, add(targets.sam));
    const lines = (await as.pat.query(api.activity.recent, {})).filter((e) => e.action === "health.changed").map((e) => describeActivity(e));
    expect(lines).toEqual(["Sam added a Weight", "Sam added a Weight for Sam"]);
  });
});

const approve = (as: As, proposalId: Id<"proposals">) => as.mutation(api.proposals.decide, { proposalId, approve: true, recordSeen: true });

describe("a Child's delete", () => {
  const proposal = async (t: T) => (await everything(t)).proposals[0];

  async function waiting(t: T) {
    const f = await family(t);
    const { observationId } = f.targets.sam;
    const made = await f.as.sam.mutation(api.health.removeObservation, { observationId, version: 1 });
    if (made.status !== "proposed") throw new Error("expected a Proposal");
    return { ...f, observationId: observationId as Id<"observations">, proposalId: made.proposalId };
  }

  it("waits for a Parent, says the kind and no more, and is applied on approval", async () => {
    const t = newTest();
    const { as, observationId, proposalId } = await waiting(t);
    expect(await t.run(async (ctx) => ctx.db.get("observations", observationId))).toMatchObject({ value: VALUE });
    const { entries } = await as.alex.query(api.proposals.pending, {});
    expect(entries).toMatchObject([{ summary: "Delete a Weight for Sam", proposer: "Sam", area: "health" }]);
    expect(JSON.stringify(entries)).not.toMatch(DIGITS);
    await approve(as.alex, proposalId);
    expect(await t.run(async (ctx) => ctx.db.get("observations", observationId))).toBeNull();
    expect(await proposal(t)).toMatchObject({ status: "approved", args: "{}" });
  });

  it("takes the record that the Parent saw, of two whose Proposals read alike", async () => {
    const t = newTest();
    const { as, targets, observationId, proposalId } = await waiting(t);
    const memberId = targets.sam.memberId;
    await as.sam.mutation(api.health.addObservation, { memberId, kind: "weight", at: AT + 60_000, value: TYPED });
    const other = (await as.pat.query(api.health.latest, { memberId }))[0];
    expect((await as.sam.mutation(api.health.removeObservation, { observationId: other._id, version: 1 })).status).toBe("proposed");
    const { entries } = await as.pat.query(api.proposals.pending, {});
    expect(entries.map((e) => e.summary)).toEqual(["Delete a Weight for Sam", "Delete a Weight for Sam"]);

    expect(await as.pat.query(api.health.proposed, { proposalId })).toEqual({ kind: "weight", now: { at: AT, value: VALUE } });
    // The Parent's yes, and nobody else's.
    expect(await refusal(approve(as.sam, proposalId))).toBe("Only a Parent can do this");
    expect(await refusal(approve(as.stranger, proposalId))).toBe("Not signed in, or not a Member of this Family");
    await approve(as.pat, proposalId);
    const left = (await everything(t)).observations.filter((o) => o.kind !== "reportValue");
    expect(left.map((o) => o._id)).not.toContain(observationId);
    expect(left.filter((o) => o.memberId === memberId)).toMatchObject([{ _id: other._id, value: TYPED }]);
  });

  it("is not approved by an app that does not say it showed the record", async () => {
    const t = newTest();
    const { as, proposalId } = await waiting(t);
    const start = await everything(t);
    const blind = (who: As) => who.mutation(api.proposals.decide, { proposalId, approve: true });
    expect(await refusal(blind(as.pat))).toBe('Look at the record first: close the app, open it again, and choose "See the record"');
    expect(await refusal(blind(as.sam))).toBe("Only a Parent can do this");
    expect(await everything(t)).toEqual(start);
    // Declining takes nothing away, so it needs no look.
    await as.pat.mutation(api.proposals.decide, { proposalId, approve: false });
    expect(await proposal(t)).toMatchObject({ status: "declined", args: "{}" });
  });

  it("is asked for once: a second ask says that the first one waits", async () => {
    const t = newTest();
    const { as, targets, observationId, proposalId } = await waiting(t);
    const start = await everything(t);
    const ask = (version: number) => as.sam.mutation(api.health.removeObservation, { observationId, version });
    expect(await refusal(ask(1))).toBe("You already asked a Parent to delete this. It waits for their answer.");
    expect(await everything(t)).toEqual(start);
    // Another record of theirs is another matter.
    await as.sam.mutation(api.health.addObservation, { memberId: targets.sam.memberId, kind: "pulse", at: AT, value: 60 });
    const pulse = (await everything(t)).observations.find((o) => o.kind === "pulse")!;
    expect((await as.sam.mutation(api.health.removeObservation, { observationId: pulse._id, version: 1 })).status).toBe("proposed");
    // So is the same one after a no, and after a change that ended the first ask.
    await as.pat.mutation(api.proposals.decide, { proposalId, approve: false });
    expect((await ask(1)).status).toBe("proposed");
    await as.sam.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED });
    expect((await ask(2)).status).toBe("proposed");
  });

  it("that still waits does not stop the Child, now a Parent, from deleting it", async () => {
    const t = newTest();
    const { as, targets, observationId } = await waiting(t);
    await t.run(async (ctx) => ctx.db.patch("members", targets.sam.memberId as Id<"members">, { role: "parent" }));
    expect((await as.sam.mutation(api.health.removeObservation, { observationId, version: 1 })).status).toBe("applied");
    expect(await proposal(t)).toMatchObject({ status: "pending", args: "{}" });
  });

  it("takes no other version than the one the Parent saw", async () => {
    const t = newTest();
    const { as, observationId, proposalId } = await waiting(t);
    expect(await as.pat.query(api.health.proposed, { proposalId })).toMatchObject({ now: { value: VALUE } });
    // The Child changes it, there and back, while the Parent looks.
    await as.sam.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED });
    await as.sam.mutation(api.health.editObservation, { observationId, version: 2, at: AT, value: VALUE });
    expect(await as.pat.query(api.health.proposed, { proposalId })).toBeNull();
    expect(await refusal(approve(as.pat, proposalId))).toBe("What this is about changed or went since; decline it instead");
    expect(await t.run(async (ctx) => ctx.db.get("observations", observationId))).toMatchObject({ value: VALUE, version: 3 });
  });

  it("is emptied when a Parent declines it, and the record stays", async () => {
    const t = newTest();
    const { as, observationId, proposalId } = await waiting(t);
    await as.pat.mutation(api.proposals.decide, { proposalId, approve: false });
    expect(await proposal(t)).toMatchObject({ status: "declined", args: "{}" });
    expect(await t.run(async (ctx) => ctx.db.get("observations", observationId))).not.toBeNull();
  });

  it("is emptied when the Child is removed", async () => {
    const t = newTest();
    const { as, targets } = await waiting(t);
    await as.pat.mutation(api.members.remove, { memberId: targets.sam.memberId as Id<"members"> });
    expect(await proposal(t)).toMatchObject({ status: "declined", args: "{}" });
  });

  for (const [how, change] of [
    ["changes", (as: As, observationId: string) => as.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED })],
    ["is deleted", (as: As, observationId: string) => as.mutation(api.health.removeObservation, { observationId, version: 1 })],
  ] as const) {
    it(`is emptied at once when the record ${how}, and can then only be declined`, async () => {
      const t = newTest();
      const { as, targets, observationId, proposalId } = await waiting(t);
      // Another waiting one, about another record, keeps what it asked for.
      const other = await as.sam.mutation(api.health.addObservation, { memberId: targets.sam.memberId, kind: "pulse", at: AT, value: 60 });
      expect(other.status).toBe("applied");
      const pulse = (await everything(t)).observations.find((o) => o.kind === "pulse")!;
      await as.sam.mutation(api.health.removeObservation, { observationId: pulse._id, version: 1 });
      await change(as.pat, observationId);
      const [stale, kept] = (await everything(t)).proposals;
      expect(stale).toMatchObject({ status: "pending", args: "{}" });
      expect(JSON.parse(kept.args)).toEqual({ observationId: pulse._id, version: 1 });
      const start = await everything(t);
      expect(await refusal(approve(as.pat, proposalId))).toBe("What this is about changed or went since; decline it instead");
      expect(await everything(t)).toEqual(start);
      await as.pat.mutation(api.proposals.decide, { proposalId, approve: false });
      expect(await proposal(t)).toMatchObject({ status: "declined", args: "{}" });
    });
  }
});

describe("a Child at Suggest", () => {
  async function suggesting(t: T) {
    const f = await family(t);
    await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.targets.sam.memberId as Id<"members"> }, area: "health", level: "suggest" });
    return f;
  }

  it("has their typed value kept only while the Proposal waits, and in no text", async () => {
    const t = newTest();
    const { as, targets } = await suggesting(t);
    const { memberId, observationId } = targets.sam;
    await as.sam.mutation(api.health.addObservation, { memberId, kind: "weight", at: AT, value: TYPED });
    await as.sam.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED });
    const { entries } = await as.pat.query(api.proposals.pending, {});
    expect(entries.map((e) => e.summary)).toEqual(["Add a Weight for Sam", "Change a Weight for Sam"]);
    expect(JSON.stringify([entries, await as.pat.query(api.activity.recent, {}), await as.sam.query(api.proposals.mine, {})])).not.toMatch(DIGITS);
    await approve(as.pat, entries[0]._id);
    await as.pat.mutation(api.proposals.decide, { proposalId: entries[1]._id, approve: false });
    const { proposals, activity, observations } = await everything(t);
    expect(proposals.map((p) => [p.status, p.args])).toEqual([
      ["approved", "{}"],
      ["declined", "{}"],
    ]);
    expect(JSON.stringify([proposals, activity])).not.toMatch(DIGITS);
    expect(observations.filter((o) => o.memberId === memberId && o.kind !== "reportValue").map((o) => o.value)).toEqual([VALUE, TYPED]);
  });

  it("has a waiting edit emptied when the record changes before a Parent decides", async () => {
    const t = newTest();
    const { as, targets } = await suggesting(t);
    const { observationId } = targets.sam;
    await as.sam.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED });
    await as.alex.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: 60 });
    expect((await everything(t)).proposals).toMatchObject([{ status: "pending", args: "{}" }]);
  });

  it("is refused a value out of range at once, not when a Parent decides", async () => {
    const t = newTest();
    const { as, targets } = await suggesting(t);
    const { observationId } = targets.sam;
    expect(await refusal(as.sam.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: 701 }))).toContain("from 0.2 to 700 kg");
    expect((await everything(t)).proposals).toEqual([]);
  });

  it("has every one of the waiting Proposals about a record emptied", async () => {
    const t = newTest();
    const { as, targets } = await suggesting(t);
    const { observationId } = targets.sam;
    for (let i = 0; i < MAX_WAITING_PER_PROPOSER; i++) await as.sam.mutation(api.health.editObservation, { observationId, version: 1, at: AT, value: TYPED });
    await as.pat.mutation(api.health.removeObservation, { observationId, version: 1 });
    expect(new Set((await everything(t)).proposals.map((p) => p.args))).toEqual(new Set(["{}"]));
  });
});

describe("a Proposal no one should have made", () => {
  // Written straight into the table, as a fault elsewhere or an old Backup might.
  async function planted(t: T, proposerKind: "member" | "agent" | "familyAgent", proposerId: Id<"members"> | undefined, target: Target) {
    return await t.run(async (ctx) =>
      ctx.db.insert("proposals", { area: "health", kind: "observation.delete", args: JSON.stringify(remove(target)), summary: "Delete a Weight", proposerKind, proposerId, status: "pending" }),
    );
  }

  it("cannot be approved into Health: an Agent's, or a Child's about someone else", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const [pat, sam] = [targets.pat.memberId as Id<"members">, targets.sam.memberId as Id<"members">];
    for (const subject of [{ kind: "agent" as const, memberId: pat }, { kind: "familyAgent" as const }]) {
      await as.pat.mutation(api.access.set, { subject, area: "health", level: "act" });
    }
    const start = (await everything(t)).observations;
    const refused = [
      [await planted(t, "agent", pat, targets.pat), "No Agent has Access to Health yet"],
      [await planted(t, "familyAgent", undefined, targets.sam), "No Agent has Access to Health yet"],
      [await planted(t, "member", sam, targets.alex), NO_SUCH_RECORD],
    ] as const;
    for (const [proposalId, why] of refused) {
      expect(await refusal(approve(as.alex, proposalId))).toBe(why);
    }
    expect((await everything(t)).observations).toEqual(start);
  });
});

describe("health.visits and health.visitsSince", () => {
  const visit = (memberId: string, at: number) => ({ memberId, kind: "doctor", with: "Dr. Ada", at });

  it("share a Member's Visits between them: from a time on, soonest first, and before it, newest first", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const { memberId, visitId } = targets.pat;
    for (const at of [AT + 2 * DAY, AT - 2 * DAY, AT + DAY, AT - DAY]) await as.pat.mutation(api.health.addVisit, visit(memberId, at));
    const since = await as.pat.query(api.health.visitsSince, { memberId, since: AT });
    expect(since.visits.map((v) => v.at)).toEqual([AT, AT + DAY, AT + 2 * DAY]);
    expect(since.visits[0]).toEqual({ _id: visitId, ...VISIT, version: 1 });
    const before = (paginationOpts: { numItems: number; cursor: string | null }) => as.pat.query(api.health.visits, { memberId, before: AT, paginationOpts });
    expect((await before(page)).page.map((v) => v.at)).toEqual([AT - DAY, AT - 2 * DAY]);
    const first = await before({ numItems: 1, cursor: null });
    expect((await before({ numItems: 1, cursor: first.continueCursor })).page.map((v) => v.at)).toEqual([AT - 2 * DAY]);
  });

  it("give no more than their limits, and say when there are more", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const memberId = targets.pat.memberId as Id<"members">;
    await t.run(async (ctx) => {
      for (let i = 1; i <= MAX_VISITS_SINCE; i++) await ctx.db.insert("visits", { ...visit(memberId, AT + i * DAY), memberId, version: 1 });
    });
    expect((await as.pat.query(api.health.visits, { memberId, before: AT + 1000 * DAY, paginationOpts: { numItems: 10_000, cursor: null } })).page).toHaveLength(VISITS_PAGE);
    const { visits, more } = await as.pat.query(api.health.visitsSince, { memberId, since: AT });
    expect([visits.length, visits[0].at, more]).toEqual([MAX_VISITS_SINCE, AT, true]);
    expect(await as.pat.query(api.health.visitsSince, { memberId, since: AT + 1 })).toMatchObject({ more: false });
  });
});

describe("a change to a Visit", () => {
  const stored = async (t: T, visitId: string) => await t.run(async (ctx) => ctx.db.get("visits", visitId as Id<"visits">));

  it("is made at once by a Parent, to their own and to a Child's, with a new version", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    for (const { memberId, visitId } of [targets.pat, targets.sam]) {
      expect(await as.pat.mutation(api.health.editVisit, { visitId, version: 1, ...TYPED_VISIT })).toEqual({ status: "applied" });
      expect(await stored(t, visitId)).toMatchObject({ memberId, ...TYPED_VISIT, version: 2 });
      // A note taken out is gone, not kept as it was.
      await as.pat.mutation(api.health.editVisit, { visitId, version: 2, ...TYPED_VISIT, note: " " });
      expect(await stored(t, visitId)).not.toHaveProperty("note");
      const changed = "That Visit changed since; look at it again";
      expect(await refusal(as.pat.mutation(api.health.editVisit, { visitId, version: 1, ...TYPED_VISIT }))).toBe(changed);
      expect(await refusal(as.pat.mutation(api.health.removeVisit, { visitId, version: 2 }))).toBe(changed);
      expect(await refusal(as.robin.mutation(api.health.removeVisit, { visitId, version: 2 }))).toBe(NO_SUCH_RECORD);
      await as.pat.mutation(api.health.removeVisit, { visitId, version: 3 });
      expect(await stored(t, visitId)).toBeNull();
    }
  });

  it("that changes nothing does nothing, a Child's ask included", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const start = await everything(t);
    const same = { visitId: targets.sam.visitId, version: 1, ...VISIT, with: ` ${VISIT.with} ` };
    for (const who of [as.pat, as.sam]) expect(await who.mutation(api.health.editVisit, same)).toEqual({ status: "unchanged" });
    expect(await everything(t)).toEqual(start);
  });

  it("is refused with words that never repeat what was sent", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const start = await everything(t);
    const { memberId, visitId } = targets.pat;
    for (const wrong of [{ kind: "62.519" }, { with: "62.519 ".repeat(100) }, { with: ["62.519"] }, { at: "62.519" }, { note: "62.519 ".repeat(1000) }, { note: { text: "62.519" } }]) {
      for (const run of [
        as.pat.mutation(api.health.addVisit, { memberId, ...TYPED_VISIT, ...wrong } as never),
        as.pat.mutation(api.health.editVisit, { visitId, version: 1, ...TYPED_VISIT, ...wrong } as never),
      ]) {
        const answer = String(await refusal(run));
        expect(answer).toMatch(/Visit/);
        expect(answer).not.toMatch(DIGITS);
      }
    }
    expect(await everything(t)).toEqual(start);
  });

  it("of a Parent's own shows nowhere to the other Parent", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const { memberId, visitId } = targets.pat;
    const see = async () => [await as.alex.query(api.activity.recent, {}), await as.alex.query(api.proposals.pending, {}), (await everything(t)).jobs];
    const before = await see();
    await as.pat.mutation(api.health.addVisit, { memberId, ...TYPED_VISIT });
    await as.pat.mutation(api.health.editVisit, { visitId, version: 1, ...TYPED_VISIT });
    await as.pat.mutation(api.health.removeVisit, { visitId, version: 2 });
    expect(await see()).toEqual(before);
  });

  it("of a Child's leaves a line that says it was a Visit, and nothing more", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const { memberId, visitId } = targets.sam;
    const before = (await everything(t)).activity.length;
    await as.pat.mutation(api.health.addVisit, { memberId, ...TYPED_VISIT });
    await as.pat.mutation(api.health.editVisit, { visitId, version: 1, ...TYPED_VISIT });
    await as.alex.mutation(api.health.removeVisit, { visitId, version: 2 });
    const after = await everything(t);
    expect(after.activity.slice(before).map(({ actorName, summary }) => [actorName, summary])).toEqual([
      ["Pat", "added a Visit for Sam"],
      ["Pat", "changed a Visit for Sam"],
      ["Alex", "deleted a Visit for Sam"],
    ]);
    expect(JSON.stringify(after.activity)).not.toMatch(DIGITS);
    expect([after.earlierVersions, after.jobs]).toEqual([[], []]);
  });
});

describe("a Child's Visit", () => {
  const visitsOf = async (t: T, { memberId }: Target) => (await everything(t)).visits.filter((v) => v.memberId === memberId).map(({ _id, _creationTime, memberId: _, version: __, ...fields }) => fields);

  // Each change a Child asks for, what stands beside "Approve", and what comes of it.
  const ASKS = [
    { ask: "add", summary: "Add a Visit for Sam", make: (as: As, target: Target) => as.mutation(api.health.addVisit, addOne(target)), shows: { then: TYPED_VISIT }, after: [VISIT, TYPED_VISIT] },
    { ask: "change", summary: "Change a Visit for Sam", make: (as: As, target: Target) => as.mutation(api.health.editVisit, editOne(target)), shows: { now: VISIT, then: TYPED_VISIT }, after: [TYPED_VISIT] },
    { ask: "delete", summary: "Delete a Visit for Sam", make: (as: As, target: Target) => as.mutation(api.health.removeVisit, removeOne(target)), shows: { now: VISIT }, after: [] },
  ];
  async function asked(t: T, make: (as: As, target: Target) => Promise<{ status: string; proposalId?: Id<"proposals"> }>) {
    const f = await family(t);
    const made = await make(f.as.sam, f.targets.sam);
    expect(made.status).toBe("proposed");
    return { ...f, proposalId: made.proposalId! };
  }
  const texts = async (t: T, as: { pat: As; sam: As }) => {
    const { proposals, activity } = await everything(t);
    return JSON.stringify([proposals.map((p) => p.summary), activity, await as.pat.query(api.proposals.pending, {}), await as.sam.query(api.proposals.mine, {}), await as.pat.query(api.activity.recent, {})]);
  };

  for (const { ask, summary, make, shows, after } of ASKS) {
    describe(`to ${ask}`, () => {
      it("waits, and says what it is about to whoever may open it, and in no summary", async () => {
        const t = newTest();
        const { as, targets, proposalId } = await asked(t, make);
        expect(await visitsOf(t, targets.sam)).toEqual([VISIT]);
        expect((await as.pat.query(api.proposals.pending, {})).entries).toMatchObject([{ summary, proposer: "Sam", area: "health", kind: `visit.${ask === "change" ? "edit" : ask}` }]);
        expect(await texts(t, as)).not.toMatch(DIGITS);
        for (const who of [as.pat, as.alex, as.sam]) expect(await who.query(api.health.proposedVisit, { proposalId })).toEqual(shows);
        expect(await refusal(as.robin.query(api.health.proposedVisit, { proposalId }))).toBe(NO_SUCH_RECORD);
        const { then } = shows as { then?: object };
        for (const who of [as.pat, as.sam]) {
          expect(await who.query(api.health.visitsAsked, { memberId: targets.sam.memberId })).toEqual([
            { proposalId, ask, ...(ask !== "add" && { visitId: targets.sam.visitId }), ...(then && { then }) },
          ]);
        }
      });

      it("is made by a Parent's yes beside the record, and by no other", async () => {
        const t = newTest();
        const { as, targets, proposalId } = await asked(t, make);
        const start = await everything(t);
        expect(await refusal(as.alex.mutation(api.proposals.decide, { proposalId, approve: true }))).toMatch(/^Look at the record first/);
        expect(await refusal(approve(as.sam, proposalId))).toBe("Only a Parent can do this");
        expect(await everything(t)).toEqual(start);
        await approve(as.alex, proposalId);
        expect(await visitsOf(t, targets.sam)).toEqual(after);
        expect((await everything(t)).proposals).toMatchObject([{ status: "approved", args: "{}" }]);
        expect(await texts(t, as)).not.toMatch(DIGITS);
        expect(await as.pat.query(api.health.proposedVisit, { proposalId })).toBeNull();
        expect(await as.sam.query(api.health.visitsAsked, { memberId: targets.sam.memberId })).toEqual([]);
      });

      it("leaves nothing of what was typed after a Parent's no", async () => {
        const t = newTest();
        const { as, targets, proposalId } = await asked(t, make);
        await as.pat.mutation(api.proposals.decide, { proposalId, approve: false });
        expect(await visitsOf(t, targets.sam)).toEqual([VISIT]);
        expect((await everything(t)).proposals).toMatchObject([{ status: "declined", args: "{}" }]);
        // The Child can ask again.
        expect((await make(as.sam, targets.sam)).status).toBe("proposed");
      });

      it("is not shown by the function that shows Observations, which an app from before Visits asks", async () => {
        const t = newTest();
        const { as, proposalId } = await asked(t, make);
        expect(await refusal(as.pat.query(api.health.proposed, { proposalId }))).toBe("This is about a Visit. Close the app and open it again to see it.");
        expect(await refusal(as.robin.query(api.health.proposed, { proposalId }))).toBe(NO_SUCH_RECORD);
      });
    });
  }

  it("is asked about once at a time, so that no ask ends another without a word", async () => {
    const t = newTest();
    const { as, targets, proposalId } = await asked(t, ASKS[1].make);
    const start = await everything(t);
    const waits = "You already asked a Parent about this Visit. It waits for their answer.";
    expect(await refusal(as.sam.mutation(api.health.editVisit, { ...editOne(targets.sam), note: "Another 62.519." }))).toBe(waits);
    expect(await refusal(as.sam.mutation(api.health.removeVisit, removeOne(targets.sam)))).toBe(waits);
    expect(await everything(t)).toEqual(start);
    // One to add is another matter, however many wait.
    for (let i = 0; i < 2; i++) expect((await as.sam.mutation(api.health.addVisit, addOne(targets.sam))).status).toBe("proposed");
    await approve(as.pat, proposalId);
    expect((await as.sam.mutation(api.health.removeVisit, { visitId: targets.sam.visitId, version: 2 })).status).toBe("proposed");
  });

  it.each([
    ["changes", (as: As, { visitId }: Target) => as.mutation(api.health.editVisit, { visitId, version: 1, ...VISIT, note: "Something else." })],
    ["deletes", (as: As, target: Target) => as.mutation(api.health.removeVisit, removeOne(target))],
  ])("that a Parent %s ends the ask that waited about it, which can then only be declined", async (_, change) => {
    const t = newTest();
    const { as, targets, proposalId } = await asked(t, ASKS[1].make);
    // About another record: it keeps what it asked for.
    await as.sam.mutation(api.health.removeObservation, remove(targets.sam));
    await change(as.alex, targets.sam);
    const [ended, kept] = (await everything(t)).proposals;
    expect(ended).toMatchObject({ status: "pending", args: "{}" });
    expect(JSON.parse(kept.args)).toEqual(remove(targets.sam));
    expect(await as.sam.query(api.health.visitsAsked, { memberId: targets.sam.memberId })).toEqual([]);
    expect(await as.pat.query(api.health.proposedVisit, { proposalId })).toBeNull();
    expect(await refusal(approve(as.pat, proposalId))).toBe("What this is about changed or went since; decline it instead");
  });

  it("that no version but the one the Parent saw is changed, also when the change did not end the ask", async () => {
    const t = newTest();
    const { as, targets, proposalId } = await asked(t, ASKS[1].make);
    await t.run(async (ctx) => ctx.db.patch("visits", targets.sam.visitId as Id<"visits">, { note: "Something else.", version: 2 }));
    expect(await refusal(as.pat.query(api.health.proposedVisit, { proposalId }))).toBe("That Visit changed since; look at it again");
    expect(await refusal(approve(as.pat, proposalId))).toBe("That Visit changed since; look at it again");
  });

  it("is refused at once when it could never be made, not when a Parent decides", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const start = await everything(t);
    expect(await refusal(as.sam.mutation(api.health.addVisit, { ...addOne(targets.sam), note: "a".repeat(2001) }))).toBe("A Visit's note is at most 2,000 characters");
    expect(await refusal(as.sam.mutation(api.health.editVisit, { ...editOne(targets.sam), version: 2 }))).toBe("That Visit changed since; look at it again");
    expect(await everything(t)).toEqual(start);
  });

  it("cannot be asked for by an Agent, or about someone else, were such a Proposal there", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const sam = targets.sam.memberId as Id<"members">;
    await as.pat.mutation(api.access.set, { subject: { kind: "agent", memberId: sam }, area: "health", level: "act" });
    const start = (await everything(t)).visits;
    for (const [proposerKind, target, why] of [
      ["agent", targets.sam, "No Agent has Access to Health yet"],
      ["member", targets.alex, NO_SUCH_RECORD],
    ] as const) {
      for (const [kind, args] of [["visit.add", addOne(target)], ["visit.edit", editOne(target)], ["visit.delete", removeOne(target)]] as const) {
        const proposalId = await t.run(async (ctx) =>
          ctx.db.insert("proposals", { area: "health", kind, args: JSON.stringify(args), summary: "A Visit", proposerKind, proposerId: sam, status: "pending" }),
        );
        expect([kind, await refusal(approve(as.pat, proposalId))]).toEqual([kind, why]);
        expect([kind, await refusal(as.pat.query(api.health.proposedVisit, { proposalId }))]).toEqual([kind, target === targets.sam ? "no refusal" : NO_SUCH_RECORD]);
      }
    }
    expect((await everything(t)).visits).toEqual(start);
  });

  it("is about a Visit only to the function for Visits: an Observation's Proposal gets the one answer for no", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const made = await as.sam.mutation(api.health.removeObservation, remove(targets.sam));
    if (made.status !== "proposed") throw new Error("expected a Proposal");
    expect(await refusal(as.pat.query(api.health.proposedVisit, { proposalId: made.proposalId }))).toBe(NO_SUCH_RECORD);
  });
});

describe("a Member whose role changes", () => {
  it("opens and closes at once to the other Parent, and opens a sibling's only as a Parent", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const read = (who: As, whose: string) => who.query(api.health.observations, { memberId: targets[whose].memberId, paginationOpts: page });
    const become = async (role: "parent" | "child") => t.run(async (ctx) => ctx.db.patch("members", targets.sam.memberId as Id<"members">, { role }));
    await become("parent");
    expect(await refusal(read(as.pat, "sam"))).toBe(NO_SUCH_RECORD);
    expect(await refusal(as.pat.mutation(api.health.removeObservation, remove(targets.sam)))).toBe(NO_SUCH_RECORD);
    expect((await read(as.sam, "robin")).page).toHaveLength(1);
    expect(await refusal(read(as.sam, "pat"))).toBe(NO_SUCH_RECORD);
    await become("child");
    expect((await read(as.pat, "sam")).page).toHaveLength(1);
    expect(await refusal(read(as.sam, "robin"))).toBe(NO_SUCH_RECORD);
  });
});

describe("a removed Member's Health", () => {
  it("stays in the database, and opens for nobody, someone added again under the same address included", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const kept = (await everything(t)).observations.map((o) => o.memberId as string);
    expect(kept).toEqual(expect.arrayContaining([targets.removedChild.memberId, targets.removedParent.memberId]));
    const again = await as.pat.mutation(api.members.add, { name: "Kim", email: "kim@example.org", role: "child" });
    await t.run(async (ctx) => ctx.db.patch("members", again, { workosUserId: "user_kim" }));
    expect((await as.removedChild.query(api.health.observations, { memberId: again, paginationOpts: page })).page).toEqual([]);
    expect(await refusal(as.removedChild.query(api.health.observations, { memberId: targets.removedChild.memberId, paginationOpts: page }))).toBe(NO_SUCH_RECORD);
  });
});

// A row that code before or after this one wrote. None is written yet.
describe("a value from a report", () => {
  it("is no Observation of the lists, the trends and the cards, and opens as no record of theirs", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const { memberId, observationId } = targets.sam;
    const values = await t.run(async (ctx) => {
      const row = { memberId: memberId as Id<"members">, at: AT + 60_000, version: 1 };
      return [
        await ctx.db.insert("observations", { ...row, kind: "reportValue", name: "CRP", text: "<62.519" }),
        await ctx.db.insert("observations", { ...row, kind: "reportValue", name: "LDL", text: "62.519", value: TYPED }),
        // Were it of a kind that a Member types too.
        await ctx.db.insert("observations", { ...row, kind: "weight", text: "62.519", value: TYPED }),
      ];
    });
    for (const kind of [undefined, "weight", "reportValue"]) {
      const { page: found } = await as.sam.query(api.health.observations, { memberId, kind, paginationOpts: { numItems: 1, cursor: null } });
      expect([kind, found.map((o) => o._id)]).toEqual([kind, kind === "reportValue" ? [] : [observationId]]);
    }
    // Nor does it hide the Member's own behind it, or take its place in a trend.
    expect((await as.sam.query(api.health.latest, { memberId })).map((o) => o._id)).toEqual([observationId]);
    const trend = await t.run(async (ctx) => {
      const member = (await ctx.db.get("members", memberId as Id<"members">))!;
      return await readSince(ctx, { kind: "member", member }, memberId, "weight", 0, 1);
    });
    expect([trend.found.map((o) => o._id), trend.every]).toEqual([[observationId], undefined]);
    expect(JSON.stringify([
      await as.sam.query(api.health.latest, { memberId }),
      await as.sam.query(api.health.recent, { memberId, since: 0 }),
      await as.sam.query(api.health.trend, { memberId, kind: "weight", since: 0 }),
      await as.sam.query(api.health.trend, { memberId, kind: "reportValue", since: 0 }),
    ])).not.toMatch(/62\.519/);
    const start = await everything(t);
    for (const id of values) {
      expect(await refusal(as.pat.mutation(api.health.editObservation, { observationId: id, version: 1, at: AT, value: 60 }))).toBe(NO_SUCH_RECORD);
      expect(await refusal(as.sam.mutation(api.health.removeObservation, { observationId: id, version: 1 }))).toBe(NO_SUCH_RECORD);
    }
    expect(await everything(t)).toEqual(start);
  });

  it("goes with its report, and no other does", async () => {
    const t = newTest();
    const { as, targets } = await family(t);
    const { memberId, documentId, observationId } = targets.pat;
    const other = await t.run(async (ctx) => {
      const row = { memberId: memberId as Id<"members">, at: AT, version: 1, kind: "reportValue", name: "LDL", text: "62.519", value: TYPED };
      await ctx.db.insert("observations", { ...row, documentId });
      await ctx.db.insert("observations", { ...row, documentId, text: "<62.519", value: undefined });
      return await ctx.db.insert("observations", { ...row, documentId: targets.sam.documentId });
    });
    await as.pat.mutation(api.health.removeDocument, aboutDoc(targets.pat));
    const left = await t.run(async (ctx) => (await ctx.db.query("observations").collect()).map((o) => o._id));
    expect(left).toEqual(expect.arrayContaining([other, observationId]));
    expect(await t.run(async (ctx) => (await ctx.db.query("observations").collect()).filter((o) => o.documentId === documentId))).toEqual([]);
  });
});
