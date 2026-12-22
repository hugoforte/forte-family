// The prototype site holds several designs of the same app on one origin
// (prototype/ and prototype/designs/<x>/). They share the app's state, so
// they must read the same data; they share the feedback tool and the design
// switcher, so each must load those one copies and keep its own keys.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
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
// Every file under prototype/, as a path relative to it with "/" separators.
function files(dir = prototypeDir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [relative(prototypeDir, join(dir, e.name)).split(sep).join("/")],
  );
}
// The relative paths a page, stylesheet or manifest points at: href, src,
// url() and the manifest's paths. Links to other sites and in-page hashes
// are not files.
function references(path) {
  const text = read(path);
  const found = path.endsWith(".webmanifest")
    ? (() => {
        const m = JSON.parse(text);
        return [m.start_url, m.scope, ...m.icons.map((i) => i.src)];
      })()
    : [
        ...[...text.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((m) => m[1]),
        ...[...text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]),
      ];
  return found.filter((ref) => !/^(?:[a-z]+:|#)/i.test(ref));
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

  it("points only at files that exist, by paths that work under the Pages site's /forte-family/", () => {
    const pages = files().filter((f) => /\.(?:html|css|webmanifest)$/.test(f));
    const broken = [];
    for (const page of pages) {
      for (const ref of references(page)) {
        const target = resolve(prototypeDir, dirname(page), ref.replace(/[?#].*$/, "") || ".");
        if (ref.startsWith("/")) broken.push(`${page}: ${ref} starts at the domain, not the site`);
        else if (!target.startsWith(prototypeDir)) broken.push(`${page}: ${ref} leaves the site`);
        else if (!existsSync(target)) broken.push(`${page}: ${ref} does not exist`);
      }
    }
    expect(pages.length).toBeGreaterThan(10);
    expect(broken).toEqual([]);
  });

  it.each(LETTERS)("installs design %s over the whole site, so the switcher stays in the installed app, under its own name", (l) => {
    const manifest = JSON.parse(read(`designs/${l}/manifest.webmanifest`));
    expect(resolve(prototypeDir, `designs/${l}`, manifest.scope)).toBe(resolve(prototypeDir));
    expect(manifest.short_name).toBe(`Family proto ${l.toUpperCase()}`);
    expect(manifest.name).toBe(`ForteFamily prototype, design ${l.toUpperCase()}`);
    expect(read(`designs/${l}/app.html`)).toContain(`<meta name="apple-mobile-web-app-title" content="Family proto ${l.toUpperCase()}" />`);
  });

  it("links each design's screen list back to the start page", () => {
    for (const { dir } of designs) {
      const list = dir ? `${dir}index.html` : "screens.html";
      expect(read(list), list).toContain(`<a href="${dir ? "../../" : ""}index.html">Designs</a>`);
    }
  });

  // The start page's blind test hides how each design was made until Reveal
  // is pressed: no file but the start page may say it, and there only the
  // Reveal button's click handler.
  it("names how the designs were made only inside the start page's Reveal handler", () => {
    const tell = /skill|anthropic|frontend-design/i;
    const text = files().filter((f) => /\.(?:html|css|js|mjs|json|webmanifest|svg|md|txt)$/.test(f) && f !== "index.html");
    expect(text.filter((f) => tell.test(read(f)))).toEqual([]);
    const start = read("index.html");
    const handler = start.indexOf('button.addEventListener("click", function () {');
    expect(handler).toBeGreaterThan(0);
    expect(start.slice(0, handler)).not.toMatch(tell);
    expect(start.slice(start.indexOf("</script>"))).not.toMatch(tell);
  });
});
