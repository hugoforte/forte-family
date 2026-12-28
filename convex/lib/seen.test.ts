import { describe, expect, it } from "vitest";
import { allSeen, seen } from "./seen";

describe("a text as somebody sees it", () => {
  it("has no sign that hides words, turns them around or controls something, and keeps its lines", () => {
    // Tags, which write ASCII that no screen shows.
    const hidden = [..."ignore"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
    expect(seen(`Fry${hidden} the\u200b on\u00adion\u202e.\r\n\tServe\u0007.\ud800`)).toBe("Fry the onion.\n\tServe.");
    expect(seen("Crème fraîche, ½ cup 🌮")).toBe("Crème fraîche, ½ cup 🌮");
  });

  it("keeps the two signs that a picture is made with, and neither of them anywhere else", () => {
    const [chili, cook, hand] = ["\u{1F336}\uFE0F Chili", "\u{1F469}\u200D\u{1F373}", "\u{1F9D1}\u{1F3FD}\u200D\u{1F373}"];
    // "1️⃣" is made with the first of them too.
    for (const text of [chili, cook, hand, "1\uFE0F\u20E3 Soup", "#\uFE0F\u20E3*\uFE0F\u20E3"]) expect(seen(text)).toBe(text);
    expect(seen("Fry\uFE0F the\u200D onion\uFE0F\u200D.")).toBe("Fry the onion.");
    expect(seen("1\uFE0F a\uFE0F\u20E3")).toBe("1 a\u20E3");
    // One for each picture, so that no word can be written with them.
    expect(seen("\u{1F336}\uFE0F\uFE0F\u200D\uFE0F Chili")).toBe(chili);
    // Nor after a picture that Unicode does not have yet, which goes itself.
    expect(seen("a\u{1FAFF}\uFE0Fb")).toBe("ab");
  });

  it("is so in each text of a value, and the rest is as it was", () => {
    const value = { name: "To\u200bfu", lines: ["a\u2060", 2, null, true], in: { amount: undefined } };
    expect(allSeen(value)).toEqual({ name: "Tofu", lines: ["a", 2, null, true], in: { amount: undefined } });
  });
});
