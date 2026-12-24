/* ForteFamily prototype: shared helpers and components. Every screen builds
   its HTML from these, so every screen shares the same markup. */
(function () {
  "use strict";
  var FF = window.FF;
  var U = (FF.ui = {});

  /* ---------- Text ---------- */
  U.esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var esc = U.esc;
  U.plural = function (n, word, many) { return n + " " + (n === 1 ? word : many || word + "s"); };
  U.pointsText = function (n) { return n + " " + (n === 1 ? "Point" : "Points"); };
  U.money = function (m) { return m ? new Intl.NumberFormat("en-US", { style: "currency", currency: m.currency }).format(m.amount / 100) : ""; };

  /* ---------- Time (US Central style, en-US) ---------- */
  U.when = function (t) {
    if (t == null) return "";
    var d = new Date(t), now = new Date();
    var sameDay = d.toDateString() === now.toDateString();
    var tmr = new Date(now.getTime() + 864e5).toDateString() === d.toDateString();
    var ystd = new Date(now.getTime() - 864e5).toDateString() === d.toDateString();
    var time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    if (sameDay) return "today " + time;
    if (tmr) return "tomorrow " + time;
    if (ystd) return "yesterday " + time;
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + ", " + time;
  };
  U.date = function (t) { return new Date(t).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }); };
  U.time = function (t) { return new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); };
  U.ago = function (t) {
    var s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return "just now";
    var m = Math.round(s / 60); if (m < 60) return m + " min ago";
    var h = Math.round(m / 60); if (h < 24) return h + " h ago";
    var d = Math.round(h / 24); return d === 1 ? "yesterday" : d + " days ago";
  };
  U.toLocalInput = function (t) {
    if (t == null) return "";
    var d = new Date(t), p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  };
  U.fromLocalInput = function (s) { return s ? new Date(s).getTime() : null; };
  /* A copy of a list in the order of the time in `key`, soonest first, or
     newest first when asked. What has no time comes last, as it stands. */
  U.byTime = function (list, key, newest) {
    return list.slice().sort(function (a, b) {
      if (!a[key] || !b[key]) return (a[key] ? 0 : 1) - (b[key] ? 0 : 1);
      return newest ? b[key] - a[key] : a[key] - b[key];
    });
  };
  U.id = function (p) { return (p || "id") + Math.random().toString(36).slice(2, 8); };

  /* ---------- Members and Access ---------- */
  U.member = function (id) { return FF.db.members.find(function (m) { return m.id === id; }); };
  U.viewer = function () { return U.member(FF.db.viewerId) || FF.db.members[0]; };
  U.isParent = function () { return U.viewer().role === "parent"; };
  U.first = function (m) { return m ? m.name.split(" ")[0] : ""; };
  U.nameOf = function (id) { var m = U.member(id); return m ? m.name : "A removed Member"; };
  U.kids = function () { return FF.db.members.filter(function (m) { return m.role === "child"; }); };
  U.parents = function () { return FF.db.members.filter(function (m) { return m.role === "parent"; }); };
  U.avatar = function (m, small) {
    if (!m) return '<span class="avatar' + (small ? " sm" : "") + '">?</span>';
    var ini = m.name.split(" ").map(function (w) { return w[0]; }).join("").slice(0, 2);
    return '<span class="avatar' + (small ? " sm" : "") + '" style="--member-color:' + m.color + '" aria-hidden="true">' + esc(ini) + "</span>";
  };

  U.AREAS = ["calendar", "tasks", "choresAndRewards", "food", "health", "training", "meetings", "notes"];
  U.AREA_NAMES = { calendar: "Calendar", tasks: "Tasks", choresAndRewards: "Chores and Rewards", food: "Food", health: "Health", training: "Training", meetings: "Meetings", notes: "Notes" };
  U.LEVELS = ["off", "see", "suggest", "act"];
  U.LEVEL_NAMES = { off: "Off", see: "See", suggest: "Suggest", act: "Act" };
  U.LEVEL_HELP = {
    off: "nothing",
    see: "read only",
    suggest: "read, and every change waits as a Proposal",
    act: "read and make changes; an Agent's deletes and the other big changes still wait as a Proposal, in Chores and Rewards a Child only marks their own Chores done and spends their own Points, and in Training a Child only logs, changes and deletes their own Workouts and starts, changes and stops their own Program, with every other change a Proposal"
  };
  U.memberLevel = function (memberId, area) {
    var m = U.member(memberId);
    if (!m) return "off";
    if (m.role === "parent") return "act";
    return (FF.db.access["member:" + memberId] || {})[area] || "act";
  };
  U.agentLevel = function (memberId, area) { return (FF.db.access["agent:" + memberId] || {})[area] || "off"; };
  U.actsAs = function (memberId, area) {
    var a = U.agentLevel(memberId, area), m = U.memberLevel(memberId, area);
    return U.LEVELS[Math.min(U.LEVELS.indexOf(a), U.LEVELS.indexOf(m))];
  };
  U.viewerCan = function (area) { return U.memberLevel(FF.db.viewerId, area) !== "off"; };

  /* ---------- Activity and Proposals ---------- */
  U.log = function (text) { FF.db.activity.unshift({ text: text, at: Date.now() }); };
  U.propose = function (summary, area, apply, opts) {
    var v = U.viewer();
    var p = { id: U.id("p"), status: "pending", proposerId: v.id, byAgent: !!(opts && opts.byAgent), area: area, at: Date.now(), summary: summary, apply: apply || null };
    FF.db.proposals.unshift(p);
    U.log(v.name + (p.byAgent ? "'s Agent" : "") + " proposed in " + U.AREA_NAMES[area] + ": " + summary);
    return "Sent to a Parent as a Proposal.";
  };
  U.proposerName = function (p) {
    if (!p.proposerId) return "The Family Agent";
    return U.nameOf(p.proposerId) + (p.byAgent ? "'s Agent" : "");
  };

  /* ---------- Components ---------- */
  U.planned = function (slice) { return '<span class="badge badge-planned" title="Planned, slice ' + slice + '">planned · slice ' + slice + "</span>"; };
  U.badge = function (text, kind) { return '<span class="badge' + (kind ? " badge-" + kind : "") + '">' + esc(text) + "</span>"; };
  U.pageHead = function (title, opts) {
    opts = opts || {};
    return '<div class="page-head"><div class="title-row"><h1>' + esc(title) + "</h1>" + (opts.slice ? U.planned(opts.slice) : "") + (opts.badge || "") + "</div>" +
      (opts.lede ? '<p class="lede">' + opts.lede + "</p>" : "") + "</div>";
  };
  U.seg = function (label, items, current) {
    return '<nav class="seg" aria-label="' + esc(label) + '">' + items.map(function (it) {
      return '<a href="#' + it[0] + '"' + (it[0] === current ? ' aria-current="page"' : "") + ">" + esc(it[1]) + "</a>";
    }).join("") + "</nav>";
  };
  /* An empty state: one line of text after an icon. Every theme styles
     .empty-state and its two slots, .empty-icon and .empty-text. The icon is
     the screen's Area's unless the caller names one from U.icon's set. */
  var AREA_ICONS = { chores: "chores", training: "training", health: "health", calendar: "calendar", tasks: "tasks", food: "food", meetings: "meetings", notes: "notes", agent: "chat" };
  U.emptyIcon = function () { return AREA_ICONS[FF.zoneOf(location.hash.replace(/^#/, "").split("?")[0] || "/")] || "check"; };
  U.empty = function (text, icon, tag) {
    tag = tag || "p";
    return "<" + tag + ' class="empty empty-state"><span class="empty-icon" aria-hidden="true">' + U.icon(icon || U.emptyIcon(), 22) + '</span><span class="empty-text">' + esc(text) + "</span></" + tag + ">";
  };
  U.group = function (title, empty, items, render, opts) {
    opts = opts || {};
    return '<div class="section"><div class="section-head"><h2>' + esc(title) + "</h2>" + (opts.link || "") + "</div>" +
      (items.length === 0 ? U.empty(empty, opts.icon) : '<ul class="cards" aria-label="' + esc(title) + '">' + items.map(function (it) { return '<li class="card">' + render(it) + "</li>"; }).join("") + "</ul>") + "</div>";
  };
  U.listSection = function (title, items, render, opts) {
    opts = opts || {};
    if (items.length === 0 && opts.hideEmpty) return "";
    return '<div class="section' + (opts.cls ? " " + opts.cls : "") + '"><div class="section-head"><h2>' + esc(title) + "</h2>" + (opts.link || "") + "</div>" +
      (items.length === 0 ? U.empty(opts.empty || "Nothing yet.", opts.icon) : '<ul class="list" aria-label="' + esc(title) + '">' + items.map(render).join("") + "</ul>") + "</div>";
  };
  U.linkRow = function (href, text, extra) { return '<a class="link-row" href="#' + href + '"><span>' + esc(text) + "</span>" + (extra || "") + '<span class="chev" aria-hidden="true">›</span></a>'; };
  U.row = function (href, title, meta, left, right) {
    return '<li><a class="row" href="#' + href + '">' + (left || "") + '<span class="row-main"><span class="row-title">' + esc(title) + '</span>' + (meta ? '<span class="meta subline">' + meta + "</span>" : "") + "</span>" + (right || "") + '<span class="chev" aria-hidden="true">›</span></a></li>';
  };
  U.field = function (label, control, hint) { return '<label class="field"><span>' + esc(label) + (hint ? ' <span class="hint">' + esc(hint) + "</span>" : "") + "</span>" + control + "</label>"; };
  U.input = function (name, value, attrs) { return '<input class="input" name="' + name + '" value="' + esc(value == null ? "" : value) + '" ' + (attrs || "") + ">"; };
  U.select = function (name, options, value, attrs) {
    return '<select class="select" name="' + name + '" ' + (attrs || "") + ">" + options.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, t = Array.isArray(o) ? o[1] : o;
      return '<option value="' + esc(v) + '"' + (String(v) === String(value) ? " selected" : "") + ">" + esc(t) + "</option>";
    }).join("") + "</select>";
  };
  U.textarea = function (name, value, attrs) { return '<textarea class="textarea" name="' + name + '" ' + (attrs || "") + ">" + esc(value || "") + "</textarea>"; };
  U.msg = function (key) {
    var m = FF.flash && FF.flash[key];
    if (!m) return "";
    return '<p class="form-msg ' + (m.error ? "alert-msg" : "status-msg") + '" role="' + (m.error ? "alert" : "status") + '">' + esc(m.text) + "</p>";
  };
  U.note = function (items, title) {
    return '<details class="proto-note"><summary>' + esc(title || "Prototype notes") + "</summary><ul>" + items.map(function (i) { return "<li>" + i + "</li>"; }).join("") + "</ul></details>";
  };
  U.yourPoints = function (n) {
    // Sticker Chart gives the callout a star sticker.
    if (FF.themes.current().id === "sticker-chart") return '<p class="callout"><span class="callout-star" aria-hidden="true">' + U.icon("star", 28) + '</span><span>You have <strong>' + U.pointsText(n) + "</strong>.</span></p>";
    return '<p class="callout">You have <strong>' + U.pointsText(n) + "</strong>.</p>";
  };
  U.notAllowed = function (title, text) { return '<section class="page">' + U.pageHead(title) + '<p class="lede">' + esc(text) + "</p></section>"; };

  /* Sparkline and line chart, plain SVG. */
  U.spark = function (pts, color) {
    if (!pts || pts.length < 2) return "";
    var vals = pts.map(function (p) { return p.value; });
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals), span = max - min || 1;
    var d = pts.map(function (p, i) { return (i === 0 ? "M" : "L") + (i / (pts.length - 1) * 100).toFixed(2) + "," + (44 - (p.value - min) / span * 40).toFixed(2); }).join(" ");
    return '<svg class="spark" viewBox="0 0 100 48" preserveAspectRatio="none" aria-hidden="true"><path d="' + d + '" fill="none" stroke="' + (color || "currentColor") + '" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>';
  };
  U.chart = function (pts, opts) {
    opts = opts || {};
    if (!pts || pts.length < 2) return U.empty("Not enough Observations for a trend yet.", "health");
    var W = 320, Hh = 180, L = 34, R = 8, T = 10, B = 22;
    var vals = pts.map(function (p) { return p.value; });
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (opts.band) { min = Math.min(min, opts.band[0]); max = Math.max(max, opts.band[1]); }
    var pad = (max - min) * 0.1 || 1; min -= pad; max += pad;
    var x = function (i) { return L + i / (pts.length - 1) * (W - L - R); };
    var y = function (v) { return T + (1 - (v - min) / (max - min)) * (Hh - T - B); };
    var d = pts.map(function (p, i) { return (i === 0 ? "M" : "L") + x(i).toFixed(1) + "," + y(p.value).toFixed(1); }).join(" ");
    var band = opts.band ? '<rect x="' + L + '" y="' + y(opts.band[1]).toFixed(1) + '" width="' + (W - L - R) + '" height="' + (y(opts.band[0]) - y(opts.band[1])).toFixed(1) + '" class="chart-band"/>' : "";
    var ticks = [min + pad, (min + max) / 2, max - pad].map(function (v) { return '<text x="' + (L - 4) + '" y="' + (y(v) + 3).toFixed(1) + '" text-anchor="end">' + v.toFixed(opts.decimals == null ? 0 : opts.decimals) + "</text>"; }).join("");
    var first = new Date(pts[0].at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    var last = new Date(pts[pts.length - 1].at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    return '<svg class="chart" viewBox="0 0 ' + W + " " + Hh + '" role="img" aria-label="' + esc(opts.label || "Trend") + '">' + band + ticks +
      '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="2"/>' +
      '<circle cx="' + x(pts.length - 1).toFixed(1) + '" cy="' + y(pts[pts.length - 1].value).toFixed(1) + '" r="3.5" fill="currentColor"/>' +
      '<text x="' + L + '" y="' + (Hh - 6) + '">' + first + '</text><text x="' + (W - R) + '" y="' + (Hh - 6) + '" text-anchor="end">' + last + "</text></svg>";
  };

  /* ---------- Icons (24px stroke) ---------- */
  var P = {
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
    chores: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/>',
    training: '<path d="M6 7v10M18 7v10M3 9.5v5M21 9.5v5M6 12h12"/>',
    proposals: '<path d="M4 13l2-8h12l2 8"/><path d="M4 13v6h16v-6h-5l-1 2h-4l-1-2z"/>',
    more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    family: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 14.2c3 .2 5.5 2.6 5.5 5.8"/>',
    health: '<path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z"/><path d="M8 11h2l1-2 2 4 1-2h2"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5 2.5-2.5M3.5 18l1.5 1.5 2.5-2.5"/>',
    food: '<path d="M7 3v8M5 3v5a2 2 0 004 0V3M7 11v10"/><path d="M17 21V3c-2 1-3 4-3 7h3"/>',
    meetings: '<path d="M4 5h11v8H8l-4 3z"/><path d="M15 9h5v8l-3-2h-6v-2"/>',
    notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    chat: '<path d="M12 3l1.8 4.6L18.5 9l-4.7 1.6L12 15l-1.8-4.4L5.5 9l4.7-1.4z"/><path d="M18 15l.8 2 2 .8-2 .7-.8 2-.8-2-2-.7 2-.8z"/>',
    activity: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    bell: '<path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>',
    backup: '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    worker: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    plug: '<path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 01-12 0zM12 17v5"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
    access: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/>',
    signout: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>',
    barcode: '<path d="M4 5v14M7 5v14M10 5v14M14 5v14M16 5v14M20 5v14"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
    doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>',
    star: '<path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z"/>',
    palette: '<path d="M12 3a9 9 0 100 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.8-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 004-4c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10.5" cy="7" r="1.2"/><circle cx="15" cy="7.5" r="1.2"/>'
  };
  U.icon = function (name, size) {
    return '<svg viewBox="0 0 24 24" width="' + (size || 24) + '" height="' + (size || 24) + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || P.doc) + "</svg>";
  };

  /* ---------- Feedback: toast and sheets ---------- */
  var toastTimer;
  U.toast = function (text) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2600);
  };
  U.confirm = function (question, okText, danger) {
    return new Promise(function (resolve) {
      var wrap = document.createElement("div");
      wrap.className = "sheet-backdrop";
      wrap.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-label="Confirm"><p>' + esc(question) + '</p><div class="btn-row"><button type="button" class="btn btn-lg ' + (danger ? "btn-secondary btn-delete" : "btn-primary") + '" data-ok>' + esc(okText || "OK") + '</button><button type="button" class="btn btn-lg btn-secondary" data-cancel>Cancel</button></div></div>';
      function done(v) { wrap.remove(); resolve(v); }
      wrap.addEventListener("click", function (e) {
        if (e.target === wrap || e.target.closest("[data-cancel]")) done(false);
        else if (e.target.closest("[data-ok]")) done(true);
      });
      document.body.appendChild(wrap);
      wrap.querySelector("[data-ok]").focus();
    });
  };
})();
