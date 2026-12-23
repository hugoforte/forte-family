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

  var lastPath = null, lastShownPath = null;
  function render(keepFlash) {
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
    showCurrentTabs();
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

  function after(result) {
    Promise.resolve(result).then(function (res) {
      if (res === false) return;
      FF.save();
      render(true);
    }).catch(function (e) { console.error(e); U.toast(e.message); });
  }

  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-action]");
    if (!el || el.disabled) return;
    var fn = FF.actions[el.getAttribute("data-action")];
    if (!fn) { console.error("No action " + el.getAttribute("data-action")); return; }
    e.preventDefault();
    after(fn(el, el.dataset));
  });
  document.addEventListener("submit", function (e) {
    var form = e.target.closest("form[data-submit]");
    if (!form) return;
    e.preventDefault();
    var fn = FF.submits[form.getAttribute("data-submit")];
    if (!fn) { console.error("No submit handler " + form.getAttribute("data-submit")); return; }
    after(fn(formValues(form), form, form.dataset));
  });
  document.addEventListener("change", function (e) {
    var el = e.target.closest("[data-change]");
    if (!el) return;
    var fn = FF.changes[el.getAttribute("data-change")];
    if (!fn) return;
    after(fn(el, el.value, el.dataset));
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
