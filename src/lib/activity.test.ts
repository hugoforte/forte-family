import { describe, expect, it } from "vitest";
import { describeActivity } from "./activity";

describe("describeActivity", () => {
  it("names who did what", () => {
    expect(describeActivity({ action: "member.added", actorName: "Pat", subjectName: "Sam" })).toBe("Pat added Sam");
    expect(describeActivity({ action: "member.added", subjectName: "Sam" })).toBe("Sam was added");
    expect(describeActivity({ action: "member.signedIn", subjectName: "Sam" })).toBe("Sam signed in for the first time");
    expect(describeActivity({ action: "family.started", subjectName: "Pat" })).toBe(
      "The Family started with Pat as its first Parent",
    );
    expect(describeActivity({ action: "member.signInReset", actorName: "Pat", subjectName: "Sam" })).toBe(
      "Pat reset the sign-in of Sam",
    );
    expect(describeActivity({ action: "member.signInReset", subjectName: "Sam" })).toBe("The sign-in of Sam was reset");
    expect(describeActivity({ action: "member.signedInAgain", subjectName: "Sam" })).toBe(
      "Sam signed in again after a reset",
    );
  });
});
