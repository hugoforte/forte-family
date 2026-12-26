import type { ThemeId } from "../../convex/lib/themes";
import familyBinderDark from "./themes/family-binder/preview-dark.webp";
import familyBinderLight from "./themes/family-binder/preview-light.webp";
import fridgeDoorDark from "./themes/fridge-door/preview-dark.webp";
import fridgeDoorLight from "./themes/fridge-door/preview-light.webp";
import roomsDark from "./themes/rooms/preview-dark.webp";
import roomsLight from "./themes/rooms/preview-light.webp";
import stickerChartDark from "./themes/sticker-chart/preview-dark.webp";
import stickerChartLight from "./themes/sticker-chart/preview-light.webp";

// What a Member reads and sees of each theme before picking it. The pictures
// are Home with a made-up Family, 390 by 560px at twice the size, and load
// only where they show.
export const THEMES: Record<ThemeId, { name: string; about: string; light: string; dark: string }> = {
  "sticker-chart": {
    name: "Sticker Chart",
    about: "Chunky stickers on warm grid paper, one color for each Area.",
    light: stickerChartLight,
    dark: stickerChartDark,
  },
  rooms: {
    name: "Rooms",
    about: "The app as a house: each Area is a room with its own color and sign.",
    light: roomsLight,
    dark: roomsDark,
  },
  "family-binder": {
    name: "Family Binder",
    about: "One binder for the household: warm paper, and a colored tab for each Area.",
    light: familyBinderLight,
    dark: familyBinderDark,
  },
  "fridge-door": {
    name: "Fridge Door",
    about: "Your fridge door: each Area is a magnet in its own color.",
    light: fridgeDoorLight,
    dark: fridgeDoorDark,
  },
};
