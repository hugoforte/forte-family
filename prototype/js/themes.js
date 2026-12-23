/* Themes: four looks for the same app (Sticker Chart, Rooms, Family Binder,
   Fridge Door). Every Member picks their own on the Theme screen; a Parent
   sets the Family's default, which a Member who has not picked gets, and so
   do the signed-out screens and the screen list. Each theme has light and
   dark, chosen with the sun/moon button in the dark bar and kept per theme.

   One set of screens serves all four: a theme is a stylesheet (with its
   fonts and icon) under themes/<id>/, plus the few marks app.js and the
   screens draw only for it (FF.themes.current().id). Loaded in <head>: it
   writes the right stylesheet before the page paints, and app.js calls
   sync() on every render, so View as and the Theme screen switch at once.

   Kept in this browser like the rest of the prototype's state, under its own
   key (ff-prototype-themes-v1), which Reset leaves alone:
   { family: "<theme id>", members: { "<member id>": "<theme id>" } }. */
(function () {
  "use strict";
  var FF = (window.FF = window.FF || {});
  var KEY = "ff-prototype-themes-v1";
  var APP_KEY = "ff-prototype-v1"; // js/data.js: the viewer's id, before data.js runs
  var DEFAULT = "sticker-chart";
  // The screens with nobody signed in, which app.js marks bare.
  var SIGNED_OUT = ["/signin", "/not-a-member", "/sign-in-reset", "/link-failed"];

  var SUN_B = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON_B = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>';

  /* letter: the design's letter before it became a theme, which names its
     light/dark key and its old address (designs/<letter>/). The toggle's
     inner markup is each theme's own; its CSS shows the sun or the moon. */
  var THEMES = [
    {
      id: "sticker-chart", letter: "a", name: "Sticker Chart",
      blurb: "Chunky ink-outlined stickers on warm grid paper, one color per Area.",
      css: "themes/sticker-chart/css/sticker-chart.css", icon: "themes/sticker-chart/icon.svg", preview: "themes/sticker-chart/preview.png", previewDark: "themes/sticker-chart/preview-dark.png",
      fonts: ["themes/sticker-chart/fonts/fraunces.woff2", "themes/sticker-chart/fonts/atkinson-hyperlegible-next.woff2"],
      color: { light: "#211b14", dark: "#0b0907" },
      toggle: { cls: "theme-toggle", inner: function () {
        return '<svg class="i-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>' +
          '<svg class="i-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>';
      } }
    },
    {
      id: "rooms", letter: "b", name: "Rooms",
      blurb: "The app as a house: each Area is a room with its own color and sign.",
      css: "themes/rooms/css/rooms.css", icon: "themes/rooms/icon.svg", preview: "themes/rooms/preview.png", previewDark: "themes/rooms/preview-dark.png", fonts: [],
      color: { light: "#f7f3ec", dark: "#15130f" },
      // Rooms draws only the icon of the mode a press switches to.
      toggle: { cls: "theme-btn", inner: function (dark) { return dark ? SUN_B : MOON_B; } }
    },
    {
      id: "family-binder", letter: "c", name: "Family Binder",
      blurb: "One binder with a colored tab per Area.",
      css: "themes/family-binder/css/family-binder.css", icon: "themes/family-binder/icon.svg", preview: "themes/family-binder/preview.png", previewDark: "themes/family-binder/preview-dark.png",
      fonts: ["themes/family-binder/fonts/atkinson-next-latin-var.woff2", "themes/family-binder/fonts/fraunces-latin-var.woff2"],
      color: { light: "#251d17", dark: "#0c0907" },
      toggle: { cls: "theme-toggle", inner: function () {
        return '<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6L6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/></svg>' +
          '<svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"/></svg>';
      } }
    },
    {
      id: "fridge-door", letter: "d", name: "Fridge Door",
      blurb: "Every Area has its own color, like magnets on the fridge door.",
      css: "themes/fridge-door/css/fridge-door.css", icon: "themes/fridge-door/icon.svg", preview: "themes/fridge-door/preview.png", previewDark: "themes/fridge-door/preview-dark.png", fonts: [],
      color: { light: "#f6f1ea", dark: "#14110e" },
      toggle: { cls: "theme-toggle", inner: function () {
        return '<svg class="i-moon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>' +
          '<svg class="i-sun" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
      } }
    }
  ];

  function byId(id) {
    return THEMES.find(function (t) { return t.id === id; }) || null;
  }
  // A theme by its id, its old design letter or its name ("b", "Rooms").
  function find(word) {
    var w = String(word == null ? "" : word).trim().toLowerCase();
    return THEMES.find(function (t) { return t.id === w || t.letter === w || t.name.toLowerCase() === w; }) || null;
  }

  /* ----- Who has which theme ----- */
  // This page's choices when saving them failed; otherwise storage is read
  // each time, so a choice made in another tab is not written over.
  var memo = null;
  function read() {
    if (memo) return memo;
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { console.warn("Themes could not be read; using the default.", e); }
    var out = { family: null, members: {} };
    if (s && typeof s === "object") {
      if (byId(s.family)) out.family = s.family;
      if (s.members && typeof s.members === "object") {
        Object.keys(s.members).forEach(function (m) { if (byId(s.members[m])) out.members[m] = s.members[m]; });
      }
    }
    return out;
  }
  function write(s) {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
      memo = null;
    } catch (e) {
      memo = s;
      console.warn("Themes could not be saved; the choice lasts this page only.", e);
    }
  }
  function familyDefault() { return byId(read().family || DEFAULT); }
  // The Member's own pick, or null when they have none.
  function memberChoice(memberId) {
    var id = read().members[memberId];
    return id ? byId(id) : null;
  }
  // The theme a Member sees: their own, else the Family's. No Member (signed
  // out, the screen list) gets the Family's.
  function themeFor(memberId) {
    return (memberId && memberChoice(memberId)) || familyDefault();
  }
  function need(id) {
    var t = byId(id);
    if (!t) throw new Error("No theme " + JSON.stringify(id) + "; the themes are " + THEMES.map(function (x) { return x.id; }).join(", ") + ".");
    return t;
  }
  // themeId null drops the Member's pick, so they follow the Family's again.
  function setMember(memberId, themeId) {
    if (!memberId) throw new Error("setMember needs a Member id.");
    var s = read();
    var next = { family: s.family, members: Object.assign({}, s.members) };
    if (themeId == null) delete next.members[memberId];
    else next.members[memberId] = need(themeId).id;
    write(next);
  }
  function setFamily(themeId) {
    var s = read();
    write({ family: need(themeId).id, members: Object.assign({}, s.members) });
  }

  /* ----- Light or dark, per theme ----- */
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  var modeMemo = {}; // per theme: this page's choice, which wins even when saving it failed
  function modeKey(t) { return "ff-design-" + t.letter + "-theme"; }
  function savedMode(t) {
    if (modeMemo[t.id]) return modeMemo[t.id];
    try {
      var v = localStorage.getItem(modeKey(t));
      return v === "light" || v === "dark" ? v : null;
    } catch (e) { return null; }
  }
  function isDark(t) {
    t = t || applied;
    var s = savedMode(t);
    return s ? s === "dark" : !!(mq && mq.matches);
  }
  function modeButton() {
    var t = applied, dark = isDark(t);
    return '<button type="button" class="' + t.toggle.cls + '" data-theme-toggle aria-label="Dark mode" aria-pressed="' + dark + '" title="Light or dark">' + t.toggle.inner(dark) + "</button>";
  }
  function applyMode() {
    var t = applied, dark = isDark(t);
    root.setAttribute("data-theme", dark ? "dark" : "light");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? t.color.dark : t.color.light);
    Array.prototype.forEach.call(document.querySelectorAll("[data-theme-toggle]"), function (b) {
      b.setAttribute("aria-pressed", String(dark));
      b.className = t.toggle.cls;
      b.innerHTML = t.toggle.inner(dark);
    });
  }
  function toggleMode() {
    var t = applied;
    modeMemo[t.id] = isDark(t) ? "light" : "dark";
    try { localStorage.setItem(modeKey(t), modeMemo[t.id]); } catch (e) { /* storage refused: the choice lasts this page only */ }
    applyMode();
  }

  /* ----- The stylesheet on the page ----- */
  var applied = null;
  var SHEET = "data-ff-theme-css"; // on every theme stylesheet this file adds
  function sheets() { return Array.prototype.slice.call(document.querySelectorAll("link[" + SHEET + "]")); }
  /* Swaps the theme's stylesheet in. The current one (#ff-theme-css) goes in
     after the others, which leave once it has loaded, so the page never shows
     unstyled; a sheet swapped out before it loaded goes then too. If it fails
     to load, the sheet before it stays current, so the next sync() tries
     again. */
  function useStylesheet(t) {
    var old = document.getElementById("ff-theme-css");
    if (old && old.getAttribute("href") === t.css) return;
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = t.css;
    link.setAttribute(SHEET, "");
    link.id = "ff-theme-css";
    if (!old) {
      var first = document.head.querySelector('link[rel="stylesheet"]');
      document.head.insertBefore(link, first);
      return;
    }
    old.removeAttribute("id");
    link.addEventListener("load", function () {
      if (link.id !== "ff-theme-css") return; // swapped out already: the newer sheet tidies up
      sheets().forEach(function (s) { if (s !== link) s.parentNode.removeChild(s); });
    });
    link.addEventListener("error", function () {
      console.error("Theme stylesheet " + t.css + " did not load; keeping the one before it.");
      var wasCurrent = link.id === "ff-theme-css";
      if (link.parentNode) link.parentNode.removeChild(link);
      if (!wasCurrent) return;
      var rest = sheets();
      if (rest.length) rest[rest.length - 1].id = "ff-theme-css";
    });
    old.parentNode.insertBefore(link, old.nextSibling);
  }
  function apply(t) {
    applied = t;
    root.setAttribute("data-ff-theme", t.id);
    useStylesheet(t); // does nothing when t's sheet is already current
    applyMode();
    return t;
  }
  // app.js calls this on every render with the viewer's id, or null on a
  // signed-out screen; it returns the theme the screen is drawn in.
  function sync(memberId) { return apply(themeFor(memberId)); }

  /* ----- First paint ----- */
  function signedOutPath(path) {
    return SIGNED_OUT.some(function (p) { return path === p || path.indexOf(p + "/") === 0; });
  }
  function storedViewer() {
    try {
      var db = JSON.parse(localStorage.getItem(APP_KEY) || "null");
      return db && typeof db.viewerId === "string" ? db.viewerId : "m1";
    } catch (e) { return "m1"; }
  }
  /* An old design's address sends ?theme=<letter or id>. It becomes the
     viewer's own theme only when they have not picked one: a home-screen icon
     saved from an old design opens that address on every launch, and must
     not undo a pick made since. The address loses the query either way,
     keeping the screen. */
  function takeThemeFromAddress(viewerId) {
    var m = /[?&]theme=([^&#]*)/.exec(location.search);
    if (!m) return;
    var word = m[1];
    try { word = decodeURIComponent(word); } catch (e) { /* malformed: matched as written, so no theme */ }
    var t = find(word);
    if (!t) console.warn("No theme " + JSON.stringify(m[1]) + " in the address; keeping the viewer's.");
    else if (!memberChoice(viewerId)) setMember(viewerId, t.id);
    if (history.replaceState) history.replaceState(null, "", location.pathname + location.hash);
  }
  function boot() {
    var script = document.currentScript;
    var page = script && script.getAttribute("data-page");
    var path = location.hash.replace(/^#/, "").split("?")[0] || "/";
    var viewer = null;
    if (page === "app") {
      viewer = storedViewer();
      takeThemeFromAddress(viewer);
      if (signedOutPath(path)) viewer = null;
    }
    var t = themeFor(viewer);
    applied = t;
    root.setAttribute("data-ff-theme", t.id);
    if (document.readyState === "loading" && script) {
      // Written while <head> is parsed, so the first paint has the theme.
      document.write(t.fonts.map(function (f) { return '<link rel="preload" href="' + f + '" as="font" type="font/woff2" crossorigin>'; }).join("") +
        '<link rel="stylesheet" id="ff-theme-css" ' + SHEET + ' href="' + t.css + '">');
    } else {
      useStylesheet(t);
    }
    applyMode();
    document.addEventListener("DOMContentLoaded", applyMode);
  }

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-theme-toggle]");
    if (!b) return;
    e.preventDefault();
    toggleMode();
  });
  if (mq) {
    var onSystem = function () { if (applied && !savedMode(applied)) applyMode(); };
    if (mq.addEventListener) mq.addEventListener("change", onSystem);
    else if (mq.addListener) mq.addListener(onSystem);
  }

  FF.themes = {
    KEY: KEY, DEFAULT: DEFAULT, SIGNED_OUT: SIGNED_OUT, list: THEMES,
    byId: byId, find: find, familyDefault: familyDefault, memberChoice: memberChoice, themeFor: themeFor,
    setMember: setMember, setFamily: setFamily, sync: sync, current: function () { return applied; },
    isDark: isDark, modeButton: modeButton, toggleMode: toggleMode, modeKey: modeKey, signedOutPath: signedOutPath,
    boot: boot
  };
  boot();
})();
