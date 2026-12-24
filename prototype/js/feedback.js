/* Feedback on the prototype itself, not part of the app's design.
   Each card or section gets a "+ Feedback" pill, each screen a "Page
   feedback" box. Feedback stays in this browser (its own localStorage key,
   which the prototype's Reset leaves alone) and is never sent anywhere: it
   leaves only when someone copies it or hands it to the share sheet.
   Each item keeps the theme it was written in (js/themes.js), and "Copy all
   feedback" names it on the item, in the text format agreed with the work
   page mockup (work.hugoforte.com/mockup), so both read the same. Its look
   is in css/feedback.css, apart from the themes'. */
(function () {
  "use strict";
  var FF = (window.FF = window.FF || {});
  var KEY = "ff-prototype-feedback-v2";
  var NAME = "ForteFamily prototype";
  // Before the designs became themes, each kept its feedback under its own
  // key. load() moves it into KEY once, with the theme it was written in,
  // and deletes the old key.
  var OLD_KEYS = [
    ["ff-prototype-feedback-v1", "Current"],
    ["ff-prototype-feedback-v1-design-a", "Sticker Chart"],
    ["ff-prototype-feedback-v1-design-b", "Rooms"],
    ["ff-prototype-feedback-v1-design-c", "Family Binder"],
    ["ff-prototype-feedback-v1-design-d", "Fridge Door"]
  ];
  // The theme the screen is drawn in. Without js/themes.js there is no
  // theme to record, so the tool stops rather than guess one.
  function themeName() {
    var t = FF.themes && FF.themes.current();
    if (!t) throw new Error("feedback.js: no theme on " + location.pathname + ". Load js/themes.js in <head> before js/feedback.js.");
    return t.name;
  }
  function key() { return KEY; }
  var TAGS = ["too long", "unclear", "wrong order", "like it"];
  var PAGE = null; // an item with no section is about the whole screen

  var current = { path: null, title: "" };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function parse(raw) {
    var items = JSON.parse(raw || "[]");
    return Array.isArray(items) ? items : [];
  }
  // Same feedback: the theme it was tagged with aside.
  function sameItem(a, b) {
    return JSON.stringify([a.screen, a.section, a.text, a.tags]) === JSON.stringify([b.screen, b.section, b.text, b.tags]);
  }
  /* Nothing old is lost: a key goes only once every item in it is in KEY,
     saved. A key that does not read as a list of items stays as it is. An id
     already in KEY with other feedback under it keeps both, the old one under
     a free id. A KEY that does not read as a list stops the move, since
     rebuilding it from the old keys would lose what it holds. When the merged
     list cannot be saved, it is returned for this read and the old keys
     stay, so the feedback still shows and the move runs again next read. */
  function migrate() {
    var found = OLD_KEYS.filter(function (k) { return localStorage.getItem(k[0]) != null; });
    if (!found.length) return null;
    var raw = localStorage.getItem(KEY);
    var items = raw == null ? [] : JSON.parse(raw);
    if (!Array.isArray(items)) throw new Error(KEY + " holds " + typeof items + ", not a list.");
    var byId = {};
    items.forEach(function (i) { if (i && typeof i.id === "string") byId[i.id] = i; });
    var added = 0;
    var done = found.filter(function (k) {
      var old;
      try { old = JSON.parse(localStorage.getItem(k[0])); } catch (e) { console.warn("Old feedback under " + k[0] + " could not be read; it stays there.", e); return false; }
      if (!Array.isArray(old)) { console.warn("Old feedback under " + k[0] + " is not a list; it stays there."); return false; }
      var whole = true;
      old.forEach(function (i) {
        if (!i || typeof i !== "object" || typeof i.id !== "string") { whole = false; return; }
        var item = Object.assign({}, i, { theme: typeof i.theme === "string" && i.theme ? i.theme : k[1] });
        for (var n = 1, id = i.id; byId[id]; id = i.id + "-" + ++n) {
          if (sameItem(byId[id], item)) return; // already moved
        }
        item.id = id;
        byId[id] = item;
        items.push(item);
        added++;
      });
      if (!whole) console.warn("Some old feedback under " + k[0] + " has no id; the key stays there.");
      return whole;
    });
    // The old keys go only once the merged list is saved.
    if (added) {
      try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {
        console.warn("Old feedback could not be saved in the one store; it stays under its old keys.", e);
        return items;
      }
    }
    done.forEach(function (k) { localStorage.removeItem(k[0]); });
    return null;
  }

  function load() {
    var unsaved = null;
    try { unsaved = migrate(); } catch (e) { console.warn("Old feedback could not be moved; it stays under its old keys.", e); }
    try {
      var items = unsaved || parse(localStorage.getItem(KEY));
      // Hand-edited or older entries must not break every screen.
      return items.filter(function (i) { return i && typeof i.id === "string" && typeof i.screen === "string"; }).map(function (i) {
        return {
          id: i.id, screen: i.screen, screenTitle: String(i.screenTitle || i.screen),
          section: typeof i.section === "string" ? i.section : PAGE,
          tags: Array.isArray(i.tags) ? i.tags.filter(function (t) { return TAGS.indexOf(t) >= 0; }) : [],
          text: typeof i.text === "string" ? i.text : "", at: Number(i.at) || 0,
          theme: typeof i.theme === "string" ? i.theme : ""
        };
      });
    } catch (e) {
      console.warn("Feedback could not be read; starting with none.", e);
      return [];
    }
  }
  function store(items) {
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {
      console.warn("Feedback could not be saved", e);
      toast("Feedback could not be saved in this browser.");
    }
  }
  function toast(text) { if (FF.ui && FF.ui.toast) FF.ui.toast(text); }
  function confirmIt(question, okText) {
    if (FF.ui && FF.ui.confirm) return FF.ui.confirm(question, okText, true);
    return Promise.resolve(window.confirm(question));
  }

  function itemsFor(path, section) {
    return load().filter(function (i) { return i.screen === path && i.section === section; });
  }

  function save(fields) {
    var items = load();
    var text = String(fields.text || "").trim();
    var tags = TAGS.filter(function (t) { return (fields.tags || []).indexOf(t) >= 0; });
    if (!text && !tags.length) throw new Error("Pick a tag or write something.");
    if (fields.id) {
      var found = items.find(function (i) { return i.id === fields.id; });
      if (!found) throw new Error("That feedback is gone.");
      found.text = text;
      found.tags = tags;
    } else {
      items.push({
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        screen: fields.screen, screenTitle: fields.screenTitle, section: fields.section,
        tags: tags, text: text, at: Date.now(), theme: themeName()
      });
    }
    store(items);
  }
  function remove(id) { store(load().filter(function (i) { return i.id !== id; })); }
  // Clear deletes what load() shows, old keys not moved yet included; an old
  // key that does not read as a list was never shown, so it stays.
  function clear() {
    localStorage.removeItem(KEY);
    OLD_KEYS.forEach(function (k) {
      var old;
      try { old = JSON.parse(localStorage.getItem(k[0])); } catch (e) { return; }
      if (Array.isArray(old)) localStorage.removeItem(k[0]);
    });
  }

  /* ----- The text that "Copy all feedback" gives ----- */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function zoneName(d) {
    try {
      var part = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(d).find(function (p) { return p.type === "timeZoneName"; });
      return part ? part.value : "";
    } catch (e) { return ""; }
  }
  function screenOrder() {
    var order = [];
    (FF.SCREENS || []).forEach(function (g) { g.items.forEach(function (s) { order.push(s[0]); }); });
    return order;
  }
  function text(now) {
    var d = now || new Date();
    var items = load();
    var lines = [
      "Feedback on " + NAME,
      "Version: " + (FF.VERSION == null ? "unknown" : FF.VERSION),
      "Copied: " + d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + (zoneName(d) ? " " + zoneName(d) : ""),
      "Items: " + items.length
    ];
    if (!items.length) return lines.concat(["", "No feedback yet."]).join("\n") + "\n";
    var order = screenOrder();
    var screens = [];
    items.forEach(function (i) { if (screens.indexOf(i.screen) < 0) screens.push(i.screen); });
    screens.sort(function (a, b) {
      var ia = order.indexOf(a), ib = order.indexOf(b);
      if (ia < 0 && ib < 0) return 0;
      if (ia < 0) return 1;
      if (ib < 0) return -1;
      return ia - ib;
    });
    screens.forEach(function (path) {
      var mine = items.filter(function (i) { return i.screen === path; });
      var title = mine[mine.length - 1].screenTitle || path;
      mine.sort(function (a, b) { return (a.section === PAGE ? 0 : 1) - (b.section === PAGE ? 0 : 1) || a.at - b.at; });
      lines.push("", "## " + title + " (#" + path + ")");
      mine.forEach(function (i) {
        var head = "- " + (i.section === PAGE ? "Page" : i.section) + (i.tags.length ? " [" + i.tags.join(", ") + "]" : "") + (i.theme ? " [theme: " + i.theme + "]" : "");
        var body = i.text ? i.text.split(/\r?\n/) : [];
        lines.push(body.length ? head + ": " + body[0] : head);
        body.slice(1).forEach(function (l) { lines.push("  " + l); });
      });
    });
    return lines.join("\n") + "\n";
  }

  /* ----- Pills, the page box and the editor ----- */
  function pill(section, count) {
    var label = section === PAGE ? "page" : section;
    // The button is a 44 px tap target; the pill drawn inside it stays small.
    return '<button type="button" class="fb-pill' + (count ? " has" : "") + '" data-fb="open" data-fb-section="' + esc(section === PAGE ? "" : section) + '" data-fb-page="' + (section === PAGE ? "1" : "") + '" aria-label="Feedback on ' + esc(label) + (count ? ", " + count + " left" : "") + '">' +
      '<span class="fb-face">' + (count ? "Feedback " + count : "+ Feedback") + "</span></button>";
  }

  function words(el, max) {
    var t = el ? el.textContent.replace(/\s+/g, " ").trim() : "";
    return t.length > max ? t.slice(0, max - 1).trim() + "…" : t;
  }
  // A heading or label names the block; a block with neither takes its first
  // words, so the copied text still says which one it was.
  function sectionName(host, n) {
    var label = host.getAttribute("aria-label");
    if (label) return label.trim();
    return words(host.querySelector("h1, h2, h3"), 60) || words(host.querySelector("legend, .legend, label > span, .row-title, strong, p"), 40) || words(host, 40) || "Card " + n;
  }

  var HOSTS = ".section, .card, section[aria-label], ul[aria-label], ol[aria-label]";
  // The outermost named blocks of the screen, never one inside another, a
  // link or button (a pill there would also follow it or run its action),
  // the prototype's own notes or this tool's box.
  function hosts(root) {
    var all = Array.prototype.slice.call(root.querySelectorAll(HOSTS));
    return all.filter(function (el) {
      if (el.closest("a, button, [data-action], .proto-note, .fb-page")) return false;
      var up = el.parentElement && el.parentElement.closest(HOSTS);
      return !up || !root.contains(up);
    });
  }

  /* Where a block's pill goes, so it takes no row of its own where it can:
     - at the end of the block's heading row (.section-head), after the
       heading's own link, so on a narrow screen only the pill wraps;
     - beside a heading the block starts with (fb-float: feedback.css pins it
       to the block's top right corner and keeps the heading clear of it and
       tall enough that the pill's tap area ends above the next thing);
     - just above any other block (fb-above): a list, which takes only list
       items, a folding card (<details>), whose closed state shows only its
       summary, and a card that starts with text or a field, whose lines
       would give up width to it. feedback.css sets it in the space already
       there between two blocks;
     - an item of a list keeps it at its top: a list takes only list items. */
  function place(host, row) {
    var first = host.firstElementChild;
    if (first && first.classList.contains("section-head") && first.querySelector(":scope > h2, :scope > h3")) {
      row.classList.add("fb-in-head");
      first.appendChild(row);
      return;
    }
    if (first && /^H[1-3]$/.test(first.tagName)) {
      row.classList.add("fb-float");
      // In a block with padding (a card) the pill sits inside its corner.
      if (parseFloat(getComputedStyle(host).paddingTop) > 4) row.classList.add("fb-inset");
      host.classList.add("fb-host");
      // A class of the heading's own: Safari does not restyle a ".fb-float + *"
      // when the pill goes in before it.
      first.classList.add("fb-beside");
    } else if (host.tagName !== "LI") {
      row.classList.add("fb-above");
      host.parentNode.insertBefore(row, host);
      return;
    }
    host.insertBefore(row, host.firstChild);
  }

  function decorate() {
    var root = document.querySelector("#root main") || document.querySelector("#root .shell");
    if (!root || current.path == null) return;
    Array.prototype.forEach.call(document.querySelectorAll("#root .fb-row, #root .fb-page"), function (el) { el.remove(); });
    var seen = {};
    hosts(root).forEach(function (host, i) {
      var name = sectionName(host, i + 1);
      seen[name] = (seen[name] || 0) + 1;
      if (seen[name] > 1) name += " (" + seen[name] + ")";
      var row = document.createElement("div");
      row.className = "fb-row";
      row.innerHTML = pill(name, itemsFor(current.path, name).length);
      place(host, row);
    });
    var total = load().length;
    var page = itemsFor(current.path, PAGE);
    var box = document.createElement("aside");
    box.className = "fb-page";
    box.setAttribute("aria-label", "Page feedback");
    box.innerHTML = '<div class="fb-page-head"><h2>Page feedback</h2>' + pill(PAGE, page.length) + "</div>" +
      (page.length ? '<ul class="fb-list">' + page.map(itemHtml).join("") + "</ul>" : '<p class="fb-meta">Anything about this screen as a whole.</p>') +
      '<p class="fb-meta">Feedback stays in this browser and is never sent. ' + (total ? total + " left on all screens." : "None left yet.") + "</p>" +
      '<div class="fb-bar"><button type="button" class="fb-btn" data-fb="copy">Copy all feedback</button>' +
      (navigator.share ? '<button type="button" class="fb-btn" data-fb="share">Share</button>' : "") +
      '<button type="button" class="fb-btn fb-danger" data-fb="clear"' + (total ? "" : " disabled") + ">Clear feedback</button></div>";
    root.appendChild(box);
  }

  function itemHtml(i) {
    return '<li class="fb-item"><div>' + (i.tags.length ? '<span class="fb-tags-text">' + esc(i.tags.join(", ")) + "</span> " : "") + esc(i.text) + "</div>" +
      '<div class="fb-item-actions"><button type="button" class="fb-link" data-fb="edit" data-fb-id="' + esc(i.id) + '">Edit</button>' +
      '<button type="button" class="fb-link" data-fb="delete" data-fb-id="' + esc(i.id) + '">Delete</button></div></li>';
  }

  var sheet = null; // { el, section, editing }
  function openSheet(section, editId) {
    closeSheet();
    var label = section === PAGE ? "this page" : section;
    var el = document.createElement("div");
    el.className = "fb-backdrop";
    el.innerHTML = '<div class="fb-sheet" role="dialog" aria-modal="true" aria-label="Feedback on ' + esc(label) + '"></div>';
    document.body.appendChild(el);
    sheet = { el: el, section: section, editing: null };
    drawSheet(editId);
  }
  // `at`: the place of the item just changed or deleted, to go back to.
  function drawSheet(editId, at) {
    var items = itemsFor(current.path, sheet.section);
    var editing = editId ? items.find(function (i) { return i.id === editId; }) : null;
    sheet.editing = editing ? editing.id : null;
    var label = sheet.section === PAGE ? "this page" : sheet.section;
    var tags = editing ? editing.tags : [];
    sheet.el.firstChild.innerHTML =
      "<div><h2>Feedback on " + esc(label) + '</h2><p class="fb-meta">' + esc(current.title) + ". Saved in this browser only; nothing is sent.</p></div>" +
      (items.length ? '<ul class="fb-list">' + items.map(itemHtml).join("") + "</ul>" : "") +
      '<div class="fb-form"><div class="fb-chips" role="group" aria-label="Quick tags">' + TAGS.map(function (t) {
        return '<button type="button" class="fb-chip" data-fb="tag" aria-pressed="' + (tags.indexOf(t) >= 0) + '">' + esc(t) + "</button>";
      }).join("") + "</div>" +
      '<label class="fb-label">' + (editing ? "Change your feedback" : items.length ? "Add more" : "Your feedback") + '<textarea class="fb-text" rows="4">' + esc(editing ? editing.text : "") + "</textarea></label>" +
      '<p class="fb-error" role="alert"></p>' +
      '<div class="fb-bar"><button type="button" class="fb-btn fb-primary" data-fb="save">' + (editing ? "Save changes" : "Save") + "</button>" +
      '<button type="button" class="fb-btn" data-fb="cancel">' + (editing ? "Stop editing" : "Close") + "</button></div></div>";
    if (editing || (!items.length && at === undefined)) { sheet.el.querySelector(".fb-text").focus(); return; }
    // With items to read, focus is on the heading, or on the item in that
    // place, never on a field or a button below them: a phone's keyboard stays
    // down, and the sheet does not scroll away from what there is to read.
    var rows = sheet.el.querySelectorAll(".fb-item");
    var to = (at !== undefined && rows[Math.min(at, rows.length - 1)]) || sheet.el.querySelector("h2");
    to.setAttribute("tabindex", "-1");
    to.focus();
  }
  // The place of an item in the open sheet's list.
  function placeInSheet(id) {
    return itemsFor(current.path, sheet.section).findIndex(function (i) { return i.id === id; });
  }
  function closeSheet() { if (sheet) { sheet.el.remove(); sheet = null; } }
  // Focus goes back to the pill of the block the feedback is on.
  function focusPill(section) {
    var to = Array.prototype.find.call(document.querySelectorAll("#root .fb-pill"), function (p) {
      return section === PAGE ? p.getAttribute("data-fb-page") : p.getAttribute("data-fb-section") === section;
    });
    if (to) to.focus({ preventScroll: true });
  }
  function leaveSheet() {
    var section = sheet.section;
    closeSheet();
    focusPill(section);
  }

  /* ----- Copy and share ----- */
  function fallbackCopy(value) {
    var ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand && document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    return !!ok;
  }
  function showText(value) {
    closeSheet();
    var el = document.createElement("div");
    el.className = "fb-backdrop";
    el.innerHTML = '<div class="fb-sheet" role="dialog" aria-modal="true" aria-label="All feedback"><div><h2>All feedback</h2><p class="fb-meta">This browser would not copy it. Select the text and copy it yourself.</p></div>' +
      '<textarea class="fb-text" rows="12" readonly>' + esc(value) + '</textarea><div class="fb-bar"><button type="button" class="fb-btn" data-fb="cancel">Close</button></div></div>';
    document.body.appendChild(el);
    sheet = { el: el, section: PAGE, editing: null };
    el.querySelector("textarea").select();
  }
  function copyAll() {
    var value = text();
    var done = function (ok) { if (ok) toast("All feedback copied."); else showText(value); };
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(value).then(function () { done(true); }, function () { done(fallbackCopy(value)); });
    }
    done(fallbackCopy(value));
    return Promise.resolve();
  }
  function shareAll() {
    if (!navigator.share) return copyAll();
    return navigator.share({ title: "Feedback on " + NAME, text: text() }).catch(function (e) {
      if (e && e.name !== "AbortError") { console.warn("Share failed", e); copyAll(); }
    });
  }

  /* ----- Events: data-fb, kept apart from the app's data-action ----- */
  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-fb]");
    if (!el) {
      if (sheet && e.target === sheet.el) leaveSheet();
      return;
    }
    e.preventDefault();
    var what = el.getAttribute("data-fb");
    if (what === "open") {
      openSheet(el.getAttribute("data-fb-page") ? PAGE : el.getAttribute("data-fb-section"));
    } else if (what === "tag") {
      el.setAttribute("aria-pressed", el.getAttribute("aria-pressed") === "true" ? "false" : "true");
    } else if (what === "save") {
      var tags = Array.prototype.filter.call(sheet.el.querySelectorAll(".fb-chip"), function (c) { return c.getAttribute("aria-pressed") === "true"; }).map(function (c) { return c.textContent; });
      try {
        save({ id: sheet.editing, screen: current.path, screenTitle: current.title, section: sheet.section, tags: tags, text: sheet.el.querySelector(".fb-text").value });
      } catch (err) {
        sheet.el.querySelector(".fb-error").textContent = err.message;
        return;
      }
      toast(sheet.editing ? "Feedback changed." : "Feedback saved.");
      decorate();
      leaveSheet();
    } else if (what === "cancel") {
      if (sheet.editing) drawSheet(null, placeInSheet(sheet.editing)); else leaveSheet();
    } else if (what === "edit") {
      var item = load().find(function (i) { return i.id === el.getAttribute("data-fb-id"); });
      if (!item) return;
      if (!sheet) openSheet(item.section, item.id); else drawSheet(item.id);
    } else if (what === "delete") {
      var at = sheet && placeInSheet(el.getAttribute("data-fb-id"));
      remove(el.getAttribute("data-fb-id"));
      toast("Feedback deleted.");
      decorate();
      if (sheet) drawSheet(null, at); else focusPill(PAGE);
    } else if (what === "copy") {
      copyAll();
    } else if (what === "share") {
      shareAll();
    } else if (what === "clear") {
      confirmIt("Delete all " + load().length + " pieces of feedback on every screen? This cannot be undone.", "Clear feedback").then(function (ok) {
        if (!ok) return;
        clear();
        toast("Feedback cleared.");
        decorate();
        focusPill(PAGE);
      });
    }
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && sheet) leaveSheet(); });

  // app.js calls this after it draws a screen.
  FF.afterRender = function (path, route) {
    themeName(); // fails on the first screen drawn, not on the first save
    current = { path: path, title: (route && route.title) || path };
    closeSheet();
    decorate();
  };

  FF.feedback = { key: key, TAGS: TAGS, list: load, save: save, remove: remove, clear: clear, text: text };
})();
