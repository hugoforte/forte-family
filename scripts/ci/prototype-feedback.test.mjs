// @vitest-environment jsdom
// The prototype's feedback tool (prototype/js/feedback.js) runs on a public
// page: it must keep feedback in the browser and send nothing anywhere. It
// keeps one store for all four themes, records on each item the theme it was
// written in, and names that theme on the item in the copied text.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A path, not a URL: under jsdom, URL is jsdom's, which node:fs does not take.
const prototypeDir = join(dirname(fileURLToPath(import.meta.url)), "../../prototype");
const source = (path) => readFileSync(join(prototypeDir, path), "utf8");
const FEEDBACK = source("js/feedback.js");

const network = {};

function load(...files) {
  for (const file of files) new Function(source(file))();
}

function click(el) {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

// Loaded once, as on the page: each load adds its own document listeners.
beforeAll(() => {
  network.fetch = window.fetch = vi.fn();
  network.xhr = window.XMLHttpRequest = vi.fn();
  network.beacon = navigator.sendBeacon = vi.fn();
  network.submit = HTMLFormElement.prototype.submit = vi.fn();
  network.requestSubmit = HTMLFormElement.prototype.requestSubmit = vi.fn();
  network.webSocket = window.WebSocket = vi.fn();
  document.execCommand = vi.fn(() => true);
  window.confirm = vi.fn(() => true);
  Object.defineProperty(document, "currentScript", { configurable: true, get: () => ({ getAttribute: () => "list" }) });
  load("js/themes.js");
  delete document.currentScript;
  load("js/data.js", "js/screens-index.js");
  new Function(FEEDBACK)();
});

// Draws the screen in the theme given, as app.js does on each render.
function inTheme(id) {
  window.FF.themes.setFamily(id);
  window.FF.themes.sync(null);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  inTheme("sticker-chart");
  window.FF.reset();
  document.body.innerHTML =
    '<div id="root"><div class="shell"><main><section class="page">' +
    '<div class="section"><div class="section-head"><h2>Members</h2></div><ul class="cards"><li class="card">Dana</li></ul></div>' +
    '<section class="card"><h2>Worker</h2></section>' +
    '<ul class="list" aria-label="Children"><li>Theo</li></ul>' +
    '<form class="card"><label><span>Name</span><input></label></form>' +
    "</section></main></div></div>";
  window.FF.afterRender("/family", { title: "Family" });
});

afterEach(() => {
  document.body.innerHTML = "";
});

function leave(section, tags, text) {
  click(document.querySelector(`.fb-pill[aria-label^="Feedback on ${section}"]`));
  for (const tag of tags) click([...document.querySelectorAll(".fb-chip")].find((c) => c.textContent === tag));
  document.querySelector(".fb-sheet .fb-text").value = text;
  click(document.querySelector('[data-fb="save"]'));
}

