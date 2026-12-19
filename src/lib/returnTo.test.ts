import { describe, expect, it } from "vitest";
import { safeReturnTo } from "./returnTo";

describe("safeReturnTo", () => {
  it("keeps a path on this site", () => {
    expect(safeReturnTo("/family")).toBe("/family");
  });

  it("sends anything else Home", () => {
    for (const value of [undefined, 42, "", "family", "https://evil.example", "//evil.example", "/\\evil.example", "/callback"]) {
      expect(safeReturnTo(value)).toBe("/");
    }
  });
});
