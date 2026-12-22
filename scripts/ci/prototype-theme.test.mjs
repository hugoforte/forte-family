// @vitest-environment jsdom
// Each new design of the prototype (prototype/designs/<x>/js/theme.js) has a
// light or dark toggle that saves its choice under the design's own key. When
// the browser reads storage but refuses writes (a full or locked store), the
// toggle must still switch the page, both ways, for as long as it is open.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

// A path, not a URL: under jsdom, URL is jsdom's, which node:fs does not take.
const prototypeDir = join(dirname(fileURLToPath(import.meta.url)), "../../prototype");
const LETTERS = ["a", "b", "c", "d"];

// Listeners each load adds to document, removed after each test so one
// design's toggle does not answer another's clicks.
let added = [];

function load(letter) {
  document.head.innerHTML = '<meta name="theme-color" content="" />';
  document.body.innerHTML = '<button type="button" class="theme-toggle" data-theme-toggle></button>';
  document.documentElement.removeAttribute("data-theme");
  const add = document.addEventListener.bind(document);
  vi.spyOn(document, "addEventListener").mockImplementation((type, fn, opts) => {
    added.push([type, fn, opts]);
    add(type, fn, opts);
  });
  new Function(readFileSync(join(prototypeDir, `designs/${letter}/js/theme.js`), "utf8"))();
  return document.querySelector("button");
}

function shown() {
  return {
    theme: document.documentElement.getAttribute("data-theme"),
    pressed: document.querySelector("button").getAttribute("aria-pressed"),
    color: document.querySelector('meta[name="theme-color"]').getAttribute("content"),
  };
}

afterEach(() => {
  for (const [type, fn, opts] of added) document.removeEventListener(type, fn, opts);
  added = [];
  vi.restoreAllMocks();
  localStorage.clear();
});

describe.each(LETTERS)("design %s's light or dark toggle", (letter) => {
  const KEY = `ff-design-${letter}-theme`;

  it("switches both ways while storage can be read but refuses writes", () => {
    localStorage.setItem(KEY, "dark");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    const button = load(letter);
    const dark = shown();
    expect(dark).toMatchObject({ theme: "dark", pressed: "true" });

    button.click();
    const light = shown();
    expect(light).toMatchObject({ theme: "light", pressed: "false" });
    expect(light.color, "the browser bar follows").not.toBe(dark.color);

    button.click();
    expect(shown()).toEqual(dark);
    expect(localStorage.getItem(KEY), "the saved choice is untouched").toBe("dark");
  });

  it("saves the choice under the design's own key when storage works", () => {
    const button = load(letter);
    button.click();
    expect(shown()).toMatchObject({ theme: "dark", pressed: "true" });
    expect(localStorage.getItem(KEY)).toBe("dark");
    expect(Object.keys(localStorage)).toEqual([KEY]);
  });
});
