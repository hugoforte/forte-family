// What becomes of a pasted list before anything is sent (pastedLines.ts). All
// lines are made up.
import { describe, expect, it } from "vitest";
import { MAX_TASK_TITLE } from "../../convex/lib/taskRules";
import { choose, readLines } from "./pastedLines";

const titles = (text: string, keepMarks = false) => readLines(text, keepMarks).lines.map(({ title }) => title);
const one = (text: string) => {
  const [line] = readLines(text).lines;
  return line && [line.title, line.without];
};

describe("the lines of a pasted text", () => {
  it("are one Task each, whatever ends a line", () => {
    expect(titles("Milk\nBread\r\nEggs\rTape\u2028Glue\u2029Nails\vSoap\fRice\u0085Salt")).toEqual(["Milk", "Bread", "Eggs", "Tape", "Glue", "Nails", "Soap", "Rice", "Salt"]);
  });

  it("are nothing for no text", () => {
    expect(readLines("")).toEqual({ lines: [], empty: 0, done: [], tooLong: [], hasMarks: false });
    expect(readLines(" \n\n\t")).toEqual({ lines: [], empty: 3, done: [], tooLong: [], hasMarks: false });
  });

  it("know which line of the text they were, and count the empty ones, but not the end of the last one", () => {
    const read = readLines("\nMilk\n\n   \nBread\n");
    expect(read.lines).toEqual([{ number: 2, title: "Milk", without: "", hidden: 0 }, { number: 5, title: "Bread", without: "", hidden: 0 }]);
    expect(read.empty).toBe(3);
    // The two signs at the end of a line on Windows are one end.
    expect(readLines("Milk\r\nBread\r\n")).toMatchObject({ lines: [{ number: 1 }, { number: 2 }], empty: 0 });
  });

  it("lose the bullet, number and checkbox before them, and say which", () => {
    expect(one("- Milk")).toEqual(["Milk", "-"]);
    expect(one("  * Milk")).toEqual(["Milk", "*"]);
    expect(one("+ Milk")).toEqual(["Milk", "+"]);
    expect(one("– Milk")).toEqual(["Milk", "–"]);
    expect(one("•\tMilk")).toEqual(["Milk", "•"]);
    expect(one("•Milk")).toEqual(["Milk", "•"]);
    expect(one("\uF0B7 Milk")).toEqual(["Milk", "\uF0B7"]);
    expect(one("1. Milk\n2. Bread")).toEqual(["Milk", "1."]);
    expect(one("1) Milk\n2) Bread")).toEqual(["Milk", "1)"]);
    expect(one("[ ] Milk")).toEqual(["Milk", "[ ]"]);
    expect(one("[] Milk")).toEqual(["Milk", "[]"]);
    expect(one("☐ Milk")).toEqual(["Milk", "☐"]);
    expect(one("- [ ] Milk")).toEqual(["Milk", "- [ ]"]);
    expect(one("1. [ ] Milk\n2. [ ] Bread")).toEqual(["Milk", "1. [ ]"]);
    expect(one("- 1. Milk\n- 2. Bread")).toEqual(["Milk", "- 1."]);
  });

  it("keep what only looks like one", () => {
    for (const title of ["-5 degrees: cover the plants", "3.5 mm drill", "1.Milk", "*Milk*", "[Milk] for Theo", "[x](https://example.com)", "+1 for the picnic", "2 eggs", "C) the third key", "2027. The year"]) {
      expect(one(title)).toEqual([title, ""]);
    }
  });

  it("lose a number only where the lines count up", () => {
    expect(titles("1. Milk\n2. Bread\n\nand\n3. Eggs")).toEqual(["Milk", "Bread", "and", "Eggs"]);
    expect(titles("7. Milk\n8. Bread")).toEqual(["Milk", "Bread"]);
    for (const text of ["1. December: call Kim", "Milk\n1. December: call Kim\nBread", "1. Klasse: a cake\n1. December: call Kim", "2. Klasse: a cake\n1. December: call Kim", "1. December: call Kim\n3. Klasse: a cake"]) {
      expect(titles(text)).toEqual(text.split("\n"));
    }
    expect(one("- 1. December: call Kim")).toEqual(["1. December: call Kim", "-"]);
    expect(titles("24. December: call Kim\nMilk\n10. Klasse: evening for parents")).toEqual(["24. December: call Kim", "Milk", "10. Klasse: evening for parents"]);
  });

  it("lose a number before a checkbox too, whatever the other lines are", () => {
    for (const text of ["1. [ ] Milk", "1. ☐ Milk", "1. [ ] Milk\n1. [ ] Bread", "- 7) [ ] Milk"]) expect(one(text)![0]).toBe("Milk");
    for (const text of ["1. [x] Milk", "3) ☑Milk", "- 1. [X] Milk", "Bread\n1. ✓ Milk\n1. Klasse: a cake"]) {
      const read = readLines(text);
      expect(read.done.map(({ title }) => title)).toEqual(["Milk"]);
      expect(read.hasMarks).toBe(true);
    }
    const repeated = readLines("1. [x] Milk\n1. [ ] Bread\n1. [x] Eggs");
    expect(repeated.done.map(({ title, without }) => [title, without])).toEqual([["Milk", "1. [x]"], ["Eggs", "1. [x]"]]);
    expect(repeated.lines.map(({ title, without }) => [title, without])).toEqual([["Bread", "1. [ ]"]]);
    expect(titles("1. [x](https://example.com)")).toEqual(["1. [x](https://example.com)"]);
  });

  it("are left out when they are ticked already", () => {
    const read = readLines("[x] Milk\n- [X] Bread\n☑ Eggs\n☑\uFE0F Tape\n✓ Glue\n✔ Rice\n☒ Salt\n[ ] Soap");
    expect(read.lines.map(({ title }) => title)).toEqual(["Soap"]);
    expect(read.done.map(({ title }) => title)).toEqual(["Milk", "Bread", "Eggs", "Tape", "Glue", "Rice", "Salt"]);
    expect(read.done[1]).toEqual({ number: 2, title: "Bread", without: "- [X]", hidden: 0 });
  });

  it("need no space after a box or a tick that is one sign", () => {
    const read = readLines("☑Milk\n- ☑\uFE0FBread\n✓Eggs\n☐Soap\n• ☐Tape");
    expect(read.done.map(({ title, without }) => [title, without])).toEqual([["Milk", "☑"], ["Bread", "- ☑\uFE0F"], ["Eggs", "✓"]]);
    expect(read.lines.map(({ title, without }) => [title, without])).toEqual([["Soap", "☐"], ["Tape", "• ☐"]]);
  });

  it("stay as they are when asked to, the ticked ones too", () => {
    const text = "- [x] Milk\n1. Bread\n[ ]  Eggs";
    expect(titles(text, true)).toEqual(["- [x] Milk", "1. Bread", "[ ] Eggs"]);
    expect(readLines(text, true)).toMatchObject({ done: [], hasMarks: true });
    expect(readLines(text)).toMatchObject({ hasMarks: true });
    expect(readLines("Milk")).toMatchObject({ hasMarks: false });
    // Also when each line that has one is left out.
    expect(readLines("Milk\n[x] Bread")).toMatchObject({ hasMarks: true });
  });

  it("are empty when only signs are in them", () => {
    for (const text of ["-", "- ", "[ ]", "[x]", "3.", "---", "***", "•", "…", "- [ ]", "\u200B", "\u0007"]) expect([text, readLines(text)]).toEqual([text, expect.objectContaining({ lines: [], done: [], empty: 1 })]);
  });

  it("get one space for tabs, and for several", () => {
    expect(titles("Milk\t2\tKim\n\tBread   and\u00A0 butter  ")).toEqual(["Milk 2 Kim", "Bread and butter"]);
  });

  it("keep an emoji whole, and one alone is a Task", () => {
    expect(titles("🥛\n👩‍👩‍👧‍👦 photo\n- ✅ Milk\n🇸🇪\n❤️ Kim")).toEqual(["🥛", "👩‍👩‍👧‍👦 photo", "✅ Milk", "🇸🇪", "❤️ Kim"]);
  });

  it("keep writing from right to left, and what joins or parts its letters", () => {
    expect(titles("• לקנות חלב\n1) شراء الحليب\n2. می‌خواهم")).toEqual(["לקנות חלב", "شراء الحليب", "می‌خواهم"]);
  });

  it("lose signs that cannot be seen, and say how many", () => {
    // Among them those that would turn the rest of a page around.
    const [line] = readLines("\uFEFFMi\u0000lk\u200B \u202Ekim\u202C \u2067a\u2069 so\u00ADap\u007F \uD83D").lines;
    expect(line).toEqual({ number: 1, title: "Milk kim a soap", without: "", hidden: 10 });
  });

  it("are left out when they are too long, with how long they are", () => {
    const most = "a".repeat(MAX_TASK_TITLE);
    const read = readLines(`- ${most}\n${most}b\n${"c ".repeat(5000)}`);
    expect(read.lines.map(({ title }) => title)).toEqual([most]);
    expect(read.tooLong.map(({ number, title }) => [number, title.length])).toEqual([[2, MAX_TASK_TITLE + 1], [3, 9999]]);
  });

  it("are read in no time when they are thousands", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `${i + 1}. [ ] Line ${i} ${"x".repeat(200)}`).join("\r\n");
    const start = performance.now();
    expect(readLines(text).lines).toHaveLength(5000);
    readLines(" ".repeat(200_000) + "[".repeat(200_000));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("which of them come in", () => {
  const choice = (text: string, there: { titles?: string[]; room?: number } = {}, again = false) => {
    const { comes, same, over } = choose(readLines(text).lines, { titles: [], room: 500, ...there }, again);
    return [comes, same, over].map((lines) => lines.map(({ title }) => title));
  };

  it("is each that is not there yet, in the order of the list", () => {
    expect(choice("Milk\nBread\nEggs", { titles: ["Bread", "Tape"] })).toEqual([["Milk", "Eggs"], ["Bread"], []]);
  });

  it("is one of those that are the same in the list, whatever their capitals and however their accents are written", () => {
    expect(choice("Milk\nmilk\nCafe\u0301\ncaf\u00E9\nMilk ")).toEqual([["Milk", "Cafe\u0301"], ["milk", "caf\u00E9", "Milk"], []]);
  });

  it("looks at no more than one space, also in a Task that somebody typed with two", () => {
    expect(choice("Call  Kim\nCall Theo", { titles: ["Call  Kim", "Call\u00A0Theo"] })).toEqual([[], ["Call Kim", "Call Theo"], []]);
  });

  it("is every one of them when somebody wants them twice", () => {
    expect(choice("Milk\nMilk\nBread", { titles: ["Milk"] }, true)).toEqual([["Milk", "Milk", "Bread"], ["Milk", "Milk"], []]);
  });

  it("is no more than there is room for, and the first ones", () => {
    expect(choice("Milk\nBread\nMilk\nEggs\nTape", { room: 2 })).toEqual([["Milk", "Bread"], ["Milk"], ["Eggs", "Tape"]]);
    expect(choice("Milk", { room: 0 })).toEqual([[], [], ["Milk"]]);
    expect(choice("Milk", { room: -3 })).toEqual([[], [], ["Milk"]]);
  });
});
