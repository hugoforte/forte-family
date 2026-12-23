// @vitest-environment jsdom
// The prototype's shared layout (prototype/css/layout.css): on a laptop or
// wider the content area widens past the phone column, each screen lays
// itself out by its route's layout, and the nav turns from the tab bar into
// a side rail. Every theme loads it after its own stylesheet and gives it
// what it needs.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A path, not a URL: under jsdom, URL is jsdom's, which node:fs does not take.
const prototypeDir = join(dirname(fileURLToPath(import.meta.url)), "../../prototype");
const source = (path) => readFileSync(join(prototypeDir, path), "utf8").replace(/\r\n/g, "\n");
const APP = ["js/data.js", "js/ui.js", "js/app.js", "js/screens-built.js", "js/screens-planned.js", "js/screens-index.js"];
const LAYOUTS = ["dashboard", "columns", "wide", "single"];

/* The style rules of a stylesheet, each with the @media prelude around it
   ("" when none): { media, selectors, decls }. */
function rules(css) {
  const out = [];
  const open = [];
  for (const [, text, brace] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]*)([{}])/g)) {
    if (brace === "{") { open.push(text.trim()); continue; }
    const prelude = open.pop();
    if (prelude === undefined || prelude.startsWith("@")) continue;
    const decls = Object.fromEntries(text.split(";").map((d) => /^\s*([\w-]+)\s*:\s*(.+?)\s*$/s.exec(d)).filter(Boolean).map((m) => [m[1], m[2]]));
    out.push({ media: open.filter((p) => p.startsWith("@media")).join(" "), selectors: prelude.split(",").map((s) => s.trim().replace(/\s+/g, " ")), decls });
  }
  return out;
}
const minWidth = (media) => Number((/min-width:\s*(\d+)px/.exec(media) || [])[1] || 0);
const rem = (value) => Number((/^([\d.]+)rem$/.exec(value) || [])[1] || NaN);
// var(--x, 72rem) gives 72rem.
const fallback = (value) => (/var\(--[\w-]+,\s*([^)]+)\)/.exec(value) || [, value])[1].trim();

