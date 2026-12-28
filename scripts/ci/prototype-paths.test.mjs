import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROTOTYPE_PATHS, isPrototypeFile, onlyPrototype } from "./prototype-paths.mjs";

// Line endings are normalized: a Windows checkout may have CRLF.
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("onlyPrototype", () => {
  it("is true for changes inside prototype/ and to its Pages workflow", () => {
    expect(onlyPrototype(["prototype/index.html", "prototype/js/app.js", ".github/workflows/prototype-pages.yml"])).toBe(true);
  });

  it("is false once any app file changes", () => {
    expect(onlyPrototype(["prototype/index.html", "src/App.tsx"])).toBe(false);
    expect(onlyPrototype(["vercel.json"])).toBe(false);
    expect(onlyPrototype([".github/workflows/pr-checks.yml"])).toBe(false);
  });

  it("is false with no changes, so nothing is skipped by mistake", () => {
    expect(onlyPrototype([])).toBe(false);
  });

  it("does not take a look-alike path for the prototype's", () => {
    expect(isPrototypeFile("prototype-notes.md")).toBe(false);
    expect(isPrototypeFile("src/prototype/x.ts")).toBe(false);
  });
});

describe("the configuration that relies on it", () => {
  it("has Vercel ask vercel-ignore-build.mjs before each build", () => {
    expect(JSON.parse(read("vercel.json")).ignoreCommand).toBe("node scripts/ci/vercel-ignore-build.mjs");
  });

  it.each([
    ["preview-playwright.yml", 2],
    ["twin.yml", 1],
  ])("skips the end-to-end workflow %s for exactly the paths Vercel skips, at each of its %i events", (name, events) => {
    const workflow = read(`.github/workflows/${name}`);
    const blocks = [...workflow.matchAll(/paths-ignore:\n((?:\s+- .+\n)+)/g)].map((m) =>
      [...m[1].matchAll(/- "?([^"\n]+)"?/g)].map((x) => x[1]),
    );
    expect(blocks).toHaveLength(events);
    for (const paths of blocks) expect(paths).toEqual(PROTOTYPE_PATHS);
  });

  it("has every published page say it is a prototype with made-up data, in its HTML, and ask not to be indexed", () => {
    const pages = readdirSync(new URL("../../prototype/", import.meta.url)).filter((f) => f.endsWith(".html"));
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      const html = read(`prototype/${page}`);
      expect(html, page).toMatch(/<meta name="robots" content="noindex[^"]*"/);
      expect(html, page).toContain("Prototype, made-up data");
    }
  });

  it("publishes only the prototype folder to Pages", () => {
    const workflow = read(".github/workflows/prototype-pages.yml");
    expect(workflow).toMatch(/upload-pages-artifact@v\d+\n\s+with:\n\s+path: prototype\n/);
  });
});
