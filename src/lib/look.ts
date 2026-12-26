import { useSyncExternalStore } from "react";
import type { ThemeId } from "../../convex/lib/themes";

// How the app looks on this device: the theme and light or dark. The script
// in index.html puts both on the page, before the first paint from what the
// device kept, and whenever the app calls showLook.

declare global {
  interface Window {
    showLook: (look: { theme?: ThemeId; mode?: Mode }) => void;
  }
}

export const MODES = ["device", "light", "dark"] as const;
export type Mode = (typeof MODES)[number];

// index.html reads the same two.
export const THEME_KEY = "forteFamily.theme";
export const MODE_KEY = "forteFamily.mode";

// Whether the device kept it. A browser may block storage, or have no room.
function keep(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    console.error(`Could not keep ${key} on this device`, err);
    return false;
  }
}

export function showTheme(theme: ThemeId): void {
  window.showLook({ theme });
}

// Also keeps the theme for the device's next first paint.
export function showThemeFromNowOn(theme: ThemeId): void {
  showTheme(theme);
  keep(THEME_KEY, theme);
}

function keptMode(): Mode {
  try {
    const kept = localStorage.getItem(MODE_KEY);
    return MODES.find((mode) => mode === kept) ?? "device";
  } catch {
    return "device";
  }
}

// Undefined until this page set it, so a device that kept nothing of it still
// shows what was picked.
let picked: Mode | undefined;
const listeners = new Set<() => void>();

// Light or dark for this device. False when the device could not keep it, so
// it lasts only as long as the page.
export function setMode(mode: Mode): boolean {
  picked = mode;
  window.showLook({ mode });
  const kept = keep(MODE_KEY, mode);
  for (const listener of listeners) listener();
  return kept;
}

// Another tab set it. The theme needs no such thing: the backend tells every
// tab (ThemeSync.tsx).
window.addEventListener("storage", (event) => {
  if (event.key !== MODE_KEY && event.key !== null) return;
  picked = undefined;
  window.showLook({ mode: keptMode() });
  for (const listener of listeners) listener();
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMode(): Mode {
  return useSyncExternalStore(subscribe, () => picked ?? keptMode());
}
