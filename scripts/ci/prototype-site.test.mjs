// The prototype site (prototype/) is one app with four themes: one set of
// screens, words and data, and per theme a stylesheet with its fonts, icon
// and preview under prototype/themes/<id>/. It is published to GitHub Pages
// under /forte-family/, is public, and must make no request to another site.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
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

  it("has the four themes, each with its stylesheet, icon and light and dark previews on disk", () => {
    expect(T.list.map((t) => [t.id, t.letter, t.name])).toEqual([
      ["sticker-chart", "a", "Sticker Chart"],
      ["rooms", "b", "Rooms"],
      ["family-binder", "c", "Family Binder"],
      ["fridge-door", "d", "Fridge Door"],
    ]);
    const dirs = readdirSync(join(prototypeDir, "themes"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(dirs.sort()).toEqual(T.list.map((t) => t.id).sort());
    for (const t of T.list) {
      expect(t.previewDark, t.id).toBe(`themes/${t.id}/preview-dark.png`);
      for (const path of [t.css, t.icon, t.preview, t.previewDark, ...t.fonts]) {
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
    // The shared layout comes after the theme, so its 44 px tap targets hold in the screen list too.
    expect(read("index.html")).toMatch(/<script src="js\/themes\.js" data-page="list"><\/script>\s*<link rel="stylesheet" href="css\/layout\.css" \/>/);
  });

  it("names every picture a theme's folder holds in the README", () => {
    const readme = read("README.md");
    for (const t of T.list) {
      const pictures = readdirSync(join(prototypeDir, "themes", t.id)).filter((f) => /\.(?:svg|png|webp)$/.test(f));
      for (const f of pictures) expect(readme, `themes/${t.id}/${f}`).toContain(`\`${f}\``);
    }
  });

  it("shows every theme before and after in the review page, on a phone and a laptop, each picture once and light to load", () => {
    const html = read("review/themes.html");
    const pictures = readdirSync(join(prototypeDir, "review/img"));
    // <theme>-<screen>[-dark]-<phone or laptop>-<before or after>.webp
    const shown = [...html.matchAll(/<a href="img\/([^"]+)"[^>]*><img src="img\/([^"]+)"([^>]*)>/g)];
    expect(shown.length).toBe([...html.matchAll(/<img /g)].length);
    for (const [, link, src, rest] of shown) {
      expect(link, "a tap opens the same picture at full size").toBe(src);
      expect(rest, src).toMatch(/ loading="lazy"/);
      expect(rest, src).toMatch(/ width="\d+" height="\d+"/);
      expect(rest, src).toMatch(/ alt="[^"]+"/);
    }
    const names = shown.map((m) => m[2]);
    expect([...names].sort(), "every picture on disk is shown, once").toEqual(pictures.sort());
    for (const name of names) expect(names, name).toContain(/-before\.webp$/.test(name) ? name.replace("-before.", "-after.") : name.replace("-after.", "-before."));
    for (const t of T.list) {
      expect(html, `${t.id}: a jump link`).toContain(`href="#${t.id}"`);
      expect(html, `${t.id}: its section`).toContain(`<section id="${t.id}"`);
      for (const size of ["phone", "laptop"]) {
        expect(names, `${t.id}: Home`).toContain(`${t.id}-home-${size}-after.webp`);
        expect(names.some((n) => n.startsWith(`${t.id}-`) && n.endsWith(`-dark-${size}-after.webp`)), `${t.id}: a dark pair, ${size}`).toBe(true);
      }
    }
    const bytes = pictures.reduce((n, f) => n + statSync(join(prototypeDir, "review/img", f)).size, 0);
    expect(bytes, "all pictures together").toBeLessThan(6 * 1024 * 1024);
    expect(html).toContain('href="../app.html"');
    expect(html).not.toMatch(/<script|<link rel="stylesheet"/);
    expect(read("README.md")).toContain("`review/themes.html`");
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

  /* A small cascade for the inline forms' layout. It reads every style rule
     in order, notes whether an at-rule (@media and the like) wraps it, and
     turns the shorthands it knows (flex-flow, flex, gap) into the longhands
     the test asks about. A rule it cannot judge, one that styles the form or
     its button through another selector or under an at-rule, is returned in
     `unknown`, so the test fails instead of passing on a guess. */
  const LAYOUT = ["display", "flex-direction", "flex-wrap", "flex-flow", "flex", "flex-shrink", "gap", "column-gap"];
  function styleRules(css) {
    const rules = [];
    const open = [];
    for (const [, text, brace] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]*)([{}])/g)) {
      if (brace === "{") { open.push(text.trim()); continue; }
      const prelude = open.pop();
      if (prelude === undefined || prelude.startsWith("@")) continue;
      const decls = text.split(";").map((d) => /^\s*([\w-]+)\s*:\s*(.+?)\s*$/s.exec(d)).filter(Boolean).map((m) => [m[1].toLowerCase(), m[2]]);
      const selectors = prelude.split(",").map((s) => s.trim().replace(/\s*>\s*/g, ">").replace(/\s+/g, " "));
      rules.push({ selectors, decls, inAtRule: open.some((p) => p.startsWith("@")) });
    }
    return rules;
  }
  function longhands(prop, value) {
    const words = value.split(/\s+/);
    if (prop === "flex-flow") {
      return [["flex-direction", words.find((w) => /^(?:row|column)(?:-reverse)?$/.test(w)) || "row"], ["flex-wrap", words.find((w) => /^(?:no)?wrap(?:-reverse)?$/.test(w)) || "nowrap"]];
    }
    if (prop === "flex") {
      if (value === "none") return [["flex-shrink", "0"]];
      return [["flex-shrink", /^[\d.]+$/.test(words[1] || "") ? words[1] : "1"]];
    }
    if (prop === "gap") return [["column-gap", words[1] || words[0]]];
    return [[prop, value]];
  }
  // matches(selector) gives the selector's specificity when it styles the
  // element in question, null when it does not, or "unknown".
  function cascaded(rules, matches, property) {
    let best = null;
    const unknown = [];
    rules.forEach((rule, order) => {
      const values = rule.decls.flatMap(([p, v]) => (LAYOUT.includes(p) ? longhands(p, v) : [])).filter(([p]) => p === property);
      if (!values.length) return;
      for (const sel of rule.selectors) {
        const spec = matches(sel);
        if (spec === null) continue;
        if (spec === "unknown" || rule.inAtRule) { unknown.push(`${sel}${rule.inAtRule ? " (in an at-rule)" : ""}`); continue; }
        if (!best || spec > best.spec || (spec === best.spec && order >= best.order)) best = { spec, order, value: values[values.length - 1][1] };
      }
    });
    return { value: best && best.value, unknown };
  }
  const subjectOf = (sel) => sel.split(/[ >+~]/).pop();
  const classesOf = (compound) => (/^(?:\.[\w-]+)+$/.test(compound) ? compound.slice(1).split(".") : null);
  // The form itself: a selector whose subject names .form or .inline-form.
  const formMatcher = (classes) => (sel) => {
    const subject = subjectOf(sel);
    if (!/\.(?:form|inline-form)(?![\w-])/.test(subject)) return null;
    const own = sel === subject && classesOf(sel);
    if (!own) return "unknown";
    return own.every((c) => classes.includes(c)) ? own.length : null;
  };
  // The form's button: .btn, or .inline-form > .btn; any other selector
  // that names .inline-form and ends at a .btn cannot be judged here.
  const buttonMatcher = (sel) => {
    if (sel === ".btn") return 1;
    if (sel === ".inline-form>.btn") return 2;
    return /\.inline-form(?![\w-])/.test(sel) && /\.btn(?![\w-])/.test(subjectOf(sel)) ? "unknown" : null;
  };

  it("keeps an inline form's field and button on one row in every theme, the quick-add forms that are also a .form included", () => {
    for (const t of T.list) {
      const rules = styleRules(read(t.css));
      for (const classes of [["inline-form"], ["form", "inline-form"]]) {
        const where = `${t.id}: .${classes.join(".")}`;
        const get = (p) => cascaded(rules, formMatcher(classes), p);
        for (const p of ["display", "flex-direction", "flex-wrap", "column-gap"]) expect(get(p).unknown, `${where}: rules this test cannot judge for ${p}`).toEqual([]);
        expect(get("display").value, where).toBe("flex");
        expect(get("flex-direction").value || "row", where).toBe("row");
        expect(get("flex-wrap").value, where).toBe("nowrap");
        expect(get("column-gap").value, `${where}: the same gap as every inline form`).toBe("8px");
      }
      const shrink = cascaded(rules, buttonMatcher, "flex-shrink");
      expect(shrink.unknown, `${t.id}: button rules this test cannot judge`).toEqual([]);
      expect(shrink.value, `${t.id}: the button keeps its size`).toBe("0");
    }
  });

  it("judges the inline forms' cascade the way a browser does", () => {
    const one = (css, classes, p) => cascaded(styleRules(css), formMatcher(classes), p);
    const base = ".form { display: flex; flex-direction: column; gap: 14px; } .inline-form { display: flex; flex-direction: row; flex-wrap: nowrap; gap: 8px; }";
    expect(one(base, ["form", "inline-form"], "flex-direction")).toEqual({ value: "row", unknown: [] });
    expect(one(base + " .form { flex-flow: column wrap; }", ["form", "inline-form"], "flex-direction").value).toBe("column");
    expect(one(base + " .form.inline-form { gap: 2px 6px; }", ["form", "inline-form"], "column-gap").value).toBe("6px");
    expect(one(base + " .page > .form { flex-direction: column; }", ["form", "inline-form"], "flex-direction").unknown).toEqual([".page>.form"]);
    expect(one(base + " form.form { flex-direction: column; }", ["form", "inline-form"], "flex-direction").unknown).toEqual(["form.form"]);
    expect(one(base + " @media (min-width: 700px) { .inline-form { flex-direction: column; } }", ["inline-form"], "flex-direction").unknown).toEqual([".inline-form (in an at-rule)"]);
    const button = (css) => cascaded(styleRules(css), buttonMatcher, "flex-shrink");
    expect(button(".inline-form>.btn{flex:none}").value).toBe("0");
    expect(button(".inline-form > .btn { flex-shrink: 0; } .inline-form > .btn { flex-shrink: 1; }").value).toBe("1");
    expect(button(".btn { flex: 1 0 auto; } .btn-row > .btn { flex: 1; }").value).toBe("0");
    expect(button(".board .inline-form .btn { flex: 1; }").unknown).toEqual([".board .inline-form .btn"]);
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
