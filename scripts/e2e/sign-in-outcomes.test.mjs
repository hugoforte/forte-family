import { describe, expect, it } from "vitest";
import { NOT_JUDGED, REACHED, verdictOn } from "./sign-in-outcomes.mjs";

const passed = { status: "passed", annotations: [{ type: "reached", description: "back" }] };
const failed = { status: "failed", annotations: [{ type: "reached", description: "app" }, { type: "reached", description: "back" }] };
/** @param {string} [why] */
const skipped = (why) => ({ status: "skipped", annotations: [{ type: "skip", description: "a secret" }, ...(why ? [{ type: "notJudged", description: why }] : [])] });

describe("verdictOn", () => {
  it("takes a run that passed, also at the second try", () => {
    expect(verdictOn(0, [passed])).toEqual({ kind: "in", text: "signed in" });
    expect(verdictOn(0, [failed, passed])).toEqual({ kind: "in", text: "signed in, at the second try" });
  });

  it.each(Object.entries(NOT_JUDGED))("only warns where the test noted %s", (why, text) => {
    expect(verdictOn(0, [skipped(why)])).toEqual({ kind: "notJudged", text });
  });

  it.each([
    ["the app failed", 1, [failed]],
    ["the app failed, and AuthKit at the second try", 1, [failed, skipped("notOpen")]],
    ["the time was up", 1, [{ ...failed, status: "timedOut" }]],
  ])("is a failure of the app where %s", (_, code, results) => {
    expect(verdictOn(code, results)).toEqual({ kind: "failed", text: `the app did not take the Parent in. It came as far as: ${REACHED.back}` });
  });

  it.each([
    ["there is no result", 0, []],
    ["Playwright was killed", null, []],
    ["the test was skipped for no reason that it may have", 0, [skipped()]],
    ["the test was skipped for a reason that nobody knows", 0, [skipped("a secret")]],
    ["the test passed and Playwright ended with an error", 1, [passed]],
    ["AuthKit was at fault and Playwright ended with an error", 1, [skipped("notOpen")]],
  ])("is a failure where %s, and shows nothing of it", (_, code, results) => {
    expect(verdictOn(code, results)).toEqual({ kind: "failed", text: "Playwright ended without a result that counts" });
  });
});
