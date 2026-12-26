import { matchPath } from "react-router-dom";

// The part of ForteFamily a page belongs to, for a theme to mark it by
// (data-area in parts.css): the first word of its address when that is one a
// theme knows. Rewards are with Chores, Connections with Training. Any other
// page is one of More's.
const AREAS = ["chores", "training", "proposals", "family", "access", "activity", "notifications"] as const;

export type AreaMark = (typeof AREAS)[number] | "home" | "more";

export function areaOf(path: string): AreaMark {
  if (path === "/") return "home";
  return AREAS.find((area) => matchPath({ path: `/${area}`, end: false }, path)) ?? "more";
}
