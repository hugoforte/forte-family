// What a Note may say, who sees it, who does what with one, and how one is found. All
// Members and Notes are made up.
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import type { AccessLevel, CallerKind } from "./accessRules";
import { decideNote, findNotes, isSameNote, MAX_NOTE_FINDS, MAX_NOTE_TEXT, MAX_NOTE_TITLE, maySeeNote, noteFinds, parseAddNote, parseChangeNote, parseDeleteNote, parseNote } from "./noteRules";
import type { ShownTask, Viewer } from "./taskRules";

const refused = (raw: unknown, parse: (raw: unknown) => unknown = parseNote): unknown => {
  try {
    parse(raw);
  } catch (err) {
    return err instanceof ConvexError ? err.data : err;
  }
  return "no refusal";
};
const SIZES = { title: "Sizes", text: "Theo: shoes 5", shownTo: "everyone" } as const;

describe("what a Note may say", () => {
  it("needs a title and whom it is shown to, and nothing else", () => {
    expect(parseNote({ title: "  Shoe   sizes ", shownTo: "everyone" })).toEqual({ title: "Shoe sizes", text: "", shownTo: "everyone" });
    for (const title of [undefined, " ", 7, ["Sizes"]]) expect(refused({ ...SIZES, title })).toBe("A Note needs a title");
    for (const shownTo of [undefined, "me", "", null, "Everyone", "toString"]) expect(refused({ ...SIZES, shownTo })).toBe("A Note is shown to its Owner, the Parents or everyone");
    expect(refused([])).toBe("Expected an object");
  });

  it("keeps the text as it was typed, but for the empty lines around it and how a line ends", () => {
    expect(parseNote({ ...SIZES, text: "\n\n  Theo:\r\n- shoes  5\r\r\nJuniper \n \n" }).text).toBe("  Theo:\n- shoes  5\n\nJuniper");
    expect(parseNote({ ...SIZES, text: '<b>bold</b> **stars** [a](https://example.com) & "quotes" 👟' }).text).toBe('<b>bold</b> **stars** [a](https://example.com) & "quotes" 👟');
  });

  it("has a longest title and text, and a refusal never repeats what was sent", () => {
    const most = { title: "t".repeat(MAX_NOTE_TITLE), text: "x".repeat(MAX_NOTE_TEXT), shownTo: "owner" };
    expect(parseNote(most)).toEqual(most);
    expect(refused({ ...most, title: `${most.title}t` })).toBe("A Note's title is at most 80 characters");
    expect(refused({ ...most, text: `${most.text}x` })).toBe("A Note's text is at most 8000 characters");
    expect(refused({ ...most, text: { of: "x" } })).toBe("A Note's text must be text");
  });

  it("comes with the key of its press, and a change with the Note and the version that it is of", () => {
    expect(parseAddNote({ ...SIZES, key: "k1", more: "x" })).toEqual({ ...SIZES, key: "k1" });
    expect(refused(SIZES, parseAddNote)).toBe("key must be an id");
    expect(parseChangeNote({ ...SIZES, noteId: "n1", version: 2, more: "x" })).toEqual({ ...SIZES, noteId: "n1", version: 2 });
    for (const parse of [parseChangeNote, parseDeleteNote]) {
      expect(refused({ ...SIZES, version: 2 }, parse)).toBe("noteId must be an id");
      expect(refused({ ...SIZES, noteId: "n1", version: 0 }, parse)).toBe("version must be a whole number");
    }
  });

  it("is the same as another with the same title and text, shown alike", () => {
    expect(isSameNote(SIZES, { ...SIZES })).toBe(true);
    for (const other of [{ title: "Size" }, { text: "" }, { shownTo: "owner" as const }]) expect(isSameNote(SIZES, { ...SIZES, ...other })).toBe(false);
  });
});

// Dana and Alex are Parents, Theo and Juniper are Children.
const PEOPLE = { dana: "parent", alex: "parent", theo: "child", juniper: "child" } as const;
type Person = keyof typeof PEOPLE;
const viewer = (who: Person, level: AccessLevel = "act", kind: CallerKind = "member"): Viewer => ({ kind, memberId: who, role: PEOPLE[who], level });
const noteOf = (who: Person | "gone", shownTo?: string): ShownTask => ({ ownerId: who, ownerRole: who === "gone" ? undefined : PEOPLE[who], shownTo });

