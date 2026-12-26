// When a Visit is over, and what changed in one, as the pages of Health say it.
import type { VisitFields } from "../../convex/lib/visitRules";
import { startOfDay } from "./time";

// A Visit has a beginning and no end. For an hour after it began it is still
// coming up: whoever looks may be on the way in.
const HOUR = 60 * 60_000;
export const isOver = ({ at }: Pick<VisitFields, "at">, now: number): boolean => at + HOUR <= now;

// How many days a Visit without a note asks what came of it.
export const ASKS_FOR_DAYS = 30;
export const asksWhatCame = (visit: VisitFields, now: number): boolean => isOver(visit, now) && visit.note === undefined && visit.at >= startOfDay(now, ASKS_FOR_DAYS);

// "with whom and when": for a Parent who decides about a change.
export function changedParts(now: VisitFields, then: VisitFields): string {
  const parts = [
    now.kind !== then.kind && "the kind",
    now.with !== then.with && "with whom",
    now.at !== then.at && "when",
    now.note !== then.note && "what came of it",
  ].filter((part) => part !== false);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
