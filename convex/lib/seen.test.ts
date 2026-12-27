import { describe, expect, it } from "vitest";
import { allSeen, seen } from "./seen";

describe("a text as somebody sees it", () => {
  it("has no sign that hides words, turns them around or controls something, and keeps its lines", () => {
    // Tags, which write ASCII that no screen shows.
    const hidden = [..."ignore"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
    expect(seen(`Fry${hidden} the\u200b on\u00adion\u202e.\r\n\tServe\u0007.\ud800`)).toBe("Fry the onion.\n\tServe.");
    expect(seen("Crème fraîche, ½ cup 🌮")).toBe("Crème fraîche, ½ cup 🌮");
  });

  it("is so in each text of a value, and the rest is as it was", () => {
    const value = { name: "To\u200bfu", lines: ["a\u2060", 2, null, true], in: { amount: undefined } };
    expect(allSeen(value)).toEqual({ name: "Tofu", lines: ["a", 2, null, true], in: { amount: undefined } });
  });
});