describe("the prototype's shared layout", () => {
  const layout = rules(source("css/layout.css"));
  // Each theme's stylesheet, from the registry.
  const T = [...source("js/themes.js").matchAll(/css: "([^"]+)"/g)].map((m) => m[1]);

  it("loads after the theme's stylesheet and before the tools' styles", () => {
    const head = source("app.html").split("</head>")[0];
    const at = (s) => head.indexOf(s);
    expect(at("css/layout.css")).toBeGreaterThan(at("js/themes.js"));
    expect(at("css/layout.css")).toBeLessThan(at("css/feedback.css"));
    // themes.js puts the theme before the first stylesheet link, so layout.css comes after it.
    expect(head.slice(at("js/themes.js")).match(/<link rel="stylesheet" href="([^"]+)"/)[1]).toBe("css/layout.css");
  });

  it("widens the content area past the phone column on a laptop and wider, in every theme", () => {
    const shellMax = (min) => layout.filter((r) => r.selectors.includes(".shell") && r.decls["max-width"] && minWidth(r.media) === min).map((r) => rem(fallback(r.decls["max-width"])));
    expect(shellMax(1024)[0], "laptop").toBeGreaterThanOrEqual(64);
    expect(shellMax(1600)[0], "wide").toBeGreaterThan(shellMax(1024)[0]);
    for (const css of T) {
      const theme = rules(source(css));
      // A theme narrows the content area only through the custom properties,
      // and never below the laptop's 64rem; a plain .shell rule loses to layout.css.
      for (const r of theme) {
        for (const sel of r.selectors) {
          const subject = sel.split(/[ >+~]/).pop();
          if (/\.shell(?![\w-])/.test(subject) && sel !== ".shell" && r.decls["max-width"]) throw new Error(`${css}: ${sel} sets the shell's max-width, which would beat css/layout.css`);
        }
        for (const prop of ["--ff-shell-laptop", "--ff-shell-wide"]) if (r.decls[prop]) expect(rem(r.decls[prop]), `${css}: ${prop}`).toBeGreaterThanOrEqual(64);
      }
    }
  });

  it("lays out each layout from laptop up: columns, the week and board side by side, one readable column", () => {
    const at1024 = layout.filter((r) => minWidth(r.media) === 1024);
    const find = (sel, prop) => at1024.find((r) => r.selectors.includes(sel) && r.decls[prop]);
    expect(find('.shell[data-layout="columns"] main > .page', "columns").decls.columns).toBe("2");
    expect(find('.shell[data-layout="wide"] .week', "grid-template-columns").decls["grid-template-columns"]).toBe("repeat(7, minmax(0, 1fr))");
    expect(find(".board", "overflow-x").decls["overflow-x"]).toBe("visible");
    expect(find('.shell[data-layout="single"] main > .page', "max-width")).toBeTruthy();
  });

  it("sets the nav in the shell's rail column from laptop up, and leaves it a tab bar below", () => {
    const shell = layout.find((r) => minWidth(r.media) === 1024 && r.selectors.includes(".shell") && r.decls["grid-template-columns"]);
    expect(shell.decls["grid-template-columns"]).toBe("[rail] var(--ff-rail, 14rem) [content] minmax(0, 1fr)");
    expect(layout.find((r) => r.selectors.includes(".shell > *")).decls["grid-column"]).toBe("content");
    const rail = layout.filter((r) => r.selectors.some((s) => s.startsWith(".shell > .tabbar")));
    const nav = rail.find((r) => r.selectors.includes(".shell > .tabbar"));
    expect(nav.decls["grid-column"]).toBe("rail");
    expect(nav.decls.position).toBe("sticky");
    expect(rail.find((r) => r.selectors.includes(".shell > .tabbar ul")).decls["flex-direction"]).toBe("column");
    expect(rail.find((r) => r.selectors.includes(".shell > .tabbar .rail-areas")).decls.display).toBe("block");
    // Only from laptop up; below it the Areas list stays hidden.
    for (const r of rail) expect(minWidth(r.media), r.selectors.join(", ")).toBeGreaterThanOrEqual(1024);
    expect(layout.find((r) => !r.media && r.selectors.includes(".rail-areas")).decls.display).toBe("none");
  });

  it("keeps every theme's tab bar on a phone and a tablet, and dresses its side rail from laptop up", () => {
    for (const css of T) {
      const theme = rules(source(css));
      // Rules for the nav itself, not its links.
      const tabbar = theme.filter((r) => r.selectors.some((s) => /(^|[\s>])\.tabbar$/.test(s)));
      // The tab bar: fixed to the bottom, with no rule below laptop size that undoes it.
      expect(tabbar.some((r) => !r.media && r.selectors.includes(".tabbar") && r.decls.position === "fixed" && r.decls.bottom === "0"), `${css}: the tab bar`).toBe(true);
      for (const r of tabbar) {
        if (minWidth(r.media) >= 1024) continue;
        expect(r.decls.position ?? "fixed", `${css}: ${r.selectors.join(", ")} below laptop`).toBe("fixed");
      }
      // The rail: the theme's own look, only from laptop up, beating layout.css.
      const rail = theme.filter((r) => r.selectors.some((s) => s.startsWith("html .shell > .tabbar")));
      expect(rail.some((r) => r.selectors.includes("html .shell > .tabbar a")), `${css}: the rail's links`).toBe(true);
      expect(rail.some((r) => r.selectors.some((s) => s.includes('[aria-current="page"]'))), `${css}: the rail's current link`).toBe(true);
      expect(rail.some((r) => r.selectors.includes("html .shell > .tabbar .rail-head")), `${css}: the Areas heading`).toBe(true);
      for (const r of rail) expect(minWidth(r.media), `${css}: ${r.selectors.join(", ")}`).toBeGreaterThanOrEqual(1024);
    }
  });

  it("spans the rail over the top bar, every notice and the screen, so a third notice opens no gap", () => {
    const at1024 = layout.filter((r) => minWidth(r.media) === 1024);
    const nav = at1024.find((r) => r.selectors.includes(".shell > .tabbar") && r.decls["grid-row"]);
    expect(nav.decls["grid-row"], "every row, however many").toBe("1 / -1");
    expect(at1024.find((r) => r.selectors.includes(".shell > main") && r.decls["grid-row"]).decls["grid-row"], "the screen in the last row").toBe("-2 / -1");
    const rows = at1024.find((r) => r.selectors.includes(".shell") && r.decls["grid-template-rows"]).decls["grid-template-rows"];
    const m = /^repeat\((\d+), auto\) 1fr$/.exec(rows);
    expect(m, rows).toBeTruthy();
    // The top bar and the notices: two today, room for more than three.
    expect(Number(m[1])).toBeGreaterThanOrEqual(1 + 3);
  });

  it("gives every theme's sub-tabs the background their edge shades need", () => {
    for (const css of T) expect(rules(source(css)).some((r) => r.selectors.includes("html .seg") && r.decls["--ff-seg-bg"]), css).toBe(true);
  });

  it("keeps the chosen theme's check readable in forced colors, which would paint its disc and stroke the same", () => {
    const forced = rules(source("css/theme-picker.css")).filter((r) => r.media === "@media (forced-colors: active)");
    const disc = 'html[data-ff-theme] body .theme-pick[aria-pressed="true"] .theme-check';
    const of = (sel) => forced.find((r) => r.selectors.includes(sel))?.decls;
    // The system's pair, not the theme's colors, which may not show on the system's page.
    expect(of(disc)).toMatchObject({ "forced-color-adjust": "none", background: "Highlight", "border-color": "Highlight" });
    expect(of(`${disc} svg`)).toEqual({ color: "HighlightText" });
  });

  it("stops every theme's animations for reduced motion, with a rule that outranks them", () => {
    for (const css of T) {
      const theme = rules(source(css));
      const stops = theme.filter((r) => /prefers-reduced-motion:\s*reduce/.test(r.media) && /^none\b/.test(r.decls.animation ?? ""));
      const all = stops.some((r) => r.selectors.includes("*") && r.decls.animation === "none !important");
      // Without one rule over everything, a selector is stopped by the same selector.
      const stopped = new Set(stops.flatMap((r) => r.selectors));
      const animated = theme.filter((r) => !/reduced-motion/.test(r.media) && r.decls.animation && r.decls.animation !== "none").flatMap((r) => r.selectors);
      expect(animated.length, css).toBeGreaterThan(0);
      expect(all ? [] : animated.filter((s) => !stopped.has(s)), css).toEqual([]);
    }
  });

  it("makes the dark bar's controls and the app's small buttons 44 px tap targets", () => {
    const tall = (sel) => layout.some((r) => !r.media && r.selectors.includes(sel) && r.decls["min-height"] === "44px");
    for (const sel of [".proto-banner a", ".proto-banner button", ".btn-sm", ".seg a", ".level-pick button", ".topbar .back", ".section-head > a"]) expect(tall(sel), sel).toBe(true);
  });

  it("grows a Task's tick to a 44 px tap area in every theme, counted from inside its border", () => {
    const inset = parseFloat(layout.find((r) => r.selectors.includes(".tick::after")).decls.inset);
    for (const css of T) {
      const tick = rules(source(css)).find((r) => !r.media && r.selectors.includes(".tick")).decls;
      const inside = parseFloat(tick.width) - 2 * parseFloat(tick.border);
      expect(inside - 2 * inset, css).toBeGreaterThanOrEqual(44);
    }
  });

  it("breaks a word too long for its line, but lets no neighbor squeeze a button or badge apart", () => {
    const wraps = (sel) => layout.find((r) => !r.media && r.selectors.includes(sel) && r.decls["overflow-wrap"])?.decls["overflow-wrap"];
    for (const sel of [".shell", ".sheet"]) expect(wraps(sel), sel).toBe("anywhere");
    for (const sel of [".btn", ".badge", ".seg", ".level-pick", ".tabbar"]) expect(wraps(sel), sel).toBe("break-word");
  });

  it("never hyphenates, so a short word like library moves to the next line whole", () => {
    for (const css of ["css/layout.css", ...T]) expect(rules(source(css)).filter((r) => r.decls.hyphens).map((r) => r.selectors), css).toEqual([]);
  });

  it("keeps a gap between the screen list's groups in every theme", () => {
    for (const css of T) {
      const list = rules(source(css)).find((r) => !r.media && r.selectors.includes("#screens"));
      expect(list?.decls.display, css).toBe("flex");
      expect(parseFloat(list.decls.gap), css).toBeGreaterThanOrEqual(20);
    }
  });
});

