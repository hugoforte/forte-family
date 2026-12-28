import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { ACCESS_LEVEL_NAMES, AREA_NAMES } from "../../convex/lib/accessRules";

type Entry = FunctionReturnType<typeof api.activity.recent>[number];

// One line a Parent reads in the Activity list.
export function describeActivity(
  e: Pick<Entry, "action"> &
    Partial<Pick<Entry, "actorName" | "subjectName" | "accessSubject" | "area" | "level" | "proposer" | "summary">>,
): string {
  const who = e.subjectName ?? "a removed Member";
  switch (e.action) {
    case "family.started":
      return `The Family started with ${who} as its first Parent`;
    case "member.added":
      return e.actorName ? `${e.actorName} added ${who}` : `${who} was added`;
    case "member.signedIn":
      return `${who} signed in for the first time`;
    case "member.signInReset":
      return e.actorName ? `${e.actorName} reset the sign-in of ${who}` : `The sign-in of ${who} was reset`;
    case "member.signedInAgain":
      return `${who} signed in again after a reset`;
    case "member.removed":
      return `${e.actorName ?? "Someone"} removed ${who}`;
    case "access.changed": {
      const whose =
        e.accessSubject === "familyAgent"
          ? "the Family Agent's Access"
          : e.accessSubject === "agent"
            ? `the Access of ${who}'s Agent`
            : `${who}'s Access`;
      const area = e.area ? ` in ${AREA_NAMES[e.area]}` : "";
      const level = e.level ? ` to ${ACCESS_LEVEL_NAMES[e.level]}` : "";
      return `${e.actorName ?? "Someone"} set ${whose}${area}${level}`;
    }
    case "proposal.made": {
      const area = e.area ? ` in ${AREA_NAMES[e.area]}` : "";
      return `${proposerName(e.proposer, who)} proposed${area}: ${e.summary ?? "a change"}`;
    }
    case "proposal.approved":
    case "proposal.declined": {
      const verb = e.action === "proposal.approved" ? "approved" : "declined";
      const proposer = e.proposer === "familyAgent" ? "the Family Agent" : proposerName(e.proposer, who);
      const area = e.area ? ` in ${AREA_NAMES[e.area]}` : "";
      return `${e.actorName ?? "Someone"} ${verb} what ${proposer} proposed${area}: ${e.summary ?? "a change"}`;
    }
    case "chore.added":
      return `${actor(e)} added the Chore ${e.summary ?? ""}`.trim();
    case "chore.changed":
      return `${actor(e)} changed a Chore: ${e.summary ?? ""}`.trim();
    case "chore.deleted":
      return `${actor(e)} deleted the Chore ${e.summary ?? ""}`.trim();
    case "chore.putBack":
      return `${actor(e)} put back the Chore as it was: ${e.summary ?? ""}`.trim();
    case "chore.done":
      return `${actor(e)} marked the Chore ${e.summary ?? ""} done`;
    case "chore.confirmed":
      return `${actor(e)} confirmed ${who}'s Chore ${e.summary ?? ""}`.trim();
    case "chore.sentBack":
      return `${actor(e)} sent ${who}'s Chore ${e.summary ?? ""} back to be done again`;
    case "reward.added":
      return `${actor(e)} added the Reward ${e.summary ?? ""}`.trim();
    case "reward.changed":
      return `${actor(e)} changed a Reward: ${e.summary ?? ""}`.trim();
    case "reward.deleted":
      return `${actor(e)} deleted the Reward ${e.summary ?? ""}`.trim();
    case "reward.bought":
      return `${actor(e)} bought the Reward ${e.summary ?? ""}`.trim();
    case "purchase.given":
      return `${actor(e)} gave ${who} ${e.summary ?? "a Reward"}`;
    case "purchase.refunded":
      return `${actor(e)} refunded ${who}'s Purchase of ${e.summary ?? "a Reward"}`;
    case "workout.added":
      return `${actor(e)} logged the Workout ${e.summary ?? ""}`.trim();
    case "workout.changed":
      return `${actor(e)} changed the Workout ${e.summary ?? ""}`.trim();
    case "workout.deleted":
      return `${actor(e)} deleted the Workout ${e.summary ?? ""}`.trim();
    case "workout.putBack":
      return `${actor(e)} put back the Workout as it was: ${e.summary ?? ""}`.trim();
    case "exercise.added":
      return `${actor(e)} added the Exercise ${e.summary ?? ""}`.trim();
    case "exercise.broughtIn":
      return `${actor(e)} brought in ${e.summary ?? "Exercises"}`;
    case "program.started":
      return `${actor(e)} started ${e.summary ?? "a Program"}`;
    case "program.changed":
      return `${actor(e)} changed ${e.summary ?? "a Program"}`;
    case "program.stopped":
      return `${actor(e)} stopped ${e.summary ?? "a Program"}`;
    case "connection.added":
      return `${actor(e)} connected ${e.summary ?? "an outside service"}`;
    case "connection.removed":
      // A Parent may disconnect a Child's Connection.
      return `${actor(e)} disconnected ${e.subjectName && e.actorName && e.actorName !== e.subjectName ? `${e.subjectName}'s ` : ""}${e.summary ?? "an outside service"}`;
    case "workout.imported":
      // A Connection's poll is logged as its own Member's; an import names whoever ran it.
      return e.actorName && e.actorName !== e.subjectName
        ? `${actor(e)} brought in ${e.summary ?? "Workouts"} for ${who}`
        : `${e.summary ?? "Workouts"} came in for ${who}`;
    case "health.changed":
      // Only a Child's Health is in the Activity; the summary of a Parent's change says for whom.
      return `${actor(e)} ${e.summary ?? `changed a Health record for ${who}`}`;
    case "task.changed":
      return `${actor(e)} ${e.summary ?? "changed a Task"}`;
    case "project.changed":
      return `${actor(e)} ${e.summary ?? "changed a Project"}`;
    case "task.imported":
      return `${actor(e)} brought in ${e.summary ?? "Tasks"}`;
    case "food.changed":
      return `${actor(e)} ${e.summary ?? "changed the Shopping List"}`;
    case "meeting.changed":
      return `${actor(e)} ${e.summary ?? "changed the Family Meeting"}`;
    case "note.changed":
      return `${actor(e)} ${e.summary ?? "changed a Note"}`;
  }
}

// Who made a change: a Member, a Member's Agent or the Family Agent.
function actor(e: Partial<Pick<Entry, "actorName" | "proposer">>): string {
  if (e.proposer === "familyAgent") return "The Family Agent";
  const name = e.actorName ?? "Someone";
  return e.proposer === "agent" ? `${name}'s Agent` : name;
}

function proposerName(proposer: Entry["proposer"], who: string): string {
  if (proposer === "familyAgent") return "The Family Agent";
  return proposer === "agent" ? `${who}'s Agent` : who;
}
