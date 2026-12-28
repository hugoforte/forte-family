import { defineSchema, defineTable } from "convex/server";
import { v, type Infer } from "convex/values";
import { accessLevelValidator, areaValidator, callerKindValidator, proposalStatusValidator } from "./lib/accessRules";
import { exerciseTypeValidator } from "./lib/trainingRules";
import { repeatsValidator } from "./lib/repeat";
import { PROGRAM_IDS } from "./lib/programRules";
import { workoutExerciseValidator, workoutProgramValidator } from "./lib/workouts";

export const roleValidator = v.union(v.literal("parent"), v.literal("child"));

// Why setting up a Member's sign-in failed: WorkOS did not work just then,
// refused the email address, or refused this deployment's API key.
export const signInSetupReasonValidator = v.union(v.literal("unavailable"), v.literal("addressRefused"), v.literal("keyRefused"));
export type SignInSetupReason = Infer<typeof signInSetupReasonValidator>;

// How the newest try at setting up a Member's sign-in stands (signInSetup.ts).
// giveUpJobId is the scheduled job that ends a try left running.
const signInSetupValidator = v.union(
  v.object({ status: v.literal("running"), attempt: v.number(), giveUpJobId: v.string() }),
  v.object({ status: v.literal("done"), attempt: v.number() }),
  v.object({ status: v.literal("failed"), attempt: v.number(), reason: signInSetupReasonValidator }),
);

// Whose Access a row sets: a Member, that Member's Agent, or the Family Agent.
export const accessSubjectKindValidator = callerKindValidator;

export const activityActionValidator = v.union(
  v.literal("family.started"),
  v.literal("member.added"),
  v.literal("member.signedIn"),
  v.literal("member.signInReset"),
  v.literal("member.signedInAgain"),
  v.literal("member.removed"),
  v.literal("access.changed"),
  v.literal("proposal.made"),
  v.literal("proposal.approved"),
  v.literal("proposal.declined"),
  v.literal("chore.added"),
  v.literal("chore.changed"),
  v.literal("chore.deleted"),
  v.literal("chore.putBack"),
  v.literal("chore.done"),
  v.literal("chore.confirmed"),
  v.literal("chore.sentBack"),
  v.literal("reward.added"),
  v.literal("reward.changed"),
  v.literal("reward.deleted"),
  v.literal("reward.bought"),
  v.literal("purchase.given"),
  v.literal("purchase.refunded"),
  v.literal("workout.added"),
  v.literal("workout.changed"),
  v.literal("workout.deleted"),
  v.literal("workout.putBack"),
  v.literal("exercise.added"),
  v.literal("exercise.broughtIn"),
  v.literal("program.started"),
  v.literal("program.changed"),
  v.literal("program.stopped"),
  v.literal("connection.added"),
  v.literal("connection.removed"),
  v.literal("workout.imported"),
  // Every kind of change to a Child's Health; the summary says which.
  v.literal("health.changed"),
  // A Task deleted or given to someone else, a change to a Project, and Tasks
  // brought in; the summary says which.
  v.literal("task.changed"),
  v.literal("project.changed"),
  v.literal("task.imported"),
  // An Item taken off the Shopping List, and what an Agent changed there; the
  // summary says which.
  v.literal("food.changed"),
  // What a Parent took out of the Family Meeting or let back, without a word of it.
  v.literal("meeting.changed"),
  // A Parent deleted the Note of somebody else or brought it back, without its title.
  v.literal("note.changed"),
);

export const weightUnitValidator = v.union(v.literal("kg"), v.literal("lb"));

export const programIdValidator = v.union(...PROGRAM_IDS.map((id) => v.literal(id)));

// One Exercise of a Program on one piece of equipment: its working weight,
// in the Enrollment's unit, and its misses in a row.
export const programStateValidator = v.object({ exercise: v.string(), equipment: v.string(), weight: v.number(), failures: v.number() });

// A Reward paid in money is an Allowance: the amount in the currency's
// smallest unit (cents), and the ISO 4217 code.
export const allowanceValidator = v.object({ amount: v.number(), currency: v.string() });

export const choreStatusValidator = v.union(v.literal("open"), v.literal("done"), v.literal("confirmed"));

// Who made a Proposal: a Member (a Child at Suggest), a Member's Agent, or the
// Family Agent.
export const proposerKindValidator = callerKindValidator;

export { proposalStatusValidator };

// The kinds of AI Work. Each later slice adds its own; checkWorker is a
// Parent's check that the Worker runs and reaches its model.
export const aiWorkKindValidator = v.union(v.literal("checkWorker"));

