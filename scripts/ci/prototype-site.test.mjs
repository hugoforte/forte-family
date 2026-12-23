// The prototype site (prototype/) is one app with four themes: one set of
// screens, words and data, and per theme a stylesheet with its fonts, icon
// and preview under prototype/themes/<id>/. It is published to GitHub Pages
// under /forte-family/, is public, and must make no request to another site.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const prototypeDir = join(dirname(fileURLToPath(import.meta.url)), "../../prototype");
const read = (path) => readFileSync(join(prototypeDir, path), "utf8").replace(/\r\n/g, "\n");

// Every file under prototype/, as a path relative to it with "/" separators.
function files(dir = prototypeDir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [relative(prototypeDir, join(dir, e.name)).split(sep).join("/")],
  );
}
// What a page, stylesheet or manifest points at: href, src, url(), a meta
// refresh's url and the manifest's paths.
function references(path) {
  const text = read(path);
  if (path.endsWith(".webmanifest")) {
    const m = JSON.parse(text);
    return [m.start_url, m.scope, ...m.icons.map((i) => i.src)];
  }
  return [
    ...[...text.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((m) => m[1]),
    ...[...text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]),
    ...[...text.matchAll(/content="0; url=([^"]+)"/g)].map((m) => m[1]),
  ];
}

