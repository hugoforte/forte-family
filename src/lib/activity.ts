import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

type Entry = FunctionReturnType<typeof api.activity.recent>[number];

// One line a Parent reads in the Activity list.
export function describeActivity(e: Pick<Entry, "action"> & Partial<Pick<Entry, "actorName" | "subjectName">>): string {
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
  }
}
