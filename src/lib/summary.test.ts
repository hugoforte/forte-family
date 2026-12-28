import { describe, expect, it } from "vitest";
import { dosesText, earlierOf, mayBeLong, measuredFrom, pagesOf, paperOf, partsOf, type About, type Facts, type Section } from "./summary";

const day = (month: number, date: number, hour = 12, minute = 0, year = 2026) => new Date(year, month - 1, date, hour, minute).getTime();
const NOW = day(12, 26, 10);
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const DAILY = { times: [480], days: [0, 1, 2, 3, 4, 5, 6], timeZone };
const about: About = { now: NOW, unit: "lb", viewerName: "Dana Marlowe", isChild: false };
const ofAChild: About = { ...about, isChild: true };

const word = (status: string, at: number, name?: string) => ({ _id: `${status}${at}`, status, at, by: { name: name ?? "Dana Marlowe", isMe: name === undefined } });
const mark = (status: string, at: number, corrections: unknown[] = []) => ({ ...word(status, at), corrections, asked: undefined });
const due = (medicationId: string, dueAt: number, dose?: unknown) => ({ medicationId, name: "White tablet", amount: "10 mg", dueAt, timeZone, dose });
const needed = (medicationId: string, at: number, dose = mark("taken", at)) => ({ medicationId, name: "Blue drops", amount: "2 drops", dose });
const pastOf = (scheduled: unknown[], asNeeded: unknown[] = []) => ({ scheduled, asNeeded, mayMark: true, mayCorrect: true }) as unknown as Facts["past"];
const medicine = (_id: string, name: string, over: object = {}) => ({ _id, name, version: 1, schedules: [{ ...DAILY, amount: "10 mg", from: day(1, 1) }], ...over });
const visit = (_id: string, at: number, note?: string) => ({ _id, kind: "doctor", with: `Dr. ${_id}`, at, note, version: 1 });
const value = (id: string, documentId: string, name: string, result: string, range?: string) => ({ id, documentId, name, result, unit: "mg/dL", range, version: 1, at: day(11, 1) });
const report = (_id: string, title: string, at: number, isWaiting = false) => ({ _id, title, kind: "labReport", at, isWaiting, version: 1 });

const facts = (over: Record<string, unknown> = {}): Facts =>
  ({
    members: [],
    medications: { taken: [medicine("white", "White tablet")], stopped: [], moreStopped: false },
    past: pastOf([]),
    reports: { documents: [] },
    values: { values: [], more: false },
    latest: [],
    before: [],
    visits: { page: [], isDone: true, continueCursor: "" },
    ...over,
  }) as unknown as Facts;
const paper = (given: Facts, picked: [string, boolean][] = [], questions = "", as = about) => paperOf(given, as, partsOf(given, as, new Map(picked)), questions);
const section = (sections: Section[], key: string) => sections.find((s) => s.key === key);
const wordsOf = (s: Section | undefined) => s?.rows.map((row) => row.map(({ strong = "", text }) => strong + text).join(" | ").replace(/\u00a0/g, " "));
// A cell can have lines of its own.
const onOneLine = (row: string) => row.replace(/\n/g, " / ").replace(/\s/g, " ");
const leftOut = (...args: Parameters<typeof paper>) => wordsOf(section(paper(...args), "leftOut"))!;

