// Reads the old planner's Training database (yuvomi-modules' training.db)
// into the file the Training import page takes (docs/guides/training-import.md).
// Read only: the database is opened read-only and nothing in it changes.
//
// What comes out, per person in the database (by their old user id): the
// Workouts logged on its page (StrongLifts sessions, on a barbell or the
// Tonal), with each Exercise and Set, in kilograms as the bar or the dial showed;
// how many Tonal sessions it holds, which the Tonal Connector brings in
// itself, and how many page sessions were left out as the same as one of
// them; and where their StrongLifts 5×5 stands, when they follow it.

export const FORMAT = "forte-family/training-history";
export const VERSION = 1;

const KG_PER_LB = 0.45359237;

/** @typedef {import("node:sqlite").DatabaseSync} Db */
// A row as node:sqlite returns it.
/** @typedef {Record<string, any>} Row */

/** The old planner's exercise types, as ForteFamily names them. @type {Record<string, string>} */
const TYPES = {
  weight_reps: "weightReps",
  reps_only: "reps",
  weighted_bodyweight: "weightedBodyweight",
  assisted_bodyweight: "assistedBodyweight",
  duration: "duration",
  distance_duration: "distanceDuration",
  weight_distance: "weightDistance",
};

const SET_KINDS = new Set(["warmup", "normal", "drop", "failure"]);

const kg = (/** @type {number} */ pounds) => Math.round(pounds * KG_PER_LB * 1000) / 1000;
/** @param {any} value @returns {boolean} */
const present = (value) => value !== null && value !== undefined;

/** @param {Row} row */
function setFrom(row) {
  if (!SET_KINDS.has(row.type)) throw new Error(`A set of activity ${row.activity_id} has the type ${row.type}; expected one of ${[...SET_KINDS].join(", ")}`);
  return {
    kind: row.type,
    done: row.done === 1,
    ...(present(row.reps) ? { reps: row.reps } : {}),
    ...(present(row.weight_lb) ? { weightKg: kg(row.weight_lb) } : {}),
    ...(present(row.duration_s) ? { durationS: Math.round(row.duration_s) } : {}),
    ...(present(row.distance_m) ? { distanceM: row.distance_m } : {}),
    ...(present(row.rpe) ? { rpe: row.rpe } : {}),
  };
}

/** @param {Row} row */
function exerciseFrom(row) {
  const type = TYPES[row.type];
  if (!type) throw new Error(`The exercise ${row.id} has the type ${row.type}; expected one of ${Object.keys(TYPES).join(", ")}`);
  return { id: row.id, name: row.name, type, ...(row.equipment ? { equipment: row.equipment } : {}) };
}

