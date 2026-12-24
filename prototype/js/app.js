/* ForteFamily prototype: hash router, app shell and event wiring.
   Screens register in FF.routes; buttons name an action in data-action,
   forms a handler in data-submit, selects one in data-change. */
(function () {
  "use strict";
  var FF = window.FF, U = FF.ui, esc = U.esc;
  FF.routes = FF.routes || {};
  FF.actions = FF.actions || {};
  FF.submits = FF.submits || {};
  FF.changes = FF.changes || {};
  FF.flash = {};
  FF.view = {}; // per-screen view state (open forms, filters), not saved

  var TABS = [
    { to: "/", label: "Home", icon: "home", match: function (p) { return p === "/"; } },
    { to: "/chores", label: "Chores", icon: "chores", match: function (p) { return p.indexOf("/chores") === 0; } },
    { to: "/training", label: "Training", icon: "training", match: function (p) { return p.indexOf("/training") === 0; } },
    { to: "/proposals", label: "Proposals", icon: "proposals", match: function (p) { return p === "/proposals"; } },
    { to: "/more", label: "More", icon: "more", match: function (p) { return !TABS.slice(0, 4).some(function (t) { return t.match(p); }); } }
  ];

  function parse() {
    var h = location.hash.replace(/^#/, "") || "/";
    var q = h.indexOf("?");
    var path = q >= 0 ? h.slice(0, q) : h;
    var params = {};
    if (q >= 0) h.slice(q + 1).split("&").forEach(function (kv) { var p = kv.split("="); params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ""); });
    return { path: path, params: params };
  }
  FF.go = function (path) { if (location.hash === "#" + path) render(); else location.hash = path; };
  FF.rerender = function () { render(true); };

  function banner() {
    var v = U.viewer();
    return '<div class="proto-banner" role="note"><span class="tag">Prototype, made-up data</span>' +
      '<button type="button" class="viewas" data-action="viewAsSheet" title="View as another Member" aria-label="Viewing as ' + esc(v.name) + ", " + (v.role === "parent" ? "a Parent" : "a Child") + '. Change">as ' + esc(U.first(v)) + " ▾</button>" +
      '<span class="spacer"></span><a href="index.html">Screens</a><button type="button" data-action="resetData" title="Reset the made-up data">Reset</button>' +
      FF.themes.modeButton() + "</div>";
  }

  /* The Area a path belongs to, named the way each theme's CSS colors it.
     The markup carries all four names, so every theme styles the same
     screens: Sticker Chart reads tone-<x> classes, Rooms data-room, Family
     Binder the shell's data-area, Fridge Door zone z-<x> classes and
     <html data-zone>. A name a theme does not know does nothing in it. */
  var TONES = { "": "home", chores: "chores", training: "training", proposals: "proposals", health: "health", calendar: "calendar", tasks: "tasks", food: "food", meetings: "meetings", notes: "notes", chat: "agent" };
  function toneOf(path) { return TONES[path.split("/")[1] || ""] || "more"; }
  FF.toneOf = toneOf;
  var ROOMS = [["/chores", "chores"], ["/training", "training"], ["/proposals", "proposals"], ["/health", "health"], ["/calendar", "calendar"],
    ["/tasks", "tasks"], ["/food", "food"], ["/meetings", "meetings"], ["/notes", "notes"], ["/chat", "chat"], ["/family", "family"],
    ["/access", "access"], ["/activity", "activity"], ["/notifications", "bell"], ["/backup", "backup"], ["/worker", "worker"], ["/ai-clients", "key"]];
  function roomOf(path, route) {
    if (path === "/" || route.bare) return "home";
    var hit = ROOMS.find(function (r) { return path === r[0] || path.indexOf(r[0] + "/") === 0; });
    return hit ? hit[1] : "more";
  }
  var AREA_PREFIXES = ["chores", "training", "proposals", "health", "calendar", "tasks", "food", "meetings", "notes"];
  function areaOf(path) {
    if (path === "/" || path.indexOf("/signin") === 0) return "home";
    var first = path.split("/")[1] || "";
    return AREA_PREFIXES.indexOf(first) >= 0 ? first : "ink";
  }
  function zoneOf(path) {
    var m = /^\/(chores|training|health|calendar|tasks|food|meetings|notes|chat)/.exec(path);
    if (!m) return "home";
    return m[1] === "chat" ? "agent" : m[1];
  }
  FF.zoneOf = zoneOf;

  // The family name's mark at the top left is each theme's own.
  var HOUSE_MARK = '<span class="family-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M12 17.5s-3-1.8-3-3.9a1.6 1.6 0 013-.8 1.6 1.6 0 013 .8c0 2.1-3 3.9-3 3.9z"/></svg></span>';
  function familyLink(theme) {
    var name = esc(FF.db.family.name);
    if (theme.id === "sticker-chart") return '<a class="family" href="#/"><span class="family-mark tone-home" aria-hidden="true">' + U.icon("home", 20) + "</span>" + name + "</a>";
    if (theme.id === "rooms") return '<a class="family" href="#/">' + HOUSE_MARK + "<span>" + name + "</span></a>";
    if (theme.id === "fridge-door") return '<a class="family" href="#/"><img class="family-mark" src="' + theme.icon + '" alt="" width="28" height="28">' + name + "</a>";
    return '<a class="family" href="#/">' + name + "</a>";
  }

  function header(route, path, theme) {
    var left = route.back
      ? '<a class="back" href="#' + route.back + '"><span aria-hidden="true">‹</span> ' + esc(route.backLabel || "Back") + "</a>"
      : familyLink(theme);
    return '<header class="topbar">' + left + '<div class="right">' +
      '<a class="icon-btn" href="#/chat" title="Talk to your Agent" aria-label="Talk to your Agent">' + U.icon("chat") + "</a>" +
      '<a class="icon-btn" href="#/notifications" title="Notifications" aria-label="Notifications">' + U.icon("bell") + "</a>" +
      '<a class="icon-btn" href="#/signin" title="Sign out" aria-label="Sign out">' + U.icon("signout") + "</a></div></header>";
  }

  function notices() {
    if (!U.isParent()) return "";
    var out = "";
    var s = FF.db.settings;
    if (s.backupStale) {
      var newest = FF.db.backups[0];
      out += '<p class="notice" role="alert">The newest Backup of the Family\'s data is from ' + esc(U.when(newest.at - 2 * 864e5)) + ": the nightly Backups have stopped. Tell whoever looks after the Family's Backups. <a href=\"#/backup\">Backup</a></p>";
    }
    if (s.workerDown) {
      out += '<p class="notice" role="alert">3 pieces of AI Work are waiting: the Worker was last seen ' + esc(U.when(Date.now() - 5 * 3600e3)) + ". Tell whoever looks after the Family's Worker. <a href=\"#/worker\">The Worker</a></p>";
    }
    // Fridge Door sets its notices on a band of their own.
    return out && FF.themes.current().id === "fridge-door" ? '<div class="notices">' + out + "</div>" : out;
  }

  // The Areas behind More, listed in the side rail.
  var RAIL_AREAS = [
    { to: "/health", label: "Health", icon: "health", area: "health" },
    { to: "/calendar", label: "Calendar", icon: "calendar", area: "calendar" },
    { to: "/tasks", label: "Tasks", icon: "tasks", area: "tasks" },
    { to: "/food", label: "Food", icon: "food", area: "food" },
    { to: "/meetings", label: "Meetings", icon: "meetings", area: "meetings" },
    { to: "/notes", label: "Notes", icon: "notes", area: "notes" }
  ];
  var RAIL_QUERY = "(min-width: 1024px)";
  function railShown() { return !!(window.matchMedia && window.matchMedia(RAIL_QUERY).matches); }

  /* The main navigation: one markup for every size and theme. Phone and
     tablet show it as the tab bar; from laptop up css/layout.css sets it in
     the shell's rail column as a side rail, which also lists the Areas
     behind More. There an Area's own link is the current one, not More. */
  function nav(path) {
    var pending = U.isParent() ? FF.db.proposals.filter(function (p) { return p.status === "pending"; }).length : 0;
    var areas = RAIL_AREAS.filter(function (a) { return U.viewerCan(a.area); });
    var inArea = areas.some(function (a) { return path === a.to || path.indexOf(a.to + "/") === 0; });
    // More takes the screen's own zone, as it stands for whichever screen
    // is open behind it.
    function link(t, current, extra) {
      return '<li><a class="tone-' + toneOf(t.to) + (t.to === "/more" ? "" : " zone z-" + zoneOf(t.to)) + '" href="#' + t.to + '" data-room="' + t.icon + '"' +
        (current ? ' aria-current="page"' : "") + ">" + U.icon(t.icon) + "<span>" + t.label + "</span>" + (extra || "") + "</a></li>";
    }
    var tabs = TABS.map(function (t) {
      var dot = t.to === "/proposals" && pending ? '<span class="dot">' + pending + "</span>" : "";
      var current = t.match(path) && !(t.to === "/more" && inArea && railShown());
      return link(t, current, dot);
    }).join("");
    var rail = areas.length ? '<div class="rail-areas"><p class="rail-head" id="rail-areas">Areas</p><ul aria-labelledby="rail-areas">' +
      areas.map(function (a) { return link(a, path === a.to || path.indexOf(a.to + "/") === 0); }).join("") + "</ul></div>" : "";
    return '<nav class="tabbar" aria-label="Main"><ul>' + tabs + "</ul>" + rail + "</nav>";
  }

  /* ----- Focus -----
     Every action draws the whole screen again, so the control that had focus
     is replaced. holdFocus() notes which one it was; giveFocus() finds it on
     the screen drawn next, or the nearest one that makes sense if it is gone. */
  var CONTROLS = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary";
  function controls() { return Array.prototype.slice.call(document.getElementById("root").querySelectorAll(CONTROLS)); }
  function formOf(el) {
    var form = el.closest("form");
    return form ? form.getAttribute("data-submit") + " " + (form.dataset.id || "") : "";
  }
  // What a control is, however often it is drawn. Not its words: they change.
  function signature(el) {
    return JSON.stringify([el.tagName, el.id, el.name || "", el.getAttribute("href"), el.type === "radio" ? el.value : "", formOf(el), Object.keys(el.dataset).sort().map(function (k) { return [k, el.dataset[k]]; })]);
  }
  // The part of the screen a control is in, by its heading: a section, or one
  // Exercise of the Workout form.
  function headOf(block) {
    var head = block && block.querySelector("h2, legend");
    return head ? head.textContent : "";
  }
  function blockOf(el) { return headOf(el.closest(".section, fieldset")); }
  // The same button in every row: Approve is one, Decline another.
  function kindOf(el) {
    return JSON.stringify(Object.keys(el.dataset).sort().filter(function (k) { return ["id", "item", "i", "j"].indexOf(k) < 0; }).map(function (k) { return [k, el.dataset[k]]; }));
  }
  // What a control acts on. A place in a list (data-i) is not a name: another
  // row takes it when a row goes.
  function thingOf(el) { return el.dataset.item || (el.dataset.i === undefined && el.dataset.id) || ""; }
  // Actions that take something away. Focus never lands on such a button of
  // another row, only on the row, so a second press takes nothing more away.
  var REMOVES = /delete|remove|useUp|refund/i;
  // A text field, which opens a phone's keyboard when it gets focus.
  function typedIn(el) { return el.matches("textarea, input:not([type=checkbox]):not([type=radio])"); }
  function holdFocus() {
    var el = document.activeElement;
    if (!el || !el.closest("#root")) return null;
    var all = controls(), key = signature(el), at = all.indexOf(el), action = el.dataset.action;
    var before = all.slice(0, Math.max(at, 0));
    var form = el.closest("form");
    return {
      el: el, key: key, action: action, label: el.getAttribute("aria-label"), thing: thingOf(el), removes: REMOVES.test(action || ""),
      block: blockOf(el), form: formOf(el), formId: form && form.dataset.id,
      before: before.filter(function (b) { return !typedIn(b); }).map(signature),
      forms: all.map(formOf),
      nth: before.filter(function (b) { return signature(b) === key; }).length,
      kind: kindOf(el),
      sameKind: before.filter(function (b) { return kindOf(b) === kindOf(el); }).map(blockOf)
    };
  }
  function giveFocus(was) {
    var all = controls(), keys = all.map(signature);
    function nth(list, n) { return list[Math.min(n, list.length - 1)]; }
    // The row a control is in. Focus on the row itself reads it out and runs
    // nothing on Enter.
    function rowOf(el) { return el && (el.closest("li, .board-card, fieldset, .card") || el); }
    // Its own block, unless that is gone or named anew: a Chore confirmed
    // goes to another list, and focus stays in the list it was confirmed from.
    var block = was.block && Array.prototype.find.call(document.querySelectorAll("#root main .section, #root main fieldset"), function (b) { return headOf(b) === was.block; });
    function inBlock(el) { return !block || blockOf(el) === was.block; }
    // The same control. One that removed the row at its place is another row's now.
    var to = was.removes && !was.thing ? null : nth(all.filter(function (el, i) { return keys[i] === was.key && inBlock(el); }), was.nth);
    // A form the action opened: the form itself, so a phone's keyboard stays down.
    if (!to) {
      var opened = all.find(function (el) { return el.closest("form") && was.forms.indexOf(formOf(el)) < 0; });
      to = opened && opened.closest("form");
    }
    // The form it was in has closed: the button that opens it again.
    if (!to && was.formId && !all.some(function (el) { return formOf(el) === was.form; })) {
      to = all.find(function (el) { return el.dataset.id === was.formId && /^open/.test(el.dataset.action || ""); });
    }
    // What it acted on is still there (moved, connected, reset): the same
    // button of it, else its row.
    if (!to && was.thing) {
      var same = all.filter(function (el) { return thingOf(el) === was.thing && inBlock(el); });
      to = same.find(function (el) { return el.dataset.action === was.action && el.getAttribute("aria-label") === was.label; }) || rowOf(same[0]);
    }
    // Its row is gone: the same button of the row now in that place, or that row.
    if (!to && was.action) {
      to = nth(all.filter(function (el) { return kindOf(el) === was.kind && inBlock(el); }),
        was.sameKind.filter(function (b) { return !block || b === was.block; }).length);
      if (was.removes) to = rowOf(to);
    }
    // No row left: the block, with its empty note.
    if (!to && was.action) to = block;
    // Else the last control before it that is still there, or the screen.
    for (var i = was.before.length - 1; !to && i >= 0; i--) to = all[keys.indexOf(was.before[i])];
    to = to || document.querySelector("#root main");
    if (!to) return;
    if (all.indexOf(to) < 0) to.setAttribute("tabindex", "-1");
    to.focus({ preventScroll: true });
  }
  // A held Enter presses a button again and again. With focus kept, it would
  // go on to the next row, and the next.
  document.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.repeat && !e.target.closest("textarea")) e.preventDefault();
  });

  var lastPath = null, lastShownPath = null;
  // `was`: the control an action was started from, for giveFocus. A dialog
  // takes focus in between, so it is noted before the action runs.
  function render(keepFlash, was) {
    was = was || holdFocus();
    var r = parse();
    var route = FF.routes[r.path] || (FF.dynamicRoute && FF.dynamicRoute(r.path)) || FF.routes["/404"];
    // The viewer's own theme; the Family's default on the signed-out screens.
    var theme = FF.themes.sync(route.bare ? null : FF.db.viewerId);
    if (r.path !== lastPath) {
      if (!keepFlash) FF.flash = {};
      lastPath = r.path;
      window.scrollTo(0, 0);
    }
    var entering = r.path !== lastShownPath;
    lastShownPath = r.path;
    if (entering) inUse = false; // layColumns
    var body;
    try {
      body = route.render(r.params);
    } catch (e) {
      console.error("Screen " + r.path + " failed to render", e);
      body = '<section class="page"><h1>Something broke in the prototype</h1><p class="lede">' + esc(e.message) + "</p></section>";
    }
    document.title = (route.title ? route.title + " · " : "") + "ForteFamily prototype";
    var root = document.getElementById("root");
    // Blocks settle in only on a new screen, not on every click's re-render:
    // each theme reads its own marker (#root.is-entering, .shell.enter or
    // main.arrived).
    root.classList.toggle("is-entering", entering);
    document.body.setAttribute("data-room", roomOf(r.path, route));
    document.documentElement.setAttribute("data-zone", zoneOf(r.path));
    // css/layout.css lays the screen out by its route's layout: "dashboard",
    // "columns", "wide", or one readable column ("single", the default).
    var layout = route.bare ? "bare" : route.layout || "single";
    var shell = '<div class="shell tone-' + toneOf(r.path) + (entering ? " enter" : "") + '" data-area="' + areaOf(r.path) + '" data-layout="' + layout + '">';
    // The skip link comes first, so a keyboard reaches the screen in one
    // step. The nav comes before <main> in reading order; css/layout.css and
    // each theme place it (the fixed tab bar, or the rail column).
    var skip = '<a class="skip-link" href="#content" data-action="skipToContent">Skip to content</a>';
    if (route.bare) {
      root.innerHTML = skip + banner() + shell + body + "</div>";
    } else {
      root.innerHTML = skip + banner() + shell + header(route, r.path, theme) + notices() + nav(r.path) + '<main id="content" tabindex="-1"' + (entering ? ' class="arrived"' : "") + ">" + body + "</main></div>";
    }
    if (route.after) route.after(r.params);
    if (FF.afterRender) FF.afterRender(r.path, route); // feedback.js
    watchColumns(layout === "columns" ? root.querySelector("main > .page") : null);
    showCurrentTabs();
    if (was && !entering) giveFocus(was); // another screen starts at its top, as a page does
  }

  /* A "columns" screen's two columns, from laptop up. css/layout.css makes
     the page a grid of two columns and 1px rows; this gives each block its
     place, the same in every browser. A block that heads the screen or speaks
     for all of it spans both columns (SPANS). The blocks between two of those
     fill the left column, then the right, split where the taller side is as
     short as it can be. Once the viewer works on the screen that split holds,
     until its width changes: a card that opens, a list that is filtered,
     loses a row or goes must not send the blocks around it to the other
     column. */
  var SPANS = ".page-head, h1, .seg, .chips, .form-msg, .notice, .callout, .proto-note, .inline-form";
  var inUse = false; // the viewer clicked or typed since this screen came up
  ["click", "keydown", "input"].forEach(function (type) { document.addEventListener(type, function () { inUse = true; }, true); });
  var laid = { on: "", runs: [] }; // the screen last laid out, and the names of each run's blocks, left and right
  function blockName(el) {
    var pill = el.classList.contains("fb-above") && el.querySelector(".fb-pill"), head = el.querySelector("h2, h3");
    return pill ? "pill: " + pill.getAttribute("data-fb-section") : head ? head.textContent : el.getAttribute("aria-label") || el.getAttribute("href") || el.tagName + "." + el.className;
  }
  // Where the right column starts so that each of these blocks keeps the
  // column it had in `runs`, or -1 when none of them was there. A block
  // between the two columns that is new, or has a new heading, goes by its
  // place. Two runs become one when a notice between them goes.
  function heldSplit(names, runs) {
    function known(n) { return names.indexOf(n) >= 0; }
    var was = runs.filter(function (r) { return r.left.some(known) || r.right.some(known); });
    if (!was.length) return -1;
    var left = [].concat.apply([], was.map(function (r) { return r.left; }));
    var afterLeft = names.reduce(function (at, n, i) { return left.indexOf(n) >= 0 ? i + 1 : at; }, 0);
    var right = names.findIndex(function (n) { return was.some(function (r) { return r.right.indexOf(n) >= 0; }); });
    return Math.min(Math.max(left.length, afterLeft), right < 0 ? names.length : right);
  }
  function layColumns(page) {
    // Its width first: a block is measured below at the width it will have.
    Array.prototype.forEach.call(page.children, function (el) { if (el.matches(SPANS)) el.style.gridColumn = "1 / -1"; });
    if (getComputedStyle(page).display !== "grid") return; // one column: phone, tablet and paper
    var row = 1, run = [], runs = [];
    var on = [location.hash, FF.db.viewerId, FF.themes.current().id, page.offsetWidth].join(" ");
    var hold = inUse && laid.on === on ? laid.runs : [];
    function place(b, column) {
      b.el.style.gridColumn = column;
      b.el.style.gridRow = b.row + " / span " + Math.max(1, b.rows);
    }
    function endRun() {
      if (!run.length) return;
      var total = run.reduce(function (n, b) { return n + b.rows; }, 0);
      var split = run.length, shortest = total, left = 0;
      // A feedback pill above a block stays with the block under it.
      function maySplit(i) { return i > 0 && !run[i - 1].el.classList.contains("fb-above"); }
      var names = run.map(function (b) { return blockName(b.el); });
      var held = heldSplit(names, hold);
      if (held > 0 && held < run.length && !maySplit(held)) held--;
      if (held === 0) held = -1; // nothing left in the left column: balanced again
      run.forEach(function (b, i) {
        if (held < 0 ? maySplit(i) && Math.max(left, total - left) <= shortest : i === held) {
          shortest = Math.max(left, total - left);
          split = i;
        }
        left += b.rows;
      });
      runs.push({ left: names.slice(0, split), right: names.slice(split) });
      [run.slice(0, split), run.slice(split)].forEach(function (blocks, i) {
        var at = row;
        blocks.forEach(function (b) { b.row = at; at += b.rows; place(b, String(i + 1)); });
      });
      row += shortest;
      run = [];
    }
    Array.prototype.forEach.call(page.children, function (el) {
      var style = getComputedStyle(el);
      if (style.display === "none") return;
      // offsetHeight, not the box on screen, which moves as a block settles in.
      var b = { el: el, rows: Math.ceil(el.offsetHeight + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0)) };
      if (!el.matches(SPANS)) { run.push(b); return; }
      endRun();
      b.row = row;
      row += b.rows;
      place(b, "1 / -1");
    });
    endRun();
    laid = { on: on, runs: runs };
  }
  // Laid again when a block grows or shrinks (a font arrives, a list is
  // filtered, the window changes) and when one comes or goes (a pill).
  var columnWatchers = [];
  function watchColumns(page) {
    columnWatchers.forEach(function (w) { w.disconnect(); });
    columnWatchers = [];
    if (!page) return;
    layColumns(page);
    if (!window.ResizeObserver) return;
    var sizes = new ResizeObserver(function () { layColumns(page); });
    var blocks = new MutationObserver(function () { watchColumns(page); });
    Array.prototype.forEach.call(page.children, function (el) { sizes.observe(el); });
    blocks.observe(page, { childList: true });
    columnWatchers = [sizes, blocks];
  }

  // Sub-tabs too wide for the screen scroll (css/layout.css): bring the
  // current one into view, so the screen's own tab is never off the edge.
  function showCurrentTabs() {
    Array.prototype.forEach.call(document.querySelectorAll("#root .seg"), function (nav) {
      var cur = nav.querySelector('[aria-current="page"]');
      if (!cur || nav.scrollWidth <= nav.clientWidth) return;
      var navBox = nav.getBoundingClientRect(), curBox = cur.getBoundingClientRect();
      nav.scrollLeft += curBox.left + curBox.width / 2 - (navBox.left + navBox.width / 2);
    });
  }
  // Only a change of width: a phone's toolbar showing or hiding changes the
  // height alone, and must not pull back a strip the viewer scrolled.
  var lastWidth = window.innerWidth;
  window.addEventListener("resize", function () {
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    showCurrentTabs();
  });
  // Which link is current differs with the rail (nav), so crossing its width
  // moves the nav's aria-current in place. The screen is not drawn again, so
  // a half-filled form, focus and an open sheet stay as they are.
  function syncNavCurrent() {
    var navEl = document.querySelector("#root .shell > nav.tabbar");
    if (!navEl) return;
    var fresh = document.createElement("div");
    fresh.innerHTML = nav(parse().path);
    var want = {};
    Array.prototype.forEach.call(fresh.querySelectorAll('a[aria-current="page"]'), function (a) { want[a.getAttribute("href")] = true; });
    Array.prototype.forEach.call(navEl.querySelectorAll("a[href]"), function (a) {
      if (want[a.getAttribute("href")]) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }
  if (window.matchMedia) {
    var railMedia = window.matchMedia(RAIL_QUERY);
    if (railMedia.addEventListener) railMedia.addEventListener("change", syncNavCurrent);
  }

  function formValues(form) {
    var out = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name) return;
      if (el.type === "checkbox") out[el.name] = el.checked;
      else if (el.type === "radio") { if (el.checked) out[el.name] = el.value; }
      else out[el.name] = el.value;
    });
    return out;
  }
  FF.formValues = formValues;

  function after(result, was) {
    Promise.resolve(result).then(function (res) {
      if (res === false) {
        // Nothing drawn again, but a dialog closed on Cancel had the focus.
        if (was && was.el.isConnected && document.activeElement === document.body) was.el.focus({ preventScroll: true });
        return;
      }
      FF.save();
      render(true, was);
    }).catch(function (e) { console.error(e); U.toast(e.message); });
  }

  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-action]");
    if (!el || el.disabled) return;
    var fn = FF.actions[el.getAttribute("data-action")];
    if (!fn) { console.error("No action " + el.getAttribute("data-action")); return; }
    e.preventDefault();
    var was = holdFocus();
    after(fn(el, el.dataset), was);
  });
  document.addEventListener("submit", function (e) {
    var form = e.target.closest("form[data-submit]");
    if (!form) return;
    e.preventDefault();
    var fn = FF.submits[form.getAttribute("data-submit")];
    if (!fn) { console.error("No submit handler " + form.getAttribute("data-submit")); return; }
    var was = holdFocus();
    after(fn(formValues(form), form, form.dataset), was);
  });
  document.addEventListener("change", function (e) {
    var el = e.target.closest("[data-change]");
    if (!el) return;
    var fn = FF.changes[el.getAttribute("data-change")];
    if (!fn) return;
    var was = holdFocus();
    after(fn(el, el.value, el.dataset), was);
  });

  // A search box with data-filter="<list id>" hides the list's rows whose
  // data-text does not hold what was typed. No re-render, so focus stays.
  document.addEventListener("input", function (e) {
    var el = e.target.closest("[data-filter]");
    if (!el) return;
    var list = document.getElementById(el.getAttribute("data-filter"));
    if (!list) return;
    var q = el.value.trim().toLowerCase();
    Array.prototype.forEach.call(list.querySelectorAll("li[data-text]"), function (li) { li.hidden = !!q && li.getAttribute("data-text").indexOf(q) < 0; });
  });

  /* Shell-level actions */
  FF.actions.viewAsSheet = function () {
    return new Promise(function (resolve) {
      var wrap = document.createElement("div");
      wrap.className = "sheet-backdrop";
      wrap.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-label="View as"><div><h2>View the app as</h2><p class="meta">The app shows each Member only what they may see and do.</p></div><ul class="list">' +
        FF.db.members.map(function (m) {
          return '<li><button type="button" class="btn member-pick" data-pick="' + m.id + '">' + U.avatar(m) + '<span class="row-main"><span class="row-title">' + esc(m.name) + '</span><span class="meta subline">' + (m.role === "parent" ? "Parent" : "Child") + "</span></span>" + (m.id === FF.db.viewerId ? U.badge("now", "highlight") : "") + "</button></li>";
        }).join("") + '</ul><button type="button" class="btn btn-secondary btn-lg" data-cancel>Cancel</button></div>';
      wrap.addEventListener("click", function (e) {
        var pick = e.target.closest("[data-pick]");
        if (pick) {
          FF.db.viewerId = pick.getAttribute("data-pick");
          FF.flash = {};
          FF.view = {};
          U.toast("Viewing as " + U.nameOf(FF.db.viewerId));
          wrap.remove();
          resolve();
        } else if (e.target === wrap || e.target.closest("[data-cancel]")) { wrap.remove(); resolve(false); }
      });
      document.body.appendChild(wrap);
    });
  };
  FF.actions.resetData = function () {
    return U.confirm("Put the invented Family back as it started? Your clicks so far are undone.", "Reset").then(function (ok) {
      if (!ok) return false;
      FF.reset();
      FF.view = {};
      U.toast("Prototype data reset.");
    });
  };
  // The hash is the router's, so the skip link moves focus itself instead of
  // following #content.
  FF.actions.skipToContent = function () {
    var main = document.querySelector("#root main");
    if (!main) throw new Error("Skip to content: the screen has no <main>");
    if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
    main.focus();
    main.scrollIntoView({ block: "start" });
    return false;
  };
  FF.actions.toast = function (el, d) { U.toast(d.text); return false; };
  FF.actions.go = function (el, d) { FF.go(d.to); return false; };

  window.addEventListener("hashchange", function () { render(); });
  document.addEventListener("DOMContentLoaded", function () { render(); });
  FF.TABS = TABS;
})();