describe("how the Doses were marked", () => {
  it("says what was marked and what was not, and calls nothing missed that nobody marked so", () => {
    const past = pastOf([
      due("white", day(12, 20, 8), mark("taken", day(12, 20, 8, 5))),
      due("white", day(12, 21, 8), mark("missed", day(12, 21, 9))),
      due("white", day(12, 22, 8)),
      due("white", day(12, 23, 8), mark("takenBack", day(12, 23, 9))),
      due("other", day(12, 23, 8), mark("taken", day(12, 23, 9))),
    ]);
    expect(dosesText(past, "white", NOW)).toBe("4 due: 1 marked as taken, 1 marked as missed, 2 not marked");
    expect(dosesText(pastOf([due("white", day(12, 22, 8))]), "white", NOW)).toBe("1 due: 1 not marked");
    expect(dosesText(pastOf([]), "white", NOW)).toBe("None marked, and none due");
  });

  it("counts one that was corrected as it was corrected", () => {
    const corrected = mark("taken", day(12, 20, 8, 5), [word("missed", day(12, 25, 9), "Avery Marlowe")]);
    expect(dosesText(pastOf([due("white", day(12, 20, 8), corrected)]), "white", NOW)).toBe("1 due: 1 marked as missed");
    const notTaken = mark("taken", day(12, 19, 13), [word("notTaken", day(12, 25, 9))]);
    expect(dosesText(pastOf([], [needed("blue", day(12, 19, 13), notTaken as never), needed("blue", day(12, 20, 13, 20)), needed("blue", day(12, 18, 13))]), "blue", NOW)).toMatch(/^Marked as taken 2 times, last on Sun, Dec 20, 1:20\sPM$/);
    // It was taken by a Schedule and is taken as needed by now.
    expect(dosesText(pastOf([due("blue", day(12, 13, 8))], [needed("blue", day(12, 20, 13, 20))]), "blue", NOW)).toMatch(/^1 due: 1 not marked\. As needed: marked as taken once, last on /);
  });

  it("shows the first mark beside the correction, with who and when", () => {
    const corrected = mark("taken", day(12, 20, 8, 5), [word("missed", day(12, 25, 9), "Avery Marlowe")]);
    const given = facts({ past: pastOf([due("white", day(12, 20, 8), corrected), due("gone", day(12, 20, 8), corrected)]) });
    // A Child's: the other Parent corrects no Parent's Dose.
    const lines = wordsOf(section(paper(given, [], "", ofAChild), "corrected"))!.map((l) => l.replace(/\s/g, " "));
    expect(lines).toEqual(["White tablet, Sun, Dec 20, 8:00 AM: first marked as taken on Sun, Dec 20, 8:05 AM by Dana Marlowe. Corrected to missed on Fri, Dec 25, 9:00 AM by Avery Marlowe."]);
    expect(section(paper(given, [["doses", false]], "", ofAChild), "corrected")).toBeUndefined();
  });
});

describe("the measurements of before", () => {
  const point = (_id: string, at: number) => ({ _id, at, value: 70 });
  it("are chosen by their dates alone, each once", () => {
    const latest = point("now", day(12, 20));
    const points = [point("year", day(12, 1, 12, 0, 2025)), point("may", day(5, 1)), point("nov1", day(11, 1)), point("nov19", day(11, 19)), point("nov25", day(11, 25)), latest];
    // Nothing between a month and three months before: May stands for both.
    expect(earlierOf(latest, points).map(({ _id }) => _id)).toEqual(["nov19", "may", "year"]);
    expect(earlierOf(latest, [latest])).toEqual([]);
  });

  it("are read from well over a year before the latest, and the same all month", () => {
    expect(measuredFrom(day(3, 1, 0, 0, 2024))).toBe(day(12, 1, 0, 0, 2022));
    expect(measuredFrom(day(3, 31, 23, 0, 2024))).toBe(day(12, 1, 0, 0, 2022));
  });

  it("are given in the Member's own unit, with their dates", () => {
    const o = { _id: "a", kind: "weight", at: day(12, 20), value: 70, version: 1 };
    const given = facts({ latest: [o], before: [{ kind: "weight", points: [{ _id: "b", at: day(11, 1), value: 72 }, o] }] });
    expect(wordsOf(section(paper(given), "measurements"))).toEqual(["Weight | 154.32 lb on Dec 20 | 158.73 lb on Nov 1"]);
    expect(wordsOf(section(paper(facts({ latest: [o] })), "measurements"))).toEqual(["Weight | 154.32 lb on Dec 20 | none from then"]);
  });
});

