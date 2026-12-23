// @vitest-environment jsdom
// The prototype's themes (prototype/js/themes.js): every Member picks their
// own on the Theme screen, a Parent sets the Family's default for who has not
// picked and for the signed-out screens, and View as shows each Member's own.
// Each theme keeps its own light or dark choice, which must still switch when
// the browser refuses to save it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A path, not a URL: under jsdom, URL is jsdom's, which node:fs does not take.
const prototypeDir = join(dirname(fileURLToPath(import.meta.url)), "../../prototype");
const source = (path) => readFileSync(join(prototypeDir, path), "utf8");
const KEY = "ff-prototype-themes-v1";
const APP = ["js/data.js", "js/ui.js", "js/app.js", "js/screens-built.js", "js/screens-planned.js", "js/screens-index.js"];

// Listeners each load adds, removed after each test so one test's scripts
// do not answer the next one's clicks.
let added = [];
function track(target) {
  const add = target.addEventListener.bind(target);
  vi.spyOn(target, "addEventListener").mockImplementation((type, fn, opts) => {
    added.push([target, type, fn, opts]);
    add(type, fn, opts);
  });
}

// themes.js as app.html loads it, in <head>, then the app's scripts.
function loadThemes(page = "app") {
  Object.defineProperty(document, "currentScript", { configurable: true, get: () => ({ getAttribute: (n) => (n === "data-page" ? page : null) }) });
  try {
    new Function(source("js/themes.js"))();
  } finally {
    delete document.currentScript;
  }
}
function loadApp(hash = "#/") {
  history.replaceState(null, "", "/forte-family/app.html" + hash);
  loadThemes("app");
  for (const file of APP) new Function(source(file))();
  window.FF.rerender();
}
function show(hash) {
  history.replaceState(null, "", "/forte-family/app.html" + hash);
  window.FF.rerender();
}
const drawn = () => ({
  theme: document.documentElement.getAttribute("data-ff-theme"),
  css: document.getElementById("ff-theme-css").getAttribute("href"),
});
const saved = () => JSON.parse(localStorage.getItem(KEY));
const click = (el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
const settle = () => new Promise((r) => setTimeout(r, 0));
async function pick(id) {
  click(document.querySelector(`.theme-pick[data-theme-id="${id}"]`));
  await settle();
}
async function viewAs(memberId) {
  click(document.querySelector(".viewas"));
  await settle();
  click(document.querySelector(`[data-pick="${memberId}"]`));
  await settle();
}

beforeEach(() => {
  document.head.innerHTML = '<meta name="theme-color" content="" />';
  document.body.innerHTML = '<div id="root"></div><div id="toast"></div>';
  document.documentElement.removeAttribute("data-theme");
  window.FF = {};
  window.scrollTo = () => {};
  window.confirm = () => true;
  track(document);
  track(window);
});

afterEach(() => {
  for (const [target, type, fn, opts] of added) target.removeEventListener(type, fn, opts);
  added = [];
  vi.restoreAllMocks();
  localStorage.clear();
  history.replaceState(null, "", "/");
});

describe("a Member's theme", () => {
  it("draws each Member in their own theme, the Family's for who has none and on signed-out screens, and switches with View as", async () => {
    loadApp("#/");
    window.FF.themes.setFamily("family-binder");
    window.FF.themes.setMember("m1", "rooms");
    window.FF.themes.setMember("m3", "fridge-door");
    window.FF.rerender();
    expect(drawn()).toEqual({ theme: "rooms", css: "themes/rooms/css/rooms.css" });
    await viewAs("m3");
    expect(drawn()).toEqual({ theme: "fridge-door", css: "themes/fridge-door/css/fridge-door.css" });
    expect(document.querySelector(".family-mark").getAttribute("src"), "Fridge Door's own family mark").toBe("themes/fridge-door/icon.svg");
    await viewAs("m4");
    expect(drawn().theme).toBe("family-binder");
    show("#/link-failed");
    expect(drawn().theme).toBe("family-binder");
    await viewAs("m1");
    expect(drawn().theme, "on a signed-out screen, whoever views").toBe("family-binder");
    show("#/");
    expect(drawn().theme).toBe("rooms");
    expect(saved()).toEqual({ family: "family-binder", members: { m1: "rooms", m3: "fridge-door" } });
  });

  it("starts as the Family's default, and is saved with the Member they pick it as", async () => {
    loadApp("#/theme");
    expect(drawn()).toEqual({ theme: "sticker-chart", css: "themes/sticker-chart/css/sticker-chart.css" });
    expect(document.querySelector('.theme-pick[aria-pressed="true"]').textContent).toContain("Sticker Chart");
    expect(document.querySelector("main").textContent).toContain("You have not picked one, so you have the Family's theme, Sticker Chart.");

    await pick("rooms");
    expect(saved()).toEqual({ family: null, members: { m1: "rooms" } });
    expect(drawn()).toEqual({ theme: "rooms", css: "themes/rooms/css/rooms.css" });
    expect(document.querySelector(".status-msg").textContent).toBe("Your theme is Rooms.");
    expect(document.querySelector('.theme-pick[aria-pressed="true"]').getAttribute("data-theme-id")).toBe("rooms");

    show("#/more");
    expect(document.querySelector('a.row[href="#/theme"]').textContent).toContain("Rooms");
  });

  it("follows the Family's default when the Member has not picked, and on the signed-out screens", async () => {
    loadApp("#/theme");
    await pick("rooms"); // Dana's own
    show("#/family/theme");
    await pick("fridge-door");
    expect(saved()).toEqual({ family: "fridge-door", members: { m1: "rooms" } });
    expect(drawn().theme, "Dana keeps her own").toBe("rooms");
    expect(document.querySelector(".status-msg").textContent).toBe("The Family's theme is Fridge Door.");
    expect(window.FF.db.activity[0].text).toBe("Dana Marlowe set the Family's theme to Fridge Door");

    show("#/signin");
    expect(drawn().theme, "signed out: the Family's").toBe("fridge-door");
    expect(document.querySelector(".signin-logo").getAttribute("src")).toBe("themes/fridge-door/icon.svg");
    show("#/");
    expect(drawn().theme).toBe("rooms");

    await viewAs("m4"); // Theo has not picked
    expect(drawn().theme).toBe("fridge-door");
  });

  it("switches with View as, to each Member's own", async () => {
    loadApp("#/theme");
    await pick("rooms");
    await viewAs("m3");
    show("#/theme");
    const pending = () => window.FF.db.proposals.filter((p) => p.status === "pending").length;
    const before = pending();
    await pick("family-binder");
    expect(saved().members).toEqual({ m1: "rooms", m3: "family-binder" });
    expect(pending(), "a Child's own look needs no Proposal").toBe(before);

    await viewAs("m1");
    expect(drawn()).toEqual({ theme: "rooms", css: "themes/rooms/css/rooms.css" });
    await viewAs("m3");
    expect(drawn()).toEqual({ theme: "family-binder", css: "themes/family-binder/css/family-binder.css" });
    await viewAs("m5"); // Wren, no sign-in, has not picked
    expect(drawn().theme).toBe("sticker-chart");
  });

  it("goes back to the Family's default on Use the Family's theme", async () => {
    loadApp("#/theme");
    await pick("fridge-door");
    click(document.querySelector('[data-action="followFamilyTheme"]'));
    await settle();
    expect(saved()).toEqual({ family: null, members: {} });
    expect(drawn().theme).toBe("sticker-chart");
  });

  it("marks the chosen theme in the picker with its check and badge, and shows each theme in light and in dark", async () => {
    loadApp("#/theme");
    await pick("family-binder");
    const rows = [...document.querySelectorAll(".theme-list > li")];
    expect(rows).toHaveLength(4);
    const chosen = rows.filter((li) => li.classList.contains("is-chosen"));
    expect(chosen).toHaveLength(1);
    const btn = chosen[0].querySelector(".theme-pick");
    expect(btn.getAttribute("data-theme-id")).toBe("family-binder");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.querySelector(".row-main .badge").textContent, "the badge, under the name").toBe("yours");
    for (const li of rows) {
      const t = window.FF.themes.byId(li.querySelector(".theme-pick").getAttribute("data-theme-id"));
      // Every row has the check's ring; only the chosen one is pressed.
      expect(li.querySelector(".theme-check svg")).toBeTruthy();
      expect(li.querySelector(".theme-pick").getAttribute("aria-pressed")).toBe(String(li === chosen[0]));
      const pics = [...li.querySelectorAll(".theme-previews img")].map((img) => img.getAttribute("src"));
      expect(pics, t.name).toEqual([t.preview, t.previewDark]);
      expect(li.querySelector(".theme-previews").getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("lets only Parents set the Family's default", async () => {
    loadApp("#/");
    await viewAs("m3");
    show("#/family/theme");
    expect(document.querySelector(".theme-pick")).toBeNull();
    expect(document.querySelector("main").textContent).toContain("Only Parents set the Family's theme.");
  });

  it("is kept through the prototype's Reset", async () => {
    loadApp("#/theme");
    await pick("rooms");
    window.FF.reset();
    window.FF.rerender();
    expect(drawn().theme).toBe("rooms");
  });

  it("paints the first screen in the viewer's theme from <head>, and the Family's on a signed-out screen", () => {
    localStorage.setItem(KEY, JSON.stringify({ family: "family-binder", members: { m3: "fridge-door" } }));
    localStorage.setItem("ff-prototype-v1", JSON.stringify({ viewerId: "m3" }));
    history.replaceState(null, "", "/forte-family/app.html#/chores");
    loadThemes("app");
    expect(drawn().theme).toBe("fridge-door");
    history.replaceState(null, "", "/forte-family/app.html#/signin/authkit");
    loadThemes("app");
    expect(drawn().theme).toBe("family-binder");
    history.replaceState(null, "", "/forte-family/index.html");
    loadThemes("list");
    expect(drawn().theme, "the screen list").toBe("family-binder");
  });

  it("takes the theme an old design address names as the viewer's own, keeping the screen", () => {
    localStorage.setItem("ff-prototype-v1", JSON.stringify({ viewerId: "m2" }));
    history.replaceState(null, "", "/forte-family/app.html?theme=d#/chores/rewards");
    loadThemes("app");
    expect(saved()).toEqual({ family: null, members: { m2: "fridge-door" } });
    expect(location.search).toBe("");
    expect(location.hash).toBe("#/chores/rewards");
    expect(drawn().theme).toBe("fridge-door");
  });

  it("keeps a Member's own pick when an old design address names another", () => {
    localStorage.setItem("ff-prototype-v1", JSON.stringify({ viewerId: "m1" }));
    localStorage.setItem(KEY, JSON.stringify({ family: null, members: { m1: "rooms" } }));
    history.replaceState(null, "", "/forte-family/app.html?theme=a#/chores");
    loadThemes("app");
    expect(saved().members).toEqual({ m1: "rooms" });
    expect(drawn().theme).toBe("rooms");
    expect(location.search).toBe("");
    expect(location.hash).toBe("#/chores");
  });

  it("drops a malformed ?theme= and still paints the viewer's theme", () => {
    history.replaceState(null, "", "/forte-family/app.html?theme=%E0#/chores");
    loadThemes("app");
    expect(drawn()).toEqual({ theme: "sticker-chart", css: "themes/sticker-chart/css/sticker-chart.css" });
    expect(location.search).toBe("");
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("does not write over a choice made in another tab", () => {
    loadApp("#/");
    window.FF.themes.setMember("m1", "rooms");
    // Another tab: a Parent sets the Family's theme and Theo picks his own.
    localStorage.setItem(KEY, JSON.stringify({ family: "fridge-door", members: { m1: "rooms", m4: "family-binder" } }));
    window.FF.themes.setMember("m1", "sticker-chart");
    expect(saved()).toEqual({ family: "fridge-door", members: { m1: "sticker-chart", m4: "family-binder" } });
  });

  it("refuses a theme that does not exist", () => {
    loadApp("#/");
    expect(() => window.FF.themes.setMember("m1", "neon")).toThrow(/No theme "neon"; the themes are sticker-chart, rooms, family-binder, fridge-door\./);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe("the theme stylesheet", () => {
  const sheets = () => [...document.querySelectorAll('link[rel="stylesheet"]')];
  const hrefs = () => sheets().map((l) => l.getAttribute("href"));
  const sheet = (id) => sheets().find((l) => l.getAttribute("href") === `themes/${id}/css/${id}.css`);
  const fire = (id, type) => sheet(id).dispatchEvent(new Event(type));
  function start() {
    localStorage.setItem(KEY, JSON.stringify({ family: "family-binder", members: { m3: "rooms", m4: "fridge-door" } }));
    loadThemes("list");
  }

  it("leaves one sheet when the newest loads before one it replaced", () => {
    start();
    window.FF.themes.sync("m3"); // Rooms, still loading
    window.FF.themes.sync("m4"); // Fridge Door, cached: loads first
    expect(hrefs(), "the old ones stay until the new one is in").toHaveLength(3);
    fire("fridge-door", "load");
    expect(hrefs()).toEqual(["themes/fridge-door/css/fridge-door.css"]);
    expect(drawn().css).toBe("themes/fridge-door/css/fridge-door.css");
  });

  it("leaves one sheet when they load in order", () => {
    start();
    window.FF.themes.sync("m3");
    window.FF.themes.sync("m4");
    fire("rooms", "load");
    expect(drawn().css).toBe("themes/fridge-door/css/fridge-door.css");
    fire("fridge-door", "load");
    expect(hrefs()).toEqual(["themes/fridge-door/css/fridge-door.css"]);
  });

  it("keeps the sheet before one that fails to load, and tries again on the next render", () => {
    start();
    vi.spyOn(console, "error").mockImplementation(() => {});
    window.FF.themes.sync("m3");
    fire("rooms", "error");
    expect(hrefs()).toEqual(["themes/family-binder/css/family-binder.css"]);
    expect(drawn().css).toBe("themes/family-binder/css/family-binder.css");
    window.FF.themes.sync("m3");
    expect(drawn().css, "tried again").toBe("themes/rooms/css/rooms.css");
    fire("rooms", "load");
    expect(hrefs()).toEqual(["themes/rooms/css/rooms.css"]);
  });
});

describe.each([
  ["sticker-chart", "a"],
  ["rooms", "b"],
  ["family-binder", "c"],
  ["fridge-door", "d"],
])("the %s theme's light or dark toggle", (id, letter) => {
  const MODE = `ff-design-${letter}-theme`;
  function load() {
    localStorage.setItem(KEY, JSON.stringify({ family: id, members: {} }));
    loadThemes("list");
    document.body.innerHTML = window.FF.themes.modeButton();
    return () => document.querySelector("[data-theme-toggle]");
  }
  const shown = () => ({
    theme: document.documentElement.getAttribute("data-theme"),
    pressed: document.querySelector("[data-theme-toggle]").getAttribute("aria-pressed"),
    color: document.querySelector('meta[name="theme-color"]').getAttribute("content"),
  });

  it("switches both ways while storage can be read but refuses writes", () => {
    localStorage.setItem(MODE, "dark");
    const button = load();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    const dark = shown();
    expect(dark).toMatchObject({ theme: "dark", pressed: "true" });

    click(button());
    const light = shown();
    expect(light).toMatchObject({ theme: "light", pressed: "false" });
    expect(light.color, "the browser bar follows").not.toBe(dark.color);

    click(button());
    expect(shown()).toEqual(dark);
    expect(localStorage.getItem(MODE), "the saved choice is untouched").toBe("dark");
  });

  it("saves the choice under the theme's own key when storage works", () => {
    const button = load();
    click(button());
    expect(shown()).toMatchObject({ theme: "dark", pressed: "true" });
    expect(localStorage.getItem(MODE)).toBe("dark");
    expect(Object.keys(localStorage).sort()).toEqual([MODE, KEY].sort());
  });
});
