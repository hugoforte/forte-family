import { matchPath } from "react-router-dom";

// The part of ForteFamily a page belongs to, for a theme to mark it by
// (data-area in parts.css): the first word of its address when that is one a
// theme knows. Rewards are with Chores, Connections with Training. Any other
// page is one of More's. No page is "rewards": it marks the Rewards beside the
// Chores on Home.
const AREAS = ["chores", "training", "health", "calendar", "tasks", "food", "meetings", "notes", "proposals", "family", "access", "activity", "notifications", "theme"] as const;

export type AreaMark = (typeof AREAS)[number] | "home" | "more" | "rewards";

export function areaOf(path: string): AreaMark {
  if (path === "/") return "home";
  return AREAS.find((area) => matchPath({ path: `/${area}`, end: false }, path)) ?? "more";
}
