import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const roleValidator = v.union(v.literal("parent"), v.literal("child"));

export const activityActionValidator = v.union(
  v.literal("family.started"),
  v.literal("member.added"),
  v.literal("member.signedIn"),
  v.literal("member.signInReset"),
  v.literal("member.signedInAgain"),
  v.literal("member.removed"),
);

export default defineSchema({
  // One deployment serves one Family (ADR-0002), so this table holds at most
  // one document. It exists once family:start has run.
  family: defineTable({
    name: v.string(),
    // When the newest Backup was uploaded and checked whole (backups:record),
    // so Parents are warned when the nightly Backups stop.
    lastBackupAt: v.optional(v.number()),
  }),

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
  }),
});
