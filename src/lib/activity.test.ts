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

  it("says who proposed what and who decided it", () => {
    const summary = "Add milk to the Shopping List";
    const area = "food" as const;
    expect(describeActivity({ action: "proposal.made", subjectName: "Sam", proposer: "member", area, summary })).toBe(
      "Sam proposed in Food: Add milk to the Shopping List",
    );
    expect(describeActivity({ action: "proposal.made", subjectName: "Sam", proposer: "agent", area, summary })).toBe(
      "Sam's Agent proposed in Food: Add milk to the Shopping List",
    );
    expect(describeActivity({ action: "proposal.made", proposer: "familyAgent", area, summary })).toBe(
      "The Family Agent proposed in Food: Add milk to the Shopping List",
    );
    expect(
      describeActivity({ action: "proposal.approved", actorName: "Pat", subjectName: "Sam", proposer: "agent", area, summary }),
    ).toBe("Pat approved what Sam's Agent proposed in Food: Add milk to the Shopping List");
    expect(
      describeActivity({ action: "proposal.declined", actorName: "Pat", proposer: "familyAgent", area, summary }),
    ).toBe("Pat declined what the Family Agent proposed in Food: Add milk to the Shopping List");
  });
});
