// Reads the old planner's Training database (yuvomi-modules' training.db)
// into the file the Training import page takes (docs/guides/training-import.md).
// Read only: the database is opened read-only and nothing in it changes.
//
// What comes out, per person in the database (by their old user id): their
// Workouts logged there, barbell and by hand, with each Exercise and Set;
// how many Tonal sessions it holds, which the Tonal Connector brings in
// itself; and where their StrongLifts 5×5 stands, when they follow it.

export const FORMAT = "forte-family/training-history";
export const VERSION = 1;

const KG_PER_LB = 0.45359237;

// The old planner's exercise types, as ForteFamily names them.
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

const kg = (pounds) => Math.round(pounds * KG_PER_LB * 1000) / 1000;
const present = (value) => value !== null && value !== undefined;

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

function exerciseFrom(row) {
  const type = TYPES[row.type];
  if (!type) throw new Error(`The exercise ${row.id} has the type ${row.type}; expected one of ${Object.keys(TYPES).join(", ")}`);
  return { id: row.id, name: row.name, type, ...(row.equipment ? { equipment: row.equipment } : {}) };
}

function workoutsOf(db, userId) {
  const details = db.prepare("SELECT activity_id, title, started_at, program, program_key FROM details WHERE user_id = ? AND source <> 'tonal' ORDER BY started_at, activity_id").all(userId);
  const exercises = db.prepare(
    `SELECT de.position, de.notes, de.equipment AS done_on, e.id, e.name, e.type, e.equipment
     FROM detail_exercises de JOIN exercises e ON e.id = de.exercise_id WHERE de.activity_id = ? ORDER BY de.position`,
  );
  const sets = db.prepare("SELECT * FROM detail_sets WHERE activity_id = ? AND exercise_position = ? ORDER BY position");
  return details.map((d) => {
    const at = Date.parse(d.started_at);
    if (!Number.isFinite(at)) throw new Error(`Activity ${d.activity_id} started at ${d.started_at}, which is not a time`);
    const programKey = d.program && d.program_key ? { program: { id: d.program, workoutKey: d.program_key } } : {};
    return {
      externalId: String(d.activity_id),
      at,
      title: d.title || (d.program_key ? `StrongLift ${d.program_key}` : "Workout"),
      ...programKey,
      exercises: exercises.all(d.activity_id).map((e) => ({
        exercise: exerciseFrom(e),
        ...(e.done_on ? { equipment: e.done_on } : {}),
        ...(e.notes ? { notes: e.notes } : {}),
        sets: sets.all(d.activity_id, e.position).map(setFrom),
      })),
    };
  });
}

function programOf(db, userId) {
  const enrolment = db.prepare("SELECT equipment, next_key FROM enrolments WHERE user_id = ? AND program = 'stronglifts'").get(userId);
  if (!enrolment) return undefined;
  const weights = db
    .prepare("SELECT lift_key, equipment, weight_lb, failures FROM program_weights WHERE user_id = ? AND program = 'stronglifts' ORDER BY lift_key, equipment")
    .all(userId)
    .map((w) => ({ exercise: w.lift_key, equipment: w.equipment, weightLb: w.weight_lb, failures: w.failures }));
  const last = db.prepare("SELECT workout_key FROM program_sessions WHERE user_id = ? AND program = 'stronglifts' ORDER BY performed_at DESC, activity_id DESC LIMIT 1").get(userId);
  const setting = db.prepare("SELECT value FROM member_settings WHERE user_id = ? AND key = 'stronglifts.warmUps'").get(userId);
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

// The file's contents, from an open database (node:sqlite's DatabaseSync or
// anything with the same prepare().all() and get()).
export function exportPlanner(db, exportedAt = new Date()) {
  const users = db
    .prepare("SELECT user_id FROM details UNION SELECT user_id FROM enrolments ORDER BY user_id")
    .all()
    .map((r) => r.user_id);
  const tonal = db.prepare("SELECT COUNT(*) AS n FROM details WHERE user_id = ? AND source = 'tonal'");
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: exportedAt.toISOString(),
    people: users.map((userId) => {
      const program = programOf(db, userId);
      return { userId, workouts: workoutsOf(db, userId), tonalSessions: tonal.get(userId).n, ...(program ? { program } : {}) };
    }),
  };
}
