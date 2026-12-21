import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { accessLevelValidator, areaValidator, callerKindValidator, proposalStatusValidator } from "./lib/accessRules";

export const roleValidator = v.union(v.literal("parent"), v.literal("child"));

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
);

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
  }),

  // Changes an Agent or a Child asked for that wait until a Parent approves or
  // declines them (lib/proposals.ts).
  proposals: defineTable({
    area: areaValidator,
    // A key of PROPOSAL_KINDS: the code that applies the change.
    kind: v.string(),
    // The change's arguments as JSON, checked by the kind when it is made and
    // again when it is applied.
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
});
