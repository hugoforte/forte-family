import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { exportPlanner, FORMAT, VERSION } from "./planner.mjs";

// The tables the export reads, as the old planner's db.mjs creates them.
const SCHEMA = `
CREATE TABLE exercises (id TEXT PRIMARY KEY, source TEXT NOT NULL, owner_user_id INTEGER, name TEXT NOT NULL, type TEXT NOT NULL,
  primary_muscles TEXT NOT NULL, secondary_muscles TEXT NOT NULL, equipment TEXT, body_region TEXT, push_pull TEXT, family TEXT, one_side INTEGER NOT NULL);
CREATE TABLE details (activity_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, source TEXT NOT NULL, source_id TEXT, title TEXT,
  started_at TEXT NOT NULL, program TEXT, program_key TEXT, recorded_at TEXT NOT NULL, UNIQUE (source, source_id));
CREATE TABLE detail_exercises (activity_id INTEGER NOT NULL, position INTEGER NOT NULL, exercise_id TEXT NOT NULL, superset INTEGER, notes TEXT,
  equipment TEXT, PRIMARY KEY (activity_id, position));
CREATE TABLE detail_sets (activity_id INTEGER NOT NULL, exercise_position INTEGER NOT NULL, position INTEGER NOT NULL, type TEXT NOT NULL,
  done INTEGER NOT NULL, side INTEGER, reps INTEGER, weight_lb REAL, duration_s REAL, distance_m REAL, rpe REAL, target_reps INTEGER,
  target_duration_s REAL, max_weight_lb REAL, volume_lb REAL, one_rep_max_lb REAL, reps_in_reserve REAL, max_power_w REAL,
  spotter INTEGER NOT NULL DEFAULT 0, eccentric INTEGER NOT NULL DEFAULT 0, chains INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (activity_id, exercise_position, position));
CREATE TABLE enrolments (user_id INTEGER NOT NULL, program TEXT NOT NULL, equipment TEXT NOT NULL, send_mode TEXT NOT NULL DEFAULT 'auto',
  next_key TEXT, enrolled_at TEXT NOT NULL, PRIMARY KEY (user_id, program));
CREATE TABLE program_weights (user_id INTEGER NOT NULL, program TEXT NOT NULL, lift_key TEXT NOT NULL, equipment TEXT NOT NULL,
  weight_lb REAL NOT NULL, failures INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, program, lift_key, equipment));
CREATE TABLE member_settings (user_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, key));
CREATE TABLE program_sessions (activity_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, program TEXT NOT NULL, workout_key TEXT NOT NULL,
  outcomes TEXT NOT NULL, performed_at TEXT NOT NULL, applied_at TEXT NOT NULL);
`;

