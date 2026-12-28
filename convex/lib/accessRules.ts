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
  "assignTaskToSomeoneElse",
  "changeReward",
  "addEventForSomeoneElse",
  "messageChildBeyondReminder",
] as const;

// What a caller wants to do in an Area: read it, or make a change. Changes
// outside the fixed list are adds, edits and doOwn, which can be undone.
// doOwn is a Member's own part in a record: marking their own Chore done,
// spending their own Points on a Reward, logging, changing or deleting
// their own Workout, starting, changing or stopping their own Program, or
// adding or changing their own Observation, marking their own Dose, adding an
// Event for themselves alone, and changing or deleting that one, or adding a
// Task for themselves or Anyone, changing or deleting that one, and ticking one
// given to them or to Anyone, or adding an Item to the Shopping List, changing
// that one or taking it off, and saying of any Item that they got it, or adding a
// Recipe, and changing or deleting that one, or wishing for a Meal and taking
// that back, or putting something on the agenda of the Family Meeting, and
// changing that or taking it off, or leading a Family Meeting and writing in it, or
// writing a Note, and changing or deleting that one.
export type Change = "add" | "edit" | "doOwn" | (typeof ALWAYS_PROPOSALS)[number];
export type Operation = "read" | Change;

// Areas where a Child, and their Agent, may make only these changes even at
// Act; every other change waits as a Proposal for a Parent. In Chores and
// Rewards that keeps a Child from setting their own Points; in Training, from
// changing anyone's Workouts or Program but their own; in Health, from
// deleting a record their Parents must see (ADR-0010), and from any change to
// their Visits, Medications and Health Documents; in the Calendar, from
// touching an Event that is not theirs alone (askAs in calendarRules.ts); in
// Tasks, from giving one to someone else, and from changing or deleting one
// that is not theirs (askAs in taskRules.ts); in Food, from changing an Item or
// a Recipe that someone else added, or taking it away (askAs in shoppingRules.ts),
// and from any change of the Meal Plan (askAsMeal in mealRules.ts);
// in Meetings, from what others put on the agenda (mayDo in meetingRules.ts) and from a
// Meeting that is over (mayChangeLine in familyMeetingRules.ts); in Notes, from any
// change of a Note that is not theirs (mayWriteNote in noteRules.ts).
export const CHILD_MAY_ONLY: Partial<Record<Area, readonly Change[]>> = {
  calendar: ["doOwn"],
  tasks: ["doOwn"],
  food: ["doOwn"],
  meetings: ["doOwn"],
  notes: ["doOwn"],
  choresAndRewards: ["doOwn"],
  training: ["doOwn"],
  health: ["doOwn"],
};

// What decide needs to know beyond the caller's kind: the Area, and whether
// the caller is a Child or a Child's Agent.
export type DecideContext = { area: Area; child: boolean };

export type Decision = "refuse" | "allow" | "propose";

// For whoever takes back a Proposal just after its answer.
export const PROPOSAL_ANSWERED = "A Parent has answered this by now.";
export const PROPOSAL_STATUSES = ["pending", "approved", "declined"] as const;
export const proposalStatusValidator = v.union(...PROPOSAL_STATUSES.map((s) => v.literal(s)));
export const PROPOSAL_STATUS_NAMES: Record<(typeof PROPOSAL_STATUSES)[number], string> = {
  pending: "Waiting for a Parent",
  approved: "Approved",
  declined: "Declined",
};

export function decide(caller: CallerKind, level: AccessLevel, operation: Operation, context: DecideContext): Decision {
  if (level === "off") return "refuse";
  if (operation === "read") return "allow";
  if (level === "see") return "refuse";
  if (level === "suggest") return "propose";
  const childOnly = context.child ? CHILD_MAY_ONLY[context.area] : undefined;
  if (childOnly && !childOnly.includes(operation)) return "propose";
  const isAgent = caller !== "member";
  return isAgent && (ALWAYS_PROPOSALS as readonly string[]).includes(operation) ? "propose" : "allow";
}

// An Agent acts for its Member, so it never gets more than the Member has.
export function effectiveLevel(agentLevel: AccessLevel, memberLevel: AccessLevel): AccessLevel {
  return ACCESS_LEVELS[Math.min(ACCESS_LEVELS.indexOf(agentLevel), ACCESS_LEVELS.indexOf(memberLevel))];
}
