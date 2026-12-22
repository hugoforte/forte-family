// @vitest-environment jsdom
// The prototype's start page (prototype/index.html) holds a blind test: one
// fact about how each design was made stays hidden until Reveal is pressed.
// This test checks how Reveal and Hide behave, never which answer each design
// gets, so the answer stays only in the page's click handler.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";

// A path, not a URL: under jsdom, URL is jsdom's, which node:fs does not take.
const prototypeDir = join(dirname(fileURLToPath(import.meta.url)), "../../prototype");
const page = new DOMParser().parseFromString(readFileSync(join(prototypeDir, "index.html"), "utf8"), "text/html");
const inline = [...page.querySelectorAll("script:not([src])")].map((s) => s.textContent).join("\n");

const button = () => document.getElementById("reveal");
const note = () => document.getElementById("reveal-note").textContent;
const results = () => [...document.querySelectorAll(".reveal-result")];

beforeEach(() => {
  document.body.innerHTML = page.body.innerHTML; // scripts set this way do not run
  new Function(inline)();
});

describe("the start page's blind test", () => {
  it("shows nothing about how the designs were made before Reveal", () => {
    expect(results()).toEqual([]);
    expect(note()).toBe("");
    expect(button().getAttribute("aria-pressed")).toBe("false");
  });

  it("reveals one result on each of the five design cards, then hides them all", () => {
    const cards = [...document.querySelectorAll(".design")];
    expect(cards).toHaveLength(5);

    button().click();
    expect(button().getAttribute("aria-pressed")).toBe("true");
    expect(button().textContent).toBe("Hide");
    expect(note()).not.toBe("");
    for (const card of cards) {
      const found = card.querySelectorAll(".reveal-result");
      expect(found, card.getAttribute("data-design")).toHaveLength(1);
      expect(found[0].textContent.trim()).not.toBe("");
    }

    button().click();
    expect(results()).toEqual([]);
    expect(note()).toBe("");
    expect(button().getAttribute("aria-pressed")).toBe("false");
    expect(button().textContent).toBe("Reveal");
  });

  it("does not stack results when Reveal is pressed again", () => {
    button().click();
    const first = results().map((r) => r.textContent);
    button().click();
    button().click();
    expect(results()).toHaveLength(5);
    expect(results().map((r) => r.textContent)).toEqual(first);
  });
});