function planner() {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  db.exec(`
    INSERT INTO exercises VALUES ('lib:Barbell_Squat', 'library', NULL, 'Barbell Squat', 'weight_reps', '[]', '[]', 'barbell', NULL, NULL, NULL, 0);
    INSERT INTO exercises VALUES ('custom:9f1c', 'custom', 1, 'Farmer walk', 'weight_distance', '[]', '[]', NULL, NULL, NULL, NULL, 0);
    INSERT INTO exercises VALUES ('tonal:mv-curl', 'tonal', NULL, 'Single Arm Curl', 'weight_reps', '[]', '[]', 'Handle', NULL, NULL, NULL, 1);
    INSERT INTO details VALUES (10, 1, 'manual', NULL, 'StrongLift A', '2026-11-02T07:00:00.000Z', 'stronglifts', 'A', '2026-11-02T08:00:00.000Z');
    INSERT INTO details VALUES (11, 1, 'tonal', 'act-1', 'Leg day', '2026-11-03T07:00:00.000Z', NULL, NULL, '2026-11-03T08:00:00.000Z');
    INSERT INTO details VALUES (12, 1, 'manual', NULL, NULL, '2026-11-04T07:00:00.000Z', NULL, NULL, '2026-11-04T08:00:00.000Z');
    INSERT INTO details VALUES (20, 2, 'manual', NULL, 'Walk', '2026-11-05T07:00:00.000Z', NULL, NULL, '2026-11-05T08:00:00.000Z');
    INSERT INTO detail_exercises VALUES (10, 0, 'lib:Barbell_Squat', NULL, 'felt heavy', 'barbell');
    INSERT INTO detail_exercises VALUES (12, 0, 'tonal:mv-curl', NULL, NULL, NULL);
    INSERT INTO detail_exercises VALUES (12, 1, 'custom:9f1c', NULL, NULL, NULL);
    INSERT INTO detail_exercises VALUES (20, 0, 'custom:9f1c', NULL, NULL, NULL);
    INSERT INTO detail_sets (activity_id, exercise_position, position, type, done, reps, weight_lb) VALUES (10, 0, 0, 'warmup', 1, 5, 45);
    INSERT INTO detail_sets (activity_id, exercise_position, position, type, done, reps, weight_lb, rpe) VALUES (10, 0, 1, 'normal', 0, 3, 225, 9.5);
    INSERT INTO detail_sets (activity_id, exercise_position, position, type, done, reps, weight_lb) VALUES (12, 0, 0, 'failure', 1, 8, 15);
    INSERT INTO detail_sets (activity_id, exercise_position, position, type, done, weight_lb, distance_m, duration_s) VALUES (12, 1, 0, 'normal', 1, 100, 40, 31.6);
    INSERT INTO enrolments VALUES (1, 'stronglifts', 'barbell', 'never', 'A', '2026-01-01T00:00:00.000Z');
    INSERT INTO program_weights VALUES (1, 'stronglifts', 'squat', 'barbell', 230, 1, '2026-11-02T08:00:00.000Z');
    INSERT INTO program_weights VALUES (1, 'stronglifts', 'squat', 'tonal', 120, 0, '2026-11-02T08:00:00.000Z');
    INSERT INTO program_sessions VALUES (10, 1, 'stronglifts', 'A', '{}', '2026-11-02T07:00:00.000Z', '2026-11-02T08:00:00.000Z');
    INSERT INTO member_settings VALUES (1, 'stronglifts.warmUps', '{"on":true,"lifts":["squat"]}', '2026-11-01T00:00:00.000Z');
  `);
  return db;
}

const kg = (/** @type {number} */ pounds) => Math.round(pounds * 0.45359237 * 1000) / 1000;

