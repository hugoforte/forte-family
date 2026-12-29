import { describe, expect, it } from "vitest";
import { addedAtATick } from "./taskSeries";

type Timed = Parameters<typeof addedAtATick>[0][number];
const row = (id: string, added: number, doneAt?: number, title = "Walk the dog", dueDay: number | undefined = 1) => ({ _id: id, _creationTime: added, title, dueDay, doneAt }) as unknown as Timed;

describe("the Tasks that were added when the one before was ticked", () => {
  it("are one series, in whatever order they come, also where a second begins between the two", () => {
    expect(addedAtATick([row("c", 9_000.2, 12_345), row("a", 100, 4_999), row("d", 12_345), row("b", 5_000.3, 8_999.9)])).toEqual([["a", "b", "c", "d"]]);
    expect(addedAtATick([row("a", 100, 5_000), row("b", 4_999.8)])).toEqual([["a", "b"]]);
  });

  it("are not those with other words, or of more than a second later", () => {
    expect(addedAtATick([row("a", 100, 5_000), row("b", 5_000, undefined, "Walk the cat"), row("c", 6_900)])).toEqual([]);
  });

  it("are not one alone that was ticked at once", () => {
    expect(addedAtATick([row("a", 5_000, 5_100)])).toEqual([]);
  });
});
