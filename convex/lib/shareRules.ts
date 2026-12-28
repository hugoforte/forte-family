// What a Member may share of their Health (glossary), free of the database, so
// the app shares it. There is no "everything": a share is about one kind of
// Observation, or about one record. No message here repeats what was sent.
import { ConvexError } from "convex/values";
import { asObject, parseVersion } from "./parse";

export const SHARED_WHATS = ["kind", "visit", "medication", "document"] as const;
export type SharedWhat = (typeof SHARED_WHATS)[number];
export const isSharedWhat = (what: unknown): what is SharedWhat => (SHARED_WHATS as readonly unknown[]).includes(what);

// At most a whole Family of 50.
export const MAX_WITH_AT_ONCE = 49;

// `of`: a key of OBSERVATION_KINDS, or the id of the record. `version`: the
// record as the Member, or the Parent who says yes, saw it. A kind has none.
export type AddShare = { memberId: string; what: SharedWhat; of: string; version?: number; withIds: string[] };

export function parseShare(raw: unknown): AddShare {
  const o = asObject(raw);
  if (!isSharedWhat(o.what)) throw new ConvexError("One kind of Observation, one Visit, one Medication or one report is shared at a time");
  const { what } = o;
  const version = what === "kind" ? undefined : parseVersion(o.version);
  if (!Array.isArray(o.withIds) || o.withIds.length === 0) throw new ConvexError("Choose who to share it with");
  if (o.withIds.length > MAX_WITH_AT_ONCE) throw new ConvexError("That is more Members than a Family has");
  const withIds = [...new Set(o.withIds.map(shortText))];
  return { memberId: shortText(o.memberId), what, of: shortText(o.of), ...(version !== undefined && { version }), withIds };
}

// What is no id at all names nothing, which healthAccess.ts says of it.
const shortText = (raw: unknown): string => (typeof raw === "string" && raw.length <= 64 ? raw : "");
