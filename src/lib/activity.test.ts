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

  it("says who did what to a Chore", () => {
    const by = { actorName: "Pat", proposer: "member" as const };
    expect(describeActivity({ action: "chore.added", ...by, summary: "Feed the cat (5 Points, for Sam)" })).toBe(
      "Pat added the Chore Feed the cat (5 Points, for Sam)",
    );
    expect(describeActivity({ action: "chore.added", actorName: "Pat", proposer: "agent", summary: "Dishes (2 Points, for any Child)" })).toBe(
      "Pat's Agent added the Chore Dishes (2 Points, for any Child)",
    );
    expect(describeActivity({ action: "chore.changed", ...by, summary: "Dishes (3 Points, for any Child)" })).toBe(
      "Pat changed a Chore: Dishes (3 Points, for any Child)",
    );
    expect(describeActivity({ action: "chore.deleted", ...by, summary: "Dishes" })).toBe("Pat deleted the Chore Dishes");
    expect(describeActivity({ action: "chore.done", actorName: "Sam", proposer: "member", subjectName: "Sam", summary: "Dishes" })).toBe(
      "Sam marked the Chore Dishes done",
    );
    expect(describeActivity({ action: "chore.confirmed", actorName: "Pat", subjectName: "Sam", summary: "Dishes: 3 Points" })).toBe(
      "Pat confirmed Sam's Chore Dishes: 3 Points",
    );
    expect(describeActivity({ action: "chore.sentBack", actorName: "Pat", subjectName: "Sam", summary: "Dishes" })).toBe(
      "Pat sent Sam's Chore Dishes back to be done again",
    );
  });

  it("says who did what to a Reward and a Purchase", () => {
    const by = { actorName: "Pat", proposer: "member" as const };
    expect(describeActivity({ action: "reward.added", ...by, summary: "Movie night (40 Points)" })).toBe("Pat added the Reward Movie night (40 Points)");
    expect(describeActivity({ action: "reward.changed", ...by, summary: "Movie night (50 Points)" })).toBe("Pat changed a Reward: Movie night (50 Points)");
    expect(describeActivity({ action: "reward.deleted", ...by, summary: "Movie night" })).toBe("Pat deleted the Reward Movie night");
    expect(describeActivity({ action: "reward.bought", actorName: "Sam", proposer: "agent", subjectName: "Sam", summary: "Movie night (40 Points)" })).toBe(
      "Sam's Agent bought the Reward Movie night (40 Points)",
    );
    expect(describeActivity({ action: "purchase.given", actorName: "Pat", subjectName: "Sam", summary: "Movie night" })).toBe("Pat gave Sam Movie night");
    expect(describeActivity({ action: "purchase.refunded", actorName: "Pat", subjectName: "Sam", summary: "Movie night: 40 Points" })).toBe(
      "Pat refunded Sam's Purchase of Movie night: 40 Points",
    );
  });
  it("says who did what to a Workout and an Exercise", () => {
    const summary = "Leg day (Sam, Dec 20, 1 Exercise, 2 Sets)";
    expect(describeActivity({ action: "workout.added", actorName: "Sam", summary })).toBe(`Sam logged the Workout ${summary}`);
    expect(describeActivity({ action: "workout.changed", actorName: "Pat", summary })).toBe(`Pat changed the Workout ${summary}`);
    expect(describeActivity({ action: "workout.deleted", actorName: "Sam", proposer: "agent", summary })).toBe(`Sam's Agent deleted the Workout ${summary}`);
    expect(describeActivity({ action: "workout.putBack", actorName: "Pat", proposer: "member", summary })).toBe(`Pat put back the Workout as it was: ${summary}`);
    expect(describeActivity({ action: "chore.putBack", actorName: "Pat", proposer: "member", summary: "Dishes (3 Points, for any Child)" })).toBe(
      "Pat put back the Chore as it was: Dishes (3 Points, for any Child)",
    );
    expect(describeActivity({ action: "exercise.added", proposer: "familyAgent", summary: "Sled push" })).toBe("The Family Agent added the Exercise Sled push");
    expect(describeActivity({ action: "program.started", actorName: "Sam", summary: "StrongLifts 5×5 (Sam)" })).toBe("Sam started StrongLifts 5×5 (Sam)");
    expect(describeActivity({ action: "program.changed", actorName: "Pat", summary: "StrongLifts 5×5 (Sam): Squat at 60 kg" })).toBe("Pat changed StrongLifts 5×5 (Sam): Squat at 60 kg");
    expect(describeActivity({ action: "program.stopped", actorName: "Sam", summary: "StrongLifts 5×5 (Sam)" })).toBe("Sam stopped StrongLifts 5×5 (Sam)");
  });
  it("says what came in from outside, and who brought it in for someone else", () => {
    expect(describeActivity({ action: "connection.added", actorName: "Sam", summary: "Tonal (sam@example.com)" })).toBe("Sam connected Tonal (sam@example.com)");
    expect(describeActivity({ action: "connection.removed", actorName: "Sam", summary: "Tonal (sam@example.com)" })).toBe("Sam disconnected Tonal (sam@example.com)");
    expect(describeActivity({ action: "connection.removed", actorName: "Pat", subjectName: "Sam", summary: "Tonal (sam@example.com)" })).toBe("Pat disconnected Sam's Tonal (sam@example.com)");
    expect(describeActivity({ action: "connection.removed", actorName: "Sam", subjectName: "Sam", summary: "Tonal (sam@example.com)" })).toBe("Sam disconnected Tonal (sam@example.com)");
    expect(describeActivity({ action: "exercise.broughtIn", actorName: "Sam", summary: "2 Exercises from Tonal: Face Pull (Tonal), Lunge" })).toBe(
      "Sam brought in 2 Exercises from Tonal: Face Pull (Tonal), Lunge",
    );
    expect(describeActivity({ action: "workout.imported", actorName: "Sam", subjectName: "Sam", summary: "3 Workouts from Tonal" })).toBe("3 Workouts from Tonal came in for Sam");
    expect(describeActivity({ action: "workout.imported", actorName: "Pat", subjectName: "Sam", summary: "40 Workouts from the old planner" })).toBe(
      "Pat brought in 40 Workouts from the old planner for Sam",
    );
  });

  it("says who did what to a Task, a Project, or a list brought in", () => {
    const by = { actorName: "Pat", proposer: "member" as const };
    expect(describeActivity({ action: "task.changed", ...by, subjectName: "Sam", summary: "gave Sam the Task Water the plants" })).toBe("Pat gave Sam the Task Water the plants");
    expect(describeActivity({ action: "task.changed", ...by })).toBe("Pat changed a Task");
    expect(describeActivity({ action: "project.changed", ...by })).toBe("Pat changed a Project");
    expect(describeActivity({ action: "task.imported", ...by, summary: "12 Tasks" })).toBe("Pat brought in 12 Tasks");
  });

  it("says who took what off the Shopping List", () => {
    expect(describeActivity({ action: "food.changed", actorName: "Pat", proposer: "member", summary: "took Milk off the Shopping List" })).toBe("Pat took Milk off the Shopping List");
    expect(describeActivity({ action: "food.changed", actorName: "Pat", proposer: "agent" })).toBe("Pat's Agent changed the Shopping List");
    expect(describeActivity({ action: "food.changed", proposer: "familyAgent", summary: "put Milk on the Shopping List" })).toBe("The Family Agent put Milk on the Shopping List");
  });

  it("says who changed the Family Meeting", () => {
    const by = { action: "meeting.changed", actorName: "Pat", proposer: "member" } as const;
    expect(describeActivity({ ...by, summary: "let something back into the Family Meeting" })).toBe("Pat let something back into the Family Meeting");
    expect(describeActivity(by)).toBe("Pat changed the Family Meeting");
  });

  it("says who changed what in a Child's Health, and for whom when it was a Parent", () => {
    expect(describeActivity({ action: "health.changed", actorName: "Sam", subjectName: "Sam", proposer: "member", summary: "added a Weight" })).toBe("Sam added a Weight");
    expect(describeActivity({ action: "health.changed", actorName: "Pat", subjectName: "Sam", proposer: "member", summary: "deleted a Weight for Sam" })).toBe("Pat deleted a Weight for Sam");
    // The backend knows who they are; two Members may have one name.
    expect(describeActivity({ action: "health.changed", actorName: "Sam", subjectName: "Sam", proposer: "member", summary: "deleted a Weight for Sam" })).toBe("Sam deleted a Weight for Sam");
    expect(describeActivity({ action: "health.changed", actorName: "Pat", subjectName: "Sam" })).toBe("Pat changed a Health record for Sam");
  });
});
