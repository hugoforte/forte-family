// What Access allows, as ADR-0005 sets it. Free of the database, so every
// Area's functions share one tested decision (lib/access.ts applies it).
import { v, type Infer } from "convex/values";

export const AREAS = ["calendar", "tasks", "choresAndRewards", "food", "health", "training", "meetings", "notes"] as const;
export type Area = (typeof AREAS)[number];
export const areaValidator = v.union(...AREAS.map((a) => v.literal(a)));

export const AREA_NAMES: Record<Area, string> = {
  calendar: "Calendar",
  tasks: "Tasks",
  choresAndRewards: "Chores and Rewards",
  food: "Food",
  health: "Health",
  training: "Training",
  meetings: "Meetings",
  notes: "Notes",
};

// From least to most.
export const ACCESS_LEVELS = ["off", "see", "suggest", "act"] as const;
export const accessLevelValidator = v.union(...ACCESS_LEVELS.map((l) => v.literal(l)));
export type AccessLevel = Infer<typeof accessLevelValidator>;

export const ACCESS_LEVEL_NAMES: Record<AccessLevel, string> = { off: "Off", see: "See", suggest: "Suggest", act: "Act" };

// Who an Access applies to: a Member themselves, the Member's Agent (in the
// app, an outside AI client signed in as them, or the worker acting for
// them), or the Family Agent.
export const CALLER_KINDS = ["member", "agent", "familyAgent"] as const;
export const callerKindValidator = v.union(...CALLER_KINDS.map((k) => v.literal(k)));
export type CallerKind = Infer<typeof callerKindValidator>;

// The changes an Agent's Access never lets it make directly: whatever its
// Access, they wait as a Proposal for a Parent.
export const ALWAYS_PROPOSALS = [
  "delete",
  "assignChore",
  "changeReward",
  "addEventForSomeoneElse",
  "messageChildBeyondReminder",
] as const;

// What a caller wants to do in an Area: read it, or make a change. Changes
// outside the fixed list are adds and edits, which can be undone.
export type Change = "add" | "edit" | (typeof ALWAYS_PROPOSALS)[number];
export type Operation = "read" | Change;

export type Decision = "refuse" | "allow" | "propose";

export const PROPOSAL_STATUSES = ["pending", "approved", "declined"] as const;
export const proposalStatusValidator = v.union(...PROPOSAL_STATUSES.map((s) => v.literal(s)));
export const PROPOSAL_STATUS_NAMES: Record<(typeof PROPOSAL_STATUSES)[number], string> = {
  pending: "Waiting for a Parent",
  approved: "Approved",
  declined: "Declined",
};

export function decide(caller: CallerKind, level: AccessLevel, operation: Operation): Decision {
  if (level === "off") return "refuse";
  if (operation === "read") return "allow";
  if (level === "see") return "refuse";
  if (level === "suggest") return "propose";
  const isAgent = caller !== "member";
  return isAgent && (ALWAYS_PROPOSALS as readonly string[]).includes(operation) ? "propose" : "allow";
}

// An Agent acts for its Member, so it never gets more than the Member has.
export function effectiveLevel(agentLevel: AccessLevel, memberLevel: AccessLevel): AccessLevel {
  return ACCESS_LEVELS[Math.min(ACCESS_LEVELS.indexOf(agentLevel), ACCESS_LEVELS.indexOf(memberLevel))];
}
