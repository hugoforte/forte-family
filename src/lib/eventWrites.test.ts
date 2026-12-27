// What a Member reads of a write to a calendar.
import { expect, it } from "vitest";
import { WRITE_REFUSALS } from "../../convex/connectors/types";
import { deedOf, failureWords, NOT_KNOWN, type WriteKind } from "./eventWrites";

const KINDS: WriteKind[] = ["add", "change", "delete", "restore"];

it("says of each way to fail that nothing was done, or what became of the Event", () => {
  // Every word that the backend has for it, and one that it may have later.
  const reasons = [...WRITE_REFUSALS.filter((reason) => reason !== "notKnown"), "changed"];
  expect(reasons.sort()).toEqual(["changed", "gone", "notAllowed", "notTaken", "unavailable"]);
  for (const kind of KINDS) {
    const words = [...reasons, "somethingNew", undefined].map((reason) => failureWords(kind, reason));
    expect(new Set(words).size).toBe(reasons.length + 1);
    for (const said of words) expect(said).toMatch(/so nothing was (added|changed|deleted|brought back)\b|somebody has deleted it since|^The Event could not be /);
  }
  expect(failureWords("change", "changed")).toBe("Somebody else changed the Event first, so nothing was changed. Look at it as it is now.");
  expect(failureWords("delete", "notTaken")).toBe("The calendar did not take that, so nothing was deleted.");
  // Of a whole series, one changed occurrence is enough. Its other ways to fail are the same.
  const ofSeries = "Somebody changed one of these Events, or all of them, so nothing was deleted. You can still delete them in the calendar itself.";
  expect(["changed", "notTaken"].map((reason) => failureWords("delete", reason, true))).toEqual([ofSeries, failureWords("delete", "notTaken")]);
  // One that was to be added can be added again.
  expect(["add", "change"].map((kind) => failureWords(kind as WriteKind, "gone"))).toEqual(["The Event was added, and somebody has deleted it since. Add it again if you still want it.", "The Event is no longer on the calendar, so nothing was changed."]);
  expect(KINDS.map((kind) => NOT_KNOWN[kind].includes("Try again"))).toEqual([true, true, true, true]);
});

it("says who did it, and of one that came to nothing that they wanted to", () => {
  const deed = (kind: WriteKind, takesBack: boolean, status: string, by?: string) => deedOf({ kind, takesBack, status, by });
  expect(KINDS.slice(0, 3).map((kind) => deed(kind, false, "sent", "Dana Marlowe"))).toEqual(["Dana Marlowe added it", "Dana Marlowe changed it", "Dana Marlowe deleted it"]);
  expect((["delete", "change", "restore"] as const).map((kind) => deed(kind, true, "sent"))).toEqual(["Someone took back that it was added", "Someone took back a change to it", "Someone took back that it was deleted"]);
  for (const status of ["waiting", "failed", "notKnown"]) {
    expect([deed("delete", false, status, "Alex"), deed("change", true, status, "Alex")]).toEqual(["Alex wanted to delete it", "Alex wanted to take back a change to it"]);
  }
});
