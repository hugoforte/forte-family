// @vitest-environment jsdom
// The prototype's feedback tool (prototype/js/feedback.js) runs on a public
// page: it must keep feedback in the browser and send nothing anywhere. All
// designs on the site share one origin and this one file, so each design
// must keep its feedback apart and name itself in the copied text.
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
  load("js/data.js", "js/screens-index.js", "js/design.js");
  new Function(FEEDBACK)();
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  window.FF.DESIGN = "Current";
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

  it("copies the text format agreed with the work page mockup", () => {
    leave("page", [], "Put Children before Parents.");
    leave("Members", ["too long"], "Hide email addresses behind a tap.\nShow them on a tap.");
    leave("Worker", ["like it"], "");
    const text = window.FF.feedback.text(new Date(2026, 11, 22, 14, 5));
    expect(text).toMatch(/^Feedback on ForteFamily prototype, design Current\nVersion: 1\nCopied: 2026-12-22 14:05( \S+)?\nItems: 3\n\n/);
    expect(text.split("\n\n").slice(1).join("\n\n")).toBe(
      "## Family (#/family)\n" +
        "- Page: Put Children before Parents.\n" +
        "- Members [too long]: Hide email addresses behind a tap.\n" +
        "  Show them on a tap.\n" +
        "- Worker [like it]\n",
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
    expect(navigator.share).toHaveBeenCalledWith({ title: "Feedback on ForteFamily prototype, design Current", text: expect.stringContaining("- Members [like it]: Clear.") });
    for (const [name, spy] of Object.entries(network)) expect(spy, name).not.toHaveBeenCalled();
    expect(document.querySelectorAll("form"), "only the screen's own form").toHaveLength(1);
    delete navigator.share;
  });

  it("shows Current the feedback left on the live site before there were designs", () => {
    // As main's feedback.js saved it, under the one key it had.
    localStorage.setItem(
      "ff-prototype-feedback-v1",
      JSON.stringify([{ id: "old1", screen: "/family", screenTitle: "Family", section: "Members", tags: ["unclear"], text: "Left before designs.", at: 1766400000000 }]),
    );
    window.FF.afterRender("/family", { title: "Family" });
    expect(window.FF.feedback.list().map((i) => i.text)).toEqual(["Left before designs."]);
    expect(document.querySelector('.fb-pill[aria-label^="Feedback on Members"]').textContent).toBe("Feedback 1");
    expect(document.querySelector(".fb-page").textContent).toContain("1 left on all screens of design Current.");
    window.FF.DESIGN = "A";
    expect(window.FF.feedback.list(), "not shown in another design").toEqual([]);
  });

  it("refuses to keep feedback on a page that does not name its design", () => {
    delete window.FF.DESIGN;
    expect(() => window.FF.afterRender("/family", { title: "Family" })).toThrow(/FF\.DESIGN is not set.*js\/design\.js/);
    expect(Object.keys(localStorage).filter((k) => k.startsWith("ff-prototype-feedback"))).toEqual([]);
  });

  it("keeps each design's feedback apart, and names the design in what it copies", async () => {
    leave("Members", ["unclear"], "On Current.");
    for (const [design, key] of [["A", "ff-prototype-feedback-v1-design-a"], ["B", "ff-prototype-feedback-v1-design-b"]]) {
      window.FF.DESIGN = design;
      window.FF.afterRender("/family", { title: "Family" });
      expect(window.FF.feedback.key()).toBe(key);
      expect(window.FF.feedback.list(), `${design} starts with none`).toEqual([]);
      expect(document.querySelector('.fb-pill[aria-label^="Feedback on Members"]').textContent).toBe("+ Feedback");
      leave("Worker", ["like it"], `On ${design}.`);
      expect(JSON.parse(localStorage.getItem(key)).map((i) => i.text)).toEqual([`On ${design}.`]);
      expect(window.FF.feedback.text().split("\n")[0]).toBe(`Feedback on ForteFamily prototype, design ${design}`);
      expect(window.FF.feedback.text()).not.toContain("On Current.");
    }
    // Clearing one design's feedback leaves the others', and says so.
    expect(document.querySelector(".fb-page").textContent).toContain("1 left on all screens of design B.");
    click(document.querySelector('[data-fb="clear"]'));
    await Promise.resolve();
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/^Delete all 1 pieces of feedback on every screen of design B\? Other designs keep theirs\./));
    expect(window.FF.feedback.list()).toEqual([]);
    window.FF.DESIGN = "A";
    expect(window.FF.feedback.list().map((i) => i.text)).toEqual(["On A."]);
    window.FF.DESIGN = "Current";
    expect(window.FF.feedback.list().map((i) => i.text)).toEqual(["On Current."]);
    expect(Object.keys(localStorage).filter((k) => k.startsWith("ff-prototype-feedback")).sort()).toEqual([
      "ff-prototype-feedback-v1",
      "ff-prototype-feedback-v1-design-a",
    ]);
    for (const [name, spy] of Object.entries(network)) expect(spy, name).not.toHaveBeenCalled();
  });

  it("holds no way to send in its source, nor does the design switcher", () => {
    for (const [file, code] of [["js/feedback.js", FEEDBACK], ["js/design-switcher.js", source("js/design-switcher.js")]]) {
      for (const banned of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", ".submit(", "requestSubmit", "<form", "new Image", "import(", "src=", "action="]) {
        expect(code, `${file}: ${banned}`).not.toContain(banned);
      }
    }
  });
});