// js/themes.js, run without a page: it registers FF.themes on the global.
function themes() {
  const window = { FF: {}, matchMedia: null };
  const document = {
    documentElement: { setAttribute() {}, getAttribute() {} },
    readyState: "complete",
    currentScript: null,
    head: { querySelector: () => null, insertBefore() {} },
    createElement: () => ({ setAttribute() {}, addEventListener() {} }),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const localStorage = { getItem: () => null, setItem() {} };
  new Function("window", "document", "localStorage", "location", "history", read("js/themes.js"))(window, document, localStorage, { hash: "", search: "" }, {});
  return window.FF.themes;
}

describe("the prototype site", () => {
  const T = themes();

  it("has the four themes, each with its stylesheet, icon and preview on disk", () => {
    expect(T.list.map((t) => [t.id, t.letter, t.name])).toEqual([
      ["sticker-chart", "a", "Sticker Chart"],
      ["rooms", "b", "Rooms"],
      ["family-binder", "c", "Family Binder"],
      ["fridge-door", "d", "Fridge Door"],
    ]);
    const dirs = readdirSync(join(prototypeDir, "themes"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(dirs.sort()).toEqual(T.list.map((t) => t.id).sort());
    for (const t of T.list) {
      for (const path of [t.css, t.icon, t.preview, ...t.fonts]) {
        expect(path.startsWith(`themes/${t.id}/`), path).toBe(true);
        expect(existsSync(join(prototypeDir, path)), path).toBe(true);
      }
    }
    expect(T.byId(T.DEFAULT)).not.toBeNull();
  });

  it("is one app: no design copies, no comparison page, no switcher", () => {
    const gone = ["css/app.css", "js/design.js", "js/design-switcher.js", "css/design-switcher.css", "designs/previews"];
    for (const path of gone) expect(existsSync(join(prototypeDir, path)), path).toBe(false);
    const leftover = files().filter((f) => f.startsWith("designs/") && !/^designs\/[a-d]\/(?:app|index)\.html$/.test(f));
    expect(leftover, "only the old addresses' redirects stay under designs/").toEqual([]);
    expect(read("index.html")).not.toMatch(/Reveal|blind test/i);
  });

  it("preloads each theme's upright fonts and carries the font license beside them", () => {
    for (const t of T.list) {
      const dir = join(prototypeDir, "themes", t.id, "fonts");
      const bundled = existsSync(dir) ? readdirSync(dir) : [];
      const upright = bundled.filter((f) => f.endsWith(".woff2") && !/italic/i.test(f)).map((f) => `themes/${t.id}/fonts/${f}`);
      expect([...t.fonts].sort(), t.id).toEqual(upright.sort());
      if (bundled.some((f) => f.endsWith(".woff2"))) {
        expect(bundled.filter((f) => /^OFL-.+\.txt$/.test(f)).sort(), t.id).toEqual(["OFL-AtkinsonHyperlegibleNext.txt", "OFL-Fraunces.txt"]);
      }
    }
  });

  it("loads the theme in <head>, before the tools' styles, and the scripts once each", () => {
    const html = read("app.html");
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head).toContain('<script src="js/themes.js" data-page="app"></script>');
    expect(head.indexOf("js/themes.js")).toBeLessThan(head.indexOf("css/feedback.css"));
    expect(head.indexOf("css/feedback.css")).toBeLessThan(head.indexOf("css/theme-picker.css"));
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    expect(scripts).toEqual(["js/themes.js", "js/data.js", "js/ui.js", "js/app.js", "js/screens-built.js", "js/screens-planned.js", "js/screens-index.js", "js/feedback.js"]);
    expect(read("index.html")).toContain('<script src="js/themes.js" data-page="list"></script>');
  });

  it("names every signed-out screen the app draws bare, so they get the Family's theme from the first paint", () => {
    const bare = [...read("js/screens-built.js").matchAll(/R\["([^"]+)"\] = \{[^}]*bare: true/g)].map((m) => m[1]);
    expect(bare.length).toBeGreaterThan(3);
    for (const path of bare) expect(T.signedOutPath(path), path).toBe(true);
    for (const path of ["/", "/chores", "/theme", "/family/theme"]) expect(T.signedOutPath(path), path).toBe(false);
  });

  it("lists the Theme screens in the screen list", () => {
    const list = read("js/screens-index.js");
    expect(list).toContain('["/theme", "Theme: pick how the app looks for you", "idea"]');
    expect(list).toContain('["/family/theme", "The Family\'s theme, for who has not picked (Parents)", "idea"]');
  });

  it("sends the old design addresses to the app with that theme, on the same screen", () => {
    for (const t of T.list) {
      const app = read(`designs/${t.letter}/app.html`);
      expect(app).toContain(`location.replace("../../app.html?theme=${t.letter}" + location.hash);`);
      expect(T.find(t.letter)).toBe(t);
      expect(read(`designs/${t.letter}/index.html`)).toContain('content="0; url=../../index.html"');
    }
    expect(read("screens.html")).toContain('content="0; url=index.html"');
  });

  it("marks every page as made-up data and keeps it out of search engines", () => {
    for (const page of files().filter((f) => f.endsWith(".html"))) {
      const html = read(page);
      expect(html, page).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(html, page).toMatch(/Prototype, made-up data/);
    }
  });

  it("points only at files that exist, by paths that work under the Pages site's /forte-family/, and at no other site", () => {
    const pages = files().filter((f) => /\.(?:html|css|webmanifest)$/.test(f));
    const broken = [];
    for (const page of pages) {
      for (const ref of references(page)) {
        if (/^(?:data:|#)/.test(ref)) continue;
        if (/^[a-z]+:/i.test(ref)) { broken.push(`${page}: ${ref} is another site`); continue; }
        const target = resolve(prototypeDir, dirname(page), ref.replace(/[?#].*$/, "") || ".");
        if (ref.startsWith("/")) broken.push(`${page}: ${ref} starts at the domain, not the site`);
        else if (!target.startsWith(prototypeDir)) broken.push(`${page}: ${ref} leaves the site`);
        else if (!existsSync(target)) broken.push(`${page}: ${ref} does not exist`);
      }
    }
    expect(pages.length).toBeGreaterThan(10);
    expect(broken).toEqual([]);
  });

  // The cascaded value of a property on an element with these classes and no
  // ancestor that matters, from rules whose selector is classes only.
  function cascaded(css, classes, property) {
    let best = null;
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g);
    for (const [, selectors, body] of rules) {
      const decl = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`).exec(body);
      if (!decl) continue;
      for (const sel of selectors.split(",").map((s) => s.trim())) {
        if (!/^(?:\.[\w-]+)+$/.test(sel)) continue;
        const parts = sel.slice(1).split(".");
        if (!parts.every((c) => classes.includes(c))) continue;
        if (!best || parts.length >= best.specificity) best = { specificity: parts.length, value: decl[1].trim() };
      }
    }
    return best && best.value;
  }

  it("keeps an inline form's field and button on one row in every theme, the quick-add forms that are also a .form included", () => {
    for (const t of T.list) {
      const css = read(t.css);
      for (const classes of [["inline-form"], ["form", "inline-form"]]) {
        const where = `${t.id}: .${classes.join(".")}`;
        expect(cascaded(css, classes, "display"), where).toBe("flex");
        expect(cascaded(css, classes, "flex-direction") || "row", where).toBe("row");
        expect(cascaded(css, classes, "flex-wrap"), where).toBe("nowrap");
      }
      expect(css, `${t.id}: the button keeps its size`).toMatch(/(?:^|[},]\s*)\.inline-form > \.btn\s*\{[^}]*flex-shrink:\s*0/m);
    }
  });

  it("holds no way to send or fetch in its scripts", () => {
    for (const file of files().filter((f) => f.endsWith(".js"))) {
      const code = read(file);
      for (const banned of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", "requestSubmit", "import(", "new Image"]) {
        expect(code, `${file}: ${banned}`).not.toContain(banned);
      }
    }
  });
});
