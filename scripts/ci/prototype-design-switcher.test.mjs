// @vitest-environment jsdom
// The design switcher (prototype/js/design-switcher.js) is the strip above
// every design's app that opens the same screen in another design. The site
// is served from a folder (/forte-family/ on GitHub Pages), so its links must
// start from the site's root wherever the page sits, and keep the route.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// A path, not a URL: under jsdom, URL is jsdom's, which node:fs does not take.
const prototypeDir = join(dirname(fileURLToPath(import.meta.url)), "../../prototype");
const SWITCHER = readFileSync(join(prototypeDir, "js/design-switcher.js"), "utf8");
const SITE = "https://hugoforte.github.io/forte-family/";

// Runs the switcher as a page in the given design would: the browser hands
// it its own address, already resolved from the page's ../../ path.
function open(design, hash) {
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  window.FF = { DESIGN: design };
  Object.defineProperty(document, "currentScript", { configurable: true, get: () => ({ src: SITE + "js/design-switcher.js" }) });
  try {
    new Function(SWITCHER)();
  } finally {
    delete document.currentScript;
  }
  return document.querySelector("nav.ffd-switch");
}
const links = (nav) => [...nav.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);

afterEach(() => {
  document.body.innerHTML = "";
  window.location.hash = "";
});

describe("the prototype's design switcher", () => {
  it("opens the same screen and its query in every design, from the site's root", () => {
    const nav = open("A", "#/chores/rewards?x=%22a%20b");
    expect(document.body.firstElementChild).toBe(nav);
    expect(links(nav)).toEqual([
      ["Designs", SITE + "index.html"],
      ["Current", SITE + "app.html#/chores/rewards?x=%22a%20b"],
      ["A", SITE + "designs/a/app.html#/chores/rewards?x=%22a%20b"],
      ["B", SITE + "designs/b/app.html#/chores/rewards?x=%22a%20b"],
      ["C", SITE + "designs/c/app.html#/chores/rewards?x=%22a%20b"],
      ["D", SITE + "designs/d/app.html#/chores/rewards?x=%22a%20b"],
    ]);
    expect([...nav.querySelectorAll('[aria-current="page"]')].map((a) => a.textContent)).toEqual(["A"]);
  });

  it("opens Home when the page has no route yet, and follows the route as it changes", () => {
    const nav = open("Current", "");
    expect(nav.querySelector('[aria-label="Design B, Rooms"]').getAttribute("href")).toBe(SITE + "designs/b/app.html#/");
    window.location.hash = "#/family";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(nav.querySelector('[aria-label="Design B, Rooms"]').getAttribute("href")).toBe(SITE + "designs/b/app.html#/family");
    expect(nav.querySelector('[aria-current="page"]').textContent).toBe("Current");
  });

  it("offers exactly the designs the site holds and the start page shows", () => {
    open("Current", "");
    const designs = window.FF.designSwitcher.DESIGNS;
    const folders = readdirSync(join(prototypeDir, "designs"), { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== "previews")
      .map((d) => d.name.toUpperCase());
    expect(designs.map((d) => d.id)).toEqual(["Current", ...folders.sort()]);
    const start = readFileSync(join(prototypeDir, "index.html"), "utf8");
    expect([...start.matchAll(/data-design="([^"]+)"/g)].map((m) => m[1])).toEqual(designs.map((d) => d.id));
    for (const d of designs) expect(existsSync(join(prototypeDir, d.path)), d.path).toBe(true);
  });
});