describe("what goes in", () => {
  const visits = { page: [visit("Next", NOW + 3_600_000), visit("A", day(12, 1), "Private words"), visit("B", day(11, 1)), visit("C", day(10, 1)), visit("D", day(9, 1))], isDone: true };
  const reports = { documents: [report("r3", "Third", day(12, 2)), report("r2", "Second", day(11, 2)), report("r1", "First", day(10, 2)), report("bare", "Bare", day(9, 2)), report("waits", "Waits", day(12, 3), true)] };
  const values = { values: [value("1", "r3", "LDL cholesterol", "98", "under 130"), value("2", "r2", "CRP", "<5"), value("3", "r1", "CRP", "7"), value("4", "waits", "CRP", "8")], more: false };

  it("is the newest reports and Visits, and no note of a Visit", () => {
    const given = facts({ visits, reports, values });
    const sections = paper(given);
    expect(sections.map(({ title }) => title)).toEqual(["Medications taken now", "Third, Dec 2", "Second, Nov 2", "Measurements", "Last Visits", "Not in this summary"]);
    expect(wordsOf(section(sections, "report:r3"))).toEqual(["LDL cholesterol | 98 mg/dL | under 130"]);
    expect(wordsOf(section(sections, "report:r2"))).toEqual(["CRP | <5 mg/dL | none typed in"]);
    expect(wordsOf(section(sections, "visits"))).toEqual(["Doctor, Dr. A, Dec 1", "Doctor, Dr. B, Nov 1", "Doctor, Dr. C, Oct 1"]);
    expect(JSON.stringify(sections)).not.toContain("Private words");
    expect(wordsOf(section(paper(given, [["notes", true]]), "visits"))).toEqual(["Doctor, Dr. A, Dec 1", "Private words", "Doctor, Dr. B, Nov 1", "No note.", "Doctor, Dr. C, Oct 1", "No note."]);
  });

  it("has an old report only when it is the newest", () => {
    const [newest, older] = [report("r2", "Second", day(11, 2, 12, 0, 2025)), report("r1", "First", day(10, 2, 12, 0, 2025))];
    const both = values.values.filter(({ documentId }) => documentId !== "r3");
    expect(partsOf(facts({ reports: { documents: [newest, older] }, values: { values: both, more: false } }), about, new Map()).find(({ key }) => key === "reports")!.items).toEqual([
      { key: "report:r2", name: "Second, Nov 2, 2025", isIn: true },
      { key: "report:r1", name: "First, Oct 2, 2025", isIn: false },
    ]);
  });

  it("says what is left out", () => {
    const stopped = [medicine("pink", "Pink syrup", { stoppedAt: day(12, 1) }), medicine("old", "Old one", { stoppedAt: day(2, 1) })];
    const given = facts({ visits, reports, values, medications: { taken: [medicine("white", "White tablet"), medicine("knee", "Knee gel")], stopped, moreStopped: false } });
    expect(leftOut(given)).toEqual([
      "Allergies, illnesses and vaccinations: the app does not keep them.",
      "1 Medication stopped before that.",
      "The values of 1 other report.",
      "1 report kept as a file only. Ask the family to show it.",
      "Other Visits to doctors and dentists.",
      "What came of the Visits: there are notes.",
    ]);
    const less = leftOut(given, [["medication:knee", false], ["doses", false], ["stopped", false], ["report:r2", false], ["visits", false]], "", ofAChild);
    expect(less).toEqual([
      "Allergies, illnesses and vaccinations: the app does not keep them.",
      "1 Medication that is taken now.",
      "1 Medication stopped in the last 3 months.",
      "1 Medication stopped before that.",
      "How the Doses were marked.",
      "The values of 2 other reports.",
      "1 report kept as a file only. Ask the family to show it.",
      "The Visits to doctors and dentists.",
      "Changes that wait for a Parent's answer, if there are any.",
    ]);
    expect(leftOut(facts({ reports, values: { ...values, more: true } }))).toContain("2 other reports, with values or kept as files only.");
    // Which one is left out stays with the Member.
    expect(JSON.stringify(paper(given, [["medication:knee", false], ["stopped", false]]))).not.toMatch(/Knee|Pink|Old one/);
  });

  it("says beside the Medications that the list is not whole, however much of it is left out", () => {
    const given = facts({ medications: { taken: [medicine("white", "White tablet"), medicine("knee", "Knee gel")], stopped: [], moreStopped: false } });
    const now = (...picked: [string, boolean][]) => section(paper(given, picked), "now")!;
    expect(now().loud).toBeUndefined();
    expect(now(["medication:knee", false]).loud).toBe("Not the whole list: the family left out 1 more Medication. Ask which.");
    for (const picked of [[["now", false]], [["medication:knee", false], ["medication:white", false]]] as [string, boolean][][]) {
      expect(now(...picked)).toMatchObject({ title: "Medications taken now", rows: [] , loud: "The family left out all 2 Medications. Ask which." });
      expect(now(...picked).columns).toBeUndefined();
    }
    // With nothing to leave out there is nothing to ask about it.
    const none = paper(facts({ medications: { taken: [], stopped: [], moreStopped: false } }), [["now", false]]);
    expect(wordsOf(section(none, "now"))).toEqual(["The family typed in none. Ask whether any is taken."]);
  });

  it("says that the marks are left out wherever a Medication is on the paper", () => {
    const stopped = [medicine("pink", "Pink syrup", { stoppedAt: day(12, 20) })];
    const line = "How the Doses were marked.";
    expect(leftOut(facts({ medications: { taken: [], stopped, moreStopped: false } }), [["doses", false]])).toContain(line);
    expect(leftOut(facts({ medications: { taken: [medicine("white", "White tablet")], stopped, moreStopped: false } }), [["doses", false], ["now", false], ["stopped", false]])).not.toContain(line);
  });

  it("leaves out the Doses of a Medication that is left out", () => {
    const given = facts({
      medications: { taken: [], stopped: [medicine("white", "White tablet", { stoppedAt: day(12, 22) })], moreStopped: false },
      past: pastOf([due("white", day(12, 20, 8), mark("taken", day(12, 20, 8, 5), [word("missed", day(12, 25, 9))]))]),
    });
    expect(wordsOf(section(paper(given), "stopped"))).toEqual(["White tablet 10 mg | Dec 22 | 1 due: 1 marked as missed"]);
    expect(JSON.stringify(paper(given, [["medication:white", false]]))).not.toContain("White tablet");
  });

  it("never lets a gap read as none", () => {
    const sections = paper(facts({ medications: { taken: [], stopped: [], moreStopped: false } }));
    expect(["now", "reports", "measurements", "visits"].map((key) => wordsOf(section(sections, key)))).toEqual([
      ["The family typed in none. Ask whether any is taken."],
      ["The family typed in none."],
      ["The family typed in none."],
      ["The family typed in none."],
    ]);
  });

  it("says when a Medication is taken, and what comes next", () => {
    const { from: _, ...schedule } = medicine("white", "White tablet").schedules[0];
    const changes = medicine("white", "White tablet", { schedules: [{ ...schedule, from: day(1, 1), until: day(12, 27, 0) }, { ...schedule, amount: "20 mg", times: [540], from: day(12, 27, 0) }] });
    const [row] = wordsOf(section(paper(facts({ medications: { taken: [changes], stopped: [], moreStopped: false } })), "now"))!;
    expect(onOneLine(row)).toBe("White tablet 10 mg | Every day at 8:00 AM / In the app like this since Jan 1 / From Dec 27: 20 mg, every day at 9:00 AM | None marked, and none due");
  });

  it("says what it was before, where some of the counted Doses were that", () => {
    const { from: _, ...schedule } = medicine("white", "White tablet").schedules[0];
    const changed = (at: number, from = day(1, 1, 12, 0, 2025), over: object = {}) => medicine("white", "White tablet", { schedules: [{ ...schedule, from, until: at }, { ...schedule, amount: "20 mg", times: [540], from: at }], ...over });
    const when = (medications: object) => wordsOf(section(paper(facts({ medications: { taken: [], stopped: [], moreStopped: false, ...medications } })), "taken" in medications ? "now" : "stopped"))!.map(onOneLine)[0].split(" | ").slice(0, 2).join(" | ");
    // On another day's midnight the day before is the last one of it.
    expect(when({ taken: [changed(day(12, 21, 0))] })).toBe("White tablet 20 mg | Every day at 9:00 AM / In the app like this since Dec 21 / Until Dec 20: 10 mg, every day at 8:00 AM");
    expect(when({ taken: [changed(day(12, 21), day(12, 15))] })).toBe("White tablet 20 mg | Every day at 9:00 AM / In the app like this since Dec 21 / From Dec 15 until Dec 21: 10 mg, every day at 8:00 AM");
    expect(when({ taken: [changed(day(12, 12, 0))] })).toBe("White tablet 20 mg | Every day at 9:00 AM / In the app like this since Dec 12");
    expect(when({ stopped: [changed(day(12, 21), undefined, { stoppedAt: day(12, 23) })] })).toBe("White tablet 20 mg | Dec 23 / Until Dec 21: 10 mg, every day at 8:00 AM");
  });

  it("lists every change within the counted days, the latest first, also when another one is still to come", () => {
    const { from: _, ...schedule } = medicine("white", "White tablet").schedules[0];
    const amounts = (...changes: [amount: string, from: number][]) => changes.map(([amount, from], i) => ({ ...schedule, amount, from, until: changes[i + 1]?.[1] }));
    const whenOf = (schedules: object[], over?: object) => {
      const medication = medicine("white", "White tablet", { schedules, ...over });
      const medications = { taken: over ? [] : [medication], stopped: over ? [medication] : [], moreStopped: false };
      return onOneLine(wordsOf(section(paper(facts({ medications })), over ? "stopped" : "now"))![0]).split(" | ")[1];
    };
    const often = "every day at 8:00 AM";
    // The first of them ended before the counted days.
    const four = amounts(["5 mg", day(1, 1)], ["10 mg", day(12, 2, 0)], ["15 mg", day(12, 16, 0)], ["20 mg", day(12, 19, 0)], ["25 mg", day(12, 22, 0)]);
    const before = `From Dec 19 until Dec 21: 20 mg, ${often} / From Dec 16 until Dec 18: 15 mg, ${often} / Until Dec 15: 10 mg, ${often}`;
    expect(whenOf(four)).toBe(`Every day at 8:00 AM / In the app like this since Dec 22 / ${before}`);
    expect(whenOf(four, { stoppedAt: day(12, 23) })).toBe(`Dec 23 / ${before}`);
    expect(whenOf(amounts(["10 mg", day(1, 1)], ["15 mg", day(12, 20, 0)], ["20 mg", day(12, 27, 0)]))).toBe(
      `Every day at 8:00 AM / In the app like this since Dec 20 / Until Dec 19: 10 mg, ${often} / From Dec 27: 20 mg, ${often}`,
    );
  });

  it("breaks no line between a number and its unit, and does in an amount of many words", () => {
    const amounts = (amount: string) => section(paper(facts({ medications: { taken: [medicine("white", "White tablet", { schedules: [{ ...DAILY, amount: "5 mg", from: day(1, 1), until: day(12, 21) }, { ...DAILY, amount, from: day(12, 21) }] })], stopped: [], moreStopped: false } })), "now")!.rows[0].map(({ text }) => text);
    expect(amounts("10 mg")[0]).toBe(" 10\u00a0mg");
    expect(amounts("10 mg")[1]).toContain(": 5\u00a0mg, every");
    expect(amounts("ten drops in a glass of water")[0]).toBe(" ten drops in a glass of water");
  });

  it("says since when the app has it like that, with the year of an old one", () => {
    const old = medicine("white", "White tablet", { schedules: [{ ...DAILY, amount: "10 mg", from: day(3, 1, 12, 0, 2025) }] });
    expect(wordsOf(section(paper(facts({ medications: { taken: [old], stopped: [], moreStopped: false } })), "now"))![0]).toContain("In the app like this since Mar 1, 2025");
  });

  it("has the questions in their own lines, and no heading without any", () => {
    expect(wordsOf(section(paper(facts(), [], " Is it the tablet?\n\n  Sleep? \n"), "questions"))).toEqual(["Is it the tablet?", "Sleep?"]);
    expect(section(paper(facts(), [], " \n"), "questions")).toBeUndefined();
  });

  it("judges nothing", () => {
    const words = JSON.stringify(paper(facts({ visits, reports, values, past: pastOf([due("white", day(12, 22, 8))]) }))).toLowerCase();
    expect(words).not.toMatch(/normal|high|low\b|alert|should|good|bad|%|score|usual/);
  });
});