export default defineSchema({
  // One deployment serves one Family (ADR-0002), so this table holds at most
  // one document. It exists once family:start has run.
  family: defineTable({
    name: v.string(),
    // When the newest Backup was uploaded and checked whole (backups:record),
    // so Parents are warned when the nightly Backups stop.
    lastBackupAt: v.optional(v.number()),
    // When the Worker last asked for AI Work (aiWork:take), so Parents are
    // told when AI Work waits for a Worker that is gone.
    workerSeenAt: v.optional(v.number()),
    // The theme for Members who picked none, and for signed-out pages on a
    // device they used (lib/themes.ts).
    theme: v.optional(v.string()),
  }),

  // AI Work queued for the Worker (ADR-0006), oldest first.
  aiWork: defineTable({
    kind: aiWorkKindValidator,
    // Whose Agent it acts as: a Member's Agent (memberId) or the Family Agent.
    actsFor: v.union(v.literal("agent"), v.literal("familyAgent")),
    memberId: v.optional(v.id("members")),
    // JSON, holding only what that Agent may see.
    input: v.string(),
    status: v.union(v.literal("waiting"), v.literal("running"), v.literal("done"), v.literal("failed")),
    attempts: v.number(),
    takenAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
    // JSON from the Worker.
    result: v.optional(v.string()),
    error: v.optional(v.string()),
    requestedById: v.optional(v.id("members")),
  })
    .index("by_status", ["status"])
    .index("by_kind", ["kind"])
    .index("by_member_status", ["memberId", "status"]),

  // A Parent adds a Member by email address; the person's first sign-in links
  // to that row. Nothing here is copied from the sign-in provider.
  members: defineTable({
    name: v.string(),
    // Trimmed and lowercased on every write (lib/email.ts), since by_email is
    // an exact match.
    email: v.string(),
    role: roleValidator,
    // The WorkOS user id (the token's subject). Absent until the first
    // sign-in.
    workosUserId: v.optional(v.string()),
    firstSignedInAt: v.optional(v.number()),
    // Whether WorkOS has a user they can sign in as. Absent when the app never
    // tried, as for a Member added before it did.
    signInSetup: v.optional(signInSetupValidator),
    // The unit the Member sees and types weights in; kilograms when absent.
    // Weights are stored in kilograms whatever it is.
    weightUnit: v.optional(weightUnitValidator),
    // The theme the Member picked (lib/themes.ts); the Family's when absent.
    theme: v.optional(v.string()),
  })
    .index("by_email", ["email"])
    .index("by_workos_user", ["workosUserId"]),

  // Who changed what, newest last. Written in the same mutation as the
  // change it records.
  activity: defineTable({
    action: activityActionValidator,
    // Absent for changes made from the CLI, such as family:start.
    actorId: v.optional(v.id("members")),
    // The actor's name when the change was made, so the entry still reads
    // after that Member is removed.
    actorName: v.optional(v.string()),
    // The Member the change was about. Kept as a name too, so the entry still
    // reads after that Member is removed.
    subjectId: v.optional(v.id("members")),
    subjectName: v.optional(v.string()),
    // For access.changed: whose Access (the subject Member's own, their
    // Agent's, or the Family Agent's, which has no subject Member), in which
    // Area, and to what.
    accessSubject: v.optional(accessSubjectKindValidator),
    area: v.optional(areaValidator),
    level: v.optional(accessLevelValidator),
    // For proposal.*: whose Proposal (the subject Member's own, their
    // Agent's, or the Family Agent's) and what it asked for.
    proposer: v.optional(proposerKindValidator),
    summary: v.optional(v.string()),
    // For an Agent's edit: the record as it was before, which a Parent can
    // put back (activity.putBack). Cleared once it can no longer be.
    earlierVersionId: v.optional(v.id("earlierVersions")),
  }),

  // The record an Agent's edit replaced (lib/earlierVersions.ts), so a Parent
  // can undo the edit from the Activity (ADR-0005: at Act, an Agent makes
  // changes that can be undone). Kept only while the record is as the edit
  // left it: the next change to it, or deleting it, drops the row.
  earlierVersions: defineTable({
    activityId: v.id("activity"),
    kind: v.union(v.literal("workout"), v.literal("chore")),
    recordId: v.string(),
    // The record's version right after the edit; putting back needs it unchanged.
    version: v.number(),
    // The fields the edit replaced, as JSON.
    fields: v.string(),
  }).index("by_record", ["kind", "recordId"]),

  // Changes an Agent or a Child asked for that wait until a Parent approves or
  // declines them (lib/proposals.ts).
  proposals: defineTable({
    area: areaValidator,
    // A key of proposalKinds() (lib/proposals.ts): the code that applies the change.
    kind: v.string(),
    // The change's arguments as JSON, checked by the kind when it is made and
    // again when it is applied. Those of Health and Meetings are emptied once it
    // is decided, of Health once it can no longer be applied, and of a Task once a full
    // Meeting drops it (EMPTIED_ARGS).
    args: v.string(),
    // What the change does, in words, written when it was proposed.
    summary: v.string(),
    proposerKind: proposerKindValidator,
    // The Member, or the Member whose Agent asked. Absent for the Family Agent.
    proposerId: v.optional(v.id("members")),
    // Kept as a name too, so the Proposal still reads if that Member goes.
    proposerName: v.optional(v.string()),
    status: proposalStatusValidator,
    decidedById: v.optional(v.id("members")),
    decidedByName: v.optional(v.string()),
    decidedAt: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_proposer", ["proposerKind", "proposerId"])
    .index("by_proposer_status", ["proposerKind", "proposerId", "status"]),

  // Chores (lib/chores.ts). Shared with every Member who has Access to Chores
  // and Rewards. open: to do; done: the Child says it is done and it waits for
  // a Parent; confirmed: a Parent confirmed it and its Points were earned.
  chores: defineTable({
    title: v.string(),
    points: v.number(),
    // A Child. Absent means any Child may do it; the one who marks it done is
    // kept in doneById, and the Chore stays open to any Child.
    assigneeId: v.optional(v.id("members")),
    dueAt: v.optional(v.number()),
    repeats: repeatsValidator,
    // The IANA time zone the Chore was set in, and the minutes past midnight
    // it was set to be due at there, so a repeating Chore keeps its
    // wall-clock time (lib/repeat.ts). dueMinutes is set with dueAt.
    timeZone: v.string(),
    dueMinutes: v.optional(v.number()),
    status: choreStatusValidator,
    // Goes up by one whenever the Chore's details change (title, Points, due
    // time, repeat), so an edit or delete waiting as a Proposal is applied
    // only to the Chore as its proposer saw it. Being done, sent back or
    // given to another Child does not count.
    version: v.number(),
    // The Child who marked it done, who earns its Points: its assignee, or
    // for a Chore open to any Child, whoever did it first. A Chore open to any
    // Child stays open to any Child, and so does its next one.
    doneAt: v.optional(v.number()),
    doneById: v.optional(v.id("members")),
    confirmedAt: v.optional(v.number()),
    confirmedById: v.optional(v.id("members")),
    confirmedByName: v.optional(v.string()),
  })
    .index("by_status", ["status"])
    .index("by_status_confirmed", ["status", "confirmedAt"])
    .index("by_assignee", ["assigneeId", "status"])
    .index("by_doneBy", ["doneById", "status"]),

  // Every change to a Member's Points, oldest first. balanceAfter is the
  // Member's Points after this row, so a balance is one indexed read.
  pointEntries: defineTable({
    memberId: v.id("members"),
    amount: v.number(),
    balanceAfter: v.number(),
    // What it was for, in words, kept as text so it still reads after the
    // Chore is gone.
    note: v.string(),
    choreId: v.optional(v.id("chores")),
    byId: v.optional(v.id("members")),
    byName: v.optional(v.string()),
    purchaseId: v.optional(v.id("purchases")),
  }).index("by_member", ["memberId"]),

  // Rewards a Child can buy with Points (lib/rewards.ts). Shared with every
  // Member who has Access to Chores and Rewards.
  rewards: defineTable({
    title: v.string(),
    // What it costs, in Points.
    points: v.number(),
    allowance: v.optional(allowanceValidator),
    // Goes up by one on every change, as a Chore's does.
    version: v.number(),
  }),

  // A Child's Purchases of Rewards. The Reward's title, cost and Allowance
  // are copied, so a Purchase still reads after the Reward changes or goes.
  purchases: defineTable({
    memberId: v.id("members"),
    rewardId: v.id("rewards"),
    title: v.string(),
    points: v.number(),
    allowance: v.optional(allowanceValidator),
    status: v.union(v.literal("waiting"), v.literal("given"), v.literal("refunded")),
    decidedAt: v.optional(v.number()),
    decidedById: v.optional(v.id("members")),
    decidedByName: v.optional(v.string()),
  })
    .index("by_status_decided", ["status", "decidedAt"])
    .index("by_member_status", ["memberId", "status"]),

  // A device a Member turned notifications on for: its Web Push endpoint
  // and the keys that encrypt a message to it.
  pushSubscriptions: defineTable({
    memberId: v.id("members"),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
  })
    .index("by_member", ["memberId"])
    .index("by_endpoint", ["endpoint"]),

  // A Reminder waiting for its time, with the scheduled job that sends it,
  // so a change to what it reminds of can cancel it. The job's id is kept as
  // a string: a restored Backup brings the row back without the job.
  reminders: defineTable({
    kind: v.literal("choreDue"),
    choreId: v.id("chores"),
    at: v.number(),
    jobId: v.string(),
  }).index("by_chore", ["choreId"]),

  // Workouts (lib/workouts.ts), each with its Exercises and their Sets, so a
  // Workout reads, changes and backs up as one record. Shared with every
  // Member who has Access to Training. A removed Member's Workouts stay, as
  // their Chores' history does.
  workouts: defineTable({
    memberId: v.id("members"),
    // When it started, to the minute.
    at: v.number(),
    durationMin: v.optional(v.number()),
    title: v.string(),
    notes: v.optional(v.string()),
    exercises: v.array(workoutExerciseValidator),
    // The time zone it was logged from, for the day the Activity says.
    timeZone: v.optional(v.string()),
    program: v.optional(workoutProgramValidator),
    // Where a Workout brought in from outside came from (a Connector's id, or
    // "yuvomi" for the old planner's history) and its id there, so it comes in once.
    source: v.optional(v.object({ connectorId: v.string(), externalId: v.string() })),
    // Goes up by one on every change, as a Chore's does.
    version: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_member_at", ["memberId", "at"])
    .index("by_member_program", ["memberId", "program.id"])
    .index("by_source", ["memberId", "source.connectorId", "source.externalId"]),

  // A Member following a Program (lib/programs.ts): at most one each. Where
  // each of its Exercises stands is not stored but replayed from the
  // baseline over the Program's Workouts logged since.
  enrollments: defineTable({
    memberId: v.id("members"),
    programId: programIdValidator,
    // Fixed when the Member starts, so the increments and plates stay whole.
    unit: weightUnitValidator,
    equipment: v.string(),
    warmUps: v.boolean(),
    baseline: v.array(programStateValidator),
    // The last workout before since, so the next one is known before any is logged.
    lastKey: v.optional(v.string()),
    since: v.number(),
    // Set when older Workouts were carried forward into the baseline: the
    // Workouts replayed are those done from then on. Absent, those done
    // within a grace before since.
    countsFrom: v.optional(v.number()),
    // Starts at the time the Enrollment started (firstVersion in
    // lib/programs.ts) and goes up by one on every change, and whenever one
    // of its Program Workouts is logged, changed or deleted, so a request or
    // Proposal made before is never applied over what came since, and one
    // made for an Enrollment since stopped never matches the next.
    version: v.number(),
  }).index("by_member", ["memberId"]),

  // A Member's sign-in to an outside service through a Connector
  // (connections.ts), at most one a Connector. Only the Member uses it; Parents see a Child's (never the sealed sign-in) and can disconnect it.
  connections: defineTable({
    memberId: v.id("members"),
    connectorId: v.string(),
    // Who the Member is at the service, such as their email address.
    account: v.string(),
    // The Connector's secret (lib/sealing.ts), bound to this Member and Connector.
    sealed: v.string(),
    // Where the Connector's next poll starts.
    cursor: v.optional(v.string()),
    lastPolledAt: v.optional(v.number()),
    // The last poll's failure.
    error: v.optional(v.string()),
    // Failed polls in a row, for the back-off.
    failures: v.number(),
    nextPollAt: v.number(),
    // The Member's consent to polling: a scheduled job, kept pending while
    // they stay connected and cancelled when they disconnect. A Backup holds
    // no scheduled jobs, so a restored Connection whose job is not pending
    // here is paused until its Member resumes it (connections.ts). Kept as a
    // string, as a Reminder's job is.
    consentJobId: v.optional(v.string()),
  })
    .index("by_member", ["memberId"])
    .index("by_connector_next_poll", ["connectorId", "nextPollAt"]),

  // A Workout a Connection brought that the Training rules refused, kept
  // until its Member brings it in again or dismisses it, so none is lost when
  // the cursor moves past it. A Parent sees that a Child's wait.
  refusedWorkouts: defineTable({
    connectionId: v.id("connections"),
    memberId: v.id("members"),
    // Its id at the service, or what names it when it has none there.
    externalId: v.string(),
    title: v.string(),
    reason: v.string(),
    // The Workout as the Connector gave it, as JSON, to bring in again.
    // Absent when it never can be: too large to keep, or with no id.
    workout: v.optional(v.string()),
  })
    .index("by_connection", ["connectionId", "externalId"])
    // In the order they were refused.
    .index("by_connection_oldest", ["connectionId"])
    .index("by_member", ["memberId"]),

  // The Family's own Exercises (lib/exercises.ts), beside the bundled
  // catalog. Shared with every Member who has Access to Training.
  exercises: defineTable({
    name: v.string(),
    type: exerciseTypeValidator,
    equipment: v.optional(v.string()),
    createdById: v.optional(v.id("members")),
    // Added for an outside service's exercise the catalog lacks: the service, and its id there.
    source: v.optional(v.object({ connectorId: v.string(), externalId: v.string() })),
  }).index("by_source", ["source.connectorId", "source.externalId"]),

  // Observations (glossary): one health value of one Member at one time. Read
  // and written only through lib/healthAccess.ts (ADR-0012). A removed
  // Member's stay, and nobody can open them.
  observations: defineTable({
    memberId: v.id("members"),
    // A key of OBSERVATION_KINDS (lib/observationRules.ts). A string, not a
    // union: a union would fail the deploy that takes a kind out.
    kind: v.string(),
    // When it was taken, to the minute.
    at: v.number(),
    // In the kind's own unit, whatever the Member types: a weight in kilograms.
    // One from a report is in the lab's unit, and absent where the lab gave no
    // one number: "<5", "negative".
    //
    // DO NOT TAKE BACK that `value` is optional, or `text`, once a value from a
    // report is saved: the deploy is refused, and one by hand prints a Member's
    // health value (docs/guides/ci-and-deploy.md, "Taking a change back").
    value: v.optional(v.number()),
    // One from a report, as the lab printed it. One that a Member typed of their
    // own has none, and that tells the two apart.
    text: v.optional(v.string()),
    // The lower number of a blood pressure.
    second: v.optional(v.number()),
    // For a Lab Result: what the lab calls it, the lab's unit, and its
    // reference range in numbers or, where it has none, in the lab's words.
    name: v.optional(v.string()),
    unit: v.optional(v.string()),
    low: v.optional(v.number()),
    high: v.optional(v.number()),
    rangeText: v.optional(v.string()),
    // The document it was read from, and the import that brought it. Strings:
    // there is no table of either.
    documentId: v.optional(v.string()),
    importId: v.optional(v.string()),
    // Where one a Connector brought came from, so it comes in once.
    source: v.optional(v.object({ connectorId: v.string(), externalId: v.string() })),
    // Goes up by one on every change, as a Chore's does.
    version: v.number(),
  })
    .index("by_member_kind_at", ["memberId", "kind", "at"])
    .index("by_member_at", ["memberId", "at"])
    .index("by_document", ["documentId"])
    .index("by_source", ["memberId", "source.connectorId", "source.externalId"])
    .index("by_import", ["importId"]),

  // Visits (glossary): a Member's time with a doctor or dentist. Read and
  // written only through lib/healthAccess.ts (ADR-0012), as Observations are.
  visits: defineTable({
    memberId: v.id("members"),
    // A key of VISIT_KINDS (lib/visitRules.ts); a string, as an Observation's.
    kind: v.string(),
    // Who it is with, as the Member calls them.
    with: v.string(),
    // When it starts, to the minute.
    at: v.number(),
    // What came of it, in the Member's own words.
    note: v.optional(v.string()),
    // Goes up by one on every change, as a Chore's does.
    version: v.number(),
  }).index("by_member_at", ["memberId", "at"]),

  // Health Documents (glossary): a file of a Lab Report or a Body Scan, and what
  // a Member typed about it. Read and written only through lib/healthAccess.ts
  // (ADR-0012), as Observations are, and so are their files.
  healthDocuments: defineTable({
    memberId: v.id("members"),
    // A key of DOCUMENT_KINDS (lib/documentRules.ts); a string, as a Visit's.
    kind: v.string(),
    // As private as a note: it says what was tested.
    title: v.string(),
    // The lab, or whoever made it.
    from: v.optional(v.string()),
    // Its own day, not the day it was added.
    at: v.number(),
    storageId: v.id("_storage"),
    // What the file is by its content, and how many bytes are stored.
    contentType: v.string(),
    size: v.number(),
    // "waiting" for a Parent's answer to a Child who added it, or "kept".
    status: v.string(),
    uploadedById: v.id("members"),
    // Goes up by one on every change, as a Chore's does.
    version: v.number(),
  }).index("by_member_at", ["memberId", "at"]),

  // Medications (glossary): what a Member takes, and when. Read and written
  // only through lib/healthAccess.ts (ADR-0012), as Observations are.
  medications: defineTable({
    memberId: v.id("members"),
    name: v.string(),
    // One after the other, the last one the newest (lib/medicationRules.ts): a
    // change of the amount or the times starts another, so that it says nothing
    // else of a Dose that was already due.
    schedules: v.array(
      v.object({
        from: v.number(),
        until: v.optional(v.number()),
        amount: v.optional(v.string()),
        // Minutes past midnight in the time zone, and none when it is taken as
        // needed. Days of the week from 0, Sunday; none for one that is taken
        // every few days, from a first day by its number (lib/repeat.ts).
        times: v.array(v.number()),
        days: v.array(v.number()),
        // Stays here, also when the code that reads it goes: a deploy refuses a
        // schema that does not know a field some row has.
        every: v.optional(v.object({ days: v.number(), first: v.number() })),
        timeZone: v.string(),
      }),
    ),
    // Absent while it is taken.
    stoppedAt: v.optional(v.number()),
    // Goes up by one on every change, as a Chore's does. A Dose changes nothing here.
    version: v.number(),
  }).index("by_member_stopped", ["memberId", "stoppedAt"]),

  // Doses (glossary) that someone marked: one row for each time that one was
  // due, so that two taps, or two Members, make one. No row: nobody marked it.
  doses: defineTable({
    memberId: v.id("members"),
    medicationId: v.id("medications"),
    // When it was due. Absent for one taken as needed.
    dueAt: v.optional(v.number()),
    // How much it was when it was marked: a change of the Medication since then
    // says nothing else of it. Absent where the Medication says no amount.
    amount: v.optional(v.string()),
    // A key of DOSE_STATUSES (lib/medications.ts); a string, as a Visit's kind.
    status: v.string(),
    // When and by whom that was marked, or taken back.
    at: v.number(),
    byId: v.id("members"),
  }).index("by_medication_due", ["medicationId", "dueAt"]),

  // Corrections of the mark of a Dose, made when it could no longer be taken
  // back: a row for each, so that the first mark and every later word stay in
  // sight. Apart from the Dose, which code without them then reads as before.
  doseCorrections: defineTable({
    memberId: v.id("members"),
    medicationId: v.id("medications"),
    doseId: v.id("doses"),
    // When that Dose was due; for one taken as needed, when its row was made.
    // Finds the corrections of a few weeks.
    doseAt: v.number(),
    // What the Dose is by this correction: taken, missed or notTaken
    // (lib/medications.ts); a string, as a Visit's kind.
    status: v.string(),
    // When, and by which Parent.
    at: v.number(),
    byId: v.id("members"),
  }).index("by_medication_dose_at", ["medicationId", "doseAt"]),

  // Reminders (glossary) of Doses: one row for a Medication whose Reminders are
  // on, and none for one whose are off. Apart from the Medication, whose rows
  // then stay as an app from before Reminders knows them.
  doseReminders: defineTable({
    memberId: v.id("members"),
    medicationId: v.id("medications"),
    // The next Dose, and the scheduled job for it (lib/doseReminders.ts); both
    // absent while no Dose is ahead, as for a Medication that was stopped.
    at: v.optional(v.number()),
    jobId: v.optional(v.string()),
  })
    .index("by_medication", ["medicationId"])
    .index("by_member_at", ["memberId", "at"]),

  // What a Member shares of their Health: one row for one kind of Observation,
  // or one record, and one Member it is shared with. "The Family" is a row for
  // each Member of that day. Read and written only through lib/healthAccess.ts
  // (ADR-0012), which opens nothing by a row alone.
  healthShares: defineTable({
    ownerId: v.id("members"),
    // One of SHARED_WHATS (lib/shareRules.ts); a string, as a Visit's kind.
    what: v.string(),
    // A key of OBSERVATION_KINDS, or the id of the Visit, the Medication or the
    // Health Document.
    of: v.string(),
    withId: v.id("members"),
    // For a kind: what was measured before this stays private, as does what was
    // added before the share was made.
    from: v.optional(v.number()),
    // Who said yes: the Owner, or for a Child's the Parent who approved it.
    byId: v.id("members"),
    // The scheduled job that the share holds by. It is not in a Backup, and a
    // stop cancels it: a row that a restore brings back opens nothing. A row
    // that names none was ended by the Member it is shared with, who took it off
    // their list, and stays for the Owner to read so.
    jobId: v.optional(v.string()),
  })
    .index("by_owner", ["ownerId", "what", "of"])
    .index("by_with", ["withId"]),

  // The Family's calendars that the app shows (lib/calendarRules.ts), at most
  // MAX_CALENDARS. Read for a Member only through lib/calendarAccess.ts, and
  // written only through lib/calendarCopy.ts (ADR-0013). Words the code knows are
  // strings here, as a Visit's kind is.
  //
  // Convex runs a query again when a row it read is written, and an open week
  // reads these with their Events. So a read that brings nothing new writes none:
  // what every read writes is in calendarReads.
  calendars: defineTable({
    connectorId: v.string(),
    // Its id at the service, which can be an address: never in a log, an error,
    // the Activity or an answer.
    externalId: v.string(),
    // What a Parent calls it here.
    name: v.string(),
    // One of CALENDAR_COLORS.
    color: v.string(),
    // The days of its Events are days in this time zone.
    timeZone: v.string(),
    // One of CALENDAR_RIGHTS: what the service lets the app do.
    right: v.string(),
    // For a Member's own calendar, whom its Events are for. It goes with them.
    ownerId: v.optional(v.id("members")),
    // "everyone", "parents" or the Members it is shown to, and nobody else.
    shownTo: v.union(v.string(), v.array(v.id("members"))),
    // A Parent's yes to the app changing it.
    mayWrite: v.boolean(),
    addedById: v.optional(v.id("members")),
    // The days the copy holds, by their number (lib/repeat.ts); absent until it
    // was read whole.
    readFrom: v.optional(v.number()),
    readTo: v.optional(v.number()),
    // Since when the service refuses the calendar to the app. Its Events are
    // shown to nobody from then on.
    notSharedSince: v.optional(v.number()),
  }).index("by_connector_external", ["connectorId", "externalId"]),

  // How far the reading of each calendar is: one row for each, made and deleted
  // with it, and read and written where it is.
  calendarReads: defineTable({
    calendarId: v.id("calendars"),
    // The calendar's, to find those that are due.
    connectorId: v.string(),
    // How many Events the copy holds.
    held: v.number(),
    // What the next read starts from, as the service gave it; absent when the
    // whole window is to be read.
    syncToken: v.optional(v.string()),
    // The newest read, by when it began. What an older one brings is dropped.
    readRun: v.optional(v.number()),
    lastReadAt: v.optional(v.number()),
    nextReadAt: v.number(),
    // Failed reads in a row, for the back-off, and why the last one failed.
    failures: v.number(),
    error: v.optional(v.string()),
    // The last whole read said there is no Event, which the next has to repeat.
    wasEmpty: v.optional(v.boolean()),
  })
    .index("by_calendar", ["calendarId"])
    .index("by_connector_next_read", ["connectorId", "nextReadAt"]),

  // The app's copy of a calendar's Events (glossary) in a window of days, to be
  // thrown away and read again. An occurrence of a series is a row of its own.
  events: defineTable({
    calendarId: v.id("calendars"),
    // Its id at the service, the version it has there, and when it last changed.
    externalId: v.string(),
    version: v.string(),
    updatedAt: v.number(),
    // Only its times are kept: the service calls it private, or shows the app
    // no more of the calendar. Such a row has none of the fields that are
    // optional here but its times.
    isBusy: v.boolean(),
    // The same on each calendar the Event is on. For an occurrence of a series,
    // the series, and the start this one had before anyone moved it.
    uid: v.optional(v.string()),
    seriesId: v.optional(v.string()),
    originalStart: v.optional(v.string()),
    // The first and the last day, both of them days of the Event. For one with
    // times, the days in the calendar's time zone.
    allDay: v.boolean(),
    firstDay: v.number(),
    lastDay: v.number(),
    // Longer than LONG_EVENT_DAYS (lib/calendarRules.ts).
    isLong: v.boolean(),
    // Absent for one that lasts all day, which has no moment.
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
    startZone: v.optional(v.string()),
    endZone: v.optional(v.string()),
    // Plain text, whatever it looks like; isCut when some of it was left out.
    title: v.optional(v.string()),
    place: v.optional(v.string()),
    notes: v.optional(v.string()),
    isCut: v.optional(v.boolean()),
    // Where the service shows it: an https address.
    link: v.optional(v.string()),
    // Whom it is for; nobody named when the app cannot tell.
    memberIds: v.array(v.id("members")),
    // Whether the app may ever offer to change it (isPlainEvent).
    changeable: v.boolean(),
  })
    .index("by_calendar_external", ["calendarId", "externalId"])
    .index("by_calendar_long_first", ["calendarId", "isLong", "firstDay"])
    .index("by_calendar_long_last", ["calendarId", "isLong", "lastDay"])
    // The same Event on another calendar: by its moment, or its day without one.
    .index("by_calendar_uid_start", ["calendarId", "uid", "startAt", "firstDay"]),

  // Tasks (ADR-0014): things to do that a tick finishes, with no Points. Only
  // lib/taskAccess.ts, lib/tasks.ts and lib/projects.ts name these four tables,
  // lib/taskReminders.ts the fifth, taskReminders, and lib/taskImports.ts the
  // sixth, taskImports.
  // Words that a later version may add to (status, shownTo) are strings, which
  // the code checks, so that taking a version back leaves no row that the schema
  // refuses.
  tasks: defineTable({
    title: v.string(),
    ownerId: v.id("members"),
    // The Project that the Task is in, which says who sees it: a Task in one has
    // no shownTo. One whose Project is gone is seen by nobody, and is deleted
    // soon (sweepProject in lib/projects.ts).
    projectId: v.optional(v.id("projects")),
    // The id of one of the Project's sections; absent: in none.
    sectionId: v.optional(v.string()),
    // Absent: Anyone.
    assigneeId: v.optional(v.id("members")),
    // "open" or "done".
    status: v.string(),
    // A calendar day by its number (dayOf in lib/repeat.ts), and the minutes of
    // that day on the wall clock of the time zone, which is there with them only.
    dueDay: v.optional(v.number()),
    dueMinutes: v.optional(v.number()),
    timeZone: v.optional(v.string()),
    // One of TASK_SHOWN_TO (lib/taskRules.ts); any other word, or none, shows
    // the Task to its Owner alone.
    shownTo: v.optional(v.string()),
    // What a list says of the row in taskDetails, so that it need not read it.
    hasNotes: v.boolean(),
    subtasksTotal: v.number(),
    subtasksDone: v.number(),
    doneAt: v.optional(v.number()),
    doneById: v.optional(v.id("members")),
    // What the lists sort by (sortAtOf in lib/taskRules.ts).
    sortAt: v.number(),
    // One more with each change to what the Task says, and not with a tick.
    version: v.number(),
  })
    .index("by_assignee_status_sort", ["assigneeId", "status", "sortAt"])
    // Without a projectId, an Owner's Tasks that are in no Project.
    .index("by_owner_project_status_sort", ["ownerId", "projectId", "status", "sortAt"])
    .index("by_owner_project_assignee_status_sort", ["ownerId", "projectId", "assigneeId", "status", "sortAt"])
    .index("by_owner_project_assignee_shown_status_sort", ["ownerId", "projectId", "assigneeId", "shownTo", "status", "sortAt"])
    .index("by_owner_project_shown_status_sort", ["ownerId", "projectId", "shownTo", "status", "sortAt"])
    .index("by_project_status_sort", ["projectId", "status", "sortAt"])
    .index("by_project_assignee_status_sort", ["projectId", "assigneeId", "status", "sortAt"])
    .index("by_shown_status_sort", ["shownTo", "status", "sortAt"])
    // For Reminders, which ask what is due at a moment: sortAt is a time on the clock
    // of the Task. Those without a time have no zone.
    .index("by_assignee_status_zone_sort", ["assigneeId", "status", "timeZone", "sortAt"])
    .index("by_owner_project_assignee_status_zone_sort", ["ownerId", "projectId", "assigneeId", "status", "timeZone", "sortAt"]),

  // The rule of a Task that repeats, on the one that is open now. In a table of
  // its own, so that a version from before it can be deployed again: the Task is a
  // plain one there, and the rule waits. As above, words are strings that the code
  // checks (ruleOf in lib/taskRepeats.ts).
  taskRepeats: defineTable({
    taskId: v.id("tasks"),
    // One of TASK_EVERY, and one of COUNTED_FROM.
    every: v.string(),
    from: v.string(),
    // The day of the first one, from which the steps are counted.
    firstDay: v.number(),
    // Which day is today, for the next one; that of the Task's time, if it has one.
    timeZone: v.string(),
    // The done ones before it, the last one last, up to KEPT_DONE there, each with
    // the doneAt of the tick that counts here: one that was opened again has
    // another by now, or none. Any of them may be gone.
    done: v.array(v.object({ taskId: v.id("tasks"), doneAt: v.number() })),
    // The one whose tick made the Task, and whether somebody did something with
    // that since: then it stays when the tick is taken back.
    lastDoneId: v.optional(v.id("tasks")),
    isTouched: v.optional(v.boolean()),
  })
    .index("by_task", ["taskId"])
    .index("by_last_done", ["lastDoneId"]),

  // Projects (ADR-0014): Tasks that belong together.
  projects: defineTable({
    name: v.string(),
    ownerId: v.id("members"),
    // As in tasks: any word that the code does not know shows it to its Owner
    // alone.
    shownTo: v.string(),
    // One of PROJECT_COLORS (lib/taskRules.ts).
    color: v.string(),
    // In their order.
    sections: v.array(v.object({ id: v.string(), name: v.string() })),
    // "open" or "finished".
    status: v.string(),
    finishedAt: v.optional(v.number()),
    // How many of its Tasks are open and done. They change with the Task, in the
    // same mutation (recount in lib/tasks.ts), so that a list of Projects reads no Task.
    openCount: v.number(),
    doneCount: v.number(),
    // One more with each change to what the Project says, and not with a Task.
    version: v.number(),
  })
    .index("by_owner_status_finished", ["ownerId", "status", "finishedAt"])
    .index("by_shown_status_finished", ["shownTo", "status", "finishedAt"]),

  // The order that somebody gave the Tasks in a section (lib/taskOrders.ts). No row:
  // by due day. In a table of its own, so that a version from before it can be
  // deployed again: every section stands by due day there.
  taskOrders: defineTable({
    projectId: v.id("projects"),
    // "" for the Tasks in no section.
    sectionId: v.string(),
    // Any of them may be elsewhere by now, done or gone.
    taskIds: v.array(v.id("tasks")),
  }).index("by_project_section", ["projectId", "sectionId"]),

  // The Tasks of a Project that were one which repeated, once its rule is gone or in
  // another Project (lib/taskSeries.ts). In a table of its own for the same reason: a
  // version from before it keeps no template of what is done.
  taskSeries: defineTable({
    projectId: v.id("projects"),
    // Any of them may be elsewhere by now, or gone.
    taskIds: v.array(v.id("tasks")),
  }).index("by_project", ["projectId"]),

  // The done Tasks that a Parent made a Chore (lib/taskChores.ts), until they are
  // opened again or deleted. In a table of its own for the same reason: a version from
  // before it opens such a Task again whatever became of its Chore.
  taskChores: defineTable({
    taskId: v.id("tasks"),
    // The one to do now, of a Chore that repeats. Gone, once somebody deleted it.
    choreId: v.id("chores"),
  })
    .index("by_task", ["taskId"])
    .index("by_chore", ["choreId"]),

  // The notes and subtasks of a Task that has any.
  taskDetails: defineTable({
    taskId: v.id("tasks"),
    // Plain text, whatever it looks like.
    notes: v.optional(v.string()),
    subtasks: v.array(v.object({ id: v.string(), title: v.string(), done: v.boolean() })),
  }).index("by_task", ["taskId"]),

  // The Reminders of Tasks that a Member wants (lib/taskReminders.ts), and what
  // they were told already. No row: none but of what is given to them. In a
  // table of its own, so that a version from before it can be deployed again.
  taskReminders: defineTable({
    memberId: v.id("members"),
    // When their morning is, in minutes past midnight on the wall clock of the
    // time zone; both absent: no notice then.
    morningMinutes: v.optional(v.number()),
    timeZone: v.optional(v.string()),
    // At the time of each Task that has one.
    atTime: v.boolean(),
    // When someone gives them a Task.
    onGiven: v.boolean(),
    // Whether a notice says the titles.
    showTitles: v.boolean(),
    // The last day whose morning is over, by its number in that time zone, and
    // the instant up to which they were told what is due.
    morningDay: v.optional(v.number()),
    toldUntil: v.optional(v.number()),
    // What was given to them in the last minute, and since when it waits.
    given: v.optional(v.object({ at: v.number(), taskIds: v.array(v.id("tasks")) })),
  }).index("by_member", ["memberId"]),

  // Who had a Task until a moment ago, for a minute: whoever gets it back by then was
  // not given it (lib/taskReminders.ts).
  taskTaken: defineTable({
    taskId: v.id("tasks"),
    memberId: v.id("members"),
  }).index("by_task_member", ["taskId", "memberId"]),

  // The last lists of Tasks that a Parent brought in, each to be taken back
  // (lib/taskImports.ts), with no word of what was in them. In a table of its own
  // for the same reason.
  taskImports: defineTable({
    ownerId: v.id("members"),
    // Made up by the page that sends the list, a part at a time.
    key: v.string(),
    // How many lines were to come in, how many of them were looked at by now, and
    // how many Tasks came of these: a line whose words were there already adds none.
    total: v.number(),
    read: v.number(),
    came: v.number(),
    // Those Tasks. Any of them may be gone.
    taskIds: v.array(v.id("tasks")),
    // Which of them somebody ticked and opened again, or gave another place on the
    // board: such a Task says nothing of it.
    openedAgain: v.optional(v.array(v.id("tasks"))),
    // Once somebody took it back, how many Tasks went. No more come in then.
    takenBack: v.optional(v.number()),
    // Where they went; the Project may be gone.
    projectId: v.optional(v.id("projects")),
    // Its line in the Activity, if others see these Tasks.
    activityId: v.optional(v.id("activity")),
  }).index("by_owner", ["ownerId"]),

  // The keys of those from before the last ones, for as long as the Member is here:
  // a part of such a list that is sent again, however late, adds nothing.
  taskImportKeys: defineTable({
    ownerId: v.id("members"),
    key: v.string(),
  }).index("by_owner_key", ["ownerId", "key"]),

  // Project Templates (ADR-0014): what a new Project starts with
  // (lib/projectTemplates.ts). A template is a copy: it does not say which Project it
  // came from, nor a Project which template. In three tables of their own, so that a
  // version from before them can be deployed again.
  projectTemplates: defineTable({
    name: v.string(),
    ownerId: v.id("members"),
    // As in projects.
    shownTo: v.string(),
    // In their order.
    sections: v.array(v.object({ id: v.string(), name: v.string() })),
    // How many Tasks it has, so that a list of templates reads none of them.
    taskCount: v.number(),
    // One more with each change.
    version: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_shown", ["shownTo"]),
  projectTemplateTasks: defineTable({
    templateId: v.id("projectTemplates"),
    // The id of one of the template's sections; absent: in none.
    sectionId: v.optional(v.string()),
    // They stand by this number, which has gaps.
    place: v.number(),
    title: v.string(),
    notes: v.optional(v.string()),
    // Their titles.
    subtasks: v.array(v.string()),
  }).index("by_template_place", ["templateId", "place"]),
  // Each time that a Member saved a template or started a Project from one, so that
  // the same press of a button, sent twice, does it once.
  projectTemplateUses: defineTable({
    memberId: v.id("members"),
    // Made up by the page for that press.
    key: v.string(),
    // "applied" or "proposed".
    status: v.string(),
  }).index("by_member_key", ["memberId", "key"]),

  // The Shopping List (ADR-0015): one row for each thing, which is put on the list
  // again when it is needed again (lib/shopping.ts).
  shoppingItems: defineTable({
    name: v.string(),
    // The name without capitals, by which the row is found.
    words: v.string(),
    // As it was typed: "2 liters", "a big one".
    amount: v.optional(v.string()),
    // "open", "got" or "away" (Item in shoppingRules.ts).
    status: v.string(),
    // Also says whether somebody asked for it since (askedAgain in shoppingRules.ts).
    listedAt: v.number(),
    // Absent once that Member was removed, and for the Family Agent.
    addedBy: v.optional(v.id("members")),
    // Added by the Agent of that Member, or by the Family Agent.
    byAgent: v.optional(v.boolean()),
    gotAt: v.optional(v.number()),
    gotBy: v.optional(v.id("members")),
    timesBought: v.number(),
    // One more each time that it is put on, changed or taken off.
    version: v.number(),
    // Where somebody put it (aisles.ts). Absent while the list of words says it.
    aisle: v.optional(v.string()),
    // True for one that is not offered again.
    isLeftOut: v.optional(v.boolean()),
  })
    .index("by_words", ["words"])
    .index("by_status_gotAt", ["status", "gotAt"])
    .index("by_status_timesBought", ["status", "timesBought"]),

  // One row: the order of the Aisles, once somebody changed it.
  foodSettings: defineTable({ aisles: v.array(v.string()) }),

  // A Recipe as the list of them shows and finds it (ADR-0016, lib/recipes.ts). What it
  // says is in recipeTexts, which only a look at that Recipe reads.
  recipes: defineTable({
    name: v.string(),
    // The name without capitals: no two Recipes have the same.
    words: v.string(),
    // The words of the Ingredients, for the search.
    finds: v.string(),
    // As it was typed: "4", "12 muffins".
    servings: v.optional(v.string()),
    // As of an Item: absent once that Member was removed, and for the Family Agent.
    addedBy: v.optional(v.id("members")),
    byAgent: v.optional(v.boolean()),
    // One more each time that it is changed.
    version: v.number(),
  })
    .index("by_words", ["words"])
    .index("by_addedBy", ["addedBy"]),
  // One row for each Recipe: the text as somebody typed it, one Ingredient or step a line.
  recipeTexts: defineTable({
    recipeId: v.id("recipes"),
    ingredients: v.string(),
    steps: v.string(),
  }).index("by_recipe", ["recipeId"]),
  // How long a Recipe takes, as it was typed, and the page that it is from (ADR-0017).
  // At most one row for each Recipe, and none for one that has neither.
  recipeSources: defineTable({
    recipeId: v.id("recipes"),
    time: v.optional(v.string()),
    link: v.optional(v.string()),
  }).index("by_recipe", ["recipeId"]),
  // How many pages the app read for a Member on one day (UTC, "2026-07-04"), and
  // nothing of which. One row for each Member who ever had one read.
  recipeReads: defineTable({
    memberId: v.id("members"),
    day: v.string(),
    count: v.number(),
  }).index("by_member", ["memberId"]),

  // A Meal of the Meal Plan, one for each slot of a day (lib/meals.ts).
  meals: defineTable({
    // The number of a calendar day, which has no time zone.
    day: v.number(),
    // "breakfast", "lunch" or "dinner" (mealRules.ts).
    slot: v.string(),
    // "recipe", "words", "leftovers" or "eatingOut".
    kind: v.string(),
    recipeId: v.optional(v.id("recipes")),
    words: v.optional(v.string()),
    // Who eats. Absent for everyone.
    eaters: v.optional(v.array(v.id("members"))),
    // For how many it is cooked, when somebody said so.
    servings: v.optional(v.number()),
    // Whose Wish it was.
    wishedBy: v.optional(v.array(v.id("members"))),
    // As of an Item: absent once that Member was removed, and for the Family Agent.
    plannedBy: v.optional(v.id("members")),
    byAgent: v.optional(v.boolean()),
    // One more each time that it is changed or moved, or that somebody else wants it too.
    version: v.number(),
  })
    .index("by_day_slot", ["day", "slot"])
    .index("by_recipe", ["recipeId"]),
  // A Meal whose Ingredients are on the Shopping List. Apart from the Meal, so that older
  // code finds each Meal as it knows it.
  mealsListed: defineTable({
    // Gone when somebody took it off the plan, until they take that back.
    mealId: v.id("meals"),
    // The ids it had before, each time that it came back as another row: a press is taken
    // back by the id of then.
    listedAs: v.optional(v.array(v.id("meals"))),
    // The Recipe it was then, and what it needed of it (needsOf in lib/meals.ts).
    recipeId: v.id("recipes"),
    print: v.string(),
    at: v.number(),
    // The time before, when this was not the first one.
    was: v.optional(v.object({ recipeId: v.id("recipes"), print: v.string(), at: v.number() })),
  }).index("by_meal", ["mealId"]),
  // What a Member would like to eat, on no day yet.
  mealWishes: defineTable({
    memberId: v.id("members"),
    // As of a Meal.
    kind: v.string(),
    recipeId: v.optional(v.id("recipes")),
    words: v.optional(v.string()),
  })
    .index("by_member", ["memberId"])
    .index("by_recipe", ["recipeId"]),
  // What somebody wants to talk about in the Family Meeting (ADR-0019). Only
  // lib/meetings.ts reads and writes these three, as it knows what is nobody's business.
  agendaItems: defineTable({
    // What the app calls it by, made by chance: the ID of a row holds the day it was made.
    // Its end says whether an Agent put it there (lib/meetingRules.ts).
    key: v.string(),
    text: v.string(),
    // Strings and not a list of literals, because Convex logs a value that it refuses.
    // Whatever is not "everyone" is for the Parents and whoever brought it.
    shownTo: v.string(),
    // "open", "talked" or "apart" (lib/meetingRules.ts).
    status: v.string(),
    // Absent once that Member was removed.
    addedBy: v.optional(v.id("members")),
    // Of one that was talked about.
    talkedAt: v.optional(v.number()),
    // One more each time that it is changed.
    version: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_shownTo_status", ["shownTo", "status", "talkedAt"])
    .index("by_addedBy_status", ["addedBy", "status"]),
  // That a Parent deleted an Agenda Item of this Member, who reads it once. At most one row
  // of each Member, with no word of what it was.
  agendaTakenOff: defineTable({
    memberId: v.id("members"),
    at: v.number(),
  }).index("by_member", ["memberId"]),
  // When the Agent of this Member last put something on the agenda or asked to, for its limit
  // (ADR-0024), and nothing of what. At most one row of each Member.
  agendaByAgents: defineTable({
    memberId: v.id("members"),
    times: v.array(v.number()),
  }).index("by_member", ["memberId"]),
  // At most one row: when the Family Meeting is, once a Parent set it.
  meetingSettings: defineTable({
    // 0 is Sunday.
    weekday: v.number(),
    // Past midnight, on the clocks of the time zone.
    minutes: v.number(),
    timeZone: v.string(),
    // The days, by their number (lib/repeat.ts), on which there is no Meeting.
    leftOut: v.array(v.number()),
    version: v.number(),
  }),
  // Whether a Member wants the Reminder of the Family Meeting (lib/meetingReminders.ts).
  // No row: they do not. In a table of its own, so that a version from before it can be
  // deployed again.
  meetingReminders: defineTable({
    memberId: v.id("members"),
    isOn: v.boolean(),
    // The day, by its number, of the last Meeting of which they were told.
    toldDay: v.optional(v.number()),
  }).index("by_member", ["memberId"]),
  // At most one row: which Standing Items a Parent turned off (lib/meetingParts.ts). No row:
  // all are on. In a table of its own for the same reason, and strings, so that a version
  // from before a new one can be deployed again.
  meetingParts: defineTable({
    off: v.array(v.string()),
  }),
  // A Family Meeting that was started (ADR-0021). Only lib/familyMeeting.ts reads and
  // writes these three.
  meetings: defineTable({
    // "family", or "parents" for one that is there for the Parents alone (ADR-0023). A
    // string for the reason that agendaItems gives.
    kind: v.string(),
    startedAt: v.number(),
    // Up to a few minutes old, so that not each line sends the Meeting to every phone.
    lastChangeAt: v.number(),
    // Absent while it is under way, and of one that nobody ended until the next begins.
    endedAt: v.optional(v.number()),
    // While it is under way. Absent when that Member was removed.
    leaderId: v.optional(v.id("members")),
    // Where it is: the key of an Agenda Item, or a place of familyMeetingRules.ts.
    current: v.string(),
    // One more each time that it goes on, so that two presses of "Next" are one.
    step: v.number(),
  }).index("by_kind_startedAt", ["kind", "startedAt"]),
  // An Agenda Item for everyone that a Meeting has dealt with. It left agendaItems.
  meetingItems: defineTable({
    meetingId: v.id("meetings"),
    key: v.string(),
    // Empty once the Family keeps no words of it, and of one that stayed on the agenda
    // while the Parents talked about it: its words are there.
    text: v.string(),
    isWordless: v.optional(v.boolean()),
    // For when it goes back on the agenda. No answer says it.
    addedBy: v.optional(v.id("members")),
    version: v.number(),
  })
    .index("by_meeting_key", ["meetingId", "key"])
    .index("by_addedBy", ["addedBy"]),
  // A line of the Minutes, or a Decision.
  meetingLines: defineTable({
    meetingId: v.id("meetings"),
    // The key of the Agenda Item, or a place of familyMeetingRules.ts.
    place: v.string(),
    // "minute" or "decision".
    kind: v.string(),
    text: v.string(),
    // Whoever wrote it, who may change it. No answer says who that is.
    addedBy: v.optional(v.id("members")),
    // Made by the phone, so that a line that is sent twice is there once.
    key: v.string(),
    version: v.number(),
  })
    .index("by_meeting_place", ["meetingId", "place"])
    .index("by_meeting_key", ["meetingId", "key"])
    .index("by_addedBy", ["addedBy"]),
  // Which Task came of which line of a Meeting (lib/meetingTasks.ts). It holds no word of
  // either, and the Task knows nothing of it.
  meetingTasks: defineTable({
    meetingId: v.id("meetings"),
    // The key of the line, which can be gone by now, and the place where it stood.
    line: v.string(),
    place: v.string(),
    // The Task, the Proposal for it that waits for a Parent, or both after a yes.
    taskId: v.optional(v.id("tasks")),
    proposalId: v.optional(v.id("proposals")),
    // What else has its title: the lines of the Activity and the Proposals about it. By their
    // ids, because another Task can have the same.
    said: v.optional(v.array(v.id("activity"))),
    asks: v.optional(v.array(v.id("proposals"))),
    // Somebody wanted it since, which its version does not say (lib/taskImports.ts).
    isWanted: v.optional(v.literal(true)),
  })
    .index("by_meeting_line", ["meetingId", "line"])
    .index("by_proposal", ["proposalId"])
    .index("by_task", ["taskId"]),
  // The Tasks whose words were written for the Parents: each that came of a Parents' Meeting,
  // and each next one of it. A row goes with its Task and with nothing else, whatever becomes
  // of the Meeting. In a table of its own, so that a version from before it can be deployed
  // again.
  tasksOfParents: defineTable({ taskId: v.id("tasks") }).index("by_task", ["taskId"]),

  // A Note as the list of them shows and finds it (ADR-0025). Only lib/notes.ts reads or
  // writes these two tables, and asks who may see one. What a Note says is in noteTexts,
  // which only a look at that Note reads.
  notes: defineTable({
    title: v.string(),
    // The words of the text, for the search.
    finds: v.string(),
    ownerId: v.id("members"),
    // "owner", "parents" or "everyone". Any other word shows it to its Owner alone.
    shownTo: v.string(),
    // Of the press that made it: the same press sent again makes no second one.
    key: v.string(),
    changedAt: v.number(),
    changedBy: v.id("members"),
    // One more each time that it is changed.
    version: v.number(),
    // Once it is deleted: since when, and by whom, who can bring it back for ten minutes.
    // Then the row goes. No index below gives such a row to a list.
    takenOffAt: v.optional(v.number()),
    takenOffBy: v.optional(v.id("members")),
  })
    .index("by_shownTo", ["takenOffAt", "shownTo"])
    .index("by_owner_shownTo", ["ownerId", "takenOffAt", "shownTo"])
    .index("by_owner_key", ["ownerId", "key"])
    .index("by_takenOffBy", ["takenOffBy", "takenOffAt"]),
  // One row for each Note: the text as somebody typed it.
  noteTexts: defineTable({ noteId: v.id("notes"), text: v.string() }).index("by_note", ["noteId"]),

  // Access a Parent set, one row per subject and Area. No row means the
  // default (lib/access.ts). A Parent's own Access is always Act and has no
  // row.
  access: defineTable({
    subjectKind: accessSubjectKindValidator,
    // The Member, or the Member whose Agent it is. Absent for the Family Agent.
    memberId: v.optional(v.id("members")),
    area: areaValidator,
    level: accessLevelValidator,
  }).index("by_subject", ["subjectKind", "memberId", "area"]),
  // The Access of this Member's Agent to this Area, set by a Parent since Agents have tools
  // there (SET_BEFORE_TOOLS in lib/access.ts). A row above for the same Agent and Area is
  // from older code, and goes when a Parent sets this one.
  agentAreas: defineTable({ memberId: v.id("members"), area: areaValidator, level: accessLevelValidator }).index("by_member_area", ["memberId", "area"]),
  // How often the Agent of a Member used its tools in one minute and on one day
  // (UTC, each by its number), how many bytes that read and wrote on the day, until when a
  // call of it has its turn, or 0, and nothing of what for (lib/agentUse.ts). One row for
  // each Agent that ever did.
  agentUse: defineTable({
    memberId: v.id("members"),
    minute: v.number(),
    callsInMinute: v.number(),
    day: v.number(),
    calls: v.number(),
    itemsPut: v.number(),
    mealsPlanned: v.number(),
    recipesAdded: v.number(),
    bytes: v.number(),
    turn: v.number(),
  }).index("by_member", ["memberId"]),
});
