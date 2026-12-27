// The words for what the app writes to the Family's calendars, and for why a write came
// to nothing (convex/lib/calendarChanges.ts).
import { SERIES_CHANGED } from "../../convex/lib/calendarRepeats";

export type WriteKind = "add" | "change" | "delete" | "restore";

const DONE: Record<WriteKind, string> = { add: "added", change: "changed", delete: "deleted", restore: "brought back" };

// Why nothing was written, and what to do. isSeries: to a whole series.
export function failureWords(kind: WriteKind, reason: string | undefined, isSeries = false): string {
  if (isSeries && kind === "delete" && reason === "changed") return SERIES_CHANGED;
  const nothing = `so nothing was ${DONE[kind]}`;
  switch (reason) {
    case "notAllowed":
      return `The calendar takes no ${kind === "add" ? "Events" : "changes"} from the app right now, ${nothing}.`;
    case "notTaken":
      return `The calendar did not take ${kind === "add" || kind === "change" ? "the Event as it is" : "that"}, ${nothing}.${kind === "add" || kind === "change" ? " Change it, and try again." : ""}`;
    case "unavailable":
      return `The calendar cannot be reached right now, ${nothing}. Try again in a few minutes.`;
    case "gone":
      return kind === "add" ? "The Event was added, and somebody has deleted it since. Add it again if you still want it." : `The Event is no longer on the calendar, ${nothing}.`;
    case "changed":
      return `Somebody else changed the Event first, ${nothing}. Look at it as it is now.`;
    default:
      return `The Event could not be ${DONE[kind]}.`;
  }
}

// Nobody knows whether it was done. Another try finds that out, and never does it twice.
export const NOT_KNOWN: Record<WriteKind, string> = {
  add: "The calendar gave no answer, so nobody knows whether it has the Event. Try again: it is never added twice.",
  change: "The calendar gave no answer, so nobody knows whether it has your change. Try again: it is never made twice.",
  delete: "The calendar gave no answer, so nobody knows whether the Event is gone. Try again to find out.",
  restore: "The calendar gave no answer, so nobody knows whether the Event is back. Try again to find out.",
};

// Who did what to an Event. One that was not done, or not yet, was only wanted.
export function deedOf({ kind, takesBack, status, by = "Someone" }: { kind: WriteKind; takesBack: boolean; status: string; by?: string }): string {
  const isDone = status === "sent";
  if (takesBack) {
    const what = { add: "it", change: "a change to it", delete: "that it was added", restore: "that it was deleted" }[kind];
    return `${by} ${isDone ? "took back" : "wanted to take back"} ${what}`;
  }
  return isDone ? `${by} ${DONE[kind]} it` : `${by} wanted to ${{ add: "add", change: "change", delete: "delete", restore: "bring back" }[kind]} it`;
}
