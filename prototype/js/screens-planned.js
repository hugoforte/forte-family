/* ForteFamily prototype: rough but clickable screens for the planned slices
   5 to 10 (docs/roadmap.md). Each carries a "planned" badge. */
(function () {
  "use strict";
  var FF = window.FF, U = FF.ui, esc = U.esc, R = FF.routes, A = FF.actions, S = FF.submits, C = FF.changes;
  function db() { return FF.db; }
  function flash(key, text, error) { FF.flash[key] = { text: text, error: !!error }; }
  function find(list, id) { return list.find(function (x) { return x.id === id; }); }
  var D = 864e5;
  function areaOff(area, title) { return !U.viewerCan(area) ? U.notAllowed(title, "A Parent turned " + U.AREA_NAMES[area] + " off for you.") : null; }

  /* ======================= Health (slice 5) ======================= */
  function healthNav(cur) { return U.seg("Health", [["/health", "Overview"], ["/health/trends", "Trends"], ["/health/reports", "Reports"], ["/health/medications", "Medications"], ["/health/connections", "Connections"]], cur); }
  // Whose Health the viewer sees: their own, and a Parent their Children's too.
  function healthPeople() {
    var v = U.viewer();
    if (v.role === "parent") return db().members.filter(function (m) { return m.id === v.id || m.role === "child"; });
    return [v];
  }
  function healthWho() {
    var ppl = healthPeople();
    return ppl.some(function (m) { return m.id === FF.view.healthWho; }) ? FF.view.healthWho : U.viewer().id;
  }
  function whoPicker() {
    var ppl = healthPeople();
    if (ppl.length < 2) return "";
    return '<div class="chips" role="group" aria-label="Whose Health">' + ppl.map(function (m) {
      var on = m.id === healthWho();
      return '<button type="button" class="btn btn-sm ' + (on ? "btn-primary" : "btn-secondary") + '" data-action="healthWho" data-id="' + m.id + '">' + esc(m.id === db().viewerId ? "Mine" : U.first(m)) + "</button>";
    }).join("") + "</div>";
  }
  A.healthWho = function (el, d) { FF.view.healthWho = d.id; };
  var OBS = {
    weight: { name: "Weight", unit: "lb", dec: 1 },
    bodyFat: { name: "Body fat", unit: "%", dec: 1 },
    pulse: { name: "Resting pulse", unit: "bpm", dec: 0, band: [58, 66] },
    sleep: { name: "Sleep", unit: "h", dec: 1 },
    height: { name: "Height", unit: "in", dec: 1 }
  };
  R["/health"] = { title: "Health", layout: "columns", render: function () {
    var off = areaOff("health", "Health"); if (off) return off;
    var who = healthWho(), m = U.member(who), o = db().health.observations[who] || {};
    var drafts = db().health.documents.filter(function (d) { return d.status === "drafts" && healthPeople().some(function (p) { return p.id === d.memberId; }); });
    var alerts = U.byTime(db().health.alerts.filter(function (a) { return a.memberId === who; }), "at", true);
    var out = '<section class="page">' + U.pageHead("Health", { slice: 5, lede: "Health records start Private: their Owner sees them, and Parents see their Children's." }) + healthNav("/health") + whoPicker();
    if (drafts.length) out += '<a class="link-row link-row-warn" href="#/health/reports/' + drafts[0].id + '"><span>' + U.plural(drafts.reduce(function (n, d) { return n + d.results.filter(function (r) { return r.approved === null; }).length; }, 0), "Draft") + " to check: " + esc(drafts[0].kind) + " of " + esc(U.first(U.member(drafts[0].memberId))) + '</span><span class="chev">›</span></a>';
    out += U.listSection("Alerts", alerts, function (a) { return '<li class="stack"><p class="row-title alert-text">' + esc(a.text) + '</p><p class="meta-minor">' + esc(a.source) + " · " + U.when(a.at) + "</p></li>"; }, { hideEmpty: true });
    var keys = Object.keys(o).filter(function (k) { return OBS[k] && o[k].length; });
    out += '<div class="section"><div class="section-head"><h2>Latest ' + esc(m.id === db().viewerId ? "" : "for " + U.first(m)) + '</h2><a href="#/health/add">Add</a></div>' + (keys.length === 0 && !o.bp ? U.empty("No Observations yet.") : '<div class="cards">' +
      keys.map(function (k) {
        var s = o[k], last = s[s.length - 1], def = OBS[k];
        return '<a class="card compact card-link" href="#/health/trends?k=' + k + '"><div class="section-head"><span class="meta">' + def.name + '</span><span class="meta-minor">' + U.ago(last.at) + '</span></div><p class="reading">' + last.value.toFixed(def.dec) + ' <span class="meta">' + def.unit + "</span></p>" + U.spark(s.slice(-30)) + "</a>";
      }).join("") +
      (o.bp ? '<div class="card compact"><div class="section-head"><span class="meta">Blood pressure</span><span class="meta-minor">' + U.ago(o.bp[0].at) + '</span></div><p class="reading">' + o.bp[0].sys + "/" + o.bp[0].dia + ' <span class="meta">mmHg</span></p></div>' : "") + "</div>") + "</div>";
    var meds = db().health.medications.filter(function (x) { return x.memberId === who; });
    out += U.listSection("Doses today", meds, function (md) {
      return '<li><span class="row-main"><span class="row-title">' + esc(md.name) + " " + esc(md.dose) + '</span><span class="meta subline">' + esc(md.schedule) + "</span></span>" +
        (md.doses.today === "taken" ? U.badge("taken", "ok") : '<button class="btn btn-primary btn-sm" data-action="takeDose" data-id="' + md.id + '">Taken</button>') + "</li>";
    }, { hideEmpty: true, link: '<a href="#/health/medications">All</a>' });
    var visits = db().health.visits.filter(function (x) { return x.memberId === who; });
    out += U.listSection("Visits", visits, function (vi) { return '<li class="stack"><p class="row-title">' + esc(vi.who) + '</p><p class="meta">' + U.when(vi.at) + " · " + esc(vi.note) + "</p></li>"; }, { hideEmpty: true });
    out += '<div class="btn-row"><a class="btn btn-secondary" href="#/health/summary">Doctor\'s summary</a><a class="btn btn-secondary" href="#/health/add">Add an Observation</a></div>';
    out += U.note(["Planned, slice 5. Everything here is invented and only sketches the idea.", "Parents pick a Child with the chips at the top (ADR-0010: Parents see their Children's Health).", "Alerts compare with the lab's range or the Member's own Baseline (the green band on Resting pulse)."]);
    return out + "</section>";
  } };
  A.takeDose = function (el, d) { var md = find(db().health.medications, d.id); md.doses.today = "taken"; U.toast(md.name + ": taken."); };

  R["/health/trends"] = { title: "Trends", back: "/health", backLabel: "Health", layout: "columns", render: function (params) {
    var off = areaOff("health", "Trends"); if (off) return off;
    var who = healthWho(), o = db().health.observations[who] || {};
    var keys = Object.keys(o).filter(function (k) { return OBS[k] && o[k].length; });
    var k = keys.indexOf(params.k) >= 0 ? params.k : keys[0];
    var range = FF.view.trendRange || 30;
    var out = '<section class="page">' + U.pageHead("Trends", { slice: 5 }) + healthNav("/health/trends") + whoPicker();
    if (!k) return out + U.empty("No Observations yet.") + "</section>";
    var def = OBS[k], pts = o[k].slice(-range);
    out += '<nav class="seg" aria-label="Observation">' + keys.map(function (x) { return '<a href="#/health/trends?k=' + x + '"' + (x === k ? ' aria-current="page"' : "") + ">" + OBS[x].name + "</a>"; }).join("") + "</nav>" +
      '<div class="card"><div class="section-head"><h2>' + def.name + '</h2><div class="chips">' + [7, 30, 60].map(function (r) { return '<button class="btn btn-sm ' + (r === range ? "btn-primary" : "btn-secondary") + '" data-action="trendRange" data-r="' + r + '">' + r + " d</button>"; }).join("") + "</div></div>" +
      U.chart(pts, { band: def.band, decimals: def.dec, label: def.name + " trend" }) +
      '<dl class="kv"><dt>Latest</dt><dd>' + pts[pts.length - 1].value.toFixed(def.dec) + " " + def.unit + "</dd><dt>Change</dt><dd>" + (pts[pts.length - 1].value - pts[0].value >= 0 ? "+" : "") + (pts[pts.length - 1].value - pts[0].value).toFixed(def.dec) + " " + def.unit + " over " + pts.length + " Observations</dd>" + (def.band ? "<dt>Baseline</dt><dd>" + def.band[0] + " to " + def.band[1] + " " + def.unit + "</dd>" : "") + "</dl></div>" +
      U.listSection("Observations", pts.slice().reverse().slice(0, 10), function (p) { return '<li><span class="row-main">' + U.when(p.at) + "</span><strong>" + p.value.toFixed(def.dec) + " " + def.unit + "</strong></li>"; }) + "</section>";
    return out;
  } };
  A.trendRange = function (el, d) { FF.view.trendRange = Number(d.r); };

  R["/health/add"] = { title: "Add an Observation", back: "/health", backLabel: "Health", render: function () {
    var off = areaOff("health", "Add an Observation"); if (off) return off;
    return '<section class="page">' + U.pageHead("Add an Observation", { slice: 5 }) +
      '<form class="card form" data-submit="addObservation">' +
      U.field("Whose", U.select("who", healthPeople().map(function (m) { return [m.id, m.id === db().viewerId ? "Mine" : m.name]; }), healthWho())) +
      U.field("What", U.select("kind", [["weight", "Weight (lb)"], ["bodyFat", "Body fat (%)"], ["pulse", "Resting pulse (bpm)"], ["height", "Height (in)"], ["sleep", "Sleep (h)"]], "weight")) +
      U.field("Value", U.input("value", "", 'inputmode="decimal" required')) +
      U.field("When", U.input("when", U.toLocalInput(Date.now()), 'type="datetime-local" required')) +
      '<p class="meta">Private to its Owner and the Parents. Share it from the record later.</p>' +
      '<div class="btn-row"><button class="btn btn-primary btn-lg" type="submit">Add</button><a class="btn btn-secondary btn-lg" href="#/health">Cancel</a></div></form></section>';
  } };
  S.addObservation = function (v) {
    var o = db().health.observations[v.who] = db().health.observations[v.who] || {};
    (o[v.kind] = o[v.kind] || []).push({ at: U.fromLocalInput(v.when), value: Number(v.value) });
    o[v.kind].sort(function (a, b) { return a.at - b.at; });
    FF.view.healthWho = v.who;
    U.toast(OBS[v.kind].name + " added.");
    FF.go("/health");
  };

  R["/health/reports"] = { title: "Reports", back: "/health", backLabel: "Health", layout: "columns", render: function () {
    var off = areaOff("health", "Reports"); if (off) return off;
    var docs = db().health.documents.filter(function (d) { return healthPeople().some(function (p) { return p.id === d.memberId; }); });
    var st = FF.view.upload;
    return '<section class="page">' + U.pageHead("Lab Reports and Body Scans", { slice: 5, lede: "A document is read into Drafts. Nothing counts in trends or Alerts until its Owner or a Parent approves it next to the page." }) + healthNav("/health/reports") +
      '<div class="card"><h2>Add a document</h2><p class="meta">A PDF or photo of a Lab Report or a Body Scan (DEXA).</p>' +
      (st === "reading" ? '<p class="status-msg">Reading lab_report.pdf with the Worker…</p>' : st === "done" ? '<p class="status-msg">Read. 5 Drafts wait for you below.</p>' : "") +
      '<button class="btn btn-secondary btn-block" data-action="uploadReport"' + (st === "reading" ? " disabled" : "") + ">Choose a file</button></div>" +
      U.listSection("Documents", docs, function (d) {
        var waiting = d.results.filter(function (r) { return r.approved === null; }).length;
        return U.row("/health/reports/" + d.id, d.kind + ": " + d.title, esc(U.nameOf(d.memberId)) + " · " + U.date(d.at), "", waiting ? U.badge(waiting + " Drafts", "warn") : U.badge("approved", "ok"));
      }) +
      U.note(["Riskiest piece on the roadmap: no study measures how well models read these, so every value stays a Draft until a person approves it."]) + "</section>";
  } };
  A.uploadReport = function () {
    FF.view.upload = "reading";
    setTimeout(function () {
      var id = U.id("doc");
      db().health.documents.unshift({ id: id, kind: "Lab Report", memberId: U.viewer().id, title: "Complete blood count", lab: "Northside Lab (invented)", at: Date.now() - 2 * D, status: "drafts", results: [
        { name: "Hemoglobin", value: 13.9, unit: "g/dL", range: "12.0 to 15.5", flag: null, approved: null },
        { name: "White blood cells", value: 6.1, unit: "K/uL", range: "3.4 to 10.8", flag: null, approved: null },
        { name: "Platelets", value: 412, unit: "K/uL", range: "150 to 400", flag: "high", approved: null },
        { name: "Ferritin", value: 38, unit: "ng/mL", range: "15 to 150", flag: null, approved: null },
        { name: "Vitamin B12", value: 512, unit: "pg/mL", range: "232 to 1245", flag: null, approved: null }
      ] });
      FF.view.upload = "done"; FF.save(); FF.rerender();
    }, 1800);
  };
  // A route per document, registered on demand.
  function docRoute(id) {
    return { title: "Check Drafts", back: "/health/reports", backLabel: "Reports", layout: "columns", render: function () {
      var d = find(db().health.documents, id);
      if (!d) return R["/404"].render();
      var waiting = d.results.filter(function (r) { return r.approved === null; }).length;
      return '<section class="page">' + U.pageHead(d.kind + ": " + d.title, { slice: 5, lede: esc(U.nameOf(d.memberId)) + " · " + esc(d.lab) + " · " + U.date(d.at) }) +
        '<details class="card" open><summary class="row-title">The page</summary><div class="doc-page">' + esc(d.lab).toUpperCase() + "<br>Patient: " + esc(U.nameOf(d.memberId)) + "<br>Collected: " + U.date(d.at) + "<br><br>" +
        d.results.map(function (r) { return '<span class="hl">' + esc(r.name) + " ..... " + r.value + " " + esc(r.unit) + "</span>" + (r.range ? "  (ref " + esc(r.range) + ")" : "") + (r.flag ? " " + r.flag.toUpperCase() : ""); }).join("<br>") + "</div></details>" +
        '<div class="section"><div class="section-head"><h2>' + (waiting ? U.plural(waiting, "Draft") + " to check" : "All checked") + "</h2>" + (waiting ? '<button class="btn btn-sm btn-quiet" data-action="approveAll" data-id="' + d.id + '">Approve all</button>' : "") + '</div><ul class="list">' +
        d.results.map(function (r, i) {
          return '<li class="stack"><div class="draft-val"><span class="row-main"><span class="row-title">' + esc(r.name) + '</span><span class="meta subline">' + (r.range ? "Lab's range " + esc(r.range) : "") + "</span></span><strong" + (r.flag ? ' class="flag-hi"' : "") + ">" + r.value + " " + esc(r.unit) + (r.flag ? " (" + r.flag + ")" : "") + "</strong></div>" +
            (r.approved === null ? '<div class="btn-row"><button class="btn btn-primary btn-sm" data-action="draftOk" data-id="' + d.id + '" data-i="' + i + '" data-ok="1">Matches the page</button><button class="btn btn-secondary btn-sm" data-action="draftOk" data-id="' + d.id + '" data-i="' + i + '" data-ok="0">Wrong</button></div>' : '<p class="meta">' + (r.approved ? "Approved" : "Rejected: left out") + "</p>") + "</li>";
        }).join("") + "</ul></div>" +
        '<div class="card secondary"><h3>Agent write-up ' + U.badge("draft", "warn") + '</h3><p class="meta">LDL is above the lab\'s range and vitamin D is low. Both were in range on no earlier report here. Worth raising at the next Visit. (Written by Sam\'s Agent; not medical advice.)</p></div></section>';
    } };
  }
  A.draftOk = function (el, d) {
    var doc = find(db().health.documents, d.id), r = doc.results[Number(d.i)];
    r.approved = d.ok === "1";
    if (doc.results.every(function (x) { return x.approved !== null; })) doc.status = "approved";
    U.toast(r.approved ? r.name + " approved." : r.name + " left out.");
  };
  A.approveAll = function (el, d) {
    var doc = find(db().health.documents, d.id);
    doc.results.forEach(function (r) { if (r.approved === null) r.approved = true; });
    doc.status = "approved";
    U.toast("All Drafts approved.");
  };

  R["/health/medications"] = { title: "Medications", back: "/health", backLabel: "Health", layout: "columns", render: function () {
    var off = areaOff("health", "Medications"); if (off) return off;
    var meds = db().health.medications.filter(function (x) { return healthPeople().some(function (p) { return p.id === x.memberId; }); });
    return '<section class="page">' + U.pageHead("Medications", { slice: 5, lede: "Each Medication has a Schedule; each Dose is recorded as taken or missed, with a Reminder." }) + healthNav("/health/medications") +
      U.listSection("Medications", meds, function (md) {
        return '<li><span class="row-main"><span class="row-title">' + esc(md.name) + " " + esc(md.dose) + '</span><span class="meta subline">' + esc(U.first(U.member(md.memberId))) + " · " + esc(md.schedule) + "</span></span>" + (md.doses.today === "taken" ? U.badge("taken today", "ok") : '<button class="btn btn-primary btn-sm" data-action="takeDose" data-id="' + md.id + '">Taken</button>') + "</li>";
      }, { empty: "No Medications." }) +
      '<form class="card form" data-submit="addMed"><h2>Add a Medication</h2>' +
      U.field("Whose", U.select("who", healthPeople().map(function (m) { return [m.id, m.name]; }), healthWho())) +
      U.field("Medicine or supplement", U.input("name", "", "required")) +
      '<div class="field-row">' + U.field("Dose", U.input("dose", "", 'placeholder="10 mg"')) + U.field("Schedule", U.select("schedule", ["Every day at 8:00 AM", "Every day at 8:00 PM", "Twice a day", "As needed"], "Every day at 8:00 AM")) + "</div>" +
      '<button class="btn btn-primary btn-lg" type="submit">Add</button></form></section>';
  } };
  S.addMed = function (v) { db().health.medications.push({ id: U.id("md"), memberId: v.who, name: v.name, dose: v.dose, schedule: v.schedule, doses: { today: "due" } }); U.toast(v.name + " added."); };

  R["/health/connections"] = { title: "Health Connections", back: "/health", backLabel: "Health", render: function () {
    var off = areaOff("health", "Health Connections"); if (off) return off;
    var v = U.viewer();
    return '<section class="page">' + U.pageHead("Health Connections", { slice: 5 }) + healthNav("/health/connections") +
      (db().health.connectors.length === 0 ? U.empty("Nothing to connect yet.", "link") : '<ul class="cards">' + db().health.connectors.map(function (c) {
        var mine = c.mine[v.id];
        return '<li class="card compact"><div class="section-head"><h2>' + esc(c.name) + "</h2>" + (mine ? U.badge("connected", "ok") : "") + '</div><p class="meta">' + esc(c.what) + "</p>" +
          (mine ? '<p class="meta">' + esc(mine.account) + " · last brought in " + U.ago(mine.last) + '</p><button class="btn btn-secondary btn-block" data-action="hDisconnect" data-id="' + c.id + '">Disconnect</button>'
            : '<button class="btn btn-primary btn-block" data-action="hConnect" data-id="' + c.id + '">Connect ' + esc(c.name) + "</button>") + "</li>";
      }).join("") + "</ul>") +
      U.note(["Withings and Oura sign in through their own page (OAuth). Health Auto Export instead sends from the iPhone app to an address the Member copies here.", "Guess: the same card style as Training Connections."]) + "</section>";
  } };
  A.hConnect = function (el, d) { var c = find(db().health.connectors, d.id); c.mine[db().viewerId] = { account: U.viewer().email, last: Date.now() }; U.log(U.viewer().name + " connected " + c.name); U.toast(c.name + " is connected."); };
  A.hDisconnect = function (el, d) { var c = find(db().health.connectors, d.id); delete c.mine[db().viewerId]; U.toast(c.name + " was disconnected."); };

  R["/health/summary"] = { title: "Doctor's summary", back: "/health", backLabel: "Health", render: function () {
    var off = areaOff("health", "Doctor's summary"); if (off) return off;
    var who = healthWho(), m = U.member(who), o = db().health.observations[who] || {};
    var last = function (k) { return o[k] && o[k].length ? o[k][o[k].length - 1].value.toFixed(OBS[k].dec) + " " + OBS[k].unit : "none"; };
    return '<section class="page">' + U.pageHead("Doctor's summary", { slice: 5, lede: "One page to show or send before a Visit. Written by " + esc(U.first(m)) + "'s Agent from approved records only." }) + whoPicker() +
      '<div class="card"><h2>' + esc(m.name) + '</h2><dl class="kv"><dt>Weight</dt><dd>' + last("weight") + "</dd><dt>Resting pulse</dt><dd>" + last("pulse") + "</dd><dt>Blood pressure</dt><dd>" + (o.bp ? o.bp[0].sys + "/" + o.bp[0].dia : "none") + "</dd><dt>Medications</dt><dd>" + esc(db().health.medications.filter(function (x) { return x.memberId === who; }).map(function (x) { return x.name + " " + x.dose; }).join(", ") || "none") + "</dd><dt>Alerts</dt><dd>" + esc(db().health.alerts.filter(function (a) { return a.memberId === who; }).map(function (a) { return a.text; }).join("; ") || "none") + "</dd></dl></div>" +
      '<div class="btn-row"><button class="btn btn-primary" data-action="toast" data-text="Shared as a PDF (prototype).">Share as PDF</button><a class="btn btn-secondary" href="#/health">Done</a></div></section>';
  } };

  /* ======================= Calendar (slice 6) ======================= */
  function monday(offsetWeeks) { var d = new Date(); d.setHours(0, 0, 0, 0); var dow = (d.getDay() + 6) % 7; return d.getTime() - dow * D + (offsetWeeks || 0) * 7 * D; }
  function calOf(id) { return find(db().calendar.calendars, id) || {}; }
  R["/calendar"] = { title: "Calendar", layout: "wide", render: function () {
    var off = areaOff("calendar", "Calendar"); if (off) return off;
    var wk = FF.view.week || 0, start = monday(wk);
    var on = db().calendar.calendars.filter(function (c) { return c.on; }).map(function (c) { return c.id; });
    var out = '<section class="page">' + U.pageHead("Calendar", { slice: 6, lede: "The Family's Google Calendar, both ways, with Tasks that are due." }) +
      '<div class="section-head"><button class="btn btn-secondary btn-sm" data-action="week" data-d="-1">‹ Last week</button><strong>' + new Date(start).toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " to " + new Date(start + 6 * D).toLocaleDateString("en-US", { month: "short", day: "numeric" }) + '</strong><button class="btn btn-secondary btn-sm" data-action="week" data-d="1">Next week ›</button></div><div class="week">';
    for (var i = 0; i < 7; i++) {
      var day = start + i * D, ds = new Date(day).toDateString();
      var evs = db().calendar.events.filter(function (e) { return on.indexOf(e.calendarId) >= 0 && new Date(e.start).toDateString() === ds; }).sort(function (a, b) { return a.start - b.start; });
      var tasks = db().tasks.items.filter(function (t) { return t.dueAt && t.state !== "done" && new Date(t.dueAt).toDateString() === ds; });
      var chores = db().chores.filter(function (c) { return c.dueAt && c.status === "open" && new Date(c.dueAt).toDateString() === ds; });
      out += '<div class="day' + (ds === new Date().toDateString() ? " today" : "") + '"><div class="day-label"><div class="dow">' + new Date(day).toLocaleDateString("en-US", { weekday: "short" }) + '</div><div class="dnum">' + new Date(day).getDate() + '</div></div><div class="day-items">' +
        evs.map(function (e) { return '<a class="ev" href="#/calendar/event?id=' + e.id + '" style="--item-color:' + calOf(e.calendarId).color + '"><span class="ev-title">' + esc(e.title) + '</span><span class="meta subline">' + (e.allDay ? "All day" : U.time(e.start) + " to " + U.time(e.end)) + (e.who.length ? " · " + e.who.map(function (w) { return U.first(U.member(w)); }).join(", ") : "") + "</span></a>"; }).join("") +
        tasks.map(function (t) { return '<a class="ev task" href="#/tasks/task?id=' + t.id + '"><span class="ev-title">○ ' + esc(t.title) + '</span><span class="meta subline">Task due · ' + esc(t.assigneeId ? U.first(U.member(t.assigneeId)) : "anyone") + "</span></a>"; }).join("") +
        chores.map(function (c) { return '<a class="ev task" href="#/chores"><span class="ev-title">✓ ' + esc(c.title) + '</span><span class="meta subline">Chore due</span></a>'; }).join("") +
        (evs.length + tasks.length + chores.length === 0 ? '<span class="meta-minor">Nothing</span>' : "") + "</div></div>";
    }
    out += '</div><a class="btn btn-primary btn-lg btn-block" href="#/calendar/new">Add an Event</a>' + U.linkRow("/calendar/settings", "Calendars and sync", '<span class="meta-minor">synced ' + U.ago(db().calendar.lastSync) + "</span>") +
      U.note(["Planned, slice 6. Google Calendar stays the calendar (ADR-0007): an Event is seen by whoever Google shares that calendar with.", "A Task's due date is not an Event: Tasks and Chores show in grey and live in ForteFamily only.", "Guess: one week as a list of days, phone first. A month grid could come later."]) + "</section>";
    return out;
  } };
  A.week = function (el, d) { FF.view.week = (FF.view.week || 0) + Number(d.d); };
  R["/calendar/event"] = { title: "Event", back: "/calendar", backLabel: "Calendar", render: function (p) {
    var e = find(db().calendar.events, p.id);
    if (!e) return R["/404"].render();
    var c = calOf(e.calendarId);
    return '<section class="page">' + U.pageHead(e.title, { slice: 6 }) + '<div class="card"><dl class="kv"><dt>When</dt><dd>' + (e.allDay ? U.date(e.start) + ", all day" : U.when(e.start) + " to " + U.time(e.end)) + '</dd><dt>Calendar</dt><dd><span class="color-dot" style="--item-color:' + c.color + '" aria-hidden="true">●</span> ' + esc(c.name) + "</dd><dt>Seen by</dt><dd>" + esc(c.sharedWith === "everyone" ? "Everyone Google shares it with" : c.sharedWith) + "</dd><dt>Who</dt><dd>" + esc(e.who.map(U.nameOf).join(", ") || "The Family") + "</dd></dl></div>" +
      '<div class="btn-row"><a class="btn btn-secondary" href="#/calendar">Back</a><button class="btn btn-secondary btn-delete" data-action="deleteEvent" data-id="' + e.id + '">Delete</button></div>' +
      U.note(["Changes here are written to Google Calendar, and changes in Google come back within minutes."]) + "</section>";
  } };
  A.deleteEvent = function (el, d) {
    var e = find(db().calendar.events, d.id);
    return U.confirm("Delete " + e.title + " from Google Calendar too?", "Delete", true).then(function (ok) {
      if (!ok) return false;
      db().calendar.events = db().calendar.events.filter(function (x) { return x.id !== e.id; });
      U.toast(e.title + " was deleted.");
      FF.go("/calendar");
    });
  };
  R["/calendar/new"] = { title: "Add an Event", back: "/calendar", backLabel: "Calendar", render: function () {
    var off = areaOff("calendar", "Add an Event"); if (off) return off;
    return '<section class="page">' + U.pageHead("Add an Event", { slice: 6 }) + '<form class="card form" data-submit="addEvent">' +
      U.field("What", U.input("title", "", "required")) +
      '<div class="field-row">' + U.field("Starts", U.input("start", U.toLocalInput(Date.now() + 864e5), 'type="datetime-local" required')) + "</div>" +
      U.field("Minutes", U.input("minutes", "60", 'type="number" min="5"')) +
      U.field("Calendar", U.select("calendarId", db().calendar.calendars.map(function (c) { return [c.id, c.name]; }), "g1")) +
      '<fieldset><legend class="legend">Who</legend><div class="radios">' + db().members.map(function (m) { return '<label class="check"><input type="checkbox" name="w-' + m.id + '"> ' + esc(U.first(m)) + "</label>"; }).join("") + "</div></fieldset>" +
      '<p class="meta">An Event for someone else waits as a Proposal when an Agent adds it.</p>' +
      '<div class="btn-row"><button class="btn btn-primary btn-lg" type="submit">Add</button><a class="btn btn-secondary btn-lg" href="#/calendar">Cancel</a></div></form></section>';
  } };
  S.addEvent = function (v) {
    var start = U.fromLocalInput(v.start);
    var who = db().members.filter(function (m) { return v["w-" + m.id]; }).map(function (m) { return m.id; });
    db().calendar.events.push({ id: U.id("e"), calendarId: v.calendarId, title: v.title, start: start, end: start + Number(v.minutes || 60) * 60e3, who: who });
    FF.view.week = Math.floor((start - monday(0)) / (7 * D));
    U.toast(v.title + " was added to Google Calendar.");
    FF.go("/calendar");
  };
  R["/calendar/settings"] = { title: "Calendars", back: "/calendar", backLabel: "Calendar", render: function () {
    return '<section class="page">' + U.pageHead("Calendars and sync", { slice: 6 }) +
      '<div class="card"><div class="section-head"><h2>Google Calendar</h2>' + U.badge("connected", "ok") + '</div><p class="meta">dana@example.com · synced ' + U.ago(db().calendar.lastSync) + '</p><button class="btn btn-secondary" data-action="syncNow">Sync now</button></div>' +
      '<div class="section"><h2>Calendars shown</h2>' + (db().calendar.calendars.length === 0 ? U.empty("No calendars yet.") : '<ul class="list">' + db().calendar.calendars.map(function (c) {
        return '<li><span class="color-dot" style="--item-color:' + c.color + '" aria-hidden="true">●</span><span class="row-main"><span class="row-title">' + esc(c.name) + '</span><span class="meta subline">Seen by ' + esc(c.sharedWith) + '</span></span><label class="tap-box"><input type="checkbox" aria-label="Show ' + esc(c.name) + '" data-change="calToggle" data-id="' + c.id + '"' + (c.on ? " checked" : "") + "></label></li>";
      }).join("") + "</ul>") + "</div>" + U.note(["Each Member connects their own Google account; a calendar shows here only if Google shares it with them."]) + "</section>";
  } };
  A.syncNow = function () { db().calendar.lastSync = Date.now(); U.toast("Synced with Google Calendar."); };
  C.calToggle = function (el, v, d) { find(db().calendar.calendars, d.id).on = el.checked; };

  /* ======================= Tasks and Projects (slice 7) ======================= */
  function tasksNav(cur) { return U.seg("Tasks", [["/tasks", "My Tasks"], ["/tasks/projects", "Projects"], ["/tasks/import", "Bring in"]], cur); }
  function taskRow(t) {
    var meta = [t.assigneeId ? U.first(U.member(t.assigneeId)) : "Anyone"];
    if (t.dueAt) meta.push("due " + U.when(t.dueAt));
    if (t.repeats) meta.push(t.repeats.toLowerCase());
    if (t.subtasks.length) meta.push(t.subtasks.filter(function (s) { return s.d; }).length + "/" + t.subtasks.length + " subtasks");
    if (t.projectId) meta.push(find(db().tasks.projects, t.projectId).name);
    if (t.fromMeeting) meta.push("Action Item");
    var done = t.state === "done";
    return '<li><div class="task-row"><button class="tick" role="checkbox" aria-checked="' + done + '" aria-label="Done: ' + esc(t.title) + '" data-action="toggleTask" data-id="' + t.id + '">' + (done ? U.icon("check", 16) : "") + '</button><a href="#/tasks/task?id=' + t.id + '" class="task-link"><span class="row-title' + (done ? " done-text" : "") + '">' + esc(t.title) + '</span><span class="meta subline">' + esc(meta.join(" · ")) + "</span></a></div></li>";
  }
  R["/tasks"] = { title: "Tasks", layout: "columns", render: function () {
    var off = areaOff("tasks", "Tasks"); if (off) return off;
    var v = U.viewer(), filter = FF.view.taskFilter || "mine";
    var items = db().tasks.items.filter(function (t) { return filter === "all" || t.assigneeId === v.id; });
    var open = items.filter(function (t) { return t.state !== "done"; }).sort(function (a, b) { return (a.dueAt || 9e15) - (b.dueAt || 9e15); });
    var done = items.filter(function (t) { return t.state === "done"; });
    return '<section class="page">' + U.pageHead("Tasks", { slice: 7 }) + tasksNav("/tasks") +
      '<div class="chips">' + [["mine", "Mine"], ["all", "Everyone's"]].map(function (f) { return '<button class="btn btn-sm ' + (f[0] === filter ? "btn-primary" : "btn-secondary") + '" data-action="taskFilter" data-f="' + f[0] + '">' + f[1] + "</button>"; }).join("") + "</div>" +
      '<form class="form inline-form" data-submit="quickTask"><input class="input" name="title" placeholder="Add a Task" required aria-label="Add a Task"><button class="btn btn-primary" type="submit">Add</button></form>' +
      U.listSection("Open", open, taskRow, { empty: "Nothing open." }) + U.listSection("Done", done, taskRow, { hideEmpty: true }) +
      U.note(["Planned, slice 7: replaces Microsoft To Do and Asana for family use.", "A Chore is a Task that earns Points; an Action Item is a Task a Meeting created (marked here)."]) + "</section>";
  } };
  A.taskFilter = function (el, d) { FF.view.taskFilter = d.f; };
  A.toggleTask = function (el, d) { var t = find(db().tasks.items, d.id); t.state = t.state === "done" ? "todo" : "done"; if (t.state === "done") U.toast(t.title + ": done."); };
  S.quickTask = function (v) { db().tasks.items.unshift({ id: U.id("t"), title: v.title.trim(), projectId: null, section: null, assigneeId: db().viewerId, dueAt: null, state: "todo", subtasks: [] }); U.toast("Task added."); };
  R["/tasks/task"] = { title: "Task", back: "/tasks", backLabel: "Tasks", render: function (p) {
    var t = find(db().tasks.items, p.id);
    if (!t) return R["/404"].render();
    var pj = t.projectId ? find(db().tasks.projects, t.projectId) : null;
    return '<section class="page">' + U.pageHead(t.title, { slice: 7 }) + '<form class="card form" data-submit="saveTask" data-id="' + t.id + '">' +
      U.field("Task", U.input("title", t.title, "required")) +
      U.field("Assignee", U.select("assigneeId", [["", "Anyone"]].concat(db().members.map(function (m) { return [m.id, m.name]; })), t.assigneeId || "")) +
      U.field("Due (optional)", U.input("due", U.toLocalInput(t.dueAt), 'type="datetime-local"')) +
      U.field("Repeats", U.select("repeats", ["Never", "Every day", "Every week", "Every month", "Every 3 months"], t.repeats || "Never")) +
      (pj ? U.field("Section of " + pj.name, U.select("section", pj.sections, t.section)) : "") +
      '<button class="btn btn-primary btn-lg" type="submit">Save</button></form>' +
      '<div class="section"><h2>Subtasks</h2><ul class="list">' + t.subtasks.map(function (s, i) { return '<li><div class="task-row"><button class="tick" role="checkbox" aria-checked="' + s.d + '" data-action="toggleSub" data-id="' + t.id + '" data-i="' + i + '">' + (s.d ? U.icon("check", 16) : "") + '</button><span class="' + (s.d ? "done-text" : "") + '">' + esc(s.t) + "</span></div></li>"; }).join("") +
      '<li><form class="inline-form" data-submit="addSub" data-id="' + t.id + '"><input class="input" name="t" placeholder="Add a subtask" required aria-label="Add a subtask"><button class="btn btn-secondary" type="submit">Add</button></form></li></ul></div>' +
      (t.fromMeeting ? '<p class="meta">Action Item from the ' + esc(t.fromMeeting) + ".</p>" : "") +
      '<button class="btn btn-danger" data-action="deleteTask" data-id="' + t.id + '">Delete Task</button></section>';
  } };
  S.saveTask = function (v, f, d) { var t = find(db().tasks.items, d.id); t.title = v.title; t.assigneeId = v.assigneeId || null; t.dueAt = U.fromLocalInput(v.due); t.repeats = v.repeats === "Never" ? null : v.repeats; if (v.section) t.section = v.section; U.toast("Saved."); };
  A.toggleSub = function (el, d) { var s = find(db().tasks.items, d.id).subtasks[Number(d.i)]; s.d = !s.d; };
  S.addSub = function (v, f, d) { find(db().tasks.items, d.id).subtasks.push({ t: v.t, d: false }); };
  A.deleteTask = function (el, d) {
    var t = find(db().tasks.items, d.id);
    return U.confirm("Delete the Task " + t.title + "?", "Delete", true).then(function (ok) {
      if (!ok) return false;
      db().tasks.items = db().tasks.items.filter(function (x) { return x.id !== t.id; });
      FF.go("/tasks");
    });
  };
  R["/tasks/projects"] = { title: "Projects", layout: "columns", render: function () {
    var off = areaOff("tasks", "Projects"); if (off) return off;
    return '<section class="page">' + U.pageHead("Projects", { slice: 7 }) + tasksNav("/tasks/projects") +
      (db().tasks.projects.length === 0 ? U.empty("No Projects yet.") : '<ul class="list">' + db().tasks.projects.map(function (p) {
        var ts = db().tasks.items.filter(function (t) { return t.projectId === p.id; });
        return U.row("/tasks/board?id=" + p.id, p.name, ts.filter(function (t) { return t.state === "done"; }).length + " of " + ts.length + " done", '<span class="color-dot" style="--item-color:' + p.color + '" aria-hidden="true">■</span>');
      }).join("") + "</ul>") +
      '<form class="card form" data-submit="addProject"><h2>New Project</h2>' + U.field("Name", U.input("name", "", "required")) + U.field("Start from a template", U.select("template", [["", "Blank"]].concat(db().tasks.templates.map(function (t) { return [t, t]; })), "")) + '<button class="btn btn-primary btn-lg" type="submit">Create</button></form></section>';
  } };
  S.addProject = function (v) {
    var id = U.id("pj"), secs = v.template === "Trip packing" ? ["Clothes", "Gear", "Food"] : v.template === "Birthday party" ? ["Invite", "Food", "Day of"] : ["To do"];
    db().tasks.projects.push({ id: id, name: v.name, sections: secs, color: "#65a30d" });
    if (v.template) secs.forEach(function (s) { db().tasks.items.push({ id: U.id("t"), title: s + ": first step", projectId: id, section: s, assigneeId: null, dueAt: null, state: "todo", subtasks: [] }); });
    FF.go("/tasks/board?id=" + id);
  };
  R["/tasks/board"] = { title: "Board", back: "/tasks/projects", backLabel: "Projects", layout: "wide", render: function (p) {
    var pj = find(db().tasks.projects, p.id);
    if (!pj) return R["/404"].render();
    var ts = db().tasks.items.filter(function (t) { return t.projectId === pj.id; });
    var mode = FF.view.boardMode || "board";
    var out = '<section class="page">' + U.pageHead(pj.name, { slice: 7 }) + '<div class="chips">' + [["board", "Board"], ["list", "List"]].map(function (m) { return '<button class="btn btn-sm ' + (m[0] === mode ? "btn-primary" : "btn-secondary") + '" data-action="boardMode" data-m="' + m[0] + '">' + m[1] + "</button>"; }).join("") + "</div>";
    if (mode === "list") {
      out += pj.sections.map(function (s) { return U.listSection(s, ts.filter(function (t) { return t.section === s; }), taskRow, { empty: "Nothing here." }); }).join("");
    } else {
      out += '<div class="board">' + pj.sections.map(function (s) {
        var col = ts.filter(function (t) { return t.section === s; });
        return '<div class="board-col"><h3><span>' + esc(s) + '</span><span class="meta-minor">' + col.length + "</span></h3>" + col.map(function (t) {
          var i = pj.sections.indexOf(s);
          return '<div class="board-card"><a href="#/tasks/task?id=' + t.id + '" class="board-link' + (t.state === "done" ? " done-text" : "") + '">' + esc(t.title) + '</a><span class="meta-minor">' + esc(t.assigneeId ? U.first(U.member(t.assigneeId)) : "Anyone") + (t.dueAt ? " · " + U.date(t.dueAt) : "") + '</span><div class="btn-row">' +
            (i > 0 ? '<button class="btn btn-sm btn-secondary" data-action="moveTask" data-id="' + t.id + '" data-to="' + esc(pj.sections[i - 1]) + '" aria-label="Move left">‹</button>' : "") +
            (i < pj.sections.length - 1 ? '<button class="btn btn-sm btn-secondary" data-action="moveTask" data-id="' + t.id + '" data-to="' + esc(pj.sections[i + 1]) + '" aria-label="Move right">›</button>' : "") + "</div></div>";
        }).join("") + '<form class="inline-form" data-submit="boardAdd" data-id="' + pj.id + '" data-section="' + esc(s) + '"><input class="input" name="t" placeholder="Add" required aria-label="Add a Task to ' + esc(s) + '"><button class="btn btn-secondary" type="submit" aria-label="Add">+</button></form></div>';
      }).join("") + "</div>";
    }
    out += U.note(["Swipe sideways between sections. Guess: sections are the board's columns; the arrows stand in for drag and drop."]);
    return out + "</section>";
  } };
  A.boardMode = function (el, d) { FF.view.boardMode = d.m; };
  A.moveTask = function (el, d) { find(db().tasks.items, d.id).section = d.to; };
  S.boardAdd = function (v, f, d) { db().tasks.items.push({ id: U.id("t"), title: v.t, projectId: d.id, section: d.section, assigneeId: null, dueAt: null, state: "todo", subtasks: [] }); };
  R["/tasks/import"] = { title: "Bring in Tasks", render: function () {
    var off = areaOff("tasks", "Bring in Tasks"); if (off) return off;
    var im = db().tasks.imports;
    function card(key, name, what) {
      var x = im[key];
      return '<div class="card"><div class="section-head"><h2>' + name + "</h2>" + (x.done ? U.badge("brought in", "ok") : "") + '</div><p class="meta">' + what + "</p>" + (x.done ? "" : '<button class="btn btn-primary btn-block" data-action="importTasks" data-k="' + key + '">Sign in and bring in</button>') + "</div>";
    }
    return '<section class="page">' + U.pageHead("Bring in open Tasks", { slice: 7, lede: "Once, from the tools ForteFamily replaces. Done Tasks stay behind." }) + tasksNav("/tasks/import") +
      card("todo", "Microsoft To Do", im.todo.lists + " lists, " + im.todo.tasks + " open Tasks") + card("asana", "Asana", im.asana.projects + " projects, " + im.asana.tasks + " open Tasks") + "</section>";
  } };
  A.importTasks = function (el, d) { db().tasks.imports[d.k].done = true; U.toast("Open Tasks brought in."); };

  /* ======================= Food (slice 8) ======================= */
  function foodNav(cur) { return U.seg("Food", [["/food", "Meal Plan"], ["/food/recipes", "Recipes"], ["/food/pantry", "Pantry"], ["/food/shopping", "Shopping List"]], cur); }
  var SLOTS = ["Breakfast", "Lunch", "Dinner"];
  // One column: the week's list is the whole screen, and in two columns it
  // would stand alone beside its one button.
  R["/food"] = { title: "Meal Plan", render: function () {
    var off = areaOff("food", "Food"); if (off) return off;
    var start = monday(0);
    var out = '<section class="page">' + U.pageHead("Meal Plan", { slice: 8, lede: "This week's Meals, settled in the Family Meeting." }) + foodNav("/food") + '<div class="cards">';
    for (var i = 0; i < 7; i++) {
      var day = start + i * D;
      out += '<div class="card compact"><div class="section-head"><h3>' + new Date(day).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }) + "</h3>" + (new Date(day).toDateString() === new Date().toDateString() ? U.badge("today", "highlight") : "") + "</div>";
      SLOTS.forEach(function (slot) {
        var m = db().food.plan.find(function (x) { return x.day === i && x.slot === slot; });
        var what = m ? (m.recipeId ? find(db().food.recipes, m.recipeId).title : m.text) : null;
        if (!m && slot !== "Dinner") return;
        out += '<div class="draft-val"><span class="meta slot-name">' + slot + "</span>" + (what ? (m.recipeId ? '<a href="#/food/recipe?id=' + m.recipeId + '" class="slot-meal">' + esc(what) + "</a>" : '<span class="slot-meal">' + esc(what) + "</span>") : '<span class="meta-minor slot-meal">Not planned</span>') +
          '<button class="btn btn-sm btn-quiet" data-action="planSlot" data-day="' + i + '" data-slot="' + slot + '">' + (what ? "Change" : "Plan") + "</button></div>";
      });
      out += "</div>";
    }
    out += '</div><button class="btn btn-secondary btn-block" data-action="planToShopping">Add what the Meal Plan needs to the Shopping List</button>' +
      U.note(["Planned, slice 8. Tap Plan or Change to cycle through Recipes, leftovers and eating out (a real picker later).", "Breakfast and lunch rows show only when planned, to keep a phone screen short."]) + "</section>";
    return out;
  } };
  A.planSlot = function (el, d) {
    var day = Number(d.day), plan = db().food.plan;
    var opts = db().food.recipes.map(function (r) { return { recipeId: r.id }; }).concat([{ text: "Leftovers" }, { text: "Eating out" }]);
    var cur = plan.find(function (x) { return x.day === day && x.slot === d.slot; });
    var idx = cur ? opts.findIndex(function (o) { return (o.recipeId && o.recipeId === cur.recipeId) || (o.text && o.text === cur.text); }) : -1;
    var next = opts[(idx + 1) % opts.length];
    if (cur) { delete cur.recipeId; delete cur.text; Object.assign(cur, next); } else plan.push(Object.assign({ day: day, slot: d.slot }, next));
  };
  A.planToShopping = function () {
    var added = 0;
    db().food.plan.forEach(function (m) {
      if (!m.recipeId) return;
      var r = find(db().food.recipes, m.recipeId);
      r.ingredients.slice(0, 2).forEach(function (ing) {
        if (!db().food.shopping.some(function (s) { return s.name === ing; })) { db().food.shopping.push({ id: U.id("s"), name: ing, done: false, by: "Meal Plan: " + r.title }); added++; }
      });
    });
    U.toast(added ? U.plural(added, "item") + " added to the Shopping List." : "The Shopping List already has them.");
  };
  R["/food/recipes"] = { title: "Recipes", layout: "columns", render: function () {
    var off = areaOff("food", "Recipes"); if (off) return off;
    return '<section class="page">' + U.pageHead("Recipes", { slice: 8 }) + foodNav("/food/recipes") +
      '<a class="btn btn-primary btn-lg btn-block" href="#/food/import">' + U.icon("link", 18) + " Add from a link</a>" +
      '<input class="input" type="search" placeholder="Find a Recipe" data-filter="rclist" aria-label="Find a Recipe">' +
      (db().food.recipes.length === 0 ? U.empty("No Recipes yet.") : '<ul class="list" id="rclist">' + db().food.recipes.map(function (r) {
        return '<li data-text="' + esc((r.title + " " + r.tags.join(" ")).toLowerCase()) + '"><a class="row" href="#/food/recipe?id=' + r.id + '"><span class="row-main"><span class="row-title">' + esc(r.title) + '</span><span class="meta subline">' + r.minutes + " min · serves " + r.serves + " · " + esc(r.tags.join(", ")) + '</span></span><span class="chev">›</span></a></li>';
      }).join("") + "</ul>") + "</section>";
  } };
  R["/food/recipe"] = { title: "Recipe", back: "/food/recipes", backLabel: "Recipes", layout: "columns", render: function (p) {
    var r = find(db().food.recipes, p.id);
    if (!r) return R["/404"].render();
    return '<section class="page">' + U.pageHead(r.title, { slice: 8, lede: r.minutes + " min · serves " + r.serves + " · " + esc(r.source) }) +
      '<div class="card"><h2>Ingredients</h2><ul class="bullets">' + r.ingredients.map(function (i) { return "<li>" + esc(i) + "</li>"; }).join("") + '</ul><button class="btn btn-secondary" data-action="recipeToShopping" data-id="' + r.id + '">Add all to the Shopping List</button></div>' +
      '<div class="card"><h2>Steps</h2><ol class="steps">' + r.steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol></div>" +
      '<div class="btn-row"><button class="btn btn-primary" data-action="recipeTonight" data-id="' + r.id + '">Cook it tonight</button></div></section>';
  } };
  A.recipeToShopping = function (el, d) { var r = find(db().food.recipes, d.id); r.ingredients.forEach(function (i) { db().food.shopping.push({ id: U.id("s"), name: i, done: false, by: r.title }); }); U.toast(U.plural(r.ingredients.length, "item") + " added."); };
  A.recipeTonight = function (el, d) {
    var dow = (new Date().getDay() + 6) % 7, plan = db().food.plan;
    var cur = plan.find(function (x) { return x.day === dow && x.slot === "Dinner"; });
    if (cur) { delete cur.text; cur.recipeId = d.id; } else plan.push({ day: dow, slot: "Dinner", recipeId: d.id });
    U.toast("On tonight's Meal Plan.");
  };
  R["/food/import"] = { title: "Add a Recipe from a link", back: "/food/recipes", backLabel: "Recipes", render: function () {
    var st = FF.view.recipeImport;
    var out = '<section class="page">' + U.pageHead("Add a Recipe from a link", { slice: 8 }) +
      '<form class="card form" data-submit="importRecipe">' + U.field("Link to the recipe", U.input("url", st ? st.url : "", 'type="url" required placeholder="https://"')) + '<button class="btn btn-primary btn-lg" type="submit"' + (st && st.state === "reading" ? " disabled" : "") + ">" + (st && st.state === "reading" ? "Reading the page…" : "Read it") + "</button></form>";
    if (st && st.state === "read") {
      out += '<div class="card"><h2>' + esc(st.title) + '</h2><p class="meta">30 min · serves 4 · from ' + esc(st.host) + '</p><ul class="bullets"><li>1 lb salmon</li><li>2 cups rice</li><li>1 cucumber</li><li>3 tbsp soy sauce</li></ul><div class="btn-row"><button class="btn btn-primary" data-action="saveImported">Save Recipe</button><button class="btn btn-secondary" data-action="discardImported">Discard</button></div></div>';
    }
    return out + U.note(["Planned, slice 8: the page's recipe data is read and shown for a check before it is saved. Any link works here."]) + "</section>";
  } };
  S.importRecipe = function (v) {
    var host = "the page"; try { host = new URL(v.url).hostname; } catch (e) { /* keep "the page" */ }
    FF.view.recipeImport = { url: v.url, state: "reading", host: host };
    setTimeout(function () { FF.view.recipeImport = { url: v.url, state: "read", host: host, title: "Salmon rice bowls" }; FF.rerender(); }, 1200);
  };
  A.saveImported = function () {
    var st = FF.view.recipeImport, id = U.id("rc");
    db().food.recipes.unshift({ id: id, title: st.title, minutes: 30, serves: 4, source: st.host, tags: ["Dinner"], ingredients: ["1 lb salmon", "2 cups rice", "1 cucumber", "3 tbsp soy sauce"], steps: ["Cook the rice.", "Roast the salmon 12 minutes at 400 F.", "Slice the cucumber and build the bowls."] });
    FF.view.recipeImport = null;
    U.toast("Recipe saved.");
    FF.go("/food/recipe?id=" + id);
  };
  A.discardImported = function () { FF.view.recipeImport = null; };
  R["/food/pantry"] = { title: "Pantry", layout: "columns", render: function () {
    var off = areaOff("food", "Pantry"); if (off) return off;
    var now = Date.now();
    var items = db().food.pantry.slice().sort(function (a, b) { return (a.expiresAt || 9e15) - (b.expiresAt || 9e15); });
    var soon = items.filter(function (i) { return i.expiresAt && i.expiresAt - now < 3 * D; });
    var places = ["Fridge", "Freezer", "Pantry", "Garage"];
    var scan = FF.view.scan;
    var out = '<section class="page">' + U.pageHead("Pantry", { slice: 8 }) + foodNav("/food/pantry") +
      '<div class="btn-row"><button class="btn btn-primary btn-lg" data-action="scanBarcode">' + U.icon("barcode", 18) + ' Scan a barcode</button></div>';
    if (scan) {
      out += '<form class="card form" data-submit="addStock"><div class="section-head"><h2>Found: Greek yogurt</h2><span class="meta-minor">0000000000086</span></div>' +
        '<div class="field-row">' + U.field("Amount", U.input("amount", "1 tub")) + U.field("Where", U.select("place", places, "Fridge")) + "</div>" +
        U.field("Expires", U.input("expires", U.toLocalInput(now + 14 * D).slice(0, 10), 'type="date"')) +
        '<div class="btn-row"><button class="btn btn-primary" type="submit">Add to the Pantry</button><button class="btn btn-secondary" type="button" data-action="cancelScan">Cancel</button></div></form>';
    }
    if (soon.length) out += '<p class="notice inline">' + U.plural(soon.length, "Stock Item") + " expire within 3 days or already have: " + esc(soon.map(function (s) { return s.name; }).join(", ")) + ".</p>";
    if (items.length === 0) out += U.empty("Nothing in the Pantry yet.");
    out += places.map(function (pl) {
      return U.listSection(pl, items.filter(function (i) { return i.place === pl; }), function (i) {
        var exp = i.expiresAt ? (i.expiresAt < now ? U.badge("expired", "alert") : i.expiresAt - now < 3 * D ? U.badge("expires " + U.date(i.expiresAt).split(",")[0], "warn") : '<span class="meta-minor">' + new Date(i.expiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) + "</span>") : "";
        return '<li><span class="row-main"><span class="row-title">' + esc(i.name) + '</span><span class="meta subline">' + esc(i.amount) + "</span></span>" + exp + '<button class="btn btn-sm btn-quiet" data-action="useUp" data-id="' + i.id + '">Used up</button></li>';
      }, { hideEmpty: true });
    }).join("");
    return out + U.note(["Planned, slice 8. \"Scan a barcode\" uses the phone's camera; here it always finds Greek yogurt.", "Used up asks whether to add it to the Shopping List (here it just does)."]) + "</section>";
  } };
  A.scanBarcode = function () { FF.view.scan = true; };
  A.cancelScan = function () { FF.view.scan = false; };
  S.addStock = function (v) { db().food.pantry.push({ id: U.id("pt"), name: "Greek yogurt", amount: v.amount, place: v.place, expiresAt: v.expires ? new Date(v.expires + "T12:00").getTime() : null, barcode: "0000000000086" }); FF.view.scan = false; U.toast("Greek yogurt added to the Pantry."); };
  A.useUp = function (el, d) {
    var i = find(db().food.pantry, d.id);
    db().food.pantry = db().food.pantry.filter(function (x) { return x.id !== i.id; });
    db().food.shopping.push({ id: U.id("s"), name: i.name, done: false, by: "Pantry (used up)" });
    U.toast(i.name + " used up and added to the Shopping List.");
  };
  R["/food/shopping"] = { title: "Shopping List", layout: "columns", render: function () {
    var off = areaOff("food", "Shopping List"); if (off) return off;
    var list = db().food.shopping, open = list.filter(function (s) { return !s.done; }), got = list.filter(function (s) { return s.done; });
    function row(s) { return '<li><div class="task-row"><button class="tick" role="checkbox" aria-checked="' + s.done + '" aria-label="Got ' + esc(s.name) + '" data-action="toggleShop" data-id="' + s.id + '">' + (s.done ? U.icon("check", 16) : "") + '</button><span class="task-text"><span class="' + (s.done ? "done-text" : "row-title") + '">' + esc(s.name) + '</span><span class="meta-minor subline">' + esc(s.by) + "</span></span></div></li>"; }
    return '<section class="page">' + U.pageHead("Shopping List", { slice: 8, lede: "The one list of what the Family needs to buy." }) + foodNav("/food/shopping") +
      '<form class="form inline-form" data-submit="addShop"><input class="input" name="name" placeholder="Add an item" required aria-label="Add an item"><button class="btn btn-primary" type="submit">Add</button></form>' +
      U.listSection("To buy", open, row, { empty: "Nothing to buy." }) + U.listSection("In the cart", got, row, { hideEmpty: true }) +
      (got.length ? '<button class="btn btn-secondary btn-block" data-action="clearShop">Done shopping: put ' + U.plural(got.length, "item") + " in the Pantry</button>" : "") +
      U.note(["Agents with Act in Food may add to the Shopping List directly (requirements.md)."]) + "</section>";
  } };
  S.addShop = function (v) { db().food.shopping.unshift({ id: U.id("s"), name: v.name.trim(), done: false, by: U.viewer().name }); };
  A.toggleShop = function (el, d) { var s = find(db().food.shopping, d.id); s.done = !s.done; };
  A.clearShop = function () {
    var got = db().food.shopping.filter(function (s) { return s.done; });
    got.forEach(function (s) { db().food.pantry.push({ id: U.id("pt"), name: s.name, amount: "1", place: "Pantry", expiresAt: null, barcode: "" }); });
    db().food.shopping = db().food.shopping.filter(function (s) { return !s.done; });
    U.toast(U.plural(got.length, "item") + " moved to the Pantry.");
  };

  /* ======================= Meetings (slice 9) ======================= */
  function visibleMeetings() { return db().meetings.list.filter(function (m) { return m.kind === "family" || U.isParent(); }); }
  R["/meetings"] = { title: "Meetings", layout: "columns", render: function () {
    var off = areaOff("meetings", "Meetings"); if (off) return off;
    var ms = visibleMeetings(), next = U.byTime(ms.filter(function (m) { return m.status === "upcoming"; }), "at"), past = U.byTime(ms.filter(function (m) { return m.status === "done"; }), "at", true);
    return '<section class="page">' + U.pageHead("Meetings", { slice: 9, lede: "The weekly Family Meeting, prepared and recorded by the Family Agent." + (U.isParent() ? " Parents' Meetings are Shared with the Parents only." : "") }) +
      next.map(function (m) { return '<div class="card highlight"><p class="meta">Next</p><h2>' + esc(m.title) + '</h2><p class="meta">' + U.when(m.at) + " · " + U.plural(m.agenda.length, "Agenda Item") + '</p><div class="btn-row"><a class="btn btn-primary" href="#/meetings/agenda?id=' + m.id + '">Agenda</a><a class="btn btn-secondary" href="#/meetings/record?id=' + m.id + '">' + U.icon("mic", 18) + " Start</a></div></div>"; }).join("") +
      U.listSection("Past Meetings", past, function (m) { return U.row("/meetings/minutes?id=" + m.id, m.title, U.date(m.at) + " · " + m.minutes + " min · " + U.plural(m.decisions.length, "Decision"), "", m.kind === "parents" ? U.badge("Parents only", "restricted") : ""); }) +
      (U.isParent() ? '<button class="btn btn-secondary btn-block" data-action="newParentsMeeting">Plan a Parents\' Meeting</button>' : "") +
      U.note(["Planned, slice 9. View as a Child to see that the Parents' Meeting disappears."]) + "</section>";
  } };
  A.newParentsMeeting = function () { var id = U.id("mt"); db().meetings.list.push({ id: id, kind: "parents", title: "Parents' Meeting", at: Date.now() + 3 * D, status: "upcoming", agenda: [{ id: U.id("ag"), text: "Holiday plans", by: U.viewer().name }] }); FF.go("/meetings/agenda?id=" + id); };
  R["/meetings/agenda"] = { title: "Agenda", back: "/meetings", backLabel: "Meetings", render: function (p) {
    var m = find(db().meetings.list, p.id);
    if (!m || m.status !== "upcoming") return R["/404"].render();
    return '<section class="page">' + U.pageHead("Agenda", { slice: 9, lede: esc(m.title) + " · " + U.when(m.at) }) +
      (m.agenda.length === 0 ? U.empty("No Agenda Items yet.") : '<ol class="list">' + m.agenda.map(function (a, i) {
        return '<li><span class="meta-minor item-number">' + (i + 1) + '</span><span class="row-main"><span class="row-title">' + esc(a.text) + (a.conflict ? " " + U.badge("conflict", "warn") : "") + '</span><span class="meta subline">' + esc(a.by) + '</span></span><span class="btn-col btn-col-row">' +
          (i > 0 ? '<button class="btn btn-sm btn-quiet" data-action="agendaMove" data-id="' + m.id + '" data-item="' + a.id + '" data-d="-1" aria-label="Move up">↑</button>' : "") +
          '<button class="btn btn-sm btn-quiet btn-remove" data-action="agendaRemove" data-id="' + m.id + '" data-item="' + a.id + '" aria-label="Remove">×</button></span></li>';
      }).join("") + "</ol>") +
      '<form class="card form" data-submit="agendaAdd" data-id="' + m.id + '"><h2>Add an Agenda Item</h2>' + U.field("What to discuss", U.input("text", "", "required")) + '<label class="check"><input type="checkbox" name="conflict"> It is a conflict</label><button class="btn btn-primary btn-lg" type="submit">Add</button></form>' +
      '<a class="btn btn-primary btn-lg btn-block" href="#/meetings/record?id=' + m.id + '">' + U.icon("mic", 18) + " Start the Meeting</a>" +
      U.note(["The Family Agent drafts the agenda from last week's Action Items, the Meal Plan and what Members add. Every Member can add."]) + "</section>";
  } };
  S.agendaAdd = function (v, f, d) { find(db().meetings.list, d.id).agenda.push({ id: U.id("ag"), text: v.text, by: U.viewer().name, conflict: !!v.conflict }); };
  A.agendaMove = function (el, d) { var a = find(db().meetings.list, d.id).agenda, i = a.indexOf(find(a, d.item)), j = i + Number(d.d); var t = a[i]; a[i] = a[j]; a[j] = t; };
  A.agendaRemove = function (el, d) { var m = find(db().meetings.list, d.id); m.agenda = m.agenda.filter(function (a) { return a.id !== d.item; }); };
  var recTimer = null;
  R["/meetings/record"] = { title: "Recording", back: "/meetings", backLabel: "Meetings", render: function (p) {
    var m = find(db().meetings.list, p.id);
    if (!m) return R["/404"].render();
    var r = FF.view.rec && FF.view.rec.id === m.id ? FF.view.rec : { id: m.id, on: false, s: 0, item: 0 };
    FF.view.rec = r;
    var cur = m.agenda && m.agenda[r.item];
    return '<section class="page">' + U.pageHead(m.title, { slice: 9 }) +
      '<div class="card rec"><button class="rec-btn' + (r.on ? " on" : "") + '" data-action="recToggle">' + (r.on ? "Pause" : r.s ? "Resume" : "Record") + '</button><div class="rec-time" id="rectime">' + mm(r.s) + '</div><p class="meta">' + (r.on ? "Recording on this phone. The Worker writes the Transcript afterwards." : "Put the phone in the middle of the table.") + "</p></div>" +
      (cur ? '<div class="card"><p class="meta">Agenda Item ' + (r.item + 1) + " of " + m.agenda.length + "</p><h2>" + esc(cur.text) + '</h2><div class="btn-row"><button class="btn btn-secondary" data-action="recItem" data-d="-1"' + (r.item === 0 ? " disabled" : "") + '>Back</button><button class="btn btn-secondary" data-action="recItem" data-d="1"' + (r.item >= m.agenda.length - 1 ? " disabled" : "") + ">Next item</button></div></div>" : "") +
      '<button class="btn btn-primary btn-lg btn-block" data-action="recEnd" data-id="' + m.id + '"' + (r.s ? "" : " disabled") + ">End the Meeting</button></section>";
  }, after: function () {
    clearInterval(recTimer);
    if (FF.view.rec && FF.view.rec.on) recTimer = setInterval(function () {
      if (!FF.view.rec || !FF.view.rec.on) return clearInterval(recTimer);
      FF.view.rec.s++;
      var el = document.getElementById("rectime");
      if (el) el.textContent = mm(FF.view.rec.s); else clearInterval(recTimer);
    }, 1000);
  } };
  function mm(s) { return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); }
  A.recToggle = function () { FF.view.rec.on = !FF.view.rec.on; if (FF.view.rec.on && FF.view.rec.s === 0) FF.view.rec.s = 1; };
  A.recItem = function (el, d) { FF.view.rec.item += Number(d.d); };
  A.recEnd = function (el, d) {
    var m = find(db().meetings.list, d.id);
    clearInterval(recTimer);
    var mins = Math.max(1, Math.round(FF.view.rec.s / 60));
    FF.view.rec = null;
    m.status = "done"; m.minutes = mins;
    m.transcript = [{ who: "The Family Agent", t: "0:00", text: "(The Worker is writing the Transcript from the recording. In the real app this takes a few minutes.)" }];
    m.decisions = ["Draft: " + ((m.agenda && m.agenda[0]) ? m.agenda[0].text + ": agreed as discussed." : "Agreed as discussed.")];
    var tId = U.id("t");
    db().tasks.items.push({ id: tId, title: "Follow up: " + ((m.agenda && m.agenda[1]) ? m.agenda[1].text : "the Meeting"), projectId: null, section: null, assigneeId: db().viewerId, dueAt: Date.now() + 3 * D, state: "todo", fromMeeting: m.title + ", " + U.date(Date.now()), subtasks: [] });
    m.actionItems = [tId];
    // The next week's Family Meeting.
    if (m.kind === "family") db().meetings.list.push({ id: U.id("mt"), kind: "family", title: "Family Meeting", at: m.at + 7 * D, status: "upcoming", agenda: [{ id: U.id("ag"), text: "Last week's Action Items", by: "The Family Agent" }, { id: U.id("ag"), text: "How we improve as a family", by: "The Family Agent" }] });
    U.toast("Meeting ended. Minutes are on their way.");
    FF.go("/meetings/minutes?id=" + m.id);
  };
  R["/meetings/minutes"] = { title: "Minutes", back: "/meetings", backLabel: "Meetings", layout: "columns", render: function (p) {
    var m = find(db().meetings.list, p.id);
    if (!m || m.status !== "done") return R["/404"].render();
    if (m.kind === "parents" && !U.isParent()) return U.notAllowed("Parents' Meeting", "Shared with the Parents only.");
    var items = (m.actionItems || []).map(function (id) { return find(db().tasks.items, id); }).filter(Boolean);
    return '<section class="page">' + U.pageHead(m.title, { slice: 9, lede: U.date(m.at) + " · " + m.minutes + " min" + (m.kind === "parents" ? " · Shared with the Parents only" : "") }) +
      U.listSection("Decisions", m.decisions, function (d) { return '<li class="stack"><p>' + esc(d) + "</p></li>"; }) +
      '<div class="section"><div class="section-head"><h2>Action Items</h2><a href="#/tasks">Tasks</a></div>' + (items.length === 0 ? U.empty("No Action Items yet.") : '<ul class="list">' + items.map(function (t) { return '<li><span class="row-main"><span class="row-title' + (t.state === "done" ? " done-text" : "") + '">' + esc(t.title) + '</span><span class="meta subline">' + esc(t.assigneeId ? U.nameOf(t.assigneeId) : "Anyone") + (t.dueAt ? " · due " + U.date(t.dueAt) : "") + "</span></span></li>"; }).join("") + "</ul>") + "</div>" +
      '<details class="card"><summary class="row-title">Transcript</summary><div class="transcript">' + m.transcript.map(function (l) { return '<p><span class="meta-minor">' + l.t + "</span> <strong>" + esc(l.who) + ":</strong> " + esc(l.text) + "</p>"; }).join("") + "</div></details>" +
      U.note(["Action Items are Tasks (GLOSSARY): they show under Tasks with an Action Item mark.", "The Transcript is written by the Worker from the recording; Decisions and Action Items are drafted by the Family Agent for a Parent to confirm (guess)."]) + "</section>";
  } };

  /* ======================= Notes (slice 10) ======================= */
  function canSeeNote(n) {
    var v = U.viewer();
    if (n.ownerId === v.id) return true;
    if (n.shared === "Family") return true;
    if (n.shared === "Parents") return v.role === "parent";
    if (n.shared === "Private") { var o = U.member(n.ownerId); return v.role === "parent" && o && o.role === "child"; }
    return false;
  }
  // One column: the list is the whole screen, and in two columns its New
  // Note button would stand alone beside it.
  R["/notes"] = { title: "Notes", render: function () {
    var off = areaOff("notes", "Notes"); if (off) return off;
    var notes = db().notes.filter(canSeeNote).sort(function (a, b) { return b.updated - a.updated; });
    return '<section class="page">' + U.pageHead("Notes", { slice: 10, lede: "Family Notes. Personal notes stay where you already keep them." }) +
      '<a class="btn btn-primary btn-lg btn-block" href="#/notes/edit">New Note</a>' +
      (notes.length === 0 ? U.empty("No Notes yet.") : '<ul class="list">' + notes.map(function (n) { return U.row("/notes/edit?id=" + n.id, n.title, esc(U.first(U.member(n.ownerId))) + " · " + U.ago(n.updated), "", U.badge(n.shared === "Private" ? "Private" : n.shared === "Parents" ? "Parents" : "Shared", n.shared === "Private" ? "" : n.shared === "Parents" ? "restricted" : "highlight")); }).join("") + "</ul>") +
      U.note(["Planned, slice 10. A Note is Private or Shared like any other record."]) + "</section>";
  } };
  R["/notes/edit"] = { title: "Note", back: "/notes", backLabel: "Notes", render: function (p) {
    var n = p.id ? find(db().notes, p.id) : null;
    if (p.id && !n) return R["/404"].render();
    var mine = !n || n.ownerId === db().viewerId;
    return '<section class="page">' + U.pageHead(n ? n.title : "New Note", { slice: 10 }) +
      '<form class="form" data-submit="saveNote"' + (n ? ' data-id="' + n.id + '"' : "") + ">" +
      U.field("Title", U.input("title", n ? n.title : "", "required" + (mine ? "" : " readonly"))) +
      U.field("Note", U.textarea("body", n ? n.body : "", 'rows="10"' + (mine ? "" : " readonly"))) +
      U.field("Who sees it", U.select("shared", [["Private", "Only me (and Parents, for a Child)"], ["Parents", "The Parents"], ["Family", "The whole Family"]], n ? n.shared : "Family", mine ? "" : "disabled")) +
      (mine ? '<div class="btn-row"><button class="btn btn-primary btn-lg" type="submit">Save</button>' + (n ? '<button type="button" class="btn btn-secondary btn-lg btn-delete" data-action="deleteNote" data-id="' + n.id + '">Delete</button>' : "") + "</div>" : '<p class="meta">Only ' + esc(U.nameOf(n.ownerId)) + " (its Owner) changes this Note.</p>") + "</form></section>";
  } };
  S.saveNote = function (v, f, d) {
    if (d.id) { var n = find(db().notes, d.id); n.title = v.title; n.body = v.body; n.shared = v.shared; n.updated = Date.now(); }
    else db().notes.unshift({ id: U.id("n"), title: v.title, body: v.body, shared: v.shared, ownerId: db().viewerId, updated: Date.now() });
    U.toast("Note saved.");
    FF.go("/notes");
  };
  A.deleteNote = function (el, d) {
    return U.confirm("Delete this Note?", "Delete", true).then(function (ok) {
      if (!ok) return false;
      db().notes = db().notes.filter(function (n) { return n.id !== d.id; });
      FF.go("/notes");
    });
  };

  /* ======================= Talk to your Agent (slice 10) ======================= */
  R["/chat"] = { title: "Your Agent", back: "/", backLabel: "Home", render: function () {
    var v = U.viewer();
    return '<section class="page chat-page">' + U.pageHead("Your Agent", { slice: 10, lede: "It acts for you and sees only what you may see. Your conversations are Private." }) +
      '<div class="chips">' + U.AREAS.filter(function (a) { return U.actsAs(v.id, a) !== "off"; }).map(function (a) { return U.badge(U.AREA_NAMES[a] + ": " + U.LEVEL_NAMES[U.actsAs(v.id, a)], "highlight"); }).join("") + (U.AREAS.every(function (a) { return U.actsAs(v.id, a) === "off"; }) ? U.badge("Off in every Area: ask a Parent") : "") + "</div>" +
      '<div class="chat" id="chat">' + db().chat.map(function (m) { return '<div class="bubble ' + m.from + '">' + esc(m.text) + (m.proposal ? '<div class="proposal">Waits as a Proposal: ' + esc(m.proposal) + ' <a href="#/proposals">Proposals</a></div>' : "") + "</div>"; }).join("") + "</div>" +
      '<div class="chips">' + ["What's for dinner this week?", "Make Theo's dishwasher Chore 5 Points", "Plan my next workout"].map(function (s) { return '<button class="btn btn-sm btn-secondary" data-action="chatSuggest" data-text="' + esc(s) + '">' + esc(s) + "</button>"; }).join("") + "</div>" +
      '<form class="composer" data-submit="chatSend"><input class="input" name="text" placeholder="Ask your Agent" required autocomplete="off" aria-label="Message"><button class="btn btn-primary" type="submit">Send</button></form>' +
      U.note(["Planned, slice 10. The replies here are canned.", "A change the Agent may not make directly comes back as a Proposal, with a link."]) + "</section>";
  }, after: function () { var c = document.getElementById("chat"); if (c && c.lastElementChild) c.lastElementChild.scrollIntoView({ block: "nearest" }); } };
  function agentReply(text) {
    var t = text.toLowerCase(), v = U.viewer();
    if (t.indexOf("dinner") >= 0 || t.indexOf("meal") >= 0) {
      var dow = (new Date().getDay() + 6) % 7, m = db().food.plan.find(function (x) { return x.day === dow && x.slot === "Dinner"; });
      return { text: "Tonight: " + (m ? (m.recipeId ? find(db().food.recipes, m.recipeId).title : m.text) : "nothing planned yet") + ". The rest of the week is on the Meal Plan." };
    }
    if (t.indexOf("chore") >= 0 || t.indexOf("points") >= 0) {
      var c = db().chores.find(function (x) { return x.title.indexOf("dishwasher") >= 0; });
      if (c) {
        var summary = "Change the Chore " + c.title + " to 5 Points";
        db().proposals.unshift({ id: U.id("p"), status: "pending", proposerId: v.id, byAgent: true, area: "choresAndRewards", at: Date.now(), summary: summary, apply: { kind: "editChore", id: c.id, values: { points: 5 } } });
        U.log(v.name + "'s Agent proposed in Chores and Rewards: " + summary);
        return { text: "I can't change a Chore's Points myself, so I asked a Parent.", proposal: summary };
      }
    }
    if (t.indexOf("workout") >= 0) {
      var en = db().enrollments[v.id];
      return { text: en ? "Next is StrongLifts Workout " + en.next + ": " + FF.nextWorkout(en).map(function (l) { return l.name + " " + l.weight + " " + en.unit; }).join(", ") + ". Want me to log it when you're done?" : "You follow no Program yet. StrongLifts 5×5 is the one available." };
    }
    if (t.indexOf("shopping") >= 0 || t.indexOf("add ") === 0) {
      var item = text.replace(/^add\s+/i, "").replace(/\s+to the shopping list.*$/i, "");
      db().food.shopping.unshift({ id: U.id("s"), name: item, done: false, by: v.name + "'s Agent" });
      return { text: "Added " + item + " to the Shopping List." };
    }
    return { text: "In this prototype I only know a few things: dinner, Chores, workouts and the Shopping List. The real Agent answers from everything you may see." };
  }
  function chat(text) {
    db().chat.push({ from: "me", text: text, at: Date.now() });
    var r = agentReply(text);
    db().chat.push({ from: "agent", text: r.text, proposal: r.proposal, at: Date.now() });
  }
  S.chatSend = function (v) { chat(v.text.trim()); };
  A.chatSuggest = function (el, d) { chat(d.text); };

  // Routes with an id in the path: one per Health document.
  FF.dynamicRoute = function (path) {
    var m = path.match(/^\/health\/reports\/([\w-]+)$/);
    return m ? docRoute(m[1]) : null;
  };
})();
