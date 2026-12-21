import { describe, expect, it } from "vitest";
import { advance, judgeExercise, exerciseByKey, workWeight, nextWorkoutKey, plan, platesPerSide, platesText, replay, STRONGLIFTS, warmUpSets, type Session } from "./programRules";
import { KG_PER_LB } from "./trainingRules";

const squat = exerciseByKey(STRONGLIFTS, "squat");
const deadlift = exerciseByKey(STRONGLIFTS, "deadlift");
const work = (reps: number, weightKg: number) => ({ reps, weightKg, warmup: false, done: true });
const lb = (pounds: number) => pounds * KG_PER_LB;

describe("StrongLifts 5×5", () => {
  it("takes A and B in turn", () => {
    expect(nextWorkoutKey(STRONGLIFTS, undefined)).toBe("A");
    expect(nextWorkoutKey(STRONGLIFTS, "A")).toBe("B");
    expect(nextWorkoutKey(STRONGLIFTS, "B")).toBe("A");
  });

  it("judges an Exercise by its work sets alone, at the working weight", () => {
    const five = Array.from({ length: 5 }, () => work(5, 60));
    const judge = (sets: Parameters<typeof judgeExercise>[4], working = 60) => judgeExercise(STRONGLIFTS, squat, "kg", working, sets);
    expect(judge(five)).toBe("success");
    expect(judge([{ reps: 5, weightKg: 20, warmup: true }, ...five])).toBe("success");
    expect(judge(five.slice(1))).toBe("failure");
    expect(judge([...five.slice(1), work(4, 60)])).toBe("failure");
    expect(judge([{ reps: 5, weightKg: 20, warmup: true }])).toBe("absent");
    expect(judgeExercise(STRONGLIFTS, deadlift, "kg", 100, [work(5, 100)])).toBe("success");
    // Every work set at the working weight: two lighter ones miss it.
    expect(judge([...five.slice(2), work(5, 50), work(5, 50)])).toBe("failure");
    expect(judge(five, 100)).toBe("failure");
    expect(judge(Array.from({ length: 5 }, () => work(5, 70)))).toBe("success");
    expect(judge(Array.from({ length: 5 }, () => ({ reps: 5, warmup: false })))).toBe("success");
    // A weight in pounds, stored in kilograms to the gram, still counts as the pounds.
    expect(judgeExercise(STRONGLIFTS, squat, "lb", 100, Array.from({ length: 5 }, () => work(5, Math.round(lb(100) * 1000) / 1000)))).toBe("success");
  });

  it("takes the median work weight, in the unit", () => {
    expect(workWeight([work(5, 60), work(5, 61), work(5, 70)], "kg")).toBe(61);
    expect(workWeight([work(5, lb(135)), work(5, lb(140))], "lb")).toBeCloseTo(137.5, 9);
    expect(workWeight([{ reps: 5, weightKg: 60, warmup: true }], "kg")).toBeUndefined();
  });

  it("adds the increment on a success, holds on a miss, and takes 10% off on the third miss in a row", () => {
    expect(advance(STRONGLIFTS, squat, "lb", { weight: 135, failures: 1 }, "success")).toEqual({ weight: 140, failures: 0 });
    expect(advance(STRONGLIFTS, deadlift, "lb", { weight: 135, failures: 0 }, "success")).toEqual({ weight: 145, failures: 0 });
    expect(advance(STRONGLIFTS, squat, "kg", { weight: 60, failures: 0 }, "success")).toEqual({ weight: 62.5, failures: 0 });
    expect(advance(STRONGLIFTS, squat, "lb", { weight: 135, failures: 0 }, "failure")).toEqual({ weight: 135, failures: 1 });
    expect(advance(STRONGLIFTS, squat, "lb", { weight: 135, failures: 2 }, "failure")).toEqual({ weight: 120, failures: 0 });
    expect(advance(STRONGLIFTS, squat, "lb", { weight: 135, failures: 2 }, "absent")).toEqual({ weight: 135, failures: 2 });
    // From the weight done when that was heavier; a miss holds the working weight whatever was done.
    expect(advance(STRONGLIFTS, squat, "lb", { weight: 135, failures: 0 }, "success", 141)).toEqual({ weight: 145, failures: 0 });
    expect(advance(STRONGLIFTS, squat, "lb", { weight: 135, failures: 0 }, "success", 100)).toEqual({ weight: 140, failures: 0 });
    expect(advance(STRONGLIFTS, squat, "lb", { weight: 135, failures: 0 }, "failure", 100)).toEqual({ weight: 135, failures: 1 });
    // Never below the empty bar.
    expect(advance(STRONGLIFTS, squat, "kg", { weight: 20, failures: 2 }, "failure")).toEqual({ weight: 20, failures: 0 });
    expect(advance(STRONGLIFTS, squat, "lb", { weight: 45, failures: 2 }, "failure")).toEqual({ weight: 45, failures: 0 });
  });

  it("warms up from the empty bar in even jumps, tapering, and drops warm-ups close to the work weight", () => {
    expect(warmUpSets(STRONGLIFTS, squat, "lb", 135)).toEqual([
      { weight: 45, reps: 5 },
      { weight: 45, reps: 5 },
      { weight: 90, reps: 2 },
    ]);
    expect(warmUpSets(STRONGLIFTS, squat, "lb", 225)).toEqual([
      { weight: 45, reps: 5 },
      { weight: 45, reps: 5 },
      { weight: 90, reps: 5 },
      { weight: 135, reps: 3 },
      { weight: 180, reps: 2 },
    ]);
    expect(warmUpSets(STRONGLIFTS, deadlift, "lb", 95)).toEqual([]);
    expect(warmUpSets(STRONGLIFTS, squat, "lb", 50)).toEqual([]);
    expect(warmUpSets(STRONGLIFTS, squat, "kg", 60)).toEqual([
      { weight: 20, reps: 5 },
      { weight: 20, reps: 5 },
      { weight: 40, reps: 2 },
    ]);
  });

  it("says the plates a side", () => {
    expect(platesText(135, STRONGLIFTS, "lb")).toBe("45 lb a side");
    expect(platesText(45, STRONGLIFTS, "lb")).toBe("the empty bar");
    expect(platesText(62.5, STRONGLIFTS, "kg")).toBe("20 + 1.25 kg a side");
    expect(platesPerSide(136, STRONGLIFTS.units.lb.barbell)).toEqual({ perSide: [45], short: 1 });
  });

  it("replays the sessions since the baseline, each Exercise on its own equipment", () => {
    const five = (weightKg: number, reps = 5) => Array.from({ length: 5 }, () => work(reps, weightKg));
    const sessions: Session[] = [
      {
        at: 2,
        workoutKey: "B",
        exercises: [
          { exerciseId: squat.exerciseId, equipment: "barbell", sets: five(lb(140), 4) },
          { exerciseId: deadlift.exerciseId, sets: [work(5, lb(185))] },
        ],
      },
      { at: 1, workoutKey: "A", exercises: [{ exerciseId: squat.exerciseId, equipment: "Tonal", sets: five(lb(100)) }] },
    ];
    const { states, lastKey, outcomes } = replay(STRONGLIFTS, "lb", { "squat:barbell": { weight: 140, failures: 0 } }, sessions, ["barbell", "tonal"]);
    expect(lastKey).toBe("B");
    expect(states["squat:tonal"]).toEqual({ weight: 105, failures: 0 });
    expect(states["squat:barbell"]).toEqual({ weight: 140, failures: 1 });
    expect(states["deadlift:barbell"]).toEqual({ weight: 195, failures: 0 });
    // The bench and the row were not done: absent, kept at their start, and not in the outcome.
    expect(states["bench:barbell"]).toBeUndefined();
    expect(outcomes[0].exercises.map((l) => l.key)).toEqual(["squat"]);
    expect(outcomes.map((o) => o.workoutKey)).toEqual(["A", "B"]);
  });

  it("leaves out an Exercise done on equipment the Program does not track, and a session with no Exercise of it done", () => {
    const five = Array.from({ length: 5 }, () => work(5, lb(200)));
    const sessions: Session[] = [
      { at: 1, workoutKey: "A", exercises: [{ exerciseId: squat.exerciseId, equipment: "Smith machine", sets: five }] },
      { at: 2, workoutKey: "B", exercises: [{ exerciseId: "own:squat", sets: five }] },
    ];
    const { states, lastKey, outcomes } = replay(STRONGLIFTS, "lb", { "squat:barbell": { weight: 140, failures: 0 } }, sessions, ["barbell"]);
    expect(states).toEqual({ "squat:barbell": { weight: 140, failures: 0 } });
    expect(lastKey).toBeUndefined();
    expect(outcomes).toEqual([]);
  });

  it("judges each equipment's Sets apart when one Exercise was done on more than one", () => {
    const sets = (count: number) => Array.from({ length: count }, () => work(5, 60));
    const session: Session = {
      at: 1,
      workoutKey: "A",
      exercises: [
        { exerciseId: squat.exerciseId, equipment: "barbell", sets: sets(3) },
        { exerciseId: squat.exerciseId, equipment: "Smith machine", sets: sets(2) },
        { exerciseId: squat.exerciseId, sets: sets(1) },
      ],
    };
    const { states } = replay(STRONGLIFTS, "kg", { "squat:barbell": { weight: 60, failures: 0 } }, [session], ["barbell"]);
    // Four barbell Sets of five, the Smith machine's left out: a miss.
    expect(states["squat:barbell"]).toEqual({ weight: 60, failures: 1 });
  });

  it("plans the next workout at the working weights, with warm-ups and plates for a barbell", () => {
    const exercises = plan(STRONGLIFTS, "lb", "A", "barbell", { "squat:barbell": { weight: 135, failures: 1 } }, true);
    expect(exercises.map((l) => [l.key, l.weight, l.failures, l.plates])).toEqual([
      ["squat", 135, 1, "45 lb a side"],
      ["bench", 45, 0, "the empty bar"],
      ["row", 45, 0, "the empty bar"],
    ]);
    expect(exercises[0].warmUps).toHaveLength(3);
    expect(plan(STRONGLIFTS, "lb", "A", "tonal", {}, true)[0]).toMatchObject({ warmUps: [] });
    expect(plan(STRONGLIFTS, "lb", "A", "barbell", {}, false)[0].warmUps).toEqual([]);
  });
});
