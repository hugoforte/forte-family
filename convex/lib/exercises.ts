// Exercises (glossary): what a Workout is made of. The catalog is
// free-exercise-db, bundled (exerciseLibrary/, public domain), as `lib:<id>`;
// a Family adds its own as `custom:<id>` in the exercises table. Adding one
// is a kind of change for applyOrPropose, judged as an add.
import { ConvexError, v, type Infer } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import library from "./exerciseLibrary/exercises.json";
import { recordChangeIn } from "./activity";
import { asObject, parseTitle } from "./parse";
import type { ProposalKind } from "./proposals";
import { EXERCISE_TYPES, exerciseTypeValidator, type ExerciseType } from "./trainingRules";

export { EXERCISE_TYPES, exerciseTypeValidator };

export const MAX_CUSTOM_EXERCISES = 500;
const MAX_NAME = 100;
const MAX_EQUIPMENT = 50;

export type Exercise = { id: string; name: string; type: ExerciseType; equipment?: string; muscles: string[] };

type LibraryEntry = { id: string; name: string; category: string; equipment: string | null; primaryMuscles?: string[] };

// Letters and digits of any script, so Bänk and Bönk stay apart.
const normalized = (name: string) =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// From the entry's category, equipment and name: cardio is distance and time,
// a stretch, a plank, a side bridge or an isometric is held for a time, a
// carry, a drag or a push is a weight over a distance, an exercise with no
// equipment is counted in reps, and the rest is weight and reps.
export function libraryType(entry: Pick<LibraryEntry, "id" | "name" | "category" | "equipment">): ExerciseType {
  const name = normalized(entry.name);
  if (entry.category === "cardio") return entry.id === "Rope_Jumping" ? "duration" : "distanceDuration";
  if (entry.category === "stretching" || /\b(plank|isometric|side bridge)\b/.test(name)) return "duration";
  if (entry.category === "strongman" && /\b(carry|walk|drags?|push)\b/.test(name)) return "weightDistance";
  if (entry.equipment === "body only" || entry.equipment === null) return "reps";
  return "weightReps";
}

export const LIBRARY: readonly Exercise[] = (library as LibraryEntry[]).map((e) => ({
  id: `lib:${e.id}`,
  name: e.name,
  type: libraryType(e),
  ...(e.equipment ? { equipment: e.equipment } : {}),
  muscles: e.primaryMuscles ?? [],
}));
const LIBRARY_BY_ID = new Map(LIBRARY.map((e) => [e.id, e]));

export function customExercise(row: Doc<"exercises">): Exercise {
  return { id: `custom:${row._id}`, name: row.name, type: row.type, ...(row.equipment ? { equipment: row.equipment } : {}), muscles: [] };
}

// The Exercise an id names, or a ConvexError naming the id.
export async function exerciseFor(ctx: QueryCtx | MutationCtx, id: string): Promise<Exercise> {
  if (id.startsWith("lib:")) {
    const found = LIBRARY_BY_ID.get(id);
    if (found) return found;
  } else if (id.startsWith("custom:")) {
    const rowId = ctx.db.normalizeId("exercises", id.slice("custom:".length));
    const row = rowId ? await ctx.db.get("exercises", rowId) : null;
    if (row) return customExercise(row);
  }
  throw new ConvexError(`There is no Exercise ${id.slice(0, 80)}`);
}

export async function customExercises(ctx: QueryCtx | MutationCtx): Promise<Exercise[]> {
  return (await ctx.db.query("exercises").take(MAX_CUSTOM_EXERCISES)).map(customExercise);
}

export type ExerciseFields = { name: string; type: ExerciseType; equipment?: string };

export function parseExerciseFields(o: Record<string, unknown>): ExerciseFields {
  const name = parseTitle(o.name, "An Exercise", MAX_NAME);
  if (typeof o.type !== "string" || !(EXERCISE_TYPES as readonly string[]).includes(o.type)) {
    throw new ConvexError(`An Exercise's type is one of ${EXERCISE_TYPES.join(", ")}`);
  }
  let equipment: string | undefined;
  if (o.equipment !== undefined && o.equipment !== null && o.equipment !== "") {
    if (typeof o.equipment !== "string" || o.equipment.trim().length > MAX_EQUIPMENT) throw new ConvexError(`Equipment is at most ${MAX_EQUIPMENT} characters`);
    equipment = o.equipment.trim() || undefined;
  }
  return { name, type: o.type as ExerciseType, ...(equipment ? { equipment } : {}) };
}

async function checkAdd(ctx: MutationCtx, args: ExerciseFields) {
  const custom = await ctx.db.query("exercises").take(MAX_CUSTOM_EXERCISES);
  if (custom.length >= MAX_CUSTOM_EXERCISES) throw new ConvexError(`A Family has at most ${MAX_CUSTOM_EXERCISES} Exercises of its own`);
  const key = normalized(args.name);
  // One name, one Exercise: the app picks an Exercise by its name.
  if (custom.some((e) => normalized(e.name) === key)) throw new ConvexError(`The Family already has the Exercise ${args.name}`);
}

