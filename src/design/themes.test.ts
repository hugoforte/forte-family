// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import postcss, { type AtRule, type Rule } from "postcss";
import { describe, expect, it } from "vitest";
import { CALENDAR_COLORS } from "../../convex/lib/calendarRules";
import { THEME_IDS } from "../../convex/lib/themes";
import { THEMES } from "./themes";

// A theme is the folder themes/<name>, with <name>.css over the parts in
// parts.css, and its fonts. A font that more than one uses is in fonts/.

const FOLDER = path.resolve("src/design/themes");
const SHARED_FONTS = path.resolve("src/design/fonts");
const INDEX_CSS = readFileSync("src/index.css", "utf8");
const themes = readdirSync(FOLDER).map((name) => {
  const file = path.join(FOLDER, name, `${name}.css`);
  const css = readFileSync(file, "utf8");
  return { name, file, css, root: postcss.parse(css) };
});
// A theme may leave the words in the device's own fonts, and has none then.
const fontsOf = (name: string) => (existsSync(path.join(FOLDER, name, "fonts")) ? readdirSync(path.join(FOLDER, name, "fonts")) : []);
const parts = postcss.parse(readFileSync("src/design/parts.css", "utf8"));

const rulesOf = (root: postcss.Root) => {
  const rules: Rule[] = [];
  root.walkRules((rule) => void ((rule.parent as AtRule).name?.endsWith("keyframes") || rules.push(rule)));
  return rules;
};

// Every selector of a rule, with each :is(a, b) written out.
const selectorsOf = (rule: Rule) => {
  const writtenOut = (selector: string): string[] => {
    const is = /:is\(((?:[^()]|\([^()]*\))*)\)/.exec(selector);
    return is ? postcss.list.comma(is[1]).flatMap((one) => writtenOut(selector.replace(is[0], () => one))) : [selector];
  };
  return rule.selectors.flatMap(writtenOut);
};

// ---------- Colors, as the browser works them out ----------

type Rgba = [number, number, number, number];
type Tokens = Map<string, string>;

const tokensOf = (rules: Rule[], selector: string): Tokens => {
  const tokens: Tokens = new Map();
  for (const rule of rules) {
    const always = rule.parent?.type === "root" || (rule.parent as AtRule).params === "not print";
    if (!always || !rule.selectors.includes(selector)) continue;
    rule.walkDecls(/^--/, (d) => void tokens.set(d.prop, d.value));
  }
  return tokens;
};

function valueOf(value: string, tokens: Tokens): string {
  const next = value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    const found = tokens.get(name);
    if (found === undefined) throw new Error(`${name} is not set`);
    return found;
  });
  return next === value ? value : valueOf(next, tokens);
}

function colorOf(value: string, tokens: Tokens): Rgba {
  const text = valueOf(value, tokens).trim();
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text);
  if (hex) return [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16), 1];
  // What is mixed in may be a mix itself.
  const mix = /^color-mix\(in srgb, (.+?) (\d+)%, (.+)\)$/.exec(text);
  if (mix) {
    const [a, b] = [colorOf(mix[1], tokens), colorOf(mix[3], tokens)];
    const share = Number(mix[2]) / 100;
    return a.map((v, i) => v * share + b[i] * (1 - share)) as Rgba;
  }
  throw new Error(`Cannot read the color ${text}`);
}