// When the planner began keeping Tonal weights as the dial shows them (both
// arms), or undefined if it has not yet. Its sessions logged on the page on
// the Tonal before then hold one arm's pounds, and it never rewrote them.
/** @param {Db} db @returns {number | undefined} */
function dialSince(db) {
  if (!one(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'")) return undefined;
  const row = one(db, "SELECT value FROM settings WHERE key = 'tonal_weights_on_dial_at'");
  if (!row) return undefined;
  const at = Date.parse(row.value);
  if (!Number.isFinite(at)) throw new Error(`The planner's tonal_weights_on_dial_at is ${row.value}, which is not a time`);
  return at;
}

// A session logged on the page and done on the Tonal is also among the Tonal's
// own sessions, which the Tonal Connector brings in: one that began within
// this long of a Tonal session of the same person is left out.
const SAME_SESSION_MS = 3 * 60 * 60 * 1000;

/** @param {Db} db @param {number} userId @param {number | undefined} onDialSince */
function workoutsOf(db, userId, onDialSince) {
  const onTonal = all(db, "SELECT started_at FROM details WHERE user_id = ? AND source = 'tonal'", userId).map((r) => Date.parse(r.started_at));
  const details = all(db, "SELECT activity_id, title, started_at, recorded_at, program, program_key FROM details WHERE user_id = ? AND source <> 'tonal' ORDER BY started_at, activity_id", userId);
  const exercisesOf = (/** @type {number} */ activityId) =>
    all(
      db,
      `SELECT de.position, de.notes, de.equipment AS done_on, e.id, e.name, e.type, e.equipment
       FROM detail_exercises de JOIN exercises e ON e.id = de.exercise_id WHERE de.activity_id = ? ORDER BY de.position`,
      activityId,
    );
  const setsOf = (/** @type {number} */ activityId, /** @type {number} */ position) =>
    all(db, "SELECT * FROM detail_sets WHERE activity_id = ? AND exercise_position = ? ORDER BY position", activityId, position);
  const workouts = [];
  let alsoOnTonal = 0;
  for (const d of details) {
    const at = Date.parse(d.started_at);
    if (!Number.isFinite(at)) throw new Error(`Activity ${d.activity_id} started at ${d.started_at}, which is not a time`);
    const exercises = exercisesOf(d.activity_id);
    if (exercises.length > 0 && exercises.every((e) => e.done_on === "tonal") && onTonal.some((t) => Math.abs(t - at) <= SAME_SESSION_MS)) {
      alsoOnTonal += 1;
      continue;
    }
    const programKey = d.program && d.program_key ? { program: { id: d.program, workoutKey: d.program_key } } : {};
    const perArm = onDialSince === undefined || Date.parse(d.recorded_at) < onDialSince;
    const setOf = (/** @type {string | null} */ doneOn) => (/** @type {Row} */ row) => setFrom(perArm && doneOn === "tonal" && present(row.weight_lb) ? { ...row, weight_lb: row.weight_lb * 2 } : row);
    workouts.push({
      externalId: String(d.activity_id),
      at,
      title: d.title || (d.program_key ? `StrongLift ${d.program_key}` : "Workout"),
      ...programKey,
      exercises: exercises.map((e) => ({
        exercise: exerciseFrom(e),
        ...(e.done_on ? { equipment: e.done_on } : {}),
        ...(e.notes ? { notes: e.notes } : {}),
        sets: setsOf(d.activity_id, e.position).map(setOf(e.done_on)),
      })),
    });
  }
  return { workouts, alsoOnTonal };
}

/** @param {Db} db @param {string} sql @param {(string | number)[]} args @returns {Row | undefined} */
const one = (db, sql, ...args) => db.prepare(sql).get(...args);
/** @param {Db} db @param {string} sql @param {(string | number)[]} args @returns {Row[]} */
const all = (db, sql, ...args) => db.prepare(sql).all(...args);

/** @param {Db} db @param {number} userId */
function programOf(db, userId) {
  const enrolment = one(db, "SELECT equipment, next_key FROM enrolments WHERE user_id = ? AND program = 'stronglifts'", userId);
  if (!enrolment) return undefined;
  const weights = all(db, "SELECT lift_key, equipment, weight_lb, failures FROM program_weights WHERE user_id = ? AND program = 'stronglifts' ORDER BY lift_key, equipment", userId).map((w) => ({
    exercise: w.lift_key,
    equipment: w.equipment,
    weightLb: w.weight_lb,
    failures: w.failures,
  }));
  const last = one(db, "SELECT workout_key FROM program_sessions WHERE user_id = ? AND program = 'stronglifts' ORDER BY performed_at DESC, activity_id DESC LIMIT 1", userId);
  const setting = one(db, "SELECT value FROM member_settings WHERE user_id = ? AND key = 'stronglifts.warmUps'", userId);
  let warmUps = false;
  if (setting) {
    try {
      warmUps = JSON.parse(setting.value)?.on === true;
    } catch {
      throw new Error(`The warm-ups setting of user ${userId} is not JSON: ${setting.value}`);
    }
  }
  return {
    id: "stronglifts",
    plannedOn: enrolment.equipment,
    warmUps,
    ...(last ? { lastKey: last.workout_key } : {}),
    ...(enrolment.next_key ? { nextKey: enrolment.next_key } : {}),
    weights,
  };
}

// The file's contents, from an open database (node:sqlite's DatabaseSync).
// Read in one transaction, so a planner still running cannot apply a
// session between the Workouts and the Program state read.
/** @param {Db} db @param {Date} exportedAt */
export function exportPlanner(db, exportedAt = new Date()) {
  db.exec("BEGIN");
  try {
    const onDialSince = dialSince(db);
    const users = all(db, "SELECT user_id FROM details UNION SELECT user_id FROM enrolments ORDER BY user_id").map((r) => /** @type {number} */ (r.user_id));
    const tonal = (/** @type {number} */ userId) => one(db, "SELECT COUNT(*) AS n FROM details WHERE user_id = ? AND source = 'tonal'", userId)?.n ?? 0;
    return {
      format: FORMAT,
      version: VERSION,
      exportedAt: exportedAt.toISOString(),
      people: users.map((userId) => {
        const program = programOf(db, userId);
        return { userId, ...workoutsOf(db, userId, onDialSince), tonalSessions: tonal(userId), ...(program ? { program } : {}) };
      }),
    };
  } finally {
    db.exec("COMMIT");
  }
}