describe("who sees a Note, and who writes in it", () => {
  const ALL = ["dana", "alex", "theo", "juniper"] as const;
  it.each<[string, ShownTask, readonly Person[], readonly Person[]]>([
    ["a Parent's for everyone", noteOf("dana", "everyone"), ALL, ["dana", "alex"]],
    ["a Parent's for the Parents", noteOf("dana", "parents"), ["dana", "alex"], ["dana", "alex"]],
    ["a Parent's own", noteOf("dana", "owner"), ["dana"], ["dana"]],
    ["a Child's for everyone", noteOf("theo", "everyone"), ALL, ["dana", "alex", "theo"]],
    ["a Child's for the Parents", noteOf("theo", "parents"), ["dana", "alex", "theo"], ["dana", "alex", "theo"]],
    ["a Child's own", noteOf("theo", "owner"), ["dana", "alex", "theo"], ["dana", "alex", "theo"]],
    ["one that says what the app does not know", noteOf("theo", "juniper"), ["theo"], ["theo"]],
    ["one that says nothing", noteOf("dana"), ["dana"], ["dana"]],
    ["one for everyone of somebody who left", noteOf("gone", "everyone"), ALL, ["dana", "alex"]],
    ["one of somebody who left", noteOf("gone", "owner"), [], []],
  ])("%s", (_, note, see, write) => {
    expect(ALL.filter((who) => maySeeNote(viewer(who), note))).toEqual(see);
    expect(ALL.filter((who) => maySeeNote(viewer(who), note) && decideNote(viewer(who), note) === "allow")).toEqual(write);
    for (const who of ALL) {
      expect(maySeeNote(viewer(who, "off"), note)).toBe(false);
      for (const kind of ["agent", "familyAgent"] as const) {
        expect(maySeeNote(viewer(who, "act", kind), note)).toBe(false);
        expect(decideNote(viewer(who, "act", kind), note)).toBe("refuse");
      }
    }
  });

  it("follows the Access of a Child, and never asks a Parent about the Note of somebody else", () => {
    const [own, others] = [noteOf("theo", "everyone"), noteOf("dana", "everyone")];
    expect((["off", "see", "suggest", "act"] as const).map((level) => [decideNote(viewer("theo", level)), decideNote(viewer("theo", level), own), decideNote(viewer("theo", level), others)])).toEqual([
      ["refuse", "refuse", "refuse"],
      ["refuse", "refuse", "refuse"],
      ["propose", "propose", "refuse"],
      ["allow", "allow", "refuse"],
    ]);
  });
});

describe("to find a Note", () => {
  const notes = [
    { title: "Sizes", finds: noteFinds("Theo: shoes 5, wide") },
    { title: "For the sitter", finds: noteFinds("Juniper goes to bed at 8. Shoes stay at the door.") },
    { title: "Shoe shops", finds: "" },
    { title: "Café crème", finds: noteFinds("The one near the market") },
  ];
  it("takes the words of the title and of the text, those in the title first", () => {
    const found = (typed: string) => findNotes(notes, typed).map(({ note, inTitle }) => [note.title, inTitle]);
    expect(found("shoes")).toEqual([["Shoe shops", true], ["Sizes", false], ["For the sitter", false]]);
    expect(found("SITTER bed")).toEqual([["For the sitter", false]]);
    expect(found("cafe creme")).toEqual([["Café crème", true]]);
    expect(found("skates")).toEqual([]);
    expect(found(" ")).toHaveLength(4);
  });

  it("keeps no number beside the title, and no more words than there is room for", () => {
    expect(noteFinds("Door 4711, ring 2 times. 555-0100")).toBe("door ring times");
    const many = noteFinds(Array.from({ length: 900 }, (_, i) => `word${"abcdefghij"[i % 10]}${i}`).join(" "));
    expect(many.length).toBeLessThanOrEqual(MAX_NOTE_FINDS);
    expect(many.length).toBeGreaterThan(MAX_NOTE_FINDS - 12);
  });
});