describe("the prototype's feedback tool", () => {
  it("puts one pill on each outermost section or card, none on the cards inside a section, and one Page feedback box", () => {
    const labels = [...document.querySelectorAll(".fb-pill")].map((p) => p.getAttribute("aria-label"));
    expect(labels).toEqual(["Feedback on Members", "Feedback on Worker", "Feedback on Children", "Feedback on Name", "Feedback on page"]);
    expect(document.querySelectorAll(".fb-page")).toHaveLength(1);
    // A list holds only its items: its pill sits just above it.
    expect(document.querySelector('ul[aria-label="Children"]').previousElementSibling.classList.contains("fb-row")).toBe(true);
  });

  it("puts a block's pill in its heading row or beside its heading, so the pill takes no row of its own there", () => {
    const pillOf = (name) => document.querySelector(`.fb-pill[aria-label^="Feedback on ${name}"]`).closest(".fb-row");
    const members = pillOf("Members");
    expect(members.parentElement.classList.contains("section-head"), "in the heading row").toBe(true);
    expect(members.parentElement.lastElementChild, "last in the heading row").toBe(members);
    expect(members.classList.contains("fb-in-head")).toBe(true);
    const worker = pillOf("Worker");
    expect(worker.classList.contains("fb-float"), "pinned beside the heading the card starts with").toBe(true);
    expect(worker.parentElement.classList.contains("fb-host")).toBe(true);
    expect(worker.nextElementSibling.tagName).toBe("H2");
    // Its room is kept by a class of its own: Safari misses a ".fb-float + *".
    expect(worker.nextElementSibling.classList.contains("fb-beside")).toBe(true);
    expect(source("css/feedback.css")).toMatch(/\.fb-host > \.fb-beside \{[^}]*padding-right/);
    expect(pillOf("Children").classList.contains("fb-above"), "a list's pill sits above it").toBe(true);
    const name = pillOf("Name");
    expect(name.className, "a block that starts with a field has its pill above it, like a list").toBe("fb-row fb-above");
    expect(name.nextElementSibling.textContent).toContain("Name");
    // Drawn again, the pills move, not pile up.
    window.FF.afterRender("/family", { title: "Family" });
    expect(document.querySelectorAll(".fb-row")).toHaveLength(4);
  });

  it("puts a folding card's pill above it, so the pill shows while the card is closed", () => {
    document.querySelector("main .page").insertAdjacentHTML("beforeend", '<details class="card"><summary class="row-title">Transcript</summary><p>Dana: hello</p></details>');
    window.FF.afterRender("/meetings/minutes", { title: "Minutes" });
    const card = document.querySelector("details.card");
    const row = document.querySelector('.fb-pill[aria-label^="Feedback on Transcript"]').closest(".fb-row");
    expect(card.open).toBe(false);
    expect(card.contains(row), "outside the card, where a closed card hides nothing").toBe(false);
    expect(card.previousElementSibling).toBe(row);
    expect(row.classList.contains("fb-above")).toBe(true);
  });

  it("keeps a heading row's own link beside its heading, and pins a pill beside a heading only, never beside text", () => {
    document.body.innerHTML =
      '<div id="root"><div class="shell"><main><section class="page">' +
      '<div class="section"><div class="section-head"><h2>Today</h2><a href="#/calendar">Week</a></div><ul class="cards"><li class="card">Swim practice</li></ul></div>' +
      '<section class="card"><dl class="kv"><dt>When</dt><dd>Tomorrow 6:00 PM</dd></dl></section>' +
      '<section class="card"><p class="meta">The Worker was last seen 3 min ago.</p></section>' +
      "</section></main></div></div>";
    window.FF.afterRender("/calendar/event", { title: "Event" });
    const [today, list, text] = document.querySelectorAll(".fb-row");
    // The pill comes after the link, so on a narrow screen it wraps alone.
    const head = document.querySelector(".section-head");
    expect([...head.children].map((el) => el.tagName)).toEqual(["H2", "A", "DIV"]);
    expect(head.lastElementChild).toBe(today);
    // A block that starts with a list of terms or with text has its pill above
    // it, so no line of that text gives up width to it.
    for (const row of [list, text]) {
      expect(row.className).toBe("fb-row fb-above");
      expect(row.nextElementSibling.matches("section.card")).toBe(true);
      expect(row.nextElementSibling.classList.contains("fb-host")).toBe(false);
    }
  });

  it("keeps a list item's pill inside it: a list takes only list items", () => {
    document.body.innerHTML = '<div id="root"><div class="shell"><main><section class="page"><ul class="cards"><li class="card"><p>Feed the cat</p></li></ul></section></main></div></div>';
    window.FF.afterRender("/chores", { title: "Chores" });
    expect([...document.querySelector("ul").children].map((el) => el.tagName)).toEqual(["LI"]);
    expect(document.querySelector("li").firstElementChild.className).toBe("fb-row");
  });

  it("sets a pill above a block in the gap already there, never deeper than any theme's gap, so its tap area covers no neighbor", () => {
    const css = (path) => source(path).replace(/\/\*[\s\S]*?\*\//g, "");
    const pulled = (parent) => Number(new RegExp(`body ${parent} > \\.fb-row\\.fb-above \\{ margin: -(\\d+)px 0; \\}`).exec(css("css/feedback.css"))[1]);
    expect(pulled("\\.page")).toBeGreaterThan(0);
    expect(pulled("\\.form")).toBeGreaterThan(0);
    const themes = [...source("js/themes.js").matchAll(/css: "([^"]+)"/g)].map((m) => m[1]);
    expect(themes).toHaveLength(4);
    for (const theme of themes) {
      // The last rule that sets the gap: a theme's .form may be in a group first.
      const gap = (cls) => Number([...css(theme).matchAll(new RegExp(`(?:^|[},]\\s*)\\.${cls}(?:,[^{}]*)? \\{[^}]*?\\bgap: (\\d+)px`, "g"))].at(-1)[1]);
      expect(gap("page"), `${theme}: .page`).toBeGreaterThanOrEqual(pulled("\\.page"));
      expect(gap("form"), `${theme}: .form`).toBeGreaterThanOrEqual(pulled("\\.form"));
    }
  });

  it("copies the text format agreed with the work page mockup", () => {
    leave("page", [], "Put Children before Parents.");
    leave("Members", ["too long"], "Hide email addresses behind a tap.\nShow them on a tap.");
    leave("Worker", ["like it"], "");
    const text = window.FF.feedback.text(new Date(2026, 11, 22, 14, 5));
    expect(text).toMatch(/^Feedback on ForteFamily prototype\nVersion: 1\nCopied: 2026-12-22 14:05( \S+)?\nItems: 3\n\n/);
    expect(text.split("\n\n").slice(1).join("\n\n")).toBe(
      "## Family (#/family)\n" +
        "- Page [theme: Sticker Chart]: Put Children before Parents.\n" +
        "- Members [too long] [theme: Sticker Chart]: Hide email addresses behind a tap.\n" +
        "  Show them on a tap.\n" +
        "- Worker [like it] [theme: Sticker Chart]\n",
    );
  });

  it("marks where feedback was left, edits and deletes it", () => {
    leave("Members", ["unclear"], "What is a Member?");
    const pill = document.querySelector('.fb-pill[aria-label^="Feedback on Members"]');
    expect(pill.textContent).toBe("Feedback 1");
    expect(pill.classList.contains("has")).toBe(true);
    click(pill);
    click(document.querySelector('.fb-sheet [data-fb="edit"]'));
    document.querySelector(".fb-sheet .fb-text").value = "What is a Member, exactly?";
    click(document.querySelector('[data-fb="save"]'));
    expect(window.FF.feedback.list().map((i) => i.text)).toEqual(["What is a Member, exactly?"]);
    click(document.querySelector('.fb-pill[aria-label^="Feedback on Members"]'));
    click(document.querySelector('.fb-sheet [data-fb="delete"]'));
    expect(window.FF.feedback.list()).toEqual([]);
  });

  it("gives focus back to the block's pill when its sheet closes", () => {
    const pillOf = (name) => document.querySelector(`.fb-pill[aria-label^="Feedback on ${name}"]`);
    for (const close of [
      () => click(document.querySelector('[data-fb="cancel"]')),
      () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
      () => { document.querySelector(".fb-text").value = "Nice"; click(document.querySelector('[data-fb="save"]')); },
    ]) {
      click(pillOf("Worker"));
      expect(document.activeElement.closest(".fb-sheet"), "in the sheet while it is open").toBeTruthy();
      close();
      expect(document.querySelector(".fb-sheet")).toBeNull();
      expect(document.activeElement).toBe(pillOf("Worker"));
    }
  });

  it("opens a sheet with feedback in it at its start, and stays by the item that was changed or deleted", () => {
    const open = () => click(document.querySelector('.fb-pill[aria-label^="Feedback on Worker"]'));
    open();
    expect(document.activeElement.className, "nothing to read: straight to the field").toBe("fb-text");
    click(document.querySelector('[data-fb="cancel"]'));
    for (const n of ["one", "two", "three"]) leave("Worker", [], n);
    open();
    expect(document.activeElement, "not Close, which is below all the items").toBe(document.querySelector(".fb-sheet h2"));

    const press = (what, n) => click(document.querySelectorAll(`.fb-sheet [data-fb="${what}"]`)[n]);
    const at = () => document.activeElement.closest(".fb-item")?.firstElementChild.textContent;
    press("edit", 1);
    expect(document.activeElement.value).toBe("two");
    press("cancel", 0);
    expect(at()).toBe("two");
    press("delete", 1);
    expect(at(), "the item now in its place").toBe("three");
    expect(document.activeElement.className, "the item, not its Delete").toBe("fb-item");
    press("delete", 1);
    expect(at()).toBe("one");
    press("delete", 0);
    expect(document.activeElement, "no field: a phone's keyboard stays down").toBe(document.querySelector(".fb-sheet h2"));
  });

  it("puts no pill inside a link or a block that runs an app action", () => {
    document.querySelector("section.page").insertAdjacentHTML(
      "beforeend",
      '<a class="card" href="#/x"><h2>Tile</h2></a><div data-action="go"><div class="card"><h2>Clickable</h2></div></div>',
    );
    window.FF.afterRender("/family", { title: "Family" });
    const labels = [...document.querySelectorAll(".fb-pill")].map((p) => p.getAttribute("aria-label"));
    expect(labels.some((l) => /Tile|Clickable/.test(l))).toBe(false);
  });

  it("survives saved feedback that is broken or from an older shape", () => {
    localStorage.setItem(
      window.FF.feedback.key(),
      JSON.stringify([null, { id: "a", screen: "/family", section: "Members" }, { id: "b", screen: "/family", tags: "unclear", text: 7 }]),
    );
    window.FF.afterRender("/family", { title: "Family" });
    expect(document.querySelector('.fb-pill[aria-label^="Feedback on Members"]').textContent).toBe("Feedback 1");
    expect(window.FF.feedback.text()).toContain("- Members\n");
  });

  it("refuses to save nothing", () => {
    click(document.querySelector('.fb-pill[aria-label^="Feedback on Worker"]'));
    click(document.querySelector('[data-fb="save"]'));
    expect(document.querySelector(".fb-error").textContent).toBe("Pick a tag or write something.");
    expect(window.FF.feedback.list()).toEqual([]);
  });

  it("keeps feedback through the prototype's Reset, and clears it only on its own button", async () => {
    leave("page", ["wrong order"], "");
    window.FF.reset();
    expect(window.FF.feedback.list()).toHaveLength(1);
    click(document.querySelector('[data-fb="clear"]'));
    await Promise.resolve();
    expect(window.confirm).toHaveBeenCalled();
    expect(window.FF.feedback.list()).toEqual([]);
  });

  it("makes no network call while feedback is left, copied, shared and cleared", async () => {
    navigator.share = vi.fn(() => Promise.resolve());
    window.FF.afterRender("/family", { title: "Family" });
    leave("Members", ["like it"], "Clear.");
    click(document.querySelector('[data-fb="copy"]'));
    click(document.querySelector('[data-fb="share"]'));
    click(document.querySelector('[data-fb="clear"]'));
    await Promise.resolve();
    expect(navigator.share).toHaveBeenCalledWith({ title: "Feedback on ForteFamily prototype", text: expect.stringContaining("- Members [like it] [theme: Sticker Chart]: Clear.") });
    for (const [name, spy] of Object.entries(network)) expect(spy, name).not.toHaveBeenCalled();
    expect(document.querySelectorAll("form"), "only the screen's own form").toHaveLength(1);
    delete navigator.share;
  });

  it("records the theme each item was written in, and names it per item in what it copies", async () => {
    leave("Members", ["unclear"], "In stickers.");
    inTheme("rooms");
    window.FF.afterRender("/family", { title: "Family" });
    expect(document.querySelector('.fb-pill[aria-label^="Feedback on Members"]').textContent, "one store for every theme").toBe("Feedback 1");
    leave("Worker", ["like it"], "In rooms.");
    expect(JSON.parse(localStorage.getItem("ff-prototype-feedback-v2")).map((i) => [i.text, i.theme])).toEqual([
      ["In stickers.", "Sticker Chart"],
      ["In rooms.", "Rooms"],
    ]);
    const text = window.FF.feedback.text();
    expect(text.split("\n")[0]).toBe("Feedback on ForteFamily prototype");
    expect(text).not.toMatch(/design/i);
    expect(text).toContain("- Members [unclear] [theme: Sticker Chart]: In stickers.\n");
    expect(text).toContain("- Worker [like it] [theme: Rooms]: In rooms.\n");
    expect(document.querySelector(".fb-page").textContent).toContain("2 left on all screens.");
    click(document.querySelector('[data-fb="clear"]'));
    await Promise.resolve();
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/^Delete all 2 pieces of feedback on every screen\? This cannot be undone\./));
    expect(window.FF.feedback.list()).toEqual([]);
    for (const [name, spy] of Object.entries(network)) expect(spy, name).not.toHaveBeenCalled();
  });

  it("moves the feedback left under the old per-design keys into the one store once, each with its design's theme", () => {
    const old = (id, text) => ({ id, screen: "/family", screenTitle: "Family", section: "Members", tags: ["unclear"], text, at: 1766400000000 });
    // As PR 57's feedback.js saved it: Current under the first key, each design under its own.
    localStorage.setItem("ff-prototype-feedback-v1", JSON.stringify([old("c1", "Left on Current.")]));
    localStorage.setItem("ff-prototype-feedback-v1-design-b", JSON.stringify([old("b1", "Left on B.")]));
    localStorage.setItem("ff-prototype-feedback-v1-design-d", JSON.stringify([old("d1", "Left on D."), old("d2", "Also on D.")]));
    window.FF.afterRender("/family", { title: "Family" });
    expect(window.FF.feedback.list().map((i) => [i.id, i.theme])).toEqual([
      ["c1", "Current"],
      ["b1", "Rooms"],
      ["d1", "Fridge Door"],
      ["d2", "Fridge Door"],
    ]);
    expect(Object.keys(localStorage).filter((k) => k.startsWith("ff-prototype-feedback")), "the old keys are gone").toEqual(["ff-prototype-feedback-v2"]);
    expect(document.querySelector('.fb-pill[aria-label^="Feedback on Members"]').textContent).toBe("Feedback 4");
    expect(window.FF.feedback.text()).toContain("- Members [unclear] [theme: Rooms]: Left on B.\n");

    // An old tab writing the old key again: merged once more, never twice.
    localStorage.setItem("ff-prototype-feedback-v1-design-b", JSON.stringify([old("b1", "Left on B."), old("b2", "Later on B.")]));
    expect(window.FF.feedback.list().map((i) => i.id)).toEqual(["c1", "b1", "d1", "d2", "b2"]);
    expect(localStorage.getItem("ff-prototype-feedback-v1-design-b")).toBeNull();
  });

  it("leaves old feedback where it is when the one store cannot be saved", () => {
    localStorage.setItem("ff-prototype-feedback-v1-design-a", JSON.stringify([{ id: "a1", screen: "/family", text: "Keep me." }]));
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    let shown;
    try {
      shown = window.FF.feedback.list().map((i) => i.text);
    } finally {
      setItem.mockRestore();
    }
    expect(shown, "still shown and copied while it cannot move").toEqual(["Keep me."]);
    expect(JSON.parse(localStorage.getItem("ff-prototype-feedback-v1-design-a"))[0].text).toBe("Keep me.");
    expect(window.FF.feedback.list().map((i) => [i.text, i.theme]), "moved on the next try").toEqual([["Keep me.", "Sticker Chart"]]);
  });

  it("clears old feedback not moved yet along with the rest, and leaves an old key it could not read", async () => {
    leave("Members", ["unclear"], "New.");
    localStorage.setItem("ff-prototype-feedback-v1-design-a", JSON.stringify([{ id: "a1", screen: "/family", text: "Old." }]));
    localStorage.setItem("ff-prototype-feedback-v1-design-b", "{not json");
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    try {
      expect(window.FF.feedback.list()).toHaveLength(2);
      window.FF.feedback.clear();
    } finally {
      setItem.mockRestore();
    }
    expect(window.FF.feedback.list(), "nothing comes back once storage frees up").toEqual([]);
    expect(localStorage.getItem("ff-prototype-feedback-v1-design-a")).toBeNull();
    expect(localStorage.getItem("ff-prototype-feedback-v1-design-b")).toBe("{not json");
  });

  it("touches nothing when the one store does not read as a list", () => {
    const store = window.FF.feedback.key();
    localStorage.setItem(store, '[{"id":"n1","screen":"/family","text":"Mine"'); // cut short
    localStorage.setItem("ff-prototype-feedback-v1-design-a", JSON.stringify([{ id: "a1", screen: "/family", text: "Old." }]));
    window.FF.feedback.list();
    expect(localStorage.getItem(store)).toBe('[{"id":"n1","screen":"/family","text":"Mine"');
    expect(JSON.parse(localStorage.getItem("ff-prototype-feedback-v1-design-a"))[0].text).toBe("Old.");
  });

  it("keeps an old key that is not a list of items with ids, and moves the rest", () => {
    localStorage.setItem("ff-prototype-feedback-v1-design-a", "{not json");
    localStorage.setItem("ff-prototype-feedback-v1-design-b", JSON.stringify({ items: [] }));
    localStorage.setItem("ff-prototype-feedback-v1-design-c", JSON.stringify([{ id: "c1", screen: "/family", text: "Fine." }, { text: "No id." }]));
    localStorage.setItem("ff-prototype-feedback-v1-design-d", JSON.stringify([{ id: "d1", screen: "/family", text: "Also fine." }]));
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    let first, writes;
    try {
      first = window.FF.feedback.list().map((i) => [i.id, i.theme]);
      window.FF.feedback.list();
      window.FF.feedback.list();
      writes = setItem.mock.calls.length;
    } finally {
      setItem.mockRestore();
    }
    expect(first).toEqual([["c1", "Family Binder"], ["d1", "Fridge Door"]]);
    expect(writes, "saved once, not on every read").toBe(1);
    expect(localStorage.getItem("ff-prototype-feedback-v1-design-a")).toBe("{not json");
    expect(localStorage.getItem("ff-prototype-feedback-v1-design-b")).toBe('{"items":[]}');
    expect(JSON.parse(localStorage.getItem("ff-prototype-feedback-v1-design-c"))).toHaveLength(2);
    expect(localStorage.getItem("ff-prototype-feedback-v1-design-d")).toBeNull();
  });

  it("keeps both when an old id is already in the store with other feedback, and moves each once", () => {
    const item = (text) => ({ id: "x1", screen: "/family", section: "Members", tags: [], text });
    localStorage.setItem(window.FF.feedback.key(), JSON.stringify([{ ...item("In the store."), theme: "Rooms" }]));
    localStorage.setItem("ff-prototype-feedback-v1-design-a", JSON.stringify([item("Edited on A.")]));
    localStorage.setItem("ff-prototype-feedback-v1-design-c", JSON.stringify([item("Edited on A."), item("In the store.")]));
    expect(window.FF.feedback.list().map((i) => [i.id, i.text])).toEqual([
      ["x1", "In the store."],
      ["x1-2", "Edited on A."],
    ]);
    localStorage.setItem("ff-prototype-feedback-v1-design-a", JSON.stringify([item("Edited on A.")]));
    expect(window.FF.feedback.list(), "moved again: nothing new").toHaveLength(2);
  });

  it("refuses to keep feedback on a page without a theme", () => {
    const themes = window.FF.themes;
    delete window.FF.themes;
    try {
      expect(() => window.FF.afterRender("/family", { title: "Family" })).toThrow(/no theme on .*Load js\/themes\.js/);
    } finally {
      window.FF.themes = themes;
    }
    expect(Object.keys(localStorage).filter((k) => k.startsWith("ff-prototype-feedback"))).toEqual([]);
  });

  it("follows dark mode in its own violet look, and keeps every control a 44 px tap target", () => {
    const css = source("css/feedback.css");
    for (const part of [".fb-page", ".fb-sheet", ".fb-face", ".fb-btn", ".fb-item", ".fb-text"]) {
      expect(css, `${part} has a dark variant`).toMatch(new RegExp(`html\\[data-theme="dark"\\] body [^{]*\\${part}(?![\\w-])`));
    }
    for (const control of [".fb-pill", ".fb-btn", ".fb-chip", ".fb-link"]) {
      expect(css, `${control} is 44 px tall`).toMatch(new RegExp(`html body \\${control} \\{[^}]*min-height: 44px`));
    }
  });

  it("holds no way to send in its source, nor does the theme switcher", () => {
    for (const [file, code] of [["js/feedback.js", FEEDBACK], ["js/themes.js", source("js/themes.js")]]) {
      for (const banned of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", ".submit(", "requestSubmit", "<form", "new Image", "import(", "src=", "action="]) {
        expect(code, `${file}: ${banned}`).not.toContain(banned);
      }
    }
  });
});
