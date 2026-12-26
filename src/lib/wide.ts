import { useSyncExternalStore } from "react";

// Whether the navigation is the rail beside the page: "laptop and up" in
// parts.css.
export const RAIL_QUERY = "(min-width: 1024px)";

function subscribe(listener: () => void): () => void {
  const query = window.matchMedia(RAIL_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

export function useRail(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(RAIL_QUERY).matches);
}
