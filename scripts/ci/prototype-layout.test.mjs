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
    const page = '.shell[data-layout="columns"] main > .page';
    expect(find(page, "display").decls.display).toBe("grid");
    expect(find(page, "grid-template-columns").decls["grid-template-columns"]).toBe("repeat(2, minmax(0, 1fr))");
    expect(find('.shell[data-layout="wide"] .week', "grid-template-columns").decls["grid-template-columns"]).toBe("repeat(7, minmax(0, 1fr))");
    expect(find(".board", "overflow-x").decls["overflow-x"]).toBe("visible");
    expect(find('.shell[data-layout="single"] main > .page', "max-width")).toBeTruthy();
  });

  it("sets no text columns: Safari cuts a card's shadow over into the next column, or fills one column only", () => {
    for (const css of ["css/layout.css", "css/feedback.css", "css/theme-picker.css", ...T]) {
      for (const r of rules(source(css))) {
        expect(Object.keys(r.decls).filter((p) => /^(columns|column-(count|width|span|fill))$/.test(p)), `${css}: ${r.selectors.join(", ")}`).toEqual([]);
      }
    }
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
    db.calendar.calendars = [];
    db.health.connectors = [];
    db.tasks.projects = [];
    db.food.recipes = [];
    db.food.pantry = [];
    db.exercises = [];
    db.notes = [];
    for (const m of db.meetings.list) Object.assign(m, m.status === "done" ? { actionItems: [] } : { agenda: [] });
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
      ["/notes", "No Notes yet.", "notes"],
      ["/tasks/projects", "No Projects yet.", "tasks"],
      ["/food/recipes", "No Recipes yet.", "food"],
      ["/food/pantry", "Nothing in the Pantry yet.", "food"],
      ["/training/exercises", "No Exercises yet.", "training"],
      ["/calendar/settings", "No calendars yet.", "calendar"],
      ["/health/connections", "Nothing to connect yet.", "link"],
      ["/meetings/agenda?id=mt1", "No Agenda Items yet.", "meetings"],
      ["/meetings/minutes?id=mt2", "No Action Items yet.", "meetings"],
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
          for (const list of document.querySelectorAll("#root main :is(ul, ol)")) expect(list.children.length, `${path}: a list with nothing in it`).toBeGreaterThan(0);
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

  it("lists what has a time in the order of time, and what has none last", () => {
    const { db } = window.FF;
    const titles = (path, block) => {
      show("#" + path);
      const section = [...document.querySelectorAll("#root main .section")].find((s) => s.querySelector("h2")?.textContent.startsWith(block));
      return [...section.querySelectorAll("li .row-title, li .subline:first-child")].map((el) => el.textContent);
    };
    db.viewerId = "m1";
    expect(titles("/", "Today")).toEqual(["Team planning", "Swim practice"]);
    expect(titles("/chores", "Waiting for a Parent")).toEqual(["Take out the recycling", "Make your bed"]);
    expect(titles("/chores", "To do")).toEqual(["Feed the fish", "Empty the dishwasher", "Vacuum the living room", "Practice piano, 20 minutes"]);
    // Newest first: what has happened.
    expect(titles("/chores/rewards", "Points history")).toEqual(["Bought 30 min screen time", "Fold the laundry", "Practice piano, 20 minutes", "Vacuum the living room"]);
    show("#/meetings");
    const past = [...document.querySelectorAll('ul[aria-label="Past Meetings"] a')].map((a) => a.getAttribute("href"));
    const at = (href) => db.meetings.list.find((m) => href.endsWith("=" + m.id)).at;
    expect(past.map(at)).toEqual(past.map(at).sort((a, b) => b - a));
    window.FF.view.healthWho = "m2";
    db.viewerId = "m2";
    expect(titles("/health", "Alerts").map((t) => t.split(" ")[0])).toEqual(["Resting", "LDL"]);
    db.viewerId = "m3";
    expect(titles("/", "Your Chores")).toEqual(["Feed the fish", "Vacuum the living room", "Practice piano, 20 minutes"]);
  });

  it("fills two level columns from laptop up, with what speaks for the whole screen across both", () => {
    // Each block says its own height; jsdom lays nothing out.
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function () { return Number(this.dataset.h || 0); });
    window.FF.routes["/two"] = { title: "Two", layout: "columns", render: () => '<section class="page">' +
      '<div class="page-head" data-h="50"></div><div class="card" id="a" data-h="100"></div><div class="fb-row fb-above" id="pill" data-h="0"></div><div class="card" id="b" data-h="90"></div><div class="card" id="c" data-h="30"></div>' +
      '<div class="proto-note" data-h="40"></div></section>' };
    const theme = window.FF.themes.list[0];
    dress(theme, 1280);
    show("#/two");
    const box = (sel) => {
      const s = document.querySelector(sel).style;
      const [start, span] = s.gridRow.split(" / span ").map(Number);
      return { column: s.gridColumn, start, end: start + span };
    };
    const [head, a, pill, b, c, note] = [".page-head", "#a", "#pill", "#b", "#c", ".proto-note"].map(box);
    expect([head.column, note.column]).toEqual(["1 / -1", "1 / -1"]);
    expect([a.column, pill.column, b.column, c.column], "the pill stays with the block under it").toEqual(["1", "2", "2", "2"]);
    expect(a.start, "the columns start level, under the head").toBe(head.end);
    expect(pill.start).toBe(a.start);
    expect(b.start, "the pill, drawn in the gap, takes no height").toBe(pill.start);
    expect(c.start).toBe(b.end);
    expect(note.start, "below both columns").toBe(Math.max(a.end, c.end));
    // One column on a tablet: nothing is placed.
    dress(theme, 820);
    show("#/two");
    expect(document.querySelector("#b").style.gridRow).toBe("");
  });

  it("keeps each block in its column while the viewer works, and balances them again on a new visit", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function () { return Number(this.dataset.h || 0); });
    let first = 40;
    window.FF.routes["/two"] = { title: "Two", layout: "columns", render: () => '<section class="page">' +
      ["Search", "List", "Form"].map((n, i) => `<div class="card" data-h="${[first, 100, 90][i]}"><h2>${n}</h2></div>`).join("") + "</section>" };
    dress(window.FF.themes.list[0], 1280);
    const columns = () => [...document.querySelectorAll("main > .page > *")].map((el) => el.style.gridColumn);
    show("#/two");
    expect(columns()).toEqual(["1", "1", "2"]);
    first = 300;
    window.FF.rerender();
    expect(columns(), "nobody has touched it yet: a late font may still move a block").toEqual(["1", "2", "2"]);
    first = 40;
    document.body.click();
    window.FF.rerender();
    expect(columns(), "in use").toEqual(["1", "2", "2"]);
    show("#/chores");
    show("#/two");
    expect(columns(), "a new visit").toEqual(["1", "1", "2"]);
  });

  describe("the split between two columns in use", () => {
    let blocks;
    // Each block by its words, with its height; then the column each is in.
    const card = (name, h) => `<div class="card" data-h="${h}"><h2>${name}</h2></div>`;
    const link = (name, h) => `<a class="link-row" href="#/${name}" data-h="${h}">${name}</a>`;
    const columns = () => Object.fromEntries([...document.querySelectorAll("main > .page > *")].map((el) => [el.textContent, el.style.gridColumn]));
    const visit = (...list) => {
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function () { return Number(this.dataset.h || 0); });
      blocks = list;
      window.FF.routes["/two"] = { title: "Two", layout: "columns", render: () => `<section class="page">${blocks.join("")}</section>` };
      dress(window.FF.themes.list[0], 1280);
      show("#/two");
      document.body.click();
    };
    const change = (...list) => { blocks = list; window.FF.rerender(); };

    it("tells rows of links apart, which have no heading", () => {
      visit(card("Members", 100), link("access", 50), link("theme", 50), card("Add", 100));
      expect(columns()).toEqual({ Members: "1", access: "1", theme: "2", Add: "2" });
      window.FF.rerender();
      expect(columns()).toEqual({ Members: "1", access: "1", theme: "2", Add: "2" });
    });

    it("holds when the block that heads the right column goes, or is the only one there", () => {
      visit(card("Fridge", 60), card("Freezer", 60), card("Pantry", 60), card("Add", 60));
      expect(columns()).toEqual({ Fridge: "1", Freezer: "1", Pantry: "2", Add: "2" });
      change(card("Fridge", 60), card("Freezer", 200), card("Add", 60));
      expect(columns()).toEqual({ Fridge: "1", Freezer: "1", Add: "2" });
      change(card("Fridge", 60), card("Freezer", 200));
      expect(columns()).toEqual({ Fridge: "1", Freezer: "1" });
      change(card("Fridge", 60), card("Freezer", 200), card("Pantry", 60));
      expect(columns(), "one that comes back").toEqual({ Fridge: "1", Freezer: "1", Pantry: "2" });
    });

    it("holds when the block that heads the right column gets another heading, or a row goes before it", () => {
      visit(card("Waiting", 100), card("To do", 100), card("Add a Chore", 200));
      expect(columns()).toEqual({ Waiting: "1", "To do": "1", "Add a Chore": "2" });
      change(card("Waiting", 20), card("To do", 20), card("Change a Chore", 200));
      expect(columns()).toEqual({ Waiting: "1", "To do": "1", "Change a Chore": "2" });
      change(card("To do", 20), card("Change a Chore", 200), card("Points", 200));
      expect(columns()).toEqual({ "To do": "1", "Change a Chore": "2", Points: "2" });
    });

    it("holds when a notice across both columns goes or comes between the blocks", () => {
      const all = [card("Scan", 50), card("Fridge", 60), card("Freezer", 60), card("Pantry", 60), card("Garage", 60)];
      const notice = '<p class="notice" data-h="40">Expires soon</p>';
      const held = { Scan: "1", Fridge: "1", Freezer: "1", Pantry: "2", Garage: "2" };
      visit(all[0], notice, ...all.slice(1));
      expect(columns()).toEqual({ ...held, "Expires soon": "1 / -1" });
      change(...all);
      expect(columns()).toEqual(held);
      change(all[0], notice, ...all.slice(1));
      expect(columns()).toEqual({ ...held, "Expires soon": "1 / -1" });
    });

    it("balances the blocks again when the left column has none left", () => {
      visit(card("Waiting", 200), card("Add", 100), card("Points", 100));
      expect(columns()).toEqual({ Waiting: "1", Add: "2", Points: "2" });
      change(card("Add", 100), card("Points", 100));
      expect(columns()).toEqual({ Add: "1", Points: "2" });
    });
  });

  it("prints a two-column screen as one column: its rows are measured for the window, not the paper", () => {
    const grid = rules(source("css/layout.css")).filter((r) => r.selectors.some((s) => s.startsWith('.shell[data-layout="columns"] main > .page')));
    expect(grid.length).toBeGreaterThan(0);
    for (const r of grid) expect(r.media, r.selectors.join(", ")).toContain("@media screen");
  });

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
        // The avatar and its gap are 50 to 54 px; the first button's words start there too.
        const inset = [buttons, buttons.firstElementChild].reduce((n, el) => n + parseFloat(getComputedStyle(el).paddingLeft), 0);
        expect(inset, `${t.name} at ${width}: the words line up with the name`).toBeGreaterThanOrEqual(50);
        expect(inset, `${t.name} at ${width}: the words line up with the name`).toBeLessThanOrEqual(54);
      }
      dress(t, 1280);
      expect(getComputedStyle(document.querySelector(".list > li.member-row")).getPropertyValue("flex-wrap"), `${t.name} at 1280`).not.toBe("wrap");
    }
  });

  it("sets a Member's two buttons side by side where they stand beside the name, in every theme", () => {
    window.FF.db.viewerId = "m1";
    for (const t of window.FF.themes.list) {
      window.FF.themes.setFamily(t.id);
      show("#/family");
      for (const width of [820, 1280, 1920]) {
        dress(t, width);
        expect(getComputedStyle(document.querySelector(".list > li.member-row > .btn-col")).getPropertyValue("flex-direction"), `${t.name} at ${width}`).toBe("row");
      }
    }
  });

  it("shows the same toggle icon in every theme: the mode a press switches to", () => {
    for (const t of window.FF.themes.list) {
      window.FF.themes.setFamily(t.id);
      show("#/");
      dress(t, 1280);
      // Each drawing's own shape: the sun has a disc and rays, the moon neither.
      const shown = () => [document.documentElement.getAttribute("data-theme"),
        ...[...document.querySelectorAll("[data-theme-toggle] svg")].filter((s) => getComputedStyle(s).display !== "none").map((s) => (s.querySelector("circle") ? "sun" : "moon"))];
      expect(shown(), t.name).toEqual(["light", "moon"]);
      window.FF.themes.toggleMode();
      expect(shown(), t.name).toEqual(["dark", "sun"]);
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

  describe("focus, though an action draws the screen again", () => {
    const button = (action, id) => document.querySelector(`#root [data-action="${action}"]${id ? `[data-id="${id}"]` : ""}`);
    const settled = () => new Promise((r) => setTimeout(r));
    async function press(el) { el.focus(); el.click(); await settled(); }
    const focused = () => { const el = document.activeElement; return [el.dataset.action || el.tagName, el.dataset.id].filter(Boolean).join(" "); };
    beforeEach(() => { window.FF.db.viewerId = "m1"; });

    it("stays on the control that was pressed, on the new drawing of it", async () => {
      show("#/tasks/task?id=t1");
      const tick = document.querySelector('#root [data-action="toggleSub"][data-i="1"]') || document.querySelector('#root [data-action="toggleSub"]');
      expect(tick, "a Task with Subtasks").toBeTruthy();
      await press(tick);
      expect(tick.isConnected).toBe(false);
      expect(document.activeElement.dataset).toMatchObject({ action: "toggleSub", i: tick.dataset.i });
    });

    it("stays in the field a form was sent from, so the next one can be typed", async () => {
      show("#/tasks/task?id=t1");
      const field = document.querySelector('#root form[data-submit="addSub"] input');
      field.focus();
      field.value = "Buy tape";
      field.closest("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await settled();
      const now = document.activeElement;
      expect(now).not.toBe(field);
      expect([now.name, now.value, now.closest("form").dataset.submit]).toEqual(["t", "", "addSub"]);
    });

    it("moves to the same button of the next row when the row is gone, and to a control still there after the last one", async () => {
      show("#/chores");
      await press(button("confirmChore", "c5"));
      expect(focused()).toBe("confirmChore c4");
      await press(button("confirmChore", "c4"));
      expect(document.activeElement, "never the page's body").not.toBe(document.body);
      expect(document.activeElement.dataset.action, "nor a Confirm of another list").not.toBe("confirmChore");
    });

    it("moves to a form an action opens, and back to its button when it closes", async () => {
      show("#/chores");
      await press(button("openEditChore", "c1"));
      expect(document.activeElement.matches('form[data-submit="editChore"]')).toBe(true);
      await press(button("cancelEditChore"));
      expect(focused()).toBe("openEditChore c1");
    });

    it("goes back to the button that asked, whichever answer its question gets", async () => {
      show("#/family");
      const reset = button("resetSignIn");
      reset.focus();
      reset.click();
      document.querySelector(".sheet [data-cancel]").click();
      await settled();
      expect(document.activeElement).toBe(reset);
      const remove = button("removeMember", "m4");
      remove.focus();
      remove.click();
      document.querySelector(".sheet [data-ok]").click();
      await settled();
      expect(button("removeMember", "m4")).toBeNull();
      expect(document.activeElement, "the next Member's row, not their Remove").toBe(button("removeMember", "m5").closest("li"));
    });

    const row = () => document.activeElement.closest("li, .board-card, fieldset").textContent;
    it("lands on the row, never on another row's button that takes something away", async () => {
      show("#/food/pantry");
      const [first, second] = document.querySelectorAll('#root [data-action="useUp"]');
      const next = second.closest("li").querySelector(".row-title").textContent;
      await press(first);
      expect([document.activeElement.tagName, row().startsWith(next)]).toEqual(["LI", true]);

      show("#/training/log?program=1");
      const removes = () => [...document.querySelectorAll("#root fieldset")].map((f) => [...f.querySelectorAll('[data-action="draftRemoveSet"]')]);
      const last = removes()[0].length;
      await press(removes()[0][last - 1]);
      expect(document.activeElement, "the last Set of the same Exercise").toBe(removes()[0][last - 2].closest("li"));
      await press(document.querySelectorAll('#root [data-action="draftRemoveEx"]')[2]);
      expect(document.activeElement, "the Exercise now last").toBe(document.querySelectorAll("#root fieldset")[1]);
    });

    it("follows what the button moved or changed, not the row that took its place", async () => {
      show("#/meetings/agenda?id=mt1");
      const up = (item) => document.querySelector(`#root [data-action="agendaMove"][data-item="${item}"]`);
      await press(up("ag3"));
      expect(document.activeElement).toBe(up("ag3"));
      await press(up("ag3"));
      expect(up("ag3"), "at the top it cannot go up").toBeNull();
      expect([document.activeElement.tagName, row()]).toEqual(["LI", expect.stringContaining("Screen time")]);
      expect(window.FF.db.meetings.list[0].agenda.map((a) => a.id)).toEqual(["ag3", "ag1", "ag2", "ag4", "ag5"]);

      show("#/tasks/board?id=pj1");
      const right = document.querySelector('#root [aria-label="Move right"]');
      const id = right.dataset.id;
      await press(right);
      expect([document.activeElement.getAttribute("aria-label"), document.activeElement.dataset.id]).toEqual(["Move right", id]);
      await press(document.activeElement);
      expect(document.activeElement, "in the last section, its card").toBe(button("moveTask", id).closest(".board-card"));

      show("#/health/connections");
      const connect = button("hConnect");
      await press(connect);
      expect(document.activeElement).toBe(button("hDisconnect", connect.dataset.id).closest("li"));
    });

    it("keeps to the same button of the rows left: Approve never becomes Decline", async () => {
      show("#/proposals");
      const approve = () => [...document.querySelectorAll('#root [data-action="decide"][data-approve="1"]')];
      await press(approve().at(-1));
      expect(document.activeElement).toBe(approve().at(-1));
    });

    it("goes to the block, with its empty note, when its last row is gone", async () => {
      show("#/chores/rewards");
      while (button("give")) await press(button("give"));
      expect(document.activeElement.matches(".section")).toBe(true);
      expect(document.activeElement.textContent).toContain("Nothing to give.");
    });

    it("runs an action once for an Enter held down, but leaves it to a text of many lines", () => {
      show("#/notes/edit");
      const held = (el) => { const e = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; };
      expect(held(document.querySelector('#root button[type="submit"]'))).toBe(true);
      expect(held(document.querySelector("#root textarea"))).toBe(false);
    });

    it("takes no focus on another screen, or when nothing had it", async () => {
      show("#/chores");
      button("confirmChore").focus();
      show("#/family");
      expect(document.activeElement).toBe(document.body);
      window.FF.rerender();
      expect(document.activeElement).toBe(document.body);
    });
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