const add: ProposalKind<ExerciseFields> = {
  area: "training",
  operation: "add",
  parse: (raw) => parseExerciseFields(asObject(raw)),
  check: checkAdd,
  summarize: (args) => `Add the Exercise ${args.name}`,
  apply: async (ctx, args, proposer) => {
    await checkAdd(ctx, args);
    await ctx.db.insert("exercises", { ...args, createdById: proposer.kind === "familyAgent" ? undefined : proposer.member._id });
    await recordChangeIn(ctx, "training", "exercise.added", proposer, undefined, args.name);
  },
};

// Catalog Exercises by normalized name, for the names only one of them has.
const LIBRARY_BY_NAME = (() => {
  const byName = new Map<string, Exercise | null>();
  for (const e of LIBRARY) {
    const key = normalized(e.name);
    byName.set(key, byName.has(key) ? null : e);
  }
  return byName;
})();

// An Exercise as an outside service names it, with the service's own id for it.
export type OutsideExercise = { externalId: string; name: string; type: string; equipment?: string; catalogId?: string };

// Finds or adds the Exercises a batch of Workouts from outside names, reading
// the Family's own Exercises once, so a batch of any size stays within a
// mutation's reads. An outside Exercise is, in order: the catalog's that
// catalogId names; the Family's own added for it before; the Family's own of
// that name and type; the catalog's one of that name and type; else one
// added now for the Member. A name the Family or the catalog already uses for
// another type gets the service's name after it ("Lunge (Tonal)", then
// "Lunge (Tonal 2)").
export class ExerciseFinder {
  // Names of the Exercises added, for the Activity.
  readonly added: string[] = [];

  private constructor(
    private readonly ctx: MutationCtx,
    private readonly memberId: Id<"members">,
    private readonly rows: Doc<"exercises">[],
    private readonly mayAdd: boolean,
  ) {}

  // mayAdd false finds Exercises but adds none: a Workout that needs a new
  // one is refused instead.
  static async load(ctx: MutationCtx, memberId: Id<"members">, { mayAdd = true } = {}): Promise<ExerciseFinder> {
    return new ExerciseFinder(ctx, memberId, await ctx.db.query("exercises").take(MAX_CUSTOM_EXERCISES), mayAdd);
  }

  // The Exercise's id.
  async find(service: { id: string; name: string }, ref: OutsideExercise): Promise<string> {
    if (typeof ref?.externalId !== "string" || !ref.externalId) throw new ConvexError(`An Exercise from ${service.name} names its id there`);
    if (ref.catalogId && LIBRARY_BY_ID.has(ref.catalogId)) return ref.catalogId;
    const externalId = String(ref.externalId).slice(0, 200);
    const before = this.rows.find((e) => e.source?.connectorId === service.id && e.source.externalId === externalId);
    if (before) return `custom:${before._id}`;
    const fields = parseExerciseFields(ref);
    const named = (name: string) => this.rows.find((e) => normalized(e.name) === normalized(name));
    const same = named(fields.name);
    if (same?.type === fields.type) return `custom:${same._id}`;
    const catalog = LIBRARY_BY_NAME.get(normalized(fields.name));
    if (catalog?.type === fields.type) return catalog.id;
    if (!this.mayAdd) throw new ConvexError(`The Family has no Exercise ${fields.name}, and adding one waits for a Parent: ask a Parent to add it, then bring the file in again`);
    if (this.rows.length >= MAX_CUSTOM_EXERCISES) throw new ConvexError(`A Family has at most ${MAX_CUSTOM_EXERCISES} Exercises of its own`);
    const taken = (name: string) => named(name) !== undefined || LIBRARY_BY_NAME.has(normalized(name));
    let name = fields.name;
    for (let n = 1; taken(name); n += 1) {
      if (n > 9) throw new ConvexError(`The Family already has the Exercise ${name}`);
      const suffix = ` (${service.name}${n === 1 ? "" : ` ${n}`})`;
      name = `${fields.name.slice(0, MAX_NAME - suffix.length)}${suffix}`;
    }
    const row = { ...fields, name, createdById: this.memberId, source: { connectorId: service.id, externalId } };
    const id = await this.ctx.db.insert("exercises", row);
    this.rows.push({ ...row, _id: id, _creationTime: Date.now() });
    this.added.push(name);
    return `custom:${id}`;
  }

  // The name of an Exercise this batch found or added, or of any catalog one.
  nameOf(id: string): string {
    const found = LIBRARY_BY_ID.get(id)?.name ?? this.rows.find((e) => `custom:${e._id}` === id)?.name;
    if (found === undefined) throw new ConvexError(`There is no Exercise ${id.slice(0, 80)}`);
    return found;
  }

  // One Activity entry for the Exercises the batch added, if any.
  async recordAdded(caller: Caller, from: string): Promise<void> {
    if (this.added.length === 0) return;
    const shown = this.added.slice(0, 5).join(", ") + (this.added.length > 5 ? ` and ${this.added.length - 5} more` : "");
    await recordChangeIn(this.ctx, "training", "exercise.broughtIn", caller, undefined, `${this.added.length} Exercise${this.added.length === 1 ? "" : "s"} from ${from}: ${shown}`);
  }
}

export const EXERCISE_KINDS = {
  "exercise.add": add,
} satisfies Record<string, ProposalKind<any>>;

export const exerciseValidator = v.object({
  id: v.string(),
  name: v.string(),
  type: exerciseTypeValidator,
  equipment: v.optional(v.string()),
  muscles: v.array(v.string()),
});
export type ExerciseEntry = Infer<typeof exerciseValidator>;
