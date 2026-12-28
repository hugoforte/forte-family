import { describe, expect, it } from "vitest";
import { firstName, namesMember } from "./namesInWords";

const FAMILY = ["Pat Marlowe", "Sam Marlowe", "Anna-Lena Marlowe", "Zoë"];

describe("a name in some words", () => {
  it("is found by itself, whatever stands around it", () => {
    for (const words of ["Sam: clean the room", "Clean SAM's room", "Clean Sam\u2019s room", "Sams room", "For anna-lena", "Ask Anna Lena", "Zoe\u0308 and the bike", "sam"]) {
      expect([words, namesMember(words, FAMILY)]).toEqual([words, true]);
    }
  });

  it("is found with and without its accents, as people type it", () => {
    expect(namesMember("Zoe cleans the room", FAMILY)).toBe(true);
    expect(namesMember("Zoes room", FAMILY)).toBe(true);
    expect(namesMember("Ask José", ["Jose Marlowe"])).toBe(true);
  });

  it("is not found in a longer word, in half of it, or in the name that all have", () => {
    for (const words of ["Bake samosas", "Spat out", "Pack Anna's bag", "The Marlowe party", "Clean the room", ""]) {
      expect([words, namesMember(words, FAMILY)]).toEqual([words, false]);
    }
  });

  it("is not found where nobody has one", () => {
    expect(namesMember("Clean the room", ["", "  ", "…"])).toBe(false);
    expect(namesMember("Clean the room", [])).toBe(false);
    expect(firstName("  Pat Marlowe")).toBe("Pat");
  });
});
