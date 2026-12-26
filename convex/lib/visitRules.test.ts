import { describe, expect, it } from "vitest";
import { MAX_NOTE, MAX_WITH, parseVisit, sameVisit, visitTitle } from "./visitRules";

// All made up.
const NOW = Date.UTC(2026, 5, 1, 12, 0, 30);
const VISIT = { kind: "dentist", with: "Dr. Alvarez", at: NOW };

function refusal(raw: Record<string, unknown>): string {
  try {
    parseVisit({ ...VISIT, ...raw }, NOW);
  } catch (err) {
    return String((err as { data: unknown }).data);
  }
  throw new Error("expected a refusal");
}

describe("parseVisit", () => {
  it("takes a doctor, a dentist or other, and no other kind", () => {
    for (const kind of ["doctor", "dentist", "other"]) expect(parseVisit({ ...VISIT, kind }, NOW).kind).toBe(kind);
    for (const kind of ["Doctor", "toString", "", null, undefined, 3, ["doctor"]]) {
      expect(refusal({ kind })).toBe("A Visit's kind is one of doctor, dentist, other");
    }
  });

  it("asks who it is with, on one line", () => {
    expect(parseVisit({ ...VISIT, with: "  Dr.\n Alvarez\t " }, NOW).with).toBe("Dr. Alvarez");
    for (const missing of ["", " \n ", null, undefined, 3, ["Dr. Alvarez"]]) expect(refusal({ with: missing })).toBe("Say who the Visit is with");
    expect(parseVisit({ ...VISIT, with: "a".repeat(MAX_WITH) }, NOW).with).toHaveLength(MAX_WITH);
    expect(refusal({ with: "a".repeat(MAX_WITH + 1) })).toBe("Who a Visit is with is at most 100 characters");
  });

  it("takes a time from 2000 to five years from now, to the minute", () => {
    expect(parseVisit(VISIT, NOW).at).toBe(Date.UTC(2026, 5, 1, 12, 0));
    expect(parseVisit({ ...VISIT, at: Date.UTC(2000, 0, 1) }, NOW).at).toBe(Date.UTC(2000, 0, 1));
    expect(parseVisit({ ...VISIT, at: Date.UTC(2031, 4, 30) }, NOW).at).toBe(Date.UTC(2031, 4, 30));
    for (const at of [Date.UTC(2000, 0, 1) - 1, Date.UTC(2031, 5, 7), Number.NaN, Infinity, "2026-06-01", null, undefined]) {
      expect(refusal({ at })).toBe("A Visit's time is from the year 2000 to five years from now");
    }
  });

  it("keeps the lines of a note, and none where there is none", () => {
    expect(parseVisit({ ...VISIT, note: "  No cavities.\r\nCome back in June.\n\n" }, NOW).note).toBe("No cavities.\nCome back in June.");
    for (const none of [undefined, null, "", " \n "]) expect(parseVisit({ ...VISIT, note: none }, NOW)).toEqual({ ...VISIT, at: expect.any(Number), note: undefined });
    for (const wrong of [3, ["No cavities."], { text: "No cavities." }]) expect(refusal({ note: wrong })).toBe("A Visit's note is text");
  });

  it("takes a note of 2,000 characters and not one more, the space around it not counted", () => {
    expect(parseVisit({ ...VISIT, note: ` ${"a".repeat(MAX_NOTE)} ` }, NOW).note).toHaveLength(2000);
    expect(refusal({ note: "a".repeat(MAX_NOTE + 1) })).toBe("A Visit's note is at most 2,000 characters");
  });

  it("never repeats what was typed", () => {
    for (const raw of [{ kind: "a rash" }, { with: `a rash ${"a".repeat(MAX_WITH)}` }, { note: `a rash ${"a".repeat(MAX_NOTE)}` }, { at: "a rash" }, { note: ["a rash"] }]) {
      expect(refusal(raw)).not.toContain("rash");
    }
  });
});

describe("sameVisit", () => {
  it("is so only when nothing of it differs", () => {
    const visit = parseVisit({ ...VISIT, note: "No cavities." }, NOW);
    expect(sameVisit(visit, { ...visit })).toBe(true);
    for (const other of [{ kind: "doctor" }, { with: "Dr. Okafor" }, { at: visit.at + 60_000 }, { note: undefined }]) expect(sameVisit(visit, { ...visit, ...other })).toBe(false);
  });
});

describe("visitTitle", () => {
  it.each([
    ["dentist", "Dr. Alvarez", "Dentist, Dr. Alvarez"],
    ["doctor", "Dr. Okafor", "Doctor, Dr. Okafor"],
    // Said once.
    ["doctor", "Family doctor", "Family doctor"],
    ["dentist", "Dentist", "Dentist"],
    ["other", "Physical therapy", "Physical therapy"],
    // A kind from a later version of the app.
    ["optician", "Lakeside Eyes", "Lakeside Eyes"],
  ])("of a %s with %s is %s", (kind, who, title) => {
    expect(visitTitle({ kind, with: who })).toBe(title);
  });
});
