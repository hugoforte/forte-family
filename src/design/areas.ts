import { useEffect } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { HEALTH } from "./healthUi";
import type { IconName } from "./Icon";

// An Area as the way to it: where it is, and words that say nothing of anyone's.
export type AreaWay = { to: string; icon: IconName; name: string; about: string };

export const CALENDAR = { to: "/calendar", icon: "calendar", name: "Calendar", about: "The week and its Events" } as const satisfies AreaWay;

export const TASKS = { to: "/tasks", icon: "tasks", name: "Tasks", about: "What to do, and by when" } as const satisfies AreaWay;

export const FOOD = { to: "/food", icon: "food", name: "Food", about: "The Shopping List, the Meal Plan and Recipes" } as const satisfies AreaWay;

export const MEETINGS = { to: "/meetings", icon: "meetings", name: "Meetings", about: "What to talk about, together" } as const satisfies AreaWay;

export const NOTES = { to: "/notes", icon: "notes", name: "Notes", about: "What somebody will look up again" } as const satisfies AreaWay;

// Every Area without a tab, in the order that the rail, More and Home list them,
// each with what the backend is asked for it, and what it says when this Member
// has it: Health for someone, a calendar that they may see. A new Area is one more
// line here.
const AREAS: { way: AreaWay; query: RequestForQueries[string]; isShown: (answer: never) => boolean }[] = [
  { way: HEALTH, query: { query: api.health.people, args: {} }, isShown: (people: unknown[]) => people.length > 0 },
  { way: CALENDAR, query: { query: api.calendar.isShown, args: {} }, isShown: (yes: boolean) => yes },
  { way: TASKS, query: { query: api.tasks.isShown, args: {} }, isShown: (yes: boolean) => yes },
  { way: FOOD, query: { query: api.shopping.isShown, args: {} }, isShown: (yes: boolean) => yes },
  { way: MEETINGS, query: { query: api.meetings.isShown, args: {} }, isShown: (yes: boolean) => yes },
  { way: NOTES, query: { query: api.notes.isShown, args: {} }, isShown: (yes: boolean) => yes },
];
const QUERIES: RequestForQueries = Object.fromEntries(AREAS.map(({ way, query }) => [way.name, query]));

export const AREA_WAYS: readonly AreaWay[] = AREAS.map(({ way }) => way);

// The Areas without a tab that this Member has. One is not among them while its
// Access is Off, until that is known, and when it could not be asked, such as when
// production's Convex functions are older than this page; the others are.
export function useAreas(): AreaWay[] {
  const answers = useQueries(QUERIES) as Record<string, unknown>;
  const failed = AREAS.filter(({ way }) => answers[way.name] instanceof Error && !(answers[way.name] instanceof ConvexError)).map(({ way }) => way.name).join(", ");
  useEffect(() => {
    if (failed) console.error(`The way to ${failed} could not load`);
  }, [failed]);
  return AREAS.filter(({ way, isShown }) => {
    const answer = answers[way.name];
    return answer !== undefined && !(answer instanceof Error) && isShown(answer as never);
  }).map(({ way }) => way);
}