describe("each screen's layout", () => {
  let added = [];
  function track(target) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, "addEventListener").mockImplementation((type, fn, opts) => {
      added.push([target, type, fn, opts]);
      add(type, fn, opts);
    });
  }
  function loadApp() {
    history.replaceState(null, "", "/forte-family/app.html#/");
    Object.defineProperty(document, "currentScript", { configurable: true, get: () => ({ getAttribute: (n) => (n === "data-page" ? "app" : null) }) });
    try { new Function(source("js/themes.js"))(); } finally { delete document.currentScript; }
    for (const file of APP) new Function(source(file))();
    window.FF.rerender();
  }
  function show(hash) {
    history.replaceState(null, "", "/forte-family/app.html" + hash);
    window.FF.rerender();
    return document.querySelector("#root .shell");
  }

  /* jsdom has no matchMedia. This one answers the rail's query from
     media.rail, and crossRail() changes it and tells app.js, as a browser
     does when the window crosses 1024px. */
  const RAIL = "(min-width: 1024px)";
  let media;
  function crossRail(on) {
    media.rail = on;
    for (const fn of media.listeners) fn({ matches: on, media: RAIL });
  }

  beforeEach(() => {
    document.head.innerHTML = '<meta name="theme-color" content="" />';
    document.body.innerHTML = '<div id="root"></div><div id="toast"></div>';
    window.FF = {};
    window.scrollTo = () => {};
    Element.prototype.scrollIntoView = () => {}; // the chat screen's; jsdom has none
    media = { rail: false, listeners: [] };
    window.matchMedia = (q) => ({
      media: q,
      get matches() { return q === RAIL && media.rail; },
      addEventListener(type, fn) { if (q === RAIL && type === "change") media.listeners.push(fn); },
      removeEventListener() {},
    });
    track(document);
    track(window);
    loadApp();
  });
  afterEach(() => {
    for (const [target, type, fn, opts] of added) target.removeEventListener(type, fn, opts);
    added = [];
    vi.restoreAllMocks();
    delete window.matchMedia;
    localStorage.clear();
    history.replaceState(null, "", "/");
  });

  it("names a known layout on the shell of every screen, and bare on the signed-out ones", () => {
    for (const group of window.FF.SCREENS) {
      for (const [path] of group.items) {
        const shell = show("#" + path);
        const want = group.group === "Signed out" ? ["bare"] : LAYOUTS;
        expect(want, path).toContain(shell.getAttribute("data-layout"));
      }
    }
  });

  it("lays out Home as a dashboard, the week and the board wide, and a form in one column", () => {
    expect(show("#/").getAttribute("data-layout")).toBe("dashboard");
    expect(show("#/calendar").getAttribute("data-layout")).toBe("wide");
    expect(show("#/tasks/board?id=pj1").getAttribute("data-layout")).toBe("wide");
    expect(show("#/chores").getAttribute("data-layout")).toBe("columns");
    expect(show("#/training/log").getAttribute("data-layout")).toBe("single");
    expect(show("#/health/reports/doc1").getAttribute("data-layout"), "a route with an id in its path").toBe("columns");
  });

  it("marks where Home's blocks go, and the Member rows whose buttons fold under a long name", () => {
    show("#/");
    const page = document.querySelector("main > .page");
    const where = [...page.children].filter((el) => /home-/.test(el.className)).map((el) => el.querySelector("h2").firstChild.textContent.trim() + ":" + /home-(main|side|areas)/.exec(el.className)[1]);
    expect(where).toEqual(["Waiting for you:main", "Today:side", "Next workout:side", "Areas:areas"]);
    show("#/family");
    const rows = document.querySelectorAll('ul[aria-label="Members"] > li');
    expect([...rows].every((li) => li.classList.contains("member-row"))).toBe(true);
  });

  it("draws every empty state with the shared hook: an icon, then its line of text", () => {
    const empties = () => [...document.querySelectorAll("#root main .empty")];
    show("#/family/theme");
    const [none] = empties();
    expect(none.classList.contains("empty-state")).toBe(true);
    expect(none.querySelector(":scope > .empty-icon[aria-hidden='true'] > svg")).toBeTruthy();
    expect(none.querySelector(":scope > .empty-text").textContent).toBe("Nobody yet: everyone has the Family's theme.");
    // Every screen, as a Parent, a Child and a Child with no sign-in, with
    // the lists emptied so each screen shows its empty states.
    const db = window.FF.db;
    for (const k of ["chores", "rewards", "purchases", "proposals", "confirmed", "workouts", "connections"]) db[k] = [];
    db.pointsHistory = {};
    db.calendar.events = [];
    // The icon is the screen's Area's, or the one that names what is missing.
    const drawnAs = (name) => { const t = document.createElement("div"); t.innerHTML = window.FF.ui.icon(name, 22); return t.innerHTML; };
    for (const [path, text, icon] of [
      ["/", "Nothing on the calendar today.", "calendar"],
      ["/proposals", "Nothing is waiting.", "proposals"],
      ["/proposals", "You and your Agent have proposed nothing.", "proposals"],
      ["/chores", "Nothing to confirm.", "chores"],
      ["/chores/rewards", "No Rewards yet.", "star"],
      ["/chores/rewards", "No Points yet.", "star"],
      ["/training", "No Workouts yet.", "training"],
      ["/training/connections", "None yet. A Connection brings your Workouts in from another service.", "link"],
      ["/family/theme", "Nobody yet: everyone has the Family's theme.", "palette"],
    ]) {
      show("#" + path);
      const el = empties().find((e) => e.textContent === text);
      expect(el, `${path}: ${text}`).toBeTruthy();
      expect(el.querySelector(".empty-icon").innerHTML, `${path}: ${text}`).toBe(drawnAs(icon));
    }
    let seen = 0;
    for (const viewer of ["m1", "m3", "m5"]) {
      db.viewerId = viewer;
      for (const group of window.FF.SCREENS) {
        if (group.group === "Signed out") continue;
        for (const [path] of group.items) {
          show("#" + path);
          for (const el of empties()) {
            seen++;
            expect(el.classList.contains("empty-state"), path).toBe(true);
            expect(el.querySelectorAll(":scope > .empty-icon > svg"), path).toHaveLength(1);
            expect(el.querySelector(":scope > .empty-text").textContent.trim(), path).not.toBe("");
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(10);
  });

  /* The page's sheets as they stand at one width, for getComputedStyle: jsdom
     resolves the cascade but not media queries, so only the rules that hold
     at that width go in. */
  function dress(theme, width) {
    // A media list holds when one of its queries does.
    const holds = (media) => !/prefers-/.test(media) && media.split(",").some((q) => width >= minWidth(q) && width <= Number((/max-width:\s*([\d.]+)px/.exec(q) || [])[1] || Infinity));
    document.head.querySelectorAll("style").forEach((s) => s.remove());
    for (const css of [theme.css, "css/layout.css", "css/theme-picker.css"]) {
      const style = document.createElement("style");
      style.textContent = rules(source(css)).filter((r) => holds(r.media) && !r.selectors[0].startsWith("@"))
        .map((r) => `${r.selectors.join(", ")} { ${Object.entries(r.decls).map(([k, v]) => `${k}: ${v}`).join("; ")} }`).join("\n");
      document.head.appendChild(style);
    }
  }

  it("sets Home in full rows on a laptop and wider, so no column ends before the other, in every theme", () => {
    const col = (el) => getComputedStyle(el).getPropertyValue("grid-column");
    const FULL = "1 / -1";
    // [who, width, what waits, the blocks beside it]
    const want = [
      ["m1", 1440, FULL, ["auto", "auto"]], // Today beside the next workout
      ["m1", 1920, "auto", ["auto", "auto"]], // all three in one row
      ["m3", 1440, "auto", ["auto"]], // no Program: their Chores beside Today
      ["m3", 1920, "auto", ["auto"]],
    ];
    for (const t of window.FF.themes.list) {
      window.FF.themes.setFamily(t.id);
      for (const [who, width, main, sides] of want) {
        window.FF.db.viewerId = who;
        show("#/");
        dress(t, width);
        const page = document.querySelector("main > .page");
        const label = `${t.name}, ${who}, ${width}px`;
        expect(col(page.querySelector(".home-main")), label).toBe(main);
        expect([...page.querySelectorAll(".home-side")].map(col), label).toEqual(sides);
        const tracks = getComputedStyle(page).getPropertyValue("grid-template-columns");
        const columns = /repeat\(2/.test(tracks) ? (/^repeat/.test(tracks) ? 2 : 3) : tracks.match(/minmax/g).length;
        expect(columns, `${label}: ${tracks}`).toBe((main === "auto" ? 1 : 0) + sides.length);
        expect(col(page.querySelector(".home-areas")), label).toBe(FULL);
        expect(getComputedStyle(page.querySelector(".home-side")).alignSelf, label).toBe("stretch");
      }
    }
  });

  it("stretches Home's blocks to one height, but not an empty state or a block beside a long list", () => {
    window.FF.db.viewerId = "m3";
    const chore = window.FF.db.chores.find((c) => c.status === "open" && c.assigneeId === null);
    const events = window.FF.db.calendar.events;
    // [Chores, whether today has Events, whether the Chores and Today fill the row]
    const cases = [[2, true, [true, true]], [4, true, [true, true]], [5, true, [false, false]], [0, true, [false, true]], [2, false, [true, false]]];
    for (const t of window.FF.themes.list) {
      window.FF.themes.setFamily(t.id);
      for (const [n, busy, want] of cases) {
        window.FF.db.chores = Array.from({ length: n }, (_, i) => ({ ...chore, id: `c-${i}` }));
        window.FF.db.calendar.events = busy ? events : [];
        show("#/");
        dress(t, 1440);
        const fills = [".home-main", ".home-side"].map((s) => getComputedStyle(document.querySelector(s).lastElementChild).flexGrow === "1");
        expect(fills, `${t.name}, ${n} Chores, ${busy ? "with" : "no"} Events`).toEqual(want);
      }
    }
  });

  it("fills every row of Home's Areas, however many tiles the viewer has", () => {
    window.FF.db.viewerId = "m1";
    for (const t of window.FF.themes.list) {
      window.FF.themes.setFamily(t.id);
      for (const width of [390, 640, 820, 1024, 1440, 1920]) {
        for (let n = 9; n >= 1; n--) {
          // Drawn anew each time: jsdom keeps an element's style as it was.
          show("#/");
          dress(t, width);
          const grid = document.querySelector(".grid-areas");
          expect(grid.children).toHaveLength(9);
          while (grid.children.length > n) grid.firstElementChild.remove();
          const tracks = getComputedStyle(grid).getPropertyValue("grid-template-columns");
          const columns = tracks === "1fr 1fr" ? 2 : Number(/repeat\((\d)/.exec(tracks)[1]);
          const rows = [columns];
          for (const tile of grid.children) {
            const wide = { "": 1, auto: 1, "span 2": 2, "1 / -1": columns }[getComputedStyle(tile).getPropertyValue("grid-column")];
            if (rows.at(-1) + wide > columns) rows.push(0);
            rows[rows.length - 1] += wide;
          }
          expect(rows.every((filled) => filled === columns), `${t.name}, ${width}px, ${n} tiles in ${columns} columns, rows of ${rows.slice(1).join(" + ")}`).toBe(true);
          // Five columns at 1024px are narrower than a tile's "planned" badge.
          if (width === 1024) expect(columns, `${t.name}, 1024px, ${n} tiles`).toBeLessThanOrEqual(4);
        }
      }
    }
    // 216 Homes: more than the default 5 s on a busy machine.
  }, 30_000);

  it("lays a last Area alone on its row across the whole row on a phone, in every theme", () => {
    window.FF.db.viewerId = "m1";
    for (const t of window.FF.themes.list) {
      window.FF.themes.setFamily(t.id);
      show("#/");
      dress(t, 390);
      const tiles = document.querySelectorAll(".grid-areas > .area-tile");
      expect(tiles, "two columns leave the ninth alone").toHaveLength(9);
      const last = getComputedStyle(tiles[8]);
      expect(last.getPropertyValue("grid-column"), t.name).toBe("1 / -1");
      expect(last.display, `${t.name}: the icon beside the words`).toBe("grid");
    }
  });

  it("puts a Member's buttons under the name where Family's rows are narrow, so a name never breaks, in every theme", () => {
    window.FF.db.viewerId = "m1";
    for (const t of window.FF.themes.list) {
      window.FF.themes.setFamily(t.id);
      show("#/family");
      for (const width of [390, 1024, 1279]) {
        dress(t, width);
        const buttons = document.querySelector(".list > li.member-row > .btn-col");
        expect(getComputedStyle(buttons.parentElement).getPropertyValue("flex-wrap"), `${t.name} at ${width}`).toBe("wrap");
        expect(getComputedStyle(buttons).getPropertyValue("flex-basis"), `${t.name} at ${width}`).toBe("100%");
        expect(getComputedStyle(buttons).getPropertyValue("flex-direction"), `${t.name} at ${width}`).toBe("row");
      }
      dress(t, 1280);
      expect(getComputedStyle(document.querySelector(".list > li.member-row")).getPropertyValue("flex-wrap"), `${t.name} at 1280`).not.toBe("wrap");
    }
  });

  it("keeps Fridge Door's days slim up to a wide screen, so a word like Thanksgiving fits its day", () => {
    window.FF.db.viewerId = "m1";
    const fridge = window.FF.themes.list.find((t) => t.id === "fridge-door");
    window.FF.themes.setFamily(fridge.id);
    show("#/calendar");
    for (const width of [1024, 1280, 1440]) {
      dress(fridge, width);
      const event = getComputedStyle(document.querySelector(".ev"));
      const sides = (style) => parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      expect(sides(event) + sides(getComputedStyle(document.querySelector(".day:has(.ev)"))), `at ${width}`).toBeLessThanOrEqual(21);
    }
  });

  it("puts a row's planned badge under its words on the smallest phones in Rooms and Fridge Door, whose badges leave the words no room", () => {
    window.FF.db.viewerId = "m1";
    for (const t of window.FF.themes.list.filter((x) => ["rooms", "fridge-door"].includes(x.id))) {
      window.FF.themes.setFamily(t.id);
      show("#/more");
      dress(t, 320);
      const badge = document.querySelector(".list a.row > .badge-planned");
      expect(getComputedStyle(badge.parentElement).display, t.name).toBe("grid");
      expect(getComputedStyle(badge).getPropertyValue("grid-row"), t.name).toBe("2");
    }
  });

  it("keeps a list's empty line beside its icon in every theme, not at the row's far end", () => {
    window.FF.db.calendar.events = [];
    for (const t of window.FF.themes.list) {
      window.FF.themes.setFamily(t.id);
      show("#/");
      dress(t, 390);
      const row = document.querySelector("#root main li.empty-state");
      expect(getComputedStyle(row).display, t.name).toBe("flex");
      expect(getComputedStyle(row).justifyContent, t.name).toBe("flex-start");
    }
  });

  it("gives the Theme picker's rows and cards the same insets in every theme, whatever its buttons look like", () => {
    for (const t of window.FF.themes.list) {
      window.FF.themes.setFamily(t.id);
      show("#/theme");
      const btn = document.querySelector(".theme-pick");
      dress(t, 1440);
      const card = getComputedStyle(btn);
      expect([card.paddingTop, card.paddingLeft, card.marginLeft, card.width, card.borderTopWidth], `${t.name}, laptop`).toEqual(["16px", "16px", "0px", "100%", "0px"]);
      expect(parseFloat(getComputedStyle(btn.closest("ul")).paddingLeft), `${t.name}: the cards line up with the page`).toBe(0);
      // On a phone the list or its row insets the pictures and the check.
      dress(t, 390);
      const inset = [btn, btn.parentElement, btn.closest("ul")].reduce((n, el) => n + parseFloat(getComputedStyle(el).paddingLeft || 0), 0);
      expect(inset, `${t.name}, phone`).toBeGreaterThanOrEqual(12);
    }
  });

  it("draws one nav in the shell: the tabs, then the Areas behind More, with an Area current in the rail", () => {
    const current = () => [...document.querySelectorAll('.tabbar a[aria-current="page"]')].map((a) => a.textContent.replace(/\d+$/, ""));
    const shell = show("#/health");
    expect(document.querySelectorAll("#root .tabbar")).toHaveLength(1);
    const tabs = [...shell.querySelectorAll(".tabbar > ul > li > a")].map((a) => a.querySelector("span").textContent);
    expect(tabs).toEqual(["Home", "Chores", "Training", "Proposals", "More"]);
    const areas = [...shell.querySelectorAll(".tabbar .rail-areas a")].map((a) => a.textContent);
    expect(areas).toEqual(["Health", "Calendar", "Tasks", "Food", "Meetings", "Notes"]);
    // The tab bar shows no Areas, so More stays current there.
    expect(current()).toEqual(["More", "Health"]);
    media.rail = true;
    show("#/health/trends");
    expect(current()).toEqual(["Health"]);
    show("#/family");
    expect(current(), "a screen in no Area").toEqual(["More"]);
    show("#/chores");
    expect(current()).toEqual(["Chores"]);
  });

  it("lists in the rail only the Areas the viewer may open: a Child with no sign-in yet sees four", () => {
    const railAreas = () => [...document.querySelectorAll("#root .tabbar .rail-areas a")].map((a) => a.textContent);
    const current = () => [...document.querySelectorAll('#root .tabbar a[aria-current="page"]')].map((a) => a.textContent.replace(/\d+$/, ""));
    media.rail = true;
    window.FF.db.viewerId = "m5"; // Wren: Health, Training and Notes off
    show("#/");
    expect(railAreas()).toEqual(["Calendar", "Tasks", "Food", "Meetings"]);
    // On a screen of an Area turned off for them, More stays the current link.
    show("#/health");
    expect(current()).toEqual(["More"]);
    window.FF.db.viewerId = "m3"; // Juniper: every Area
    show("#/");
    expect(railAreas()).toEqual(["Health", "Calendar", "Tasks", "Food", "Meetings", "Notes"]);
  });

  it("moves the current link when the window crosses the rail's width, and keeps the screen and what was typed in it", () => {
    const current = () => [...document.querySelectorAll('#root .tabbar a[aria-current="page"]')].map((a) => a.textContent.replace(/\d+$/, ""));
    show("#/notes/edit");
    const main = document.querySelector("#root main");
    const field = main.querySelector("input, textarea");
    field.value = "Half-typed note";
    field.focus();
    // The tab bar shows no Areas, so More is current there too.
    expect(current()).toEqual(["More", "Notes"]);
    crossRail(true);
    expect(current()).toEqual(["Notes"]);
    expect(document.querySelector("#root main"), "the same screen, not drawn again").toBe(main);
    expect(field.value).toBe("Half-typed note");
    expect(document.activeElement).toBe(field);
    crossRail(false);
    expect(current()).toEqual(["More", "Notes"]);
    expect(field.value).toBe("Half-typed note");
  });

  // What a keyboard and a screen reader meet, in document order.
  const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";
  const focusOrder = () => [...document.querySelectorAll(`#root :is(${FOCUSABLE})`)];

  it("puts the skip link first and the nav before the screen, on every screen", () => {
    for (const group of window.FF.SCREENS) {
      for (const [path] of group.items) {
        show("#" + path);
        const order = focusOrder();
        expect(order[0].textContent, path).toBe("Skip to content");
        if (group.group === "Signed out") continue;
        const main = document.querySelector("#root main");
        const nav = document.querySelector('#root nav[aria-label="Main"]');
        // The nav's links come before anything inside the screen.
        expect(nav.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING, path).toBeTruthy();
        const firstInMain = order.findIndex((el) => main.contains(el));
        const lastInNav = order.findLastIndex((el) => nav.contains(el));
        if (firstInMain >= 0) expect(lastInNav, path).toBeLessThan(firstInMain);
      }
    }
  });

  it("moves focus to the screen from the skip link, without leaving the screen", () => {
    show("#/chores");
    const skip = focusOrder()[0];
    skip.focus();
    skip.click();
    expect(document.activeElement).toBe(document.querySelector("#root main"));
    expect(location.hash).toBe("#/chores");
    expect(document.querySelector("#root main h1, #root main .page-head")).toBeTruthy();
    show("#/signin");
    focusOrder()[0].click();
    expect(document.activeElement.matches("#root main.bare-main")).toBe(true);
    expect(location.hash).toBe("#/signin");
  });
});
