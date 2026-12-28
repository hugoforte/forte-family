import { describe, expect, it } from "vitest";
import { GO_GAP_MS, GO_SHOWN_MS, lastGoes, LEAST_IN_A_GO, type OfAgent } from "./agentsGo";

const NOW = Date.UTC(2027, 0, 9, 15);
const theo = { _id: "theo", name: "Theo" };
const kim = { _id: "kim", name: "Kim" };
const some = (count: number, at: number, over: Partial<OfAgent> = {}): OfAgent[] => Array.from({ length: count }, (_, i) => ({ addedBy: theo, byAgent: true, listedAt: at + i / 100, mayChange: true, ...over }));
const goes = (...items: OfAgent[][]) => lastGoes(items.flat(), "kim", NOW).map(({ agent, items }) => [agent, items.length]);

describe("what an Agent put on the list in one go", () => {
  it("is all of it that came close together, of each Agent apart, the latest first", () => {
    expect(goes(some(40, NOW - 2 * GO_GAP_MS), some(40, NOW - GO_GAP_MS), some(12, NOW - 5, { addedBy: kim }), some(10, NOW - 9, { addedBy: undefined }))).toEqual([["Your Agent", 12], ["The Family Agent", 10], ["Theo's Agent", 80]]);
  });

  it("has a key of its own for each Agent, also of two with one name", () => {
    const found = lastGoes([...some(10, NOW), ...some(10, NOW, { addedBy: { _id: "theo-2", name: "Theo" } }), ...some(10, NOW, { addedBy: undefined })], "kim", NOW);
    expect(found.map(({ agent }) => agent)).toEqual(["Theo's Agent", "Theo's Agent", "The Family Agent"]);
    expect(new Set(found.map(({ key }) => key)).size).toBe(3);
  });

  it("is only the last one, and the one before it once that is off the list", () => {
    const before = some(30, NOW - 3 * GO_GAP_MS);
    expect(goes(before, some(20, NOW - GO_GAP_MS))).toEqual([["Theo's Agent", 20]]);
    expect(goes(before)).toEqual([["Theo's Agent", 30]]);
    // To the minute.
    expect(goes(some(9, NOW), some(1, NOW - GO_GAP_MS))).toEqual([["Theo's Agent", 10]]);
    expect(goes(some(9, NOW), some(1, NOW - GO_GAP_MS - 1))).toEqual([]);
  });

  it("is nothing for a few, for what a person added, for what the viewer may not take off, and after a day", () => {
    expect(goes(some(LEAST_IN_A_GO - 1, NOW))).toEqual([]);
    expect(goes(some(LEAST_IN_A_GO, NOW))).toHaveLength(1);
    for (const over of [{ byAgent: false }, { mayChange: false }]) expect(goes(some(40, NOW, over))).toEqual([]);
    expect(goes(some(40, 0, { listedAt: NOW - GO_SHOWN_MS }))).toEqual([]);
    expect(goes(some(40, 0, { listedAt: NOW - GO_SHOWN_MS + 1 }))).toHaveLength(1);
  });
});