describe("a list of Medications that is long", () => {
  it("may take as many pages as it needs when nothing else is on the paper", () => {
    const others: [string, boolean][] = ["stopped", "reports", "measurements", "visits"].map((key) => [key, false]);
    const isLong = (picked: [string, boolean][], questions = "") => mayBeLong(partsOf(facts(), about, new Map(picked)), questions);
    expect(isLong(others)).toBe(true);
    expect(isLong([...others, ["doses", false]])).toBe(true);
    // A note is on the paper only with its Visit.
    expect(isLong([...others, ["notes", true]])).toBe(true);
    expect(isLong([])).toBe(false);
    expect(isLong(others.slice(1))).toBe(false);
    expect(isLong(others, "Is it the tablet?")).toBe(false);
    expect(isLong([...others, ["now", false]])).toBe(false);
  });
});

describe("the pages", () => {
  const rows = (n: number, high = 10) => Array.from({ length: n }, () => high);
  it("hold as much as fits, and never a cut row", () => {
    expect(pagesOf([{ head: 20, rows: rows(3) }], 100)).toEqual([[{ section: 0, from: 0, until: 3 }]]);
    expect(pagesOf([{ head: 20, rows: rows(10) }], 100)).toEqual([[{ section: 0, from: 0, until: 8 }], [{ section: 0, from: 8, until: 10 }]]);
  });

  it("start with a title only where a row goes with it", () => {
    expect(pagesOf([{ head: 20, rows: rows(6) }, { head: 20, rows: rows(1) }], 100)).toEqual([[{ section: 0, from: 0, until: 6 }], [{ section: 1, from: 0, until: 1 }]]);
    expect(pagesOf([{ head: 20, rows: rows(5) }, { head: 20, rows: rows(2) }], 100)).toEqual([[{ section: 0, from: 0, until: 5 }, { section: 1, from: 0, until: 1 }], [{ section: 1, from: 1, until: 2 }]]);
  });

  it("go on after a row that is higher than one of them", () => {
    expect(pagesOf([{ head: 20, rows: [10, 200, 10] }], 100)).toEqual([[{ section: 0, from: 0, until: 1 }], [{ section: 0, from: 1, until: 2 }], [{ section: 0, from: 2, until: 3 }]]);
    expect(pagesOf([{ head: 20, rows: [] }], 100)).toEqual([[{ section: 0, from: 0, until: 0 }]]);
  });
});