/** @type {string | undefined} */
let dir;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("the old planner's export", () => {
  it("gives each person's Workouts but Tonal's, their Sets in kilograms, and where their StrongLifts stands", () => {
    const exported = exportPlanner(planner(), new Date("2026-12-21T10:00:00.000Z"));
    expect(exported).toMatchObject({ format: FORMAT, version: VERSION, exportedAt: "2026-12-21T10:00:00.000Z" });
    const [first, second] = exported.people;
    expect(first.userId).toBe(1);
    expect(first.tonalSessions).toBe(1);
    expect(first.workouts).toEqual([
      {
        externalId: "10",
        at: Date.parse("2026-11-02T07:00:00.000Z"),
        title: "StrongLift A",
        program: { id: "stronglifts", workoutKey: "A" },
        exercises: [
          {
            exercise: { id: "lib:Barbell_Squat", name: "Barbell Squat", type: "weightReps", equipment: "barbell" },
            equipment: "barbell",
            notes: "felt heavy",
            sets: [
              { kind: "warmup", done: true, reps: 5, weightKg: kg(45) },
              { kind: "normal", done: false, reps: 3, weightKg: kg(225), rpe: 9.5 },
            ],
          },
        ],
      },
      {
        externalId: "12",
        at: Date.parse("2026-11-04T07:00:00.000Z"),
        title: "Workout",
        exercises: [
          { exercise: { id: "tonal:mv-curl", name: "Single Arm Curl", type: "weightReps", equipment: "Handle" }, sets: [{ kind: "failure", done: true, reps: 8, weightKg: kg(15) }] },
          { exercise: { id: "custom:9f1c", name: "Farmer walk", type: "weightDistance" }, sets: [{ kind: "normal", done: true, weightKg: kg(100), durationS: 32, distanceM: 40 }] },
        ],
      },
    ]);
    expect(first.program).toEqual({
      id: "stronglifts",
      plannedOn: "barbell",
      warmUps: true,
      lastKey: "A",
      nextKey: "A",
      weights: [
        { exercise: "squat", equipment: "barbell", weightLb: 230, failures: 1 },
        { exercise: "squat", equipment: "tonal", weightLb: 120, failures: 0 },
      ],
    });
    expect(second).toEqual({ userId: 2, tonalSessions: 0, alsoOnTonal: 0, workouts: [expect.objectContaining({ externalId: "20", title: "Walk" })] });
  });

  it("leaves out a page session done on the Tonal that the Tonal holds too, and keeps one it does not", () => {
    const db = planner();
    db.exec(`
      INSERT INTO details VALUES (16, 1, 'manual', NULL, 'StrongLift B', '2026-11-03T06:30:00.000Z', 'stronglifts', 'B', '2026-11-03T08:00:00.000Z');
      INSERT INTO details VALUES (17, 1, 'manual', NULL, 'StrongLift A', '2026-11-03T12:00:00.000Z', 'stronglifts', 'A', '2026-11-03T13:00:00.000Z');
      INSERT INTO detail_exercises VALUES (16, 0, 'lib:Barbell_Squat', NULL, NULL, 'tonal');
      INSERT INTO detail_exercises VALUES (17, 0, 'lib:Barbell_Squat', NULL, NULL, 'tonal');
    `);
    const [first] = exportPlanner(db).people;
    expect(first.alsoOnTonal).toBe(1);
    expect(first.workouts.map((w) => w.externalId)).toEqual(["10", "17", "12"]);
  });

  it("doubles the one-arm pounds of sessions logged on the Tonal before the planner kept the dial's", () => {
    const db = planner();
    db.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO settings VALUES ('tonal_weights_on_dial_at', '2026-11-12T00:00:00.000Z');
      INSERT INTO details VALUES (14, 1, 'manual', NULL, 'StrongLift B', '2026-11-08T07:00:00.000Z', 'stronglifts', 'B', '2026-11-08T08:00:00.000Z');
      INSERT INTO details VALUES (15, 1, 'manual', NULL, 'StrongLift A', '2026-11-13T07:00:00.000Z', 'stronglifts', 'A', '2026-11-13T08:00:00.000Z');
      INSERT INTO detail_exercises VALUES (14, 0, 'lib:Barbell_Squat', NULL, NULL, 'tonal');
      INSERT INTO detail_exercises VALUES (14, 1, 'lib:Barbell_Squat', NULL, NULL, 'barbell');
      INSERT INTO detail_exercises VALUES (15, 0, 'lib:Barbell_Squat', NULL, NULL, 'tonal');
      INSERT INTO detail_sets (activity_id, exercise_position, position, type, done, reps, weight_lb) VALUES (14, 0, 0, 'normal', 1, 5, 43.5);
      INSERT INTO detail_sets (activity_id, exercise_position, position, type, done, reps, weight_lb) VALUES (14, 1, 0, 'normal', 1, 5, 135);
      INSERT INTO detail_sets (activity_id, exercise_position, position, type, done, reps, weight_lb) VALUES (15, 0, 0, 'normal', 1, 5, 90);
    `);
    const weights = (/** @type {string} */ id) => exportPlanner(db).people[0].workouts.find((w) => w.externalId === id)?.exercises.map((e) => [e.equipment, e.sets[0].weightKg]);
    expect(weights("14")).toEqual([
      ["tonal", kg(87)],
      ["barbell", kg(135)],
    ]);
    expect(weights("15")).toEqual([["tonal", kg(90)]]);
  });

  it("names what it cannot read rather than guess", () => {
    const db = planner();
    db.exec("UPDATE detail_sets SET type = 'cluster' WHERE activity_id = 12");
    expect(() => exportPlanner(db)).toThrow("A set of activity 12 has the type cluster");
  });

  it("writes the file from a database it opens read-only, and never over a file already there", () => {
    dir = mkdtempSync(join(tmpdir(), "planner-export-"));
    const dbPath = join(dir, "training.db");
    const db = new DatabaseSync(dbPath);
    db.exec(SCHEMA);
    db.close();
    const outPath = join(dir, "out.json");
    const script = join(import.meta.dirname, "export-planner-training.mjs");
    const printed = execFileSync(process.execPath, [script, dbPath, outPath], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    expect(printed).toContain("Bring it in at /training/import, then delete it.");
    expect(JSON.parse(readFileSync(outPath, "utf8"))).toMatchObject({ format: FORMAT, people: [] });
    expect(() => execFileSync(process.execPath, [script, dbPath, outPath], { stdio: "ignore" })).toThrow();
    // Never inside the repository, where a commit could take it.
    const inRepo = join(import.meta.dirname, "forte-family-training-test.json");
    expect(() => execFileSync(process.execPath, [script, dbPath, inRepo], { stdio: "ignore" })).toThrow();
    expect(existsSync(inRepo)).toBe(false);
  });

  it("refuses a path into the repository through a link, or a folder in it whose name starts with two dots", () => {
    dir = mkdtempSync(join(tmpdir(), "planner-export-"));
    const dbPath = join(dir, "training.db");
    const db = new DatabaseSync(dbPath);
    db.exec(SCHEMA);
    db.close();
    const script = join(import.meta.dirname, "export-planner-training.mjs");
    const link = join(dir, "into-repo");
    symlinkSync(import.meta.dirname, link, "junction");
    expect(() => execFileSync(process.execPath, [script, dbPath, join(link, "forte-family-training-test.json")], { stdio: "ignore" })).toThrow();
    const dotted = join(import.meta.dirname, "..exports-test");
    mkdirSync(dotted);
    try {
      expect(() => execFileSync(process.execPath, [script, dbPath, join(dotted, "forte-family-training-test.json")], { stdio: "ignore" })).toThrow();
      expect(readdirSync(dotted)).toEqual([]);
    } finally {
      rmSync(dotted, { recursive: true, force: true });
    }
    expect(existsSync(join(import.meta.dirname, "forte-family-training-test.json"))).toBe(false);
  });

  it("refuses a damaged database rather than export what it can read of it", () => {
    dir = mkdtempSync(join(tmpdir(), "planner-export-"));
    const dbPath = join(dir, "training.db");
    const db = new DatabaseSync(dbPath);
    db.exec(SCHEMA);
    db.close();
    // A page of a table's index overwritten, as a copy torn by a write would be.
    const bytes = readFileSync(dbPath);
    const pageSize = bytes.readUInt16BE(16);
    bytes.fill(0x5a, pageSize * 3, pageSize * 3 + 64);
    writeFileSync(dbPath, bytes);
    const outPath = join(dir, "out.json");
    const r = spawnSync(process.execPath, [join(import.meta.dirname, "export-planner-training.mjs"), dbPath, outPath], { encoding: "utf8" });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("is damaged, so nothing was exported");
    expect(existsSync(outPath)).toBe(false);
  });

  it("checks its arguments and the file before it copies the planner's database", () => {
    dir = mkdtempSync(join(tmpdir(), "planner-export-"));
    const script = join(import.meta.dirname, "export-planner-training.mjs");
    const run = (/** @type {string[]} */ args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    for (const args of [[], ["--planner"], ["--planner", "a.json", "b.json"], ["a.db", "b.json", "c.json"]]) {
      const r = run(args);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain("Usage:");
    }
    const outPath = join(dir, "out.json");
    writeFileSync(outPath, "{}");
    const r = run(["--planner", outPath]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("is there already: delete it or name another file");
    expect(r.stdout).not.toContain("Copying");
    expect(readdirSync(dir)).toEqual(["out.json"]);
  });
});
