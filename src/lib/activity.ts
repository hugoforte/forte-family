import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { ACCESS_LEVEL_NAMES, AREA_NAMES } from "../../convex/lib/accessRules";

type Entry = FunctionReturnType<typeof api.activity.recent>[number];

// One line a Parent reads in the Activity list.
export function describeActivity(
  e: Pick<Entry, "action"> & Partial<Pick<Entry, "actorName" | "subjectName" | "accessSubject" | "area" | "level">>,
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
  }
}
