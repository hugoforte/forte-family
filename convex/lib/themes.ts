import { v } from "convex/values";

// The finished themes a Member can pick. Each is a stylesheet in
// src/design/themes/. What is stored is a plain string, checked only on the
// way in: Convex checks stored documents on every deploy, so a list there
// would make taking a theme out fail while a Member still has it.
export const THEME_IDS = ["sticker-chart", "rooms", "family-binder", "fridge-door"] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const themeIdValidator = v.union(...THEME_IDS.map((id) => v.literal(id)));

export const DEFAULT_THEME: ThemeId = "sticker-chart";

// A stored theme, or undefined when none is picked. One this version does not
// know counts as none.
export function knownTheme(stored: string | undefined): ThemeId | undefined {
  return THEME_IDS.find((id) => id === stored);
}

// The theme a Member sees: their own, else the Family's.
export function themeFor(own: string | undefined, family: string | undefined): ThemeId {
  return knownTheme(own) ?? knownTheme(family) ?? DEFAULT_THEME;
}
