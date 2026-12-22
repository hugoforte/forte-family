// The prototype site holds several designs of the same app on one origin
// (prototype/ and prototype/designs/<x>/). They share the app's state, so
// they must read the same data; they share the feedback tool and the design
// switcher, so each must load those one copies and keep its own keys.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const prototypeDir = join(dirname(fileURLToPath(import.meta.url)), "../../prototype");
const read = (path) => readFileSync(join(prototypeDir, path), "utf8").replace(/\r\n/g, "\n");
const LETTERS = ["a", "b", "c", "d"];
const designs = [{ dir: "", name: "Current" }, ...LETTERS.map((l) => ({ dir: `designs/${l}/`, name: l.toUpperCase() }))];

function scripts(html) {
  return [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
}
function styles(html) {
  return [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
}

describe("the prototype's designs", () => {
  it("has exactly designs a to d, besides Current", () => {
    const dirs = readdirSync(join(prototypeDir, "designs"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(dirs.sort()).toEqual([...LETTERS, "previews"]);
  });

  it.each(designs)("$name reads the same made-up data and screen list as every other design", ({ dir }) => {
    expect(read(`${dir}js/data.js`)).toBe(read("js/data.js"));
    expect(read(`${dir}js/screens-index.js`)).toBe(read("js/screens-index.js"));
  });

  it.each(designs)("$name names itself and loads the one shared feedback tool and switcher", ({ dir, name }) => {
    expect(read(`${dir}js/design.js`)).toContain(`window.FF.DESIGN = "${name}";`);
    const up = dir ? "../../" : "";
    const html = read(`${dir}app.html`);
    const js = scripts(html);
    expect(js.slice(-3)).toEqual(["js/design.js", `${up}js/feedback.js`, `${up}js/design-switcher.js`]);
    expect(styles(html).slice(-2), "the tools' styles load after the design's").toEqual([`${up}css/feedback.css`, `${up}css/design-switcher.css`]);
    expect(existsSync(join(prototypeDir, `${dir}js/feedback.js`)), "no copy of its own").toBe(!dir);
    for (const page of ["app.html", "index.html"]) {
      expect(read(`${dir}${page}`)).toContain('<meta name="robots" content="noindex, nofollow" />');
    }
  });

  it("gives each design that has a light or dark choice its own key for it", () => {
    const keys = LETTERS.map((l) => read(`designs/${l}/js/theme.js`).match(/var KEY = "([^"]+)"/)[1]);
    expect(keys).toEqual(LETTERS.map((l) => `ff-design-${l}-theme`));
  });

  it("shows a phone screenshot of each design on the start page", () => {
    const start = read("index.html");
    for (const name of ["current", ...LETTERS]) {
      expect(start).toContain(`src="designs/previews/${name}.png"`);
      expect(existsSync(join(prototypeDir, `designs/previews/${name}.png`))).toBe(true);
    }
    expect(start).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(start).toContain("Prototype, made-up data");
  });
});