function contrast(a: Rgba, b: Rgba): number {
  const light = ([r, g, bl]: Rgba) => {
    const [x, y, z] = [r, g, bl].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

it("works out contrast as WCAG does", () => {
  expect(contrast([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 5);
  expect(contrast(colorOf("#767676", new Map()), [255, 255, 255, 1])).toBeCloseTo(4.54, 2);
  expect(colorOf("color-mix(in srgb, var(--a) 25%, #000000)", new Map([["--a", "#ff8040"]]))).toEqual([63.75, 32, 16, 1]);
});

// A browser prints what is fixed to the window on every page, over the words.
// Of a report it prints the whole page, and not the one made for the screen.
// Of what other Members share it prints nothing.
// Of a page with a doctor's summary it prints the summary and nothing beside it,
// and nothing at all while a sign-out asks its question.
it("prints neither the tab bar, the link to skip it, the two buttons of a Recipe, the ways to another week, what moves a report, what others share, nor what is beside a summary", () => {
  const hidden = rulesOf(parts).filter((rule) => (rule.parent as AtRule).params === "print" && rule.nodes.some((d) => d.toString() === "display: none"));
  expect(hidden.flatMap(selectorsOf)).toEqual([".tabbar", ".skip-link", ".cook-jump", ".week-moves", ".week-today", ".page.not-printed", ".page .not-printed", ".doc-tools", ".beside-switch", ".doc-page > .doc-whole + canvas", ".paper-out > .paper-measure", "body:has([hidden] > .shell) > .paper-out", "body:has(> .paper-out):not(:has([hidden] > .shell)) > :not(.paper-out)"]);
});

// On its side a sheet spills onto a page that has no name on it.
it("prints a summary upright, however the printer is set", () => {
  const pages: string[] = [];
  parts.walkAtRules("page", (rule) => void pages.push(`${rule.params}: ${rule.nodes!.join("; ")}`));
  expect(pages).toEqual(["sheet: size: portrait; margin: 0"]);
});

// One that is larger than its column on the screen would lose its right side.
it("prints a report as wide as the paper, however large it is shown", () => {
  const wide = rulesOf(parts).filter((rule) => rule.nodes.some((d) => d.toString() === "width: 100%") && selectorsOf(rule).some((s) => s.includes(".doc-whole")));
  expect(wide.map((rule) => [(rule.parent as AtRule).params, ...selectorsOf(rule)])).toEqual([["print", ".doc-page[data-zoom] > .doc-whole"]]);
});

// What the screen gives a height would run over the words below it on paper.
it("prints a report whole, wherever the screen keeps it low", () => {
  const classes = (selector: string) => selector.match(/[.[:][\w-]+/g)!.length;
  const limits = rulesOf(parts).flatMap((rule) =>
    selectorsOf(rule)
      .filter((s) => s.endsWith(".doc-page") && rule.nodes.some((d) => d.toString().startsWith("max-height")))
      .map((s) => ({ isPrint: (rule.parent as AtRule).params === "print", classes: classes(s) })),
  );
  expect(limits.at(-1)?.isPrint).toBe(true);
  expect(limits.at(-1)?.classes).toBe(Math.max(...limits.map((limit) => limit.classes)));
});

// ---------- Every theme ----------

it("is each theme that the backend takes, and no other", () => {
  expect(themes.map(({ name }) => name).sort()).toEqual([...THEME_IDS].sort());
  expect(Object.keys(THEMES)).toEqual([...THEME_IDS]);
});

function expectLicenses(folder: string, files: string[]) {
  const licenses = files.filter((f) => f.startsWith("OFL-"));
  for (const font of files.filter((f) => f.endsWith(".woff2"))) {
    const words = font.replace(".woff2", "").replaceAll("-", "");
    const license = licenses.find((f) => f.replace(/^OFL-|\.txt$/g, "").toLowerCase() === words);
    expect(license, `the license of ${font}`).toBeDefined();
    expect(readFileSync(path.join(folder, license!), "utf8")).toContain("SIL OPEN FONT LICENSE Version 1.1");
  }
}

describe("the fonts that themes share", () => {
  const files = readdirSync(SHARED_FONTS);
  const css = readFileSync(path.join(SHARED_FONTS, "fonts.css"), "utf8");

  it("are in the app's one stylesheet, each from this folder, with its license", () => {
    expect(INDEX_CSS).toContain('@import "./design/fonts/fonts.css";');
    const urls = [...css.matchAll(/url\("?([^")]+)"?\)/g)].map(([, url]) => url);
    expect(urls).toEqual(files.filter((f) => f.endsWith(".woff2")).map((f) => `./${f}`));
    expectLicenses(SHARED_FONTS, files);
  });

  it("are each used by a theme", () => {
    for (const [, family] of css.matchAll(/font-family: ("[^"]+")/g)) expect(themes.filter((theme) => theme.css.includes(family)), family).not.toEqual([]);
  });
});

describe.each(themes)("the theme $name", ({ name, file, css, root }) => {
  const html = `html[data-ff-theme="${name}"]`;
  const rules = rulesOf(root);

  it("is in the app's one stylesheet, after the parts it restyles", () => {
    const at = INDEX_CSS.indexOf(`@import "./design/themes/${name}/${name}.css";`);
    expect(at).toBeGreaterThan(INDEX_CSS.indexOf('@import "./design/parts.css";'));
  });

  it("styles nothing while another theme is on", () => {
    const others = rules.flatMap((rule) => rule.selectors).filter((selector) => !selector.startsWith(html));
    expect(others).toEqual([]);
  });

  it("leaves widths and columns to parts.css", () => {
    const found: string[] = [];
    for (const rule of rules) {
      rule.walkDecls(/^((min|max)-width|grid-(template|auto|column|row|area).*|flex(-basis|-grow|-direction|-wrap)?|column.*|order|float)$/, (d) => {
        if (d.value !== "none" || d.prop !== "flex") found.push(`${rule.selector} { ${d} }`);
      });
      if (/\.(shell|shell-page|columns|col|page-columns|page-home|grid-areas|stat-row|level-select)\b(?![^,]*[ >])/.test(rule.selector)) rule.walkDecls(/^(width|display|gap|padding.*|margin.*)$/, (d) => void found.push(`${rule.selector} { ${d} }`));
    }
    expect(found).toEqual([]);
  });

  it("takes every file from its own folder, and none from another host", () => {
    const urls = [...css.matchAll(/url\("?([^")]+)"?\)/g)].map(([, url]) => url).filter((url) => !url.startsWith("data:"));
    expect(urls.filter((url) => url.endsWith(".woff2"))).toHaveLength(fontsOf(name).filter((f) => f.endsWith(".woff2")).length);
    for (const url of urls) {
      expect(url).toMatch(/^\.\/[\w./-]+$/);
      expect(existsSync(path.join(path.dirname(file), url)), url).toBe(true);
    }
    expect(css.replaceAll("http://www.w3.org/2000/svg", "")).not.toMatch(/\/\/[\w-]+\.|https?:|@import/);
  });

  it("carries the license of each font", () => {
    expectLicenses(path.join(FOLDER, name, "fonts"), fontsOf(name));
  });

  it("does not mark what was lost as done", () => {
    const mark = (part: string) => rules.filter((rule) => selectorsOf(rule).includes(`${html} ${part}::before`)).flatMap((rule) => rule.nodes.flatMap((d) => (d.type === "decl" && d.prop === "content" ? [d.value] : [])));
    // Sticker Chart marks neither.
    if (mark(".status-msg").length === 0) return;
    expect(mark(".lost-msg").length).toBeGreaterThan(0);
    for (const content of mark(".lost-msg")) expect(mark(".status-msg")).not.toContain(content);
  });

  it("prints dark on light, also from a dark device", () => {
    const dark = rules.filter((rule) => rule.selector.includes('[data-theme="dark"]'));
    expect(dark.length).toBeGreaterThan(0);
    expect(dark.filter((rule) => (rule.parent as AtRule).params !== "not print").map((rule) => rule.selector)).toEqual([]);
  });

  // A printer leaves out the color that pale words stand on.
  it("prints no pale words", () => {
    const tokens = tokensOf(rules, html);
    const inPrint = (rule: Rule) => (rule.parent as AtRule).params === "print";
    const printed = rules.filter(inPrint).filter((rule) => rule.nodes.some((d) => d.type === "decl" && ["color", "display"].includes(d.prop))).flatMap(selectorsOf);
    const isPrintedToo = (rule: Rule) => !inPrint(rule) && (rule.parent as AtRule).params !== "not print";
    const pale = rules.filter((rule) => isPrintedToo(rule) && rule.nodes.some((d) => d.type === "decl" && d.prop === "color" && /^(#|var\(--(ff-)?on-)/.test(d.value) && contrast(colorOf(d.value, tokens), [255, 255, 255, 1]) < 4.5));
    // The tab bar is not printed, nor what is selected.
    expect(pale.flatMap(selectorsOf).filter((selector) => !/\.tabbar|::selection/.test(selector) && !printed.includes(selector))).toEqual([]);
  });

  // A dark rule names the mode too, so it wins over a rule for forced colors
  // that does not, on a dark device.
  it("leaves the colors to a device that sets its own, also a dark one", () => {
    const bare = (selector: string) => selector.replace(/\[data-theme(="dark")?\]/, "");
    const inForced = (rule: Rule) => (rule.parent as AtRule).params === "(forced-colors: active)";
    const sets = (rule: Rule) => rule.nodes.flatMap((d) => (d.type === "decl" && !d.prop.startsWith("--") ? [d.prop.split("-")[0]] : []));
    const forced = rules.filter(inForced).flatMap((rule) => selectorsOf(rule).flatMap((selector) => sets(rule).map((prop) => ({ selector, prop }))));
    expect(forced.length).toBeGreaterThan(0);
    const lost = rules
      .filter((rule) => rule.selector.includes('[data-theme="dark"]'))
      .flatMap((rule) => selectorsOf(rule).flatMap((selector) => sets(rule).map((prop) => ({ selector, prop }))))
      .filter((dark) => {
        const same = forced.filter((f) => f.prop === dark.prop && bare(f.selector) === bare(dark.selector));
        return same.length > 0 && !same.some((f) => f.selector.includes("[data-theme]"));
      });
    expect(lost).toEqual([]);
  });

  describe.each(["light", "dark"])("in %s", (mode) => {
    const light = tokensOf(rules, html);
    const tokens = new Map([...light, ...(mode === "dark" ? tokensOf(rules, `${html}[data-theme="dark"]`) : [])]);
    // What each Area sets: its color, and what goes with it.
    const areas = rules.filter((rule) => rule.selector.includes("[data-area=")).map((rule) => new Map(rule.nodes.flatMap((d) => (d.type === "decl" && d.variable ? [[d.prop, d.value] as const] : [])))).filter((area) => area.has("--tone"));

    it("sets every color of parts.css", () => {
      const colors: string[] = [];
      // A calendar's color is the same in every theme, and is checked below.
      parts.walkDecls(/^--ff-(?!cal-)/, (d) => void (/^(#|rgb)/.test(d.value) && colors.push(d.prop)));
      expect(colors.length).toBeGreaterThan(15);
      // But for a summary's paper, which looks the same in every theme.
      expect(colors.filter((token) => !tokens.has(token))).toEqual(["--ff-paper", "--ff-paper-ink", "--ff-paper-line"]);
      expect(valueOf(tokens.get("--ff-page")!, tokens) === valueOf(light.get("--ff-page")!, light)).toBe(mode === "light");
    });

    it("writes every text at 4.5:1 or more", () => {
      const pairs = [
        ...["--ff-ink", "--ff-ink-term", "--ff-ink-soft", "--ff-ink-2", "--ff-ink-3", "--ff-alert", "--ff-accent", "--ff-accent-ink"].flatMap((ink) => ["--ff-page", "--ff-card", "--ff-field", "--ff-sunken"].map((back) => [ink, back])),
        ["--ff-on-accent", "--ff-accent"],
        ["--ff-on-alert", "--ff-alert"],
        ["--ff-warn-ink", "--ff-warn"],
        ["--ff-on-skip", "--ff-skip"],
      ];
      const weak = pairs.map(([ink, back]) => ({ ink, back, ratio: contrast(colorOf(`var(${ink})`, tokens), colorOf(`var(${back})`, tokens)) })).filter(({ ratio }) => ratio < 4.5);
      expect(weak).toEqual([]);
    });

    it("writes at 4.5:1 or more on each Area's color", () => {
      expect(areas.length).toBeGreaterThan(3);
      for (const area of areas) {
        const tone = area.get("--tone")!;
        const here = new Map([...tokensOf(rulesOf(parts), ":root"), ...tokens, ...area]);
        const ratio = (ink: string, back: string) => contrast(colorOf(ink, here), colorOf(back, here));
        expect(ratio("var(--on-tone)", "var(--tone)"), `on ${tone}`).toBeGreaterThanOrEqual(4.5);
        for (const back of ["--ff-page", "--ff-card", "--ff-sunken", "--tone-soft"]) {
          expect(ratio("var(--ff-accent)", `var(${back})`), `a link in ${tone} on ${back}`).toBeGreaterThanOrEqual(4.5);
          expect(ratio("var(--ff-focus)", `var(${back})`), `a ring of ${tone} on ${back}`).toBeGreaterThanOrEqual(3);
        }
        for (const ink of ["--ff-ink", "--ff-ink-2", "--ff-ink-3"]) expect(ratio(`var(${ink})`, "var(--tone-soft)"), `${ink} on soft ${tone}`).toBeGreaterThanOrEqual(4.5);
        // What only some themes have: a page's title on a swipe of the color,
        // large and heavy, for which 3:1 is enough; words in a shade of the
        // color; and that shade as the ring around what has the focus.
        const has = (...names: string[]) => names.every((token) => tokens.has(token));
        if (has("--swipe")) expect(ratio("var(--ff-ink)", "var(--swipe)"), `a title on ${tone}`).toBeGreaterThanOrEqual(3);
        if (has("--tone-ink")) for (const back of ["--ff-page", "--ff-card", "--ff-sunken", "--tone-soft", "--tone-soft-2", "--tone-wash"]) expect(ratio("var(--tone-ink)", `var(${back})`), `words in ${tone} on ${back}`).toBeGreaterThanOrEqual(4.5);
        if (has("--tone-wash")) for (const ink of ["--ff-ink", "--ff-ink-2", "--ff-ink-3"]) expect(ratio(`var(${ink})`, "var(--tone-wash)"), `${ink} in the light of ${tone}`).toBeGreaterThanOrEqual(4.5);
        // The band behind a page's title, and the top bar on it.
        if (has("--band")) {
          for (const ink of ["--ff-ink", "--ff-ink-2", "--tone-ink"]) expect(ratio(`var(${ink})`, "var(--band)"), `${ink} on the band of ${tone}`).toBeGreaterThanOrEqual(4.5);
          expect(ratio("var(--ff-focus)", "var(--band)"), `a ring on the band of ${tone}`).toBeGreaterThanOrEqual(3);
        }
        if (has("--tone-mark")) for (const back of ["--ff-page", "--ff-card", "--ff-sunken", "--tone-wash"]) expect(ratio("var(--tone-mark)", `var(${back})`), `a ring of ${tone} on ${back}`).toBeGreaterThanOrEqual(3);
        // The open page's tab in a dock that is dark in both.
        if (has("--tone-lit")) {
          expect(ratio("var(--on-lit)", "var(--tone-lit)"), `the open tab of ${tone}`).toBeGreaterThanOrEqual(4.5);
          expect(ratio("var(--tone-lit)", "var(--dock)"), `a ring in the dock of ${tone}`).toBeGreaterThanOrEqual(3);
        }
      }
      if (tokens.has("--dock")) expect(contrast(colorOf("var(--dock-ink)", tokens), colorOf("var(--dock)", tokens))).toBeGreaterThanOrEqual(4.5);
    });

    it("draws every calendar's color, and writes on the light of it", () => {
      const partsRules = rulesOf(parts);
      const area = areas.find((a) => a.get("--tone") !== undefined && rules.some((rule) => rule.selector.includes('[data-area="calendar"]') && rule.nodes.some((d) => d.toString() === `--tone: ${a.get("--tone")}`)))!;
      const here = new Map([...tokensOf(partsRules, ":root"), ...(mode === "dark" ? tokensOf(partsRules, 'html[data-theme="dark"]') : []), ...tokens, ...area]);
      for (const name of CALENDAR_COLORS) {
        const color = colorOf(`var(--ff-cal-${name})`, here);
        for (const back of ["--ff-page", "--ff-card", "--ff-sunken"]) expect(contrast(color, colorOf(`var(${back})`, here)), `${name} on ${back}`).toBeGreaterThanOrEqual(3);
        const light = colorOf(`color-mix(in srgb, var(--ff-cal-${name}) 12%, var(--ff-card))`, here);
        for (const ink of ["--ff-ink", "--ff-ink-2"]) expect(contrast(colorOf(`var(${ink})`, here), light), `${ink} on ${name}`).toBeGreaterThanOrEqual(4.5);
      }
      const each = partsRules.flatMap((rule) => rule.selectors).filter((selector) => selector.startsWith("[data-color="));
      expect(each).toEqual(CALENDAR_COLORS.map((name) => `[data-color="${name}"]`));
    });

    it("draws and writes on what came of an action", () => {
      // Sticker Chart says it on its Areas' colors, checked above.
      if (!tokens.has("--good-soft")) return;
      const ratio = (ink: string, back: string) => contrast(colorOf(`var(${ink})`, tokens), colorOf(`var(${back})`, tokens));
      for (const back of ["--good-soft", "--alert-soft"]) expect(ratio("--ff-ink", back), back).toBeGreaterThanOrEqual(4.5);
      for (const back of ["--ff-card", "--good-soft"]) expect(ratio("--good", back), back).toBeGreaterThanOrEqual(4.5);
      expect(ratio("--ff-alert", "--alert-soft")).toBeGreaterThanOrEqual(4.5);
      if (tokens.has("--bad")) expect(ratio("--bad", "--alert-soft")).toBeGreaterThanOrEqual(4.5);
      for (const mark of ["--good-mark", "--alert-mark", "--warn-mark"].filter((token) => tokens.has(token))) expect(ratio("--on-state", mark), mark).toBeGreaterThanOrEqual(4.5);
    });

    // The page of a binder on a table: --ff-page from a tablet up.
    it("writes at 4.5:1 or more on the page of a wide screen", () => {
      if (!tokens.has("--sheet")) return;
      const inks = ["--ff-ink", "--ff-ink-soft", "--ff-ink-2", "--ff-ink-3", "--ff-alert"].map((ink) => [ink, tokens] as const);
      const accents = areas.map((area) => ["--ff-accent", new Map([...tokens, ...area])] as const);
      for (const [ink, here] of [...inks, ...accents]) expect(contrast(colorOf(`var(${ink})`, here), colorOf("var(--sheet)", tokens)), `${ink} ${here.get("--tone")}`).toBeGreaterThanOrEqual(4.5);
      for (const line of ["--ff-line", "--field-line"]) expect(contrast(colorOf(`var(${line})`, tokens), colorOf("var(--sheet)", tokens)), line).toBeGreaterThanOrEqual(3);
    });

    it("draws the edge of a field, a button and a card at 3:1 or more", () => {
      for (const line of ["--ff-line", "--field-line"]) for (const back of ["--ff-page", "--ff-card"]) expect(contrast(colorOf(`var(${line})`, tokens), colorOf(`var(${back})`, tokens)), `${line} on ${back}`).toBeGreaterThanOrEqual(3);
      // A field in a card is sunken, or stands on a sunken part of it.
      expect(contrast(colorOf("var(--field-line)", tokens), colorOf("var(--ff-sunken)", tokens)), "--field-line on --ff-sunken").toBeGreaterThanOrEqual(3);
    });
  });
});
