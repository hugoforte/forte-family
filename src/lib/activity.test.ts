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

  it("says whose Access changed, in which Area, and to what", () => {
    const change = { action: "access.changed" as const, actorName: "Pat", area: "health" as const, level: "see" as const };
    expect(describeActivity({ ...change, subjectName: "Sam", accessSubject: "member" })).toBe(
      "Pat set Sam's Access in Health to See",
    );
    expect(describeActivity({ ...change, subjectName: "Sam", accessSubject: "agent" })).toBe(
      "Pat set the Access of Sam's Agent in Health to See",
    );
    expect(describeActivity({ ...change, accessSubject: "familyAgent" })).toBe(
      "Pat set the Family Agent's Access in Health to See",
    );
  });
});
