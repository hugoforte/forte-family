/* ForteFamily prototype: screens for what the app has built today (slices 1 to 4).
   Words and flows follow the forte-family repo's src/pages. */
(function () {
  "use strict";
  var FF = window.FF, U = FF.ui, esc = U.esc, R = FF.routes, A = FF.actions, S = FF.submits, C = FF.changes;
  var PROPOSED = "Sent to a Parent as a Proposal.";
  function db() { return FF.db; }
  function flash(key, text, error) { FF.flash[key] = { text: text, error: !!error }; }
  function find(list, id) { return list.find(function (x) { return x.id === id; }); }

  /* ======================= Sign-in states (bare screens) ======================= */
  function bare(inner) { return '<main class="bare-main">' + inner + "</main>"; }
  R["/signin"] = { title: "Sign in", bare: true, render: function () {
    return bare('<img class="signin-logo" src="' + FF.themes.current().icon + '" alt="" width="64" height="64"><h1 class="signin-title">ForteFamily</h1><p class="lede">Sign in to see your Family.</p>' +
      '<a class="btn btn-primary btn-lg" href="#/signin/authkit">Sign in</a>' +
      U.note(["The real app sends you to the Family's hosted sign-in (WorkOS AuthKit), then back to the page you asked for.", "Other sign-in outcomes: <a href=\"#/not-a-member\">not a Member</a>, <a href=\"#/sign-in-reset\">sign-in needs a reset</a>, <a href=\"#/link-failed\">check failed</a>."]));
  } };
  R["/signin/authkit"] = { title: "Sign in", bare: true, render: function () {
    return bare('<p class="meta-minor">Hosted sign-in page (stand-in)</p><h1>Sign in to ForteFamily</h1>' +
      '<form class="form" data-submit="fakeSignIn">' + U.field("Email", U.input("email", U.viewer().email, 'type="email" required autocomplete="off"')) +
      '<button class="btn btn-primary btn-lg" type="submit">Continue</button></form>' +
      '<p class="meta">Any address of an invented Member signs in as them. An unknown address shows the not-a-Member screen.</p>' +
      U.note(["Guess: a stand-in for the AuthKit page, only so the click-through has a step here. The real page is WorkOS's, styled with the Family's colors."]));
  } };
  S.fakeSignIn = function (v) {
    var m = db().members.find(function (x) { return x.email.toLowerCase() === String(v.email).trim().toLowerCase(); });
    if (!m) { FF.go("/not-a-member"); return false; }
    db().viewerId = m.id;
    if (!m.signedIn) { m.signedIn = true; U.log(m.name + " signed in for the first time"); }
    FF.go("/");
  };
  R["/not-a-member"] = { title: "Not a Member", bare: true, render: function () {
    return bare('<h1>You\'re not a Member of this Family</h1><p class="lede">You signed in as someone@example.com. Ask a Parent to add you with this email address, then sign in again.</p><a class="btn btn-secondary btn-lg" href="#/signin">Sign out</a>');
  } };
  R["/sign-in-reset"] = { title: "Sign-in needs a reset", bare: true, render: function () {
    return bare('<h1>Your sign-in needs a reset</h1><p class="lede">You signed in as theo@example.com. This email address belongs to a Member, but it is linked to another sign-in. Ask a Parent to reset your sign-in on the Family page, then sign in again.</p><a class="btn btn-secondary btn-lg" href="#/signin">Sign out</a>');
  } };
  R["/link-failed"] = { title: "Sign-in check failed", bare: true, render: function () {
    return bare('<h1>We couldn\'t check your sign-in</h1><p class="lede">Something went wrong on our side. Try again in a moment.</p><a class="btn btn-primary btn-lg" href="#/">Try again</a><a class="btn btn-secondary btn-lg" href="#/signin">Sign out</a>');
  } };
  R["/404"] = { title: "Page not found", render: function () {
    return '<section class="page"><h1>Page not found</h1><a href="#/">Go home</a></section>';
  } };

  /* ======================= Home ======================= */
  R["/"] = { title: "Home", layout: "dashboard", render: function () {
    var v = U.viewer(), isP = U.isParent();
    // Fridge Door greets the viewer with their avatar beside the words.
    var hello = "<h1>Hi, " + esc(U.first(v)) + "</h1><p class=\"lede\">" + U.date(Date.now()) + "</p>";
    var out = FF.themes.current().id === "fridge-door"
      ? '<section class="page"><div class="page-head hello">' + U.avatar(v) + '<div class="hello-text">' + hello + "</div></div>"
      : '<section class="page"><div class="page-head">' + hello + "</div>";
    if (isP) {
      var pend = db().proposals.filter(function (p) { return p.status === "pending"; }).length;
      var conf = db().chores.filter(function (c) { return c.status === "done"; }).length;
      var give = db().purchases.filter(function (p) { return p.status === "waiting"; }).length;
      // [tone, room, zone]: the Area each count belongs to, in every theme's words.
      var stat = function (href, area, n, lbl) {
        return '<a class="stat tone-' + area[0] + " zone z-" + area[2] + (n ? "" : " is-zero") + '" data-room="' + area[1] + '" href="#' + href + '"><span class="num">' + n + '</span><span class="lbl">' + lbl + "</span></a>";
      };
      // home-main, home-side and home-areas place Home's blocks on a big
      // screen (css/layout.css).
      out += '<div class="section home-main"><div class="section-head"><h2>Waiting for you</h2></div><div class="stat-row">' +
        stat("/proposals", ["proposals", "proposals", "home"], pend, pend === 1 ? "Proposal" : "Proposals") +
        stat("/chores", ["chores", "chores", "chores"], conf, "Chores to confirm") +
        stat("/chores/rewards", ["rewards", "chores", "chores"], give, "Rewards to give") + "</div></div>";
    } else {
      out += U.yourPoints(db().points[v.id] || 0);
      var mine = db().chores.filter(function (c) { return c.status === "open" && (c.assigneeId === v.id || c.assigneeId === null); });
      out += U.listSection("Your Chores", U.byTime(mine, "dueAt"), function (c) {
        return '<li><span class="row-main"><span class="row-title">' + esc(c.title) + '</span><span class="meta subline">' + choreMeta(c) + '</span></span><button class="btn btn-primary btn-sm" data-action="markDone" data-id="' + c.id + '">Done</button></li>';
      }, { empty: "No Chores to do.", icon: "chores", link: '<a href="#/chores">All Chores</a>', cls: "home-main" });
    }
    // Today (planned Calendar)
    if (U.viewerCan("calendar")) {
      var today = U.byTime(db().calendar.events.filter(function (e) { return new Date(e.start).toDateString() === new Date().toDateString(); }), "start");
      out += '<div class="section home-side zone z-calendar"><div class="section-head"><h2>Today ' + U.planned(6) + '</h2><a href="#/calendar">Week</a></div><ul class="list">' +
        (today.length ? today.map(function (e) { return '<li><span class="row-main"><span class="row-title">' + esc(e.title) + '</span><span class="meta subline">' + U.time(e.start) + " to " + U.time(e.end) + "</span></span></li>"; }).join("") : U.empty("Nothing on the calendar today.", "calendar", "li")) + "</ul></div>";
    }
    var en = db().enrollments[v.id];
    if (en && U.viewerCan("training")) {
      out += '<div class="section home-side zone z-training"><div class="section-head"><h2>Next workout</h2><a href="#/training">Training</a></div><div class="card compact"><p class="row-title">StrongLifts Workout ' + en.next + '</p><p class="meta">' + nextWorkout(en).map(function (l) { return l.name + " " + l.weight + " " + en.unit; }).join(" · ") + '</p><a class="btn btn-primary" href="#/training/log?program=1">Log this workout</a></div></div>';
    }
    out += '<div class="section home-areas"><h2>Areas</h2><div class="grid-areas">' + areaTiles() + "</div></div>";
    out += U.linkRow("/notifications", "Notifications on this device");
    out += U.note([
      "The real Home today says only \"Chores are here. Calendar, Tasks and more arrive slice by slice.\" and links to Notifications. This Home is a proposal: what waits for you, today, the next workout, then every Area.",
      "Tiles for an Area the viewer has Off in are hidden (try viewing as Wren: no Health, Training or Notes).",
      "Tab bar guess: Home, Chores, Training, Proposals, More. The real app has Home, Chores, Training, Family, Proposals and (Parents) Activity; with 6 more Areas coming that no longer fits, so Family and Activity moved under More."
    ]);
    return out + "</section>";
  } };
  function areaTiles() {
    var tiles = [
      ["/chores", "chores", "Chores and Rewards", "choresAndRewards", null, U.isParent() ? db().chores.filter(function (c) { return c.status === "done"; }).length + " to confirm" : U.pointsText(db().points[db().viewerId] || 0)],
      ["/training", "training", "Training", "training", null, "Workouts and Programs"],
      ["/health", "health", "Health", "health", 5, "Observations, Lab Reports"],
      ["/calendar", "calendar", "Calendar", "calendar", 6, "Google Calendar, both ways"],
      ["/tasks", "tasks", "Tasks", "tasks", 7, "Tasks and Projects"],
      ["/food", "food", "Food", "food", 8, "Meal Plan, Pantry, Shopping"],
      ["/meetings", "meetings", "Meetings", "meetings", 9, "Agenda, Decisions"],
      ["/notes", "notes", "Notes", "notes", 10, "Family Notes"],
      ["/chat", "chat", "Your Agent", null, 10, "Talk to your Agent"]
    ];
    return tiles.filter(function (t) { return !t[3] || U.viewerCan(t[3]); }).map(function (t) {
      // Fridge Door sets the icon in a tile of its own.
      var icon = FF.themes.current().id === "fridge-door" ? '<span class="tile-icon">' + U.icon(t[1]) + "</span>" : U.icon(t[1]);
      return '<a class="area-tile tone-' + FF.toneOf(t[0]) + " zone z-" + FF.zoneOf(t[0]) + '" data-room="' + t[1] + '" href="#' + t[0] + '">' + icon + '<span class="name">' + esc(t[2]) + '</span><span class="sub">' + esc(t[5]) + "</span>" + (t[4] ? U.planned(t[4]) : "") + "</a>";
    }).join("");
  }

  /* ======================= More ======================= */
  R["/more"] = { title: "More", layout: "columns", render: function () {
    var isP = U.isParent();
    function item(href, icon, title, meta, slice) {
      return '<li><a class="row" data-room="' + icon + '" href="#' + href + '"><span class="row-icon tone-' + FF.toneOf(href) + " zone z-" + FF.zoneOf(href) + '">' + U.icon(icon) + '</span><span class="row-main"><span class="row-title">' + esc(title) + "</span>" + (meta ? '<span class="meta subline">' + esc(meta) + "</span>" : "") + "</span>" + (slice ? U.planned(slice) : "") + '<span class="chev">›</span></a></li>';
    }
    var fam = [item("/family", "family", "Family", "Members, Parents and Children, add a Member")];
    if (isP) fam.push(item("/access", "access", "Access", "What Members and Agents may do"), item("/activity", "activity", "Activity", "Who changed what"));
    fam.push(item("/proposals", "proposals", "Proposals", isP ? "Waiting for a Parent" : "Yours and your Agent's"));
    var areas = [];
    if (U.viewerCan("health")) areas.push(item("/health", "health", "Health", "Observations, trends, Lab Reports", 5));
    if (U.viewerCan("calendar")) areas.push(item("/calendar", "calendar", "Calendar", "The week, Events and Tasks", 6));
    if (U.viewerCan("tasks")) areas.push(item("/tasks", "tasks", "Tasks and Projects", "Lists, boards, templates", 7));
    if (U.viewerCan("food")) areas.push(item("/food", "food", "Food", "Meal Plan, Recipes, Pantry, Shopping List", 8));
    if (U.viewerCan("meetings")) areas.push(item("/meetings", "meetings", "Meetings", "Agenda, recording, Decisions", 9));
    if (U.viewerCan("notes")) areas.push(item("/notes", "notes", "Notes", "Family Notes", 10));
    areas.push(item("/chat", "chat", "Talk to your Agent", "Ask, plan, propose", 10));
    var setup = [item("/theme", "palette", "Theme", FF.themes.themeFor(db().viewerId).name + (FF.themes.memberChoice(db().viewerId) ? "" : ", the Family's")), item("/notifications", "bell", "Notifications", "On this device"),item("/training/connections", "plug", "Connections", "Your outside services"), item("/ai-clients", "key", "Outside AI clients", "Use your Agent from Claude, ChatGPT and others")];
    if (isP) setup.push(item("/backup", "backup", "Backup", "Nightly encrypted copy"), item("/worker", "worker", "The Worker", "Runs the Family's AI Work"));
    return '<section class="page">' + U.pageHead("More") +
      '<div class="section"><h2>Family</h2><ul class="list">' + fam.join("") + "</ul></div>" +
      '<div class="section"><h2>Areas</h2><ul class="list">' + areas.join("") + "</ul></div>" +
      '<div class="section"><h2>Setup</h2><ul class="list">' + setup.join("") + "</ul></div>" +
      '<div class="section"><h2>Prototype</h2><ul class="list"><li><a class="row" href="index.html"><span class="row-main"><span class="row-title">All screens</span><span class="meta subline">Jump to any screen</span></span><span class="chev">›</span></a></li>' +
      item("/signin", "signout", "Sign-in screens", "Signed out, not a Member, reset, failed") + "</ul></div></section>";
  } };

  /* ======================= Family (Members) ======================= */
  R["/family"] = { title: "Family", back: "/more", backLabel: "More", layout: "columns", render: function () {
    var v = U.viewer(), isP = U.isParent();
    var list = '<ul class="list" aria-label="Members">' + db().members.map(function (m) {
      var meta = (m.role === "parent" ? "Parent" : "Child") + (m.email ? " · " + esc(m.email) : "") +
        (isP && m.signedIn === false ? (m.signedInBefore ? " · sign-in reset, not signed in again yet" : " · not signed in yet") : "");
      var btns = isP && m.id !== v.id ? '<div class="btn-col">' + (m.signedIn ? '<button class="btn btn-sm btn-quiet btn-neutral" data-action="resetSignIn" data-id="' + m.id + '">Reset sign-in</button>' : "") + '<button class="btn btn-sm btn-danger" data-action="removeMember" data-id="' + m.id + '">Remove</button></div>' : "";
      // member-row: below about 480 px, Reset sign-in and Remove go under the
      // name, so a long name keeps the row's width (css/layout.css).
      return '<li class="member-row">' + U.avatar(m) + '<span class="row-main"><span class="row-title">' + esc(m.name) + (m.id === v.id ? " (you)" : "") + '</span><span class="meta subline">' + meta + "</span></span>" + btns + "</li>";
    }).join("") + "</ul>";
    var out = '<section class="page">' + U.pageHead("Family") + U.msg("family") + list;
    if (isP) {
      out += U.linkRow("/access", "Access: what Members and Agents may do");
      out += U.linkRow("/family/theme", "The Family's theme", '<span class="meta-minor">' + esc(FF.themes.familyDefault().name) + "</span>");
      out += '<form class="card form" data-submit="addMember" aria-label="Add a Member"><h2>Add a Member</h2><p class="meta">They sign in with this email address to join.</p>' +
        U.field("Name", U.input("name", "", "required maxlength=80")) +
        U.field("Email address", U.input("email", "", 'type="email" required autocomplete="off"')) +
        '<fieldset><legend class="legend">Role</legend><div class="radios"><label><input type="radio" name="role" value="child" checked> Child</label><label><input type="radio" name="role" value="parent"> Parent</label></div></fieldset>' +
        U.msg("addMember") + '<button class="btn btn-primary btn-lg btn-block" type="submit">Add</button></form>';
      out += workerCard();
      out += U.linkRow("/backup", "Backup", '<span class="badge badge-ok">newest ' + esc(U.ago(db().backups[0].at)) + "</span>");
      out += U.linkRow("/ai-clients", "Outside AI clients");
    }
    out += U.note([
      "Copied from the real Family page: Members with Reset sign-in and Remove, the Access link, Add a Member, and the Worker check.",
      "Today adding a Member sends no email: they just sign in with that address. Should the app send an invite link? (open question)",
      "Children see the same list, without the buttons.",
      "The Family's theme row is new here, not in the app: an idea to react to."
    ]);
    return out + "</section>";
  } };
  A.removeMember = function (el, d) {
    var m = U.member(d.id);
    return U.confirm("Remove " + m.name + " from the Family?", "Remove", true).then(function (ok) {
      if (!ok) return false;
      db().members = db().members.filter(function (x) { return x.id !== m.id; });
      U.log(U.viewer().name + " removed " + m.name);
      flash("family", m.name + " was removed.");
    });
  };
  A.resetSignIn = function (el, d) {
    var m = U.member(d.id);
    return U.confirm("Reset the sign-in of " + m.name + "? Use this when their sign-in was recreated and no longer gets them in. It signs no one out: the next sign-in with their email address takes over.", "Reset sign-in").then(function (ok) {
      if (!ok) return false;
      m.signedIn = false; m.signedInBefore = true;
      U.log(U.viewer().name + " reset the sign-in of " + m.name);
      flash("family", "The sign-in of " + m.name + " was reset.");
    });
  };
  S.addMember = function (v) {
    var name = v.name.trim(), email = v.email.trim().toLowerCase();
    if (db().members.some(function (m) { return m.email === email; })) { flash("addMember", "A Member already has that email address.", true); return; }
    var id = U.id("m");
    var colors = ["#65a30d", "#c026d3", "#0891b2", "#b45309"];
    db().members.push({ id: id, name: name, role: v.role, email: email, signedIn: false, signedInBefore: false, color: colors[db().members.length % colors.length] });
    if (v.role === "child") { var all = {}; U.AREAS.forEach(function (a) { all[a] = "act"; }); db().access["member:" + id] = all; }
    var off = {}; U.AREAS.forEach(function (a) { off[a] = "off"; }); db().access["agent:" + id] = off;
    U.log(U.viewer().name + " added " + name);
    flash("addMember", name + " was added.");
  };
  function workerCard() {
    var w = db().worker, c = w.lastCheck;
    var text = !w.setUp ? "No Worker is set up for this Family yet." : !c ? "The Worker has not been checked yet." :
      c.status === "waiting" ? "Waiting for the Worker to take the check." : c.status === "running" ? "The Worker is running the check." :
      c.status === "failed" ? U.when(c.at) + ": the check failed: " + c.error : U.when(c.at) + ": " + c.model + " answered “" + c.reply + "” in " + c.ms + " ms.";
    return '<div class="card"><div class="section-head"><h2>The Worker</h2><a href="#/worker">Details</a></div><p class="meta" aria-live="polite">' + esc(text) + '</p><button class="btn btn-secondary btn-block" data-action="checkWorker">Check the Worker</button></div>';
  }
  A.checkWorker = function () {
    var w = db().worker;
    w.lastCheck = { at: Date.now(), status: "waiting" };
    setTimeout(function () { w.lastCheck.status = "running"; FF.save(); FF.rerender(); }, 900);
    setTimeout(function () {
      if (db().settings.workerDown) w.lastCheck = { at: Date.now(), status: "failed", error: "no Worker took it within 2 minutes" };
      else w.lastCheck = { at: Date.now(), status: "done", model: "local-small", reply: "ready", ms: 700 + Math.round(Math.random() * 400) };
      FF.save(); FF.rerender();
    }, 2200);
  };

  /* ======================= Access ======================= */
  function subjects() {
    var out = [];
    db().members.forEach(function (m) {
      out.push({ key: "member:" + m.id, label: m.name + (m.role === "parent" ? " (Parent)" : ""), editable: m.role !== "parent", memberId: m.id, kind: "member" });
    });
    db().members.forEach(function (m) { out.push({ key: "agent:" + m.id, label: m.name + "'s Agent", editable: true, memberId: m.id, kind: "agent" }); });
    out.push({ key: "familyAgent", label: "The Family Agent", editable: true, kind: "familyAgent" });
    return out;
  }
  function levelOf(s, area) {
    if (s.kind === "member") return U.memberLevel(s.memberId, area);
    return (db().access[s.key] || {})[area] || "off";
  }
  R["/access"] = { title: "Access", back: "/family", backLabel: "Family", layout: "columns", render: function () {
    if (!U.isParent()) return U.notAllowed("Access", "Only a Parent sets Access.");
    var subs = subjects();
    var cur = subs.find(function (s) { return s.key === FF.view.accessSubject; }) || subs.find(function (s) { return s.kind === "agent"; });
    var out = '<section class="page">' + U.pageHead("Access") +
      '<div class="levels-help section">' + U.LEVELS.map(function (l) { return "<p><strong>" + U.LEVEL_NAMES[l] + "</strong>: " + esc(U.LEVEL_HELP[l]) + "</p>"; }).join("") +
      "<p>An Agent never gets more than its Member. Whatever its Access, an Agent's deleting, assigning a Chore, changing a Reward, adding an Event for someone else and messaging a Child beyond a Reminder wait as a Proposal.</p></div>" +
      U.field("Whose Access", U.select("subject", subs.map(function (s) { return [s.key, s.label]; }), cur.key, 'data-change="accessSubject"')) + U.msg("access");
    if (!cur.editable) out += '<p class="meta">A Parent always has Act in every Area.</p>';
    out += '<ul class="list" aria-label="Access of ' + esc(cur.label) + '">' + U.AREAS.map(function (a) {
      var lvl = levelOf(cur, a);
      var acts = cur.kind === "agent" ? U.actsAs(cur.memberId, a) : lvl;
      return '<li class="stack"><div class="section-head"><span class="row-title">' + U.AREA_NAMES[a] + (["health", "calendar", "tasks", "food", "meetings", "notes"].indexOf(a) >= 0 ? ' <span class="meta-minor">(' + ({ health: 5, calendar: 6, tasks: 7, food: 8, meetings: 9, notes: 10 })[a] + ")</span>" : "") + "</span>" +
        (acts !== lvl ? '<span class="meta">acts as ' + U.LEVEL_NAMES[acts] + "</span>" : "") + '</div><div class="level-pick" role="group" aria-label="' + U.AREA_NAMES[a] + '">' +
        U.LEVELS.map(function (l) { return '<button type="button" class="level-' + l + '" aria-pressed="' + (l === lvl) + '"' + (cur.editable ? "" : " disabled") + ' data-action="setAccess" data-area="' + a + '" data-level="' + l + '">' + U.LEVEL_NAMES[l] + "</button>"; }).join("") + "</div></li>";
    }).join("") + "</ul>";
    // At a glance
    var abbr = { off: "–", see: "S", suggest: "Su", act: "A" };
    out += '<div class="section"><h2>At a glance</h2><div class="card glance-card"><table class="glance"><thead><tr><th></th>' +
      U.AREAS.map(function (a) { return '<th title="' + U.AREA_NAMES[a] + '" class="glance-area">' + U.AREA_NAMES[a].slice(0, 3) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      subs.filter(function (s) { return s.editable; }).map(function (s) {
        return '<tr><th class="glance-who">' + esc(s.label.replace("Marlowe", "").replace(/\s+/g, " ").replace(" 's", "'s")) + "</th>" + U.AREAS.map(function (a) { var l = levelOf(s, a); return '<td class="glance-level glance-' + l + '">' + abbr[l] + "</td>"; }).join("") + "</tr>";
      }).join("") + '</tbody></table><p class="meta-minor glance-key">A Act · Su Suggest · S See · – Off</p></div></div>';
    out += U.note([
      "The real page uses one dropdown per Area; here each Area gets four buttons, so a phone needs one tap instead of two. Which do you prefer?",
      "\"At a glance\" is new: every Child, Agent and the Family Agent in one table.",
      "Areas for planned slices (number in brackets) can already be set today, as in the real app."
    ]);
    return out + "</section>";
  } };
  C.accessSubject = function (el, value) { FF.view.accessSubject = value; };
  A.setAccess = function (el, d) {
    var subs = subjects();
    var cur = subs.find(function (s) { return s.key === FF.view.accessSubject; }) || subs.find(function (s) { return s.kind === "agent"; });
    if (!cur.editable) return false;
    db().access[cur.key] = db().access[cur.key] || {};
    if (db().access[cur.key][d.area] === d.level) return false;
    db().access[cur.key][d.area] = d.level;
    var whose = cur.kind === "agent" ? "the Access of " + U.nameOf(cur.memberId) + "'s Agent" : cur.kind === "familyAgent" ? "the Access of the Family Agent" : U.nameOf(cur.memberId) + "'s Access";
    U.log(U.viewer().name + " set " + whose + " in " + U.AREA_NAMES[d.area] + " to " + U.LEVEL_NAMES[d.level]);
    U.toast(U.AREA_NAMES[d.area] + ": " + U.LEVEL_NAMES[d.level]);
  };

  /* ======================= Proposals ======================= */
  R["/proposals"] = { title: "Proposals", layout: "columns", render: function () {
    var v = U.viewer(), isP = U.isParent();
    var out = '<section class="page">' + U.pageHead("Proposals") + U.msg("proposals");
    if (isP) {
      var pend = db().proposals.filter(function (p) { return p.status === "pending"; });
      out += U.group("Waiting for a Parent", "Nothing is waiting.", pend, function (p) {
        return proposalText(p) + '<div class="btn-row"><button class="btn btn-primary" data-action="decide" data-id="' + p.id + '" data-approve="1">Approve</button><button class="btn btn-secondary" data-action="decide" data-id="' + p.id + '" data-approve="0">Decline</button></div>';
      }, { icon: "proposals" });
    }
    var mine = db().proposals.filter(function (p) { return p.proposerId === v.id; });
    out += U.listSection("Yours and your Agent's", mine, function (p) {
      var st = p.status === "pending" ? "Waiting for a Parent" : p.status === "approved" ? "Approved" : "Declined";
      return '<li class="stack">' + proposalText(p) + '<p class="meta">' + st + (p.decidedById ? " by " + esc(U.nameOf(p.decidedById)) : "") + "</p></li>";
    }, { empty: "You and your Agent have proposed nothing.", icon: "proposals" });
    if (isP) {
      var decided = db().proposals.filter(function (p) { return p.status !== "pending" && p.proposerId !== v.id; }).slice(0, 6);
      out += U.listSection("Decided lately", decided, function (p) {
        return '<li class="stack">' + proposalText(p) + '<p class="meta">' + (p.status === "approved" ? "Approved" : "Declined") + (p.decidedById ? " by " + esc(U.nameOf(p.decidedById)) : "") + "</p></li>";
      }, { hideEmpty: true });
    }
    out += U.note([
      "Approve really applies the change in this prototype: approve Theo's Feed the cat and it shows up under Chores.",
      "Either Parent may decide. \"Decided lately\" is new; the real page shows only what waits, and your own.",
      "View as Juniper or Theo, add a Chore or Reward, and it lands here for the Parents."
    ]);
    return out + "</section>";
  } };
  function proposalText(p) {
    return '<div class="row-main"><p class="row-title">' + esc(p.summary) + '</p><p class="meta-minor">' + esc(U.proposerName(p)) + " · " + U.AREA_NAMES[p.area] + " · " + U.when(p.at) + (p.planned ? " " + U.planned(8) : "") + "</p></div>";
  }
  A.decide = function (el, d) {
    var p = find(db().proposals, d.id), approve = d.approve === "1", v = U.viewer();
    p.status = approve ? "approved" : "declined";
    p.decidedById = v.id;
    if (approve && p.apply) applyProposal(p.apply);
    U.log(v.name + " " + (approve ? "approved" : "declined") + " what " + U.proposerName(p) + " proposed in " + U.AREA_NAMES[p.area] + ": " + p.summary);
    U.toast(approve ? "Approved." : "Declined.");
  };
  function applyProposal(a) {
    if (a.kind === "addChore") db().chores.push(Object.assign({ id: U.id("c"), status: "open", dueAt: null, repeats: "never", assigneeId: null }, a.chore));
    if (a.kind === "editChore") Object.assign(find(db().chores, a.id) || {}, a.values);
    if (a.kind === "deleteChore") db().chores = db().chores.filter(function (c) { return c.id !== a.id; });
    if (a.kind === "deleteWorkout") db().workouts = db().workouts.filter(function (w) { return w.id !== a.workoutId; });
    if (a.kind === "rewardPoints") { var r = find(db().rewards, a.rewardId); if (r) r.points = a.points; }
    if (a.kind === "addReward") db().rewards.push(Object.assign({ id: U.id("r") }, a.reward));
    if (a.kind === "editReward") Object.assign(find(db().rewards, a.id) || {}, a.values);
    if (a.kind === "deleteReward") db().rewards = db().rewards.filter(function (r) { return r.id !== a.id; });
    if (a.kind === "addWorkout") db().workouts.unshift(a.workout);
    if (a.kind === "shopping") a.items.forEach(function (n) { db().food.shopping.unshift({ id: U.id("s"), name: n, done: false, by: "The Family Agent" }); });
    if (a.kind === "addEvent") db().calendar.events.push(a.event);
  }
  FF.applyProposal = applyProposal;

  /* ======================= Activity ======================= */
  R["/activity"] = { title: "Activity", back: "/more", backLabel: "More", render: function () {
    if (!U.isParent()) return U.notAllowed("Activity", "Only Parents see the Family's Activity.");
    return '<section class="page">' + U.pageHead("Activity", { lede: "Who changed what in the Family, newest first." }) +
      '<ol class="list" aria-label="Activity">' + db().activity.slice(0, 60).map(function (e) { return '<li class="stack"><p>' + esc(e.text) + '</p><time class="meta-minor">' + U.when(e.at) + "</time></li>"; }).join("") + "</ol></section>";
  } };

  /* ======================= Chores ======================= */
  var REPEATS = [["never", "Once"], ["daily", "Every day"], ["weekly", "Every week"]];
  function choreMeta(c, who) {
    var bits = [U.pointsText(c.points), who || (c.assigneeId ? U.first(U.member(c.assigneeId)) || "a removed Member" : "any Child")];
    if (c.dueAt) bits.push("due " + U.when(c.dueAt));
    if (c.repeats !== "never") bits.push(c.repeats === "daily" ? "every day" : "every week");
    return esc(bits.join(" · "));
  }
  function choresNav(cur) { return U.seg("Chores and Rewards", [["/chores", "Chores"], ["/chores/rewards", "Rewards"]], cur); }
  R["/chores"] = { title: "Chores", layout: "columns", render: function () {
    if (!U.viewerCan("choresAndRewards")) return U.notAllowed("Chores", "A Parent turned Chores and Rewards off for you.");
    var v = U.viewer(), isP = U.isParent();
    var waiting = U.byTime(db().chores.filter(function (c) { return c.status === "done"; }), "dueAt");
    var toDo = U.byTime(db().chores.filter(function (c) { return c.status === "open"; }), "dueAt");
    var out = '<section class="page">' + U.pageHead("Chores") + choresNav("/chores");
    if (!isP && db().points[v.id] != null) out += U.yourPoints(db().points[v.id]);
    out += U.msg("chores");
    out += U.group("Waiting for a Parent", isP ? "Nothing to confirm." : "Nothing is waiting.", waiting, function (c) {
      return '<div class="row-main"><p class="row-title">' + esc(c.title) + '</p><p class="meta">' + choreMeta(c, U.first(U.member(c.doneById))) + "</p></div>" +
        (isP ? '<div class="btn-row"><button class="btn btn-primary" data-action="confirmChore" data-id="' + c.id + '">Confirm</button><button class="btn btn-secondary" data-action="sendBack" data-id="' + c.id + '">Send back</button></div>' : "");
    });
    out += U.group("To do", "No Chores to do.", toDo, function (c) {
      if (FF.view.editChore === c.id) return choreForm("Change " + c.title, "editChore", c, "Save");
      var mineToDo = !isP && (c.assigneeId === null || c.assigneeId === v.id);
      return '<div class="row-main"><p class="row-title">' + esc(c.title) + '</p><p class="meta">' + choreMeta(c) + '</p></div><div class="btn-row">' +
        (mineToDo ? '<button class="btn btn-primary" data-action="markDone" data-id="' + c.id + '">Done</button>' : "") +
        (isP && c.assigneeId ? '<button class="btn btn-primary" data-action="confirmChore" data-id="' + c.id + '">Confirm</button>' : "") +
        '<button class="btn btn-secondary" data-action="openEditChore" data-id="' + c.id + '">Edit</button><button class="btn btn-secondary" data-action="deleteChore" data-id="' + c.id + '">Delete</button></div>';
    });
    out += '<div class="card"><h2>Add a Chore</h2>' + (!isP ? '<p class="meta">A Parent approves it first.</p>' : "") + choreForm("Add a Chore", "addChore", null, "Add") + "</div>";
    var kids = U.kids().filter(function (k) { return db().points[k.id] != null; });
    out += U.listSection("Points", kids, function (k) { return '<li><span class="row-main">' + esc(k.name) + '</span><strong>' + U.pointsText(db().points[k.id]) + "</strong></li>"; }, { hideEmpty: true });
    out += U.listSection("Confirmed lately", db().confirmed.slice(0, 8), function (c) {
      return '<li class="stack"><p class="row-title">' + esc(c.title) + '</p><p class="meta">' + esc(U.nameOf(c.doneById)) + " earned " + U.pointsText(c.points) + (c.confirmedById ? ", confirmed by " + esc(U.nameOf(c.confirmedById)) : "") + "</p></li>";
    }, { hideEmpty: true });
    out += U.note(["Same flow as the real page. Try: view as Theo, tap Done; view as Dana, tap Confirm; Theo's Points go up.", "A Child's edit, delete or new Chore waits as a Proposal."]);
    return out + "</section>";
  } };
  function choreForm(label, handler, c, submit) {
    var kids = U.kids();
    return '<form class="form" data-submit="' + handler + '"' + (c ? ' data-id="' + c.id + '"' : "") + ' aria-label="' + esc(label) + '">' +
      U.field("Chore", U.input("title", c ? c.title : "", "required maxlength=100")) +
      '<div class="field-row"><div class="field narrow">' + U.field("Points", U.input("points", c ? c.points : 1, 'type="number" inputmode="numeric" min="1" max="1000" required')) + "</div>" +
      U.field("For", U.select("assigneeId", [["", "Any Child"]].concat(kids.map(function (k) { return [k.id, k.name]; })), c ? c.assigneeId || "" : "")) + "</div>" +
      U.field("Due (optional)", U.input("due", c ? U.toLocalInput(c.dueAt) : "", 'type="datetime-local"')) +
      U.field("Repeats", U.select("repeats", REPEATS, c ? c.repeats : "never")) + U.msg(handler) +
      '<div class="btn-row"><button class="btn btn-primary btn-lg" type="submit">' + submit + "</button>" + (c ? '<button class="btn btn-secondary btn-lg" type="button" data-action="cancelEditChore">Cancel</button>' : "") + "</div></form>";
  }
  function choreValues(v) { return { title: v.title.trim(), points: Number(v.points), assigneeId: v.assigneeId || null, dueAt: U.fromLocalInput(v.due), repeats: v.repeats }; }
  S.addChore = function (v) {
    var vals = choreValues(v);
    if (!U.isParent()) { flash("addChore", U.propose("Add the Chore " + vals.title + ", " + U.pointsText(vals.points) + (vals.assigneeId ? ", for " + U.first(U.member(vals.assigneeId)) : ""), "choresAndRewards", { kind: "addChore", chore: vals })); return; }
    db().chores.push(Object.assign({ id: U.id("c"), status: "open" }, vals));
    U.log(U.viewer().name + " added the Chore " + vals.title);
    flash("addChore", vals.title + " was saved.");
  };
  S.editChore = function (v, form, d) {
    var c = find(db().chores, d.id), vals = choreValues(v);
    FF.view.editChore = null;
    if (!U.isParent()) { flash("chores", U.propose("Change the Chore " + c.title, "choresAndRewards", { kind: "editChore", id: c.id, values: vals })); return; }
    Object.assign(c, vals);
    U.log(U.viewer().name + " changed a Chore: " + vals.title);
    flash("chores", vals.title + " was saved.");
  };
  A.openEditChore = function (el, d) { FF.view.editChore = d.id; };
  A.cancelEditChore = function () { FF.view.editChore = null; };
  A.deleteChore = function (el, d) {
    var c = find(db().chores, d.id);
    return U.confirm("Delete the Chore " + c.title + "?", "Delete", true).then(function (ok) {
      if (!ok) return false;
      if (!U.isParent()) { flash("chores", U.propose("Delete the Chore " + c.title, "choresAndRewards", { kind: "deleteChore", id: c.id })); return; }
      db().chores = db().chores.filter(function (x) { return x.id !== c.id; });
      U.log(U.viewer().name + " deleted the Chore " + c.title);
    });
  };
  A.markDone = function (el, d) {
    var c = find(db().chores, d.id), v = U.viewer();
    c.status = "done"; c.doneById = v.id;
    U.log(v.name + " marked the Chore " + c.title + " done");
    flash("chores", "Marked done. A Parent confirms it.");
    U.toast("Marked done. A Parent confirms it.");
  };
  A.confirmChore = function (el, d) {
    var c = find(db().chores, d.id), v = U.viewer();
    var kid = c.doneById || c.assigneeId;
    db().points[kid] = (db().points[kid] || 0) + c.points;
    (db().pointsHistory[kid] = db().pointsHistory[kid] || []).unshift({ note: c.title, delta: c.points, at: Date.now() });
    db().confirmed.unshift({ id: U.id("k"), title: c.title, points: c.points, doneById: kid, confirmedById: v.id, at: Date.now() });
    if (c.repeats === "never") db().chores = db().chores.filter(function (x) { return x.id !== c.id; });
    else { c.status = "open"; c.doneById = null; if (c.dueAt) c.dueAt += (c.repeats === "daily" ? 1 : 7) * 864e5; }
    U.log(v.name + " confirmed " + U.nameOf(kid) + "'s Chore " + c.title);
    flash("chores", U.first(U.member(kid)) + " earned " + U.pointsText(c.points) + ".");
  };
  A.sendBack = function (el, d) {
    var c = find(db().chores, d.id);
    U.log(U.viewer().name + " sent " + U.nameOf(c.doneById) + "'s Chore " + c.title + " back to be done again");
    c.status = "open"; c.doneById = null;
    flash("chores", c.title + " went back to To do.");
  };

  /* ======================= Rewards ======================= */
  function rewardText(r) { return U.pointsText(r.points) + (r.allowance ? " · " + U.money(r.allowance) + " Allowance" : ""); }
  R["/chores/rewards"] = { title: "Rewards", back: null, layout: "columns", render: function () {
    if (!U.viewerCan("choresAndRewards")) return U.notAllowed("Rewards", "A Parent turned Chores and Rewards off for you.");
    var v = U.viewer(), isP = U.isParent();
    var bal = db().points[v.id] || 0, canBuy = !isP && db().points[v.id] != null;
    var waiting = db().purchases.filter(function (p) { return p.status === "waiting"; });
    var out = '<section class="page">' + U.pageHead("Rewards") + choresNav("/chores/rewards");
    if (canBuy) out += U.yourPoints(bal);
    out += U.msg("rewards");
    out += U.group("Waiting for a Parent", isP ? "Nothing to give." : "Nothing is waiting.", waiting, function (p) {
      return '<div class="row-main"><p class="row-title">' + esc(p.title) + '</p><p class="meta">' + esc([U.nameOf(p.memberId), rewardText(p), "bought " + U.when(p.at)].join(" · ")) + "</p></div>" +
        (isP ? '<div class="btn-row"><button class="btn btn-primary" data-action="give" data-id="' + p.id + '">Give</button><button class="btn btn-secondary" data-action="refund" data-id="' + p.id + '">Refund</button></div>' : "");
    }, { icon: "star" });
    var rewards = db().rewards.slice().sort(function (a, b) { return a.points - b.points; });
    out += U.group("Rewards", "No Rewards yet.", rewards, function (r) {
      if (FF.view.editReward === r.id) return rewardForm("Change " + r.title, "editReward", r, "Save");
      var short = r.points - bal;
      return '<div class="row-main"><p class="row-title">' + esc(r.title) + '</p><p class="meta">' + esc(rewardText(r)) + "</p></div>" +
        (canBuy && short > 0 ? '<p class="meta">' + U.pointsText(short) + " to go.</p>" : "") +
        '<div class="btn-row">' + (canBuy ? '<button class="btn btn-primary" data-action="buy" data-id="' + r.id + '"' + (short > 0 ? " disabled" : "") + ">Buy</button>" : "") +
        '<button class="btn btn-secondary" data-action="openEditReward" data-id="' + r.id + '">Edit</button><button class="btn btn-secondary" data-action="deleteReward" data-id="' + r.id + '">Delete</button></div>';
    }, { icon: "star" });
    out += '<div class="card"><h2>Add a Reward</h2>' + (!isP ? '<p class="meta">A Parent approves it first.</p>' : "") + rewardForm("Add a Reward", "addReward", null, "Add") + "</div>";
    // Points history
    var kids = U.kids();
    var who = !isP ? v.id : (kids.some(function (k) { return k.id === FF.view.historyKid; }) ? FF.view.historyKid : (kids[0] || {}).id);
    if (who) {
      var hist = U.byTime(db().pointsHistory[who] || [], "at", true);
      out += '<div class="section"><h2>Points history</h2>' + (isP ? U.field("Child", U.select("kid", kids.map(function (k) { return [k.id, k.name]; }), who, 'data-change="historyKid"')) : "") +
        (hist.length === 0 ? U.empty("No Points yet.", "star") : '<ul class="list" aria-label="Points history">' + hist.map(function (h) {
          return '<li><span class="row-main"><span class="subline">' + esc(h.note) + '</span><span class="meta">' + U.when(h.at) + '</span></span><strong class="points-delta ' + (h.delta < 0 ? "points-minus" : "points-plus") + '">' + (h.delta > 0 ? "+" : "") + h.delta + "</strong></li>";
        }).join("") + "</ul>") + "</div>";
    }
    var recent = db().purchases.filter(function (p) { return p.status !== "waiting"; });
    out += U.listSection("Given or refunded lately", recent, function (p) {
      return '<li class="stack"><p class="row-title">' + esc(p.title) + '</p><p class="meta">' + esc(U.nameOf(p.memberId)) + " · " + p.status + (p.decidedById ? " by " + esc(U.nameOf(p.decidedById)) : "") + "</p></li>";
    }, { hideEmpty: true });
    out += U.note(["A Reward with money is an Allowance (Weekly Allowance here). The Points are spent at once; the Purchase waits until a Parent gives it or refunds the Points.", "Try: view as Juniper, buy Movie pick; view as Dana, Give it."]);
    return out + "</section>";
  } };
  function rewardForm(label, handler, r, submit) {
    return '<form class="form" data-submit="' + handler + '"' + (r ? ' data-id="' + r.id + '"' : "") + ' aria-label="' + esc(label) + '">' +
      U.field("Reward", U.input("title", r ? r.title : "", "required maxlength=100")) +
      '<div class="field narrow points-field">' + U.field("Costs Points", U.input("points", r ? r.points : 10, 'type="number" inputmode="numeric" min="1" required')) + "</div>" +
      '<div class="field-row">' + U.field("Allowance (optional)", U.input("amount", r && r.allowance ? (r.allowance.amount / 100).toFixed(2) : "", 'inputmode="decimal" placeholder="None"')) +
      '<div class="field narrow">' + U.field("Currency", U.input("currency", r && r.allowance ? r.allowance.currency : "USD", 'maxlength="3"')) + "</div></div>" + U.msg(handler) +
      '<div class="btn-row"><button class="btn btn-primary btn-lg" type="submit">' + submit + "</button>" + (r ? '<button class="btn btn-secondary btn-lg" type="button" data-action="cancelEditReward">Cancel</button>' : "") + "</div></form>";
  }
  function rewardValues(v) {
    var out = { title: v.title.trim(), points: Number(v.points) };
    if (String(v.amount).trim()) out.allowance = { amount: Math.round(parseFloat(v.amount) * 100), currency: (v.currency || "USD").toUpperCase() };
    return out;
  }
  S.addReward = function (v) {
    var vals = rewardValues(v);
    if (!U.isParent()) { flash("addReward", U.propose("Add the Reward " + vals.title + ", " + U.pointsText(vals.points), "choresAndRewards", { kind: "addReward", reward: vals })); return; }
    db().rewards.push(Object.assign({ id: U.id("r") }, vals));
    U.log(U.viewer().name + " added the Reward " + vals.title);
    flash("addReward", vals.title + " was saved.");
  };
  S.editReward = function (v, form, d) {
    var r = find(db().rewards, d.id), vals = rewardValues(v);
    FF.view.editReward = null;
    // Changing a Reward always waits as a Proposal from an Agent; a Child's change too.
    if (!U.isParent()) { flash("rewards", U.propose("Change the Reward " + r.title, "choresAndRewards", { kind: "editReward", id: r.id, values: vals })); return; }
    Object.assign(r, vals); if (!vals.allowance) delete r.allowance;
    U.log(U.viewer().name + " changed a Reward: " + vals.title);
    flash("rewards", vals.title + " was saved.");
  };
  A.openEditReward = function (el, d) { FF.view.editReward = d.id; };
  A.cancelEditReward = function () { FF.view.editReward = null; };
  A.deleteReward = function (el, d) {
    var r = find(db().rewards, d.id);
    return U.confirm("Delete the Reward " + r.title + "?", "Delete", true).then(function (ok) {
      if (!ok) return false;
      if (!U.isParent()) { flash("rewards", U.propose("Delete the Reward " + r.title, "choresAndRewards", { kind: "deleteReward", id: r.id })); return; }
      db().rewards = db().rewards.filter(function (x) { return x.id !== r.id; });
      U.log(U.viewer().name + " deleted the Reward " + r.title);
    });
  };
  A.buy = function (el, d) {
    var r = find(db().rewards, d.id), v = U.viewer();
    return U.confirm("Buy " + r.title + " for " + U.pointsText(r.points) + "?", "Buy").then(function (ok) {
      if (!ok) return false;
      db().points[v.id] -= r.points;
      (db().pointsHistory[v.id] = db().pointsHistory[v.id] || []).unshift({ note: "Bought " + r.title, delta: -r.points, at: Date.now() });
      db().purchases.unshift({ id: U.id("u"), rewardId: r.id, title: r.title, points: r.points, allowance: r.allowance, memberId: v.id, at: Date.now(), status: "waiting" });
      U.log(v.name + " bought the Reward " + r.title);
      flash("rewards", "You bought " + r.title + ". A Parent gives it to you.");
    });
  };
  A.give = function (el, d) {
    var p = find(db().purchases, d.id);
    p.status = "given"; p.decidedById = db().viewerId;
    U.log(U.viewer().name + " gave " + U.nameOf(p.memberId) + " " + p.title);
    flash("rewards", p.title + " was given.");
  };
  A.refund = function (el, d) {
    var p = find(db().purchases, d.id), kid = U.member(p.memberId);
    return U.confirm("Give " + (kid ? U.first(kid) : "the Child") + " back " + U.pointsText(p.points) + " instead of " + p.title + "?", "Refund").then(function (ok) {
      if (!ok) return false;
      p.status = "refunded"; p.decidedById = db().viewerId;
      db().points[p.memberId] = (db().points[p.memberId] || 0) + p.points;
      (db().pointsHistory[p.memberId] = db().pointsHistory[p.memberId] || []).unshift({ note: "Refund for " + p.title, delta: p.points, at: Date.now() });
      U.log(U.viewer().name + " refunded " + U.nameOf(p.memberId) + "'s Purchase of " + p.title);
      flash("rewards", U.pointsText(p.points) + " went back to " + (kid ? U.first(kid) : "the Child") + ".");
    });
  };
  C.historyKid = function (el, value) { FF.view.historyKid = value; };

  /* ======================= Training ======================= */
  var TYPE_NAMES = { weightReps: "Weight and reps", reps: "Reps", weightedBodyweight: "Bodyweight plus weight", assistedBodyweight: "Bodyweight with assistance", duration: "Time", distanceDuration: "Distance and time" };
  var TYPE_FIELDS = { weightReps: ["reps", "weight"], reps: ["reps"], weightedBodyweight: ["reps", "weight"], assistedBodyweight: ["reps", "weight"], duration: ["durationS"], distanceDuration: ["distanceM", "durationS"] };
  var SET_KINDS = [["warmup", "Warm-up"], ["normal", "Set"], ["drop", "Drop set"], ["failure", "To failure"]];
  var PROGRAM = { name: "StrongLifts 5×5", A: [["squat", "Barbell Squat", "x1", 5], ["bench", "Bench Press", "x2", 5], ["row", "Barbell Row", "x3", 5]], B: [["squat", "Barbell Squat", "x1", 5], ["press", "Overhead Press", "x4", 5], ["deadlift", "Deadlift", "x5", 1]], start: { squat: 45, bench: 45, row: 65, press: 45, deadlift: 95 } };
  FF.PROGRAM = PROGRAM;
  function unit() { return db().settings.unit; }
  function showW(kg) { var u = unit(); var v = u === "lb" ? kg / 0.45359237 : kg; return (Math.round(v * 2) / 2).toString(); }
  function toKg(n) { return unit() === "lb" ? n * 0.45359237 : n; }
  function exName(id) { var e = find(db().exercises, id); return e ? e.name : "An Exercise"; }
  function mmss(s) { var m = Math.floor(s / 60), r = s % 60; return m + ":" + String(r).padStart(2, "0"); }
  function setsText(sets) {
    var work = sets.filter(function (s) { return s.kind !== "warmup"; });
    if (!work.length) work = sets;
    var f = work[0];
    if (f.distanceM != null) return work.map(function (s) { return (s.distanceM >= 1000 ? (s.distanceM / 1000) + " km" : s.distanceM + " m") + (s.durationS ? " in " + mmss(s.durationS) : ""); }).join(", ");
    if (f.reps == null && f.durationS != null) return work.length + " × " + f.durationS + " s";
    var same = work.every(function (s) { return s.reps === f.reps && s.kg === f.kg; });
    var w = function (s) { return s.kg != null ? " at " + showW(s.kg) + " " + unit() : ""; };
    if (same) return work.length + " × " + f.reps + w(f);
    return work.map(function (s) { return s.reps + w(s); }).join(", ");
  }
  function plates(total) {
    if (unit() !== "lb" || total <= 45) return "";
    var side = (total - 45) / 2, out = [];
    [45, 35, 25, 10, 5, 2.5].forEach(function (p) { while (side >= p - 1e-9) { out.push(p); side -= p; } });
    return out.length ? "bar + " + out.join(", ") + " a side" : "";
  }
  function nextWorkout(en) {
    return PROGRAM[en.next].map(function (l) {
      var w = en.weights[l[0]];
      var warm = en.warmUps ? warmUps(w) : [];
      return { key: l[0], name: l[1], exerciseId: l[2], sets: l[3], reps: 5, weight: w, warm: warm, failures: (en.failures || {})[l[0]] || 0 };
    });
  }
  FF.nextWorkout = nextWorkout;
  function warmUps(w) {
    if (w <= 65) return [];
    var bar = 45, out = [[bar, 5], [bar, 5]];
    [0.55, 0.7, 0.85].forEach(function (f, i) { var x = Math.round(w * f / 5) * 5; if (x > bar && x < w) out.push([x, [5, 3, 2][i]]); });
    return out;
  }
  function trainingNav(cur) { return U.seg("Training", [["/training", "Workouts"], ["/training/exercises", "Exercises"], ["/training/connections", "Connections"]], cur); }

  R["/training"] = { title: "Training", layout: "columns", render: function () {
    if (!U.viewerCan("training")) return U.notAllowed("Training", "A Parent turned Training off for you.");
    var v = U.viewer();
    var whose = FF.view.whose == null ? v.id : FF.view.whose;
    var out = '<section class="page">' + U.pageHead("Training") + trainingNav("/training") + U.msg("training");
    if (whose) out += programCard(whose);
    out += '<a class="btn btn-primary btn-lg btn-block" href="#/training/log">Log a Workout</a>';
    out += '<div class="field-row">' + U.field("Whose Workouts", U.select("whose", [["", "Everyone's"]].concat(db().members.map(function (m) { return [m.id, m.id === v.id ? "Mine" : m.name]; })), whose, 'data-change="whose"')) +
      '<div class="field narrow">' + U.field("Weights in", U.select("unit", [["kg", "kg"], ["lb", "lb"]], unit(), 'data-change="unit"')) + "</div></div>";
    var ws = db().workouts.filter(function (w) { return !whose || w.memberId === whose; }).sort(function (a, b) { return b.at - a.at; });
    out += '<div class="section"><h2>History</h2>' + (ws.length === 0 ? U.empty("No Workouts yet.") : '<ul class="cards" aria-label="Workouts">' + ws.map(function (w) {
      return '<li class="card compact"><div class="row-main"><p class="row-title">' + esc(w.title) + (w.program ? " " + U.badge("StrongLifts", "highlight") : "") + (w.source ? " " + U.badge("from " + w.source, "info") : "") + '</p><p class="meta">' + esc([U.nameOf(w.memberId), U.when(w.at)].concat(w.durationMin ? [w.durationMin + " min"] : []).join(" · ")) + "</p></div>" +
        '<ul class="exercise-lines">' + w.exercises.map(function (e) { return '<li><span class="exercise-name">' + esc(exName(e.exerciseId)) + "</span>" + (e.equipment ? " (" + esc(e.equipment) + ")" : "") + ": " + esc(setsText(e.sets)) + "</li>"; }).join("") + "</ul>" +
        (w.notes ? '<p class="meta">' + esc(w.notes) + "</p>" : "") +
        '<div class="btn-row"><a class="btn btn-secondary" href="#/training/log?id=' + w.id + '">Edit</a><button class="btn btn-secondary" data-action="deleteWorkout" data-id="' + w.id + '">Delete</button></div></li>';
    }).join("") + "</ul>") + "</div>";
    out += U.linkRow("/training/import", "Bring in history from the old planner");
    out += U.note(["Copied from the real page: the Program card, Log a Workout, Whose Workouts, Weights in, History.", "\"Exercises\" as a third tab is new: the real app only lets you pick Exercises inside the Workout form.", "The import page is not linked in the real app (the guide gives its address for the one time it is needed); it is linked here so you can see it."]);
    return out + "</section>";
  } };
  C.whose = function (el, value) { FF.view.whose = value; };
  C.unit = function (el, value) { db().settings.unit = value; };
  function programCard(memberId) {
    var en = db().enrollments[memberId], own = memberId === db().viewerId;
    if (!en) {
      return '<section class="card" aria-label="Program"><h2>Program</h2><p class="meta">' + (own ? "You follow no Program." : "No Program yet.") + " " + PROGRAM.name + ' plans each workout\'s weights from the last.</p><a class="btn btn-secondary btn-block" href="#/training/program?member=' + memberId + '">Start ' + PROGRAM.name + "</a></section>";
    }
    var lines = nextWorkout(en);
    return '<section class="card" aria-label="Program"><div class="section-head"><h2>' + PROGRAM.name + '</h2><span class="meta-minor">' + esc(own ? "yours" : U.first(U.member(memberId))) + '</span></div><p class="row-title">Next: Workout ' + en.next + "</p>" +
      '<ul class="exercise-lines">' + lines.map(function (l) {
        return '<li><span class="exercise-name">' + esc(l.name) + "</span>: " + (l.sets === 1 ? "1" : l.sets) + " × " + l.reps + " at " + l.weight + " " + en.unit +
          (plates(l.weight) ? ' <span class="meta-minor">(' + plates(l.weight) + ")</span>" : "") +
          (l.failures ? ", missed " + l.failures + " time" + (l.failures === 1 ? "" : "s") + " in a row" : "") +
          (l.warm.length ? '<span class="meta subline">Warm-up: ' + l.warm.map(function (w) { return w[0] + " × " + w[1]; }).join(", ") + "</span>" : "") + "</li>";
      }).join("") + '</ul><p class="meta-minor">Rest ' + en.restMin + ' minutes between work Sets.</p><div class="btn-row"><a class="btn btn-primary" href="#/training/log?program=1&member=' + memberId + '">Log this workout</a><a class="btn btn-secondary" href="#/training/program?member=' + memberId + '">Change</a></div></section>';
  }
  A.deleteWorkout = function (el, d) {
    var w = find(db().workouts, d.id), v = U.viewer();
    return U.confirm("Delete the Workout " + w.title + "?", "Delete", true).then(function (ok) {
      if (!ok) return false;
      if (!U.isParent() && w.memberId !== v.id) { flash("training", U.propose("Delete the Workout " + w.title, "training", { kind: "deleteWorkout", workoutId: w.id })); return; }
      db().workouts = db().workouts.filter(function (x) { return x.id !== w.id; });
      U.log(v.name + " deleted the Workout " + w.title);
      flash("training", w.title + " was deleted.");
    });
  };

  /* ----- Log or change a Workout ----- */
  // A link's ?member= names a Member only if one has that id; anything else
  // (a typo, or markup in a crafted link) means the viewer.
  function memberParam(params) { return U.member(params.member) ? params.member : db().viewerId; }
  function blankSet() { return { kind: "normal", reps: "", weight: "", durationS: "", distanceM: "" }; }
  function draftFrom(params) {
    if (params.id) {
      var w = find(db().workouts, params.id);
      if (!w) return null;
      return { id: w.id, memberId: w.memberId, title: w.title, when: U.toLocalInput(w.at), minutes: w.durationMin || "", notes: w.notes || "", program: w.program,
        exercises: w.exercises.map(function (e) { return { exerciseId: e.exerciseId, equipment: e.equipment || "", sets: e.sets.map(function (s) { return { kind: s.kind, reps: s.reps == null ? "" : s.reps, weight: s.kg == null ? "" : showW(s.kg), durationS: s.durationS == null ? "" : s.durationS, distanceM: s.distanceM == null ? "" : s.distanceM }; }) }; }) };
    }
    var memberId = memberParam(params);
    if (params.program) {
      var en = db().enrollments[memberId];
      if (en) {
        var lines = nextWorkout(en);
        return { memberId: memberId, title: "StrongLifts Workout " + en.next, when: U.toLocalInput(Date.now()), minutes: "", notes: "", program: en.next,
          exercises: lines.map(function (l) {
            var sets = l.warm.map(function (w) { return { kind: "warmup", reps: w[1], weight: unitFromProgram(w[0], en), durationS: "", distanceM: "" }; });
            for (var i = 0; i < l.sets; i++) sets.push({ kind: "normal", reps: 5, weight: unitFromProgram(l.weight, en), durationS: "", distanceM: "" });
            return { exerciseId: l.exerciseId, equipment: "Barbell", sets: sets };
          }) };
      }
    }
    return { memberId: memberId, title: "", when: U.toLocalInput(Date.now()), minutes: "", notes: "", exercises: [] };
  }
  function unitFromProgram(w, en) { if (en.unit === unit()) return w; return en.unit === "lb" ? showW(w * 0.45359237) : String(Math.round(w / 0.45359237)); }
  R["/training/log"] = { title: "Log a Workout", back: "/training", backLabel: "Training", render: function (params) {
    var key = JSON.stringify(params);
    if (!FF.view.draft || FF.view.draftKey !== key) { FF.view.draft = draftFrom(params); FF.view.draftKey = key; }
    var d = FF.view.draft;
    if (!d) return R["/404"].render();
    var v = U.viewer();
    var title = d.id ? "Change " + d.title : "Log a Workout";
    var out = '<section class="page">' + U.pageHead(title, d.program ? { badge: U.badge("StrongLifts Workout " + d.program, "highlight") } : {}) +
      '<form class="form" id="wform" data-submit="saveWorkout" aria-label="' + esc(title) + '">';
    if (!d.id && db().members.length > 1) out += U.field("Whose", U.select("memberId", db().members.map(function (m) { return [m.id, m.id === v.id ? "Mine" : m.name]; }), d.memberId));
    out += U.field("Workout", U.input("title", d.title, 'required maxlength=100 placeholder="Leg day"')) +
      '<div class="field-row">' + U.field("When", U.input("when", d.when, 'type="datetime-local" required')) + '<div class="field narrow">' + U.field("Minutes", U.input("minutes", d.minutes, 'type="number" inputmode="numeric" min="1" max="1440"')) + "</div></div>";
    d.exercises.forEach(function (e, i) {
      var ex = find(db().exercises, e.exerciseId);
      var fields = ex ? TYPE_FIELDS[ex.type] : ["reps", "weight"];
      out += '<fieldset class="card secondary"><legend class="legend">Exercise ' + (i + 1) + "</legend>" +
        U.field("Exercise", U.select("ex-" + i, [["", "Pick an Exercise"]].concat(db().exercises.map(function (x) { return [x.id, x.name + (x.own ? " (Family's own)" : "")]; })), e.exerciseId, 'data-change="draftSync"')) +
        (ex ? '<p class="meta-minor exercise-type">' + TYPE_NAMES[ex.type] + "</p>" : "") +
        U.field("Equipment", U.input("eq-" + i, e.equipment, "maxlength=50")) +
        '<ol class="set-list" aria-label="Sets">' + e.sets.map(function (s, j) {
          return '<li class="set-row"><label class="field set-kind"><span class="set-label">Set ' + (j + 1) + "</span>" + U.select("kind-" + i + "-" + j, SET_KINDS, s.kind) + "</label>" +
            fields.map(function (f) {
              var lbl = { reps: "Reps", weight: unit(), durationS: "Seconds", distanceM: "Meters" }[f];
              return '<label class="field set-value"><span class="set-label">' + lbl + "</span>" + U.input(f + "-" + i + "-" + j, s[f], 'inputmode="decimal"') + "</label>";
            }).join("") +
            '<button type="button" class="btn btn-quiet btn-remove" aria-label="Remove Set ' + (j + 1) + '" data-action="draftRemoveSet" data-i="' + i + '" data-j="' + j + '">×</button></li>';
        }).join("") + "</ol>" +
        '<div class="btn-row"><button type="button" class="btn btn-secondary" data-action="draftAddSet" data-i="' + i + '">Add a Set</button><button type="button" class="btn btn-secondary" data-action="draftRemoveEx" data-i="' + i + '">Remove</button></div></fieldset>';
    });
    out += '<button type="button" class="btn btn-secondary btn-block" data-action="draftAddEx">Add an Exercise</button>' +
      '<a class="btn btn-quiet btn-inline" href="#/training/exercises">Not in the list? Add it as the Family\'s own</a>' +
      U.field("Notes (optional)", U.textarea("notes", d.notes, 'maxlength=1000 rows="2"')) + U.msg("saveWorkout") +
      '<div class="btn-row"><button type="submit" class="btn btn-primary btn-lg">' + (d.id ? "Save" : "Log") + '</button><a class="btn btn-secondary btn-lg" href="#/training" data-action="draftCancel">Cancel</a></div></form>';
    return out + "</section>";
  } };
  function syncDraft() {
    var form = document.getElementById("wform"), d = FF.view.draft;
    if (!form || !d) return;
    var v = FF.formValues(form);
    if (v.memberId) d.memberId = v.memberId;
    d.title = v.title; d.when = v.when; d.minutes = v.minutes; d.notes = v.notes;
    d.exercises.forEach(function (e, i) {
      if (v["ex-" + i] != null) e.exerciseId = v["ex-" + i];
      if (v["eq-" + i] != null) e.equipment = v["eq-" + i];
      e.sets.forEach(function (s, j) {
        ["kind", "reps", "weight", "durationS", "distanceM"].forEach(function (f) { if (v[f + "-" + i + "-" + j] != null) s[f] = v[f + "-" + i + "-" + j]; });
      });
    });
  }
  C.draftSync = function () {
    syncDraft();
    FF.view.draft.exercises.forEach(function (e) { var ex = find(db().exercises, e.exerciseId); if (ex && !e.equipment) e.equipment = ex.equipment; });
  };
  A.draftAddEx = function () { syncDraft(); FF.view.draft.exercises.push({ exerciseId: "", equipment: "", sets: [blankSet()] }); };
  A.draftRemoveEx = function (el, d) { syncDraft(); FF.view.draft.exercises.splice(Number(d.i), 1); };
  A.draftAddSet = function (el, d) { syncDraft(); var sets = FF.view.draft.exercises[Number(d.i)].sets; sets.push(sets.length ? Object.assign({}, sets[sets.length - 1], { kind: "normal" }) : blankSet()); };
  A.draftRemoveSet = function (el, d) { syncDraft(); FF.view.draft.exercises[Number(d.i)].sets.splice(Number(d.j), 1); };
  A.draftCancel = function () { FF.view.draft = null; FF.view.draftKey = null; FF.go("/training"); return false; };
  S.saveWorkout = function () {
    syncDraft();
    var d = FF.view.draft, v = U.viewer();
    var missing = d.exercises.find(function (e) { return !find(db().exercises, e.exerciseId); });
    if (missing) { flash("saveWorkout", "Pick each Exercise from the list, or add it as the Family's own", true); return; }
    var num = function (x) { return x === "" || x == null ? undefined : Number(x); };
    var w = { id: d.id || U.id("w"), memberId: d.memberId, title: d.title.trim(), at: U.fromLocalInput(d.when), durationMin: num(d.minutes), notes: d.notes.trim() || undefined, program: d.program,
      exercises: d.exercises.map(function (e) {
        var ex = find(db().exercises, e.exerciseId), f = TYPE_FIELDS[ex.type];
        return { exerciseId: e.exerciseId, equipment: e.equipment || undefined, sets: e.sets.map(function (s) {
          var o = { kind: s.kind };
          if (f.indexOf("reps") >= 0) o.reps = num(s.reps);
          if (f.indexOf("weight") >= 0 && num(s.weight) != null) o.kg = toKg(num(s.weight));
          if (f.indexOf("durationS") >= 0) o.durationS = num(s.durationS);
          if (f.indexOf("distanceM") >= 0) o.distanceM = num(s.distanceM);
          return o;
        }) };
      }) };
    FF.view.draft = null; FF.view.draftKey = null;
    if (!U.isParent() && w.memberId !== v.id) {
      flash("training", U.propose("Log the Workout " + w.title + " for " + U.first(U.member(w.memberId)), "training", { kind: "addWorkout", workout: w }));
      FF.go("/training"); return;
    }
    if (d.id) {
      var i = db().workouts.findIndex(function (x) { return x.id === d.id; });
      db().workouts[i] = Object.assign(db().workouts[i], w);
      U.log(v.name + " changed the Workout " + w.title);
      flash("training", w.title + " was saved.");
    } else {
      db().workouts.unshift(w);
      U.log(v.name + " logged the Workout " + w.title);
      var en = db().enrollments[w.memberId];
      if (w.program && en) {
        PROGRAM[en.next].forEach(function (l) { en.weights[l[0]] += l[0] === "deadlift" ? 10 : 5; if (en.failures) delete en.failures[l[0]]; });
        en.next = en.next === "A" ? "B" : "A";
        flash("training", w.title + " was saved. StrongLifts moved on: next is Workout " + en.next + ", 5 " + en.unit + " heavier.");
      } else flash("training", w.title + " was saved.");
    }
    FF.view.whose = w.memberId;
    FF.go("/training");
  };

  /* ----- Start or change the Program ----- */
  R["/training/program"] = { title: PROGRAM.name, back: "/training", backLabel: "Training", render: function (params) {
    var memberId = memberParam(params), en = db().enrollments[memberId];
    var exercises = [["squat", "Barbell Squat"], ["bench", "Bench Press"], ["row", "Barbell Row"], ["press", "Overhead Press"], ["deadlift", "Deadlift"]];
    var who = memberId === db().viewerId ? "" : " for " + U.first(U.member(memberId));
    if (!en) {
      return '<section class="page">' + U.pageHead("Start " + PROGRAM.name + who) + '<form class="form card" data-submit="startProgram" data-member="' + memberId + '"><p class="meta">Each Exercise starts at the weight shown unless you give one. Weights stay in the unit you start in.</p>' +
        U.field("Weights in", U.select("unit", [["kg", "kg"], ["lb", "lb"]], unit())) +
        exercises.map(function (e) { return U.field(e[1], U.input("w-" + e[0], "", 'inputmode="decimal" placeholder="' + PROGRAM.start[e[0]] + '"')); }).join("") +
        '<div class="btn-row"><button class="btn btn-primary btn-lg" type="submit">Start</button><a class="btn btn-secondary btn-lg" href="#/training">Cancel</a></div></form>' +
        U.note(["Copied from the real Program card's start form. Only StrongLifts 5×5 exists today. More Programs later?"]) + "</section>";
    }
    return '<section class="page">' + U.pageHead("Change " + PROGRAM.name + who) + '<form class="form card" data-submit="changeProgram" data-member="' + memberId + '"><p class="meta">Give a new working weight only for what should change, in ' + en.unit + ".</p>" +
      exercises.map(function (e) { return U.field(e[1], U.input("w-" + e[0], "", 'inputmode="decimal" placeholder="' + en.weights[e[0]] + '"')); }).join("") +
      U.field("Next workout", U.select("next", [["A", "Workout A"], ["B", "Workout B"]], en.next)) +
      '<label class="check"><input type="checkbox" name="warmUps"' + (en.warmUps ? " checked" : "") + "> Warm-up Sets</label>" +
      '<div class="btn-row"><button class="btn btn-primary btn-lg" type="submit">Save</button><a class="btn btn-secondary btn-lg" href="#/training">Cancel</a></div>' +
      '<button type="button" class="btn btn-danger" data-action="stopProgram" data-member="' + memberId + '">Stop ' + PROGRAM.name + "</button></form></section>";
  } };
  S.startProgram = function (v, form, d) {
    var weights = {};
    Object.keys(PROGRAM.start).forEach(function (k) { weights[k] = v["w-" + k] ? Number(v["w-" + k]) : PROGRAM.start[k]; });
    var memberId = d.member;
    if (!U.isParent() && memberId !== db().viewerId) { flash("training", U.propose("Start " + PROGRAM.name + " for " + U.first(U.member(memberId)), "training")); FF.go("/training"); return; }
    db().enrollments[memberId] = { programId: "stronglifts", unit: v.unit, next: "A", restMin: 3, warmUps: true, weights: weights, failures: {} };
    U.log(U.viewer().name + " started " + PROGRAM.name + (memberId !== db().viewerId ? " for " + U.nameOf(memberId) : ""));
    flash("training", PROGRAM.name + " started.");
    FF.view.whose = memberId;
    FF.go("/training");
  };
  S.changeProgram = function (v, form, d) {
    var en = db().enrollments[d.member];
    Object.keys(en.weights).forEach(function (k) { if (v["w-" + k]) en.weights[k] = Number(v["w-" + k]); });
    en.next = v.next; en.warmUps = !!v.warmUps;
    U.log(U.viewer().name + " changed " + PROGRAM.name);
    flash("training", PROGRAM.name + " was changed.");
    FF.go("/training");
  };
  A.stopProgram = function (el, d) {
    return U.confirm("Stop " + PROGRAM.name + "? The Workouts stay.", "Stop", true).then(function (ok) {
      if (!ok) return false;
      delete db().enrollments[d.member];
      U.log(U.viewer().name + " stopped " + PROGRAM.name);
      flash("training", PROGRAM.name + " was stopped.");
      FF.go("/training");
    });
  };

  /* ----- Exercises ----- */
  R["/training/exercises"] = { title: "Exercises", layout: "columns", render: function () {
    var list = db().exercises.slice().sort(function (a, b) { return (b.own ? 1 : 0) - (a.own ? 1 : 0) || a.name.localeCompare(b.name); });
    return '<section class="page">' + U.pageHead("Training") + trainingNav("/training/exercises") +
      U.field("Find an Exercise", '<input class="input" type="search" placeholder="Squat" data-filter="exlist">') +
      (list.length === 0 ? U.empty("No Exercises yet.") : '<ul class="list" id="exlist" aria-label="Exercises">' + list.map(function (e) {
        return '<li data-text="' + esc(e.name.toLowerCase()) + '"><span class="row-main"><span class="row-title">' + esc(e.name) + '</span><span class="meta subline">' + TYPE_NAMES[e.type] + (e.equipment ? " · " + esc(e.equipment) : "") + "</span></span>" + (e.own ? U.badge("Family's own", "highlight") : U.badge("Catalog")) + "</li>";
      }).join("") + "</ul>") +
      '<form class="card form" data-submit="addExercise" aria-label="Add an Exercise"><h2>Add an Exercise</h2><p class="meta">For one the Catalog lacks. It is added for the whole Family.</p>' +
      U.field("Exercise", U.input("name", "", "required maxlength=100")) +
      U.field("Records", U.select("type", Object.keys(TYPE_NAMES).map(function (k) { return [k, TYPE_NAMES[k]]; }), "weightReps")) +
      U.field("Equipment (optional)", U.input("equipment", "", "maxlength=50")) + U.msg("addExercise") +
      '<button class="btn btn-primary btn-lg" type="submit">Add</button></form>' +
      U.note(["The real Catalog has hundreds of Exercises bundled; a dozen are shown here.", "A Child's new Exercise waits as a Proposal (as in the real app, from a Child's Agent)."]) + "</section>";
  } };
  S.addExercise = function (v) {
    var name = v.name.trim();
    if (!U.isParent()) { flash("addExercise", U.propose("Add the Exercise " + name, "training")); return; }
    db().exercises.push({ id: U.id("x"), name: name, type: v.type, equipment: v.equipment.trim(), own: true });
    U.log(U.viewer().name + " added the Exercise " + name);
    flash("addExercise", name + " was added; pick it from the list.");
  };

  /* ----- Connections ----- */
  var CONNECTORS = [{ id: "tonal", name: "Tonal", fields: [["email", "Tonal email", false], ["password", "Tonal password", true]] }];
  R["/training/connections"] = { title: "Connections", render: function () {
    var v = U.viewer();
    var mine = db().connections.filter(function (c) { return c.memberId === v.id; });
    var open = CONNECTORS.filter(function (c) { return !mine.some(function (m) { return m.connectorId === c.id; }); });
    var out = '<section class="page">' + U.pageHead("Training") + trainingNav("/training/connections") + U.msg("connections");
    out += '<div class="section"><h2>Your Connections</h2>' + (mine.length === 0 ? U.empty("None yet. A Connection brings your Workouts in from another service.", "link") : '<ul class="cards">' + mine.map(function (c) {
      var con = find(CONNECTORS, c.connectorId);
      return '<li class="card compact"><p class="row-title">' + esc(con.name) + ' <span class="meta">(' + esc(c.account) + ')</span></p><p class="meta">Last brought in ' + U.when(c.lastPolledAt) + '</p><button class="btn btn-secondary btn-block" data-action="disconnect" data-id="' + c.id + '">Disconnect</button></li>';
    }).join("") + "</ul>") + "</div>";
    out += open.map(function (c) {
      return '<form class="card form" data-submit="connect" data-id="' + c.id + '" aria-label="Connect ' + c.name + '"><h2>Connect ' + c.name + '</h2><p class="meta">Your sign-in goes to ' + c.name + " once; what it gives back is kept sealed, and only you see or use it. Parents see in the Activity that you connected.</p>" +
        c.fields.map(function (f) { return U.field(f[1], U.input(f[0], "", 'required type="' + (f[2] ? "password" : "text") + '" autocomplete="off"')); }).join("") +
        '<button class="btn btn-primary btn-lg" type="submit">Connect ' + c.name + "</button></form>";
    }).join("");
    out += '<div class="section"><h2>Other Connections</h2><ul class="list">' +
      U.row("/health/connections", "Health Connections", "Withings, Oura, Health Auto Export", "", U.planned(5)) +
      U.row("/calendar/settings", "Google Calendar", "Both ways", "", U.planned(6)) + "</ul></div>";
    out += U.note(["Copied from the real Connections page; Tonal is the one training Connector today. Any email and password work here.", "Guess: one Connections list per Area, linked to each other, rather than one page for every service. Or should all Connections live together under More?"]);
    return out + "</section>";
  } };
  S.connect = function (v, form, d) {
    var c = find(CONNECTORS, d.id);
    db().connections.push({ id: U.id("cn"), memberId: db().viewerId, connectorId: c.id, account: v.email, lastPolledAt: Date.now() });
    U.log(U.viewer().name + " connected " + c.name);
    flash("connections", c.name + " is connected. Your Workouts come in within the hour.");
  };
  A.disconnect = function (el, d) {
    var cn = find(db().connections, d.id), con = find(CONNECTORS, cn.connectorId);
    return U.confirm("Disconnect " + con.name + "? The Workouts it brought in stay.", "Disconnect").then(function (ok) {
      if (!ok) return false;
      db().connections = db().connections.filter(function (x) { return x.id !== cn.id; });
      U.log(U.viewer().name + " disconnected " + con.name);
      flash("connections", con.name + " was disconnected.");
    });
  };

  /* ----- Import ----- */
  R["/training/import"] = { title: "Bring in history", back: "/training", backLabel: "Training", render: function () {
    var isP = U.isParent(), st = FF.view.importState || "none";
    var targets = isP ? db().members : [U.viewer()];
    var out = '<section class="page">' + U.pageHead("Training") + '<div class="card"><h2>Bring in your history</h2><p class="meta">From the old planner: choose the file its export command wrote.</p>' +
      '<button class="btn btn-secondary btn-block" data-action="importChoose">' + (st === "none" ? "Choose the export file" : "training-export.json") + "</button></div>";
    if (st !== "none") {
      out += '<div class="card"><h2>Person 1 in the old planner</h2><ul class="bullets">' +
        "<li>142 Workouts, " + U.date(Date.now() - 400 * 864e5) + " to " + U.date(Date.now() - 6 * 864e5) + "</li><li>18 Tonal sessions, left for the Tonal Connection</li>" +
        "<li>StrongLifts weights: Squat 175 lb, Bench Press 115 lb, Barbell Row 135 lb, Overhead Press 80 lb, Deadlift 215 lb on the barbell</li></ul>" +
        U.field("Bring in as", U.select("target", (targets.length > 1 ? [["", "Choose a Member"]] : []).concat(targets.map(function (m) { return [m.id, m.name]; })), FF.view.importTarget || (targets.length === 1 ? targets[0].id : ""), 'data-change="importTarget"')) +
        '<label class="check"><input type="checkbox" checked> Carry on StrongLifts from these weights</label>' +
        (st === "done" ? '<p class="status-msg" role="status">142 Workouts brought in. StrongLifts carries on from its weights.</p>' : "") +
        '<button class="btn btn-primary btn-lg btn-block" data-action="importRun"' + (FF.view.importTarget || targets.length === 1 ? "" : " disabled") + (st === "done" ? " disabled" : "") + ">Bring in</button></div>";
    }
    out += U.note(["A one-time page: the real app does not link it; the import guide gives its address.", "A Member brings in their own history; a Parent anyone's."]);
    return out + "</section>";
  } };
  A.importChoose = function () { FF.view.importState = "chosen"; };
  C.importTarget = function (el, value) { FF.view.importTarget = value; };
  A.importRun = function () { FF.view.importState = "done"; U.log(U.viewer().name + " brought in 142 Workouts"); };

  /* ======================= Notifications ======================= */
  R["/notifications"] = { title: "Notifications", back: "/more", backLabel: "More", render: function () {
    var on = db().settings.notifications;
    return '<section class="page">' + U.pageHead("Notifications", { lede: "On this device: a Reminder when a Chore is due, and word when a Chore is done, Points are earned or a Reward is bought." }) +
      '<div class="card"><p>Notifications are <strong>' + (on ? "on" : "off") + "</strong> for this device.</p>" + U.msg("notifications") +
      '<div class="btn-row">' + (on ? '<button class="btn btn-primary" data-action="sendTest">Send a test</button><button class="btn btn-secondary" data-action="toggleNotifications">Turn off</button>' : '<button class="btn btn-primary" data-action="toggleNotifications">Turn on</button>') + "</div></div>" +
      '<div class="section"><h2>Coming with later slices</h2><ul class="list">' +
      ["Doses to take (Health, slice 5)", "Events starting soon (Calendar, slice 6)", "Tasks due (Tasks, slice 7)", "Food about to expire (Food, slice 8)", "The Family Meeting's agenda (Meetings, slice 9)"].map(function (t) { return '<li><span class="row-main meta">' + t + "</span>" + U.badge("planned", "planned") + "</li>"; }).join("") + "</ul></div>" +
      U.note(["On an iPhone, notifications work only once the app is added to the Home Screen.", "Guess: later slices add their own kinds; maybe a switch per kind here?"]) + "</section>";
  } };
  A.toggleNotifications = function () { db().settings.notifications = !db().settings.notifications; flash("notifications", db().settings.notifications ? "Notifications are on." : "Notifications are off."); };
  A.sendTest = function () { flash("notifications", "Sent. It arrives in a moment."); setTimeout(function () { U.toast("ForteFamily: this is a test notification."); }, 1200); };

  /* ======================= Theme (js/themes.js) ======================= */
  // The four themes, each with a picture of its Home in light and in dark,
  // and its name. The one in use is pressed, with a check and its mark;
  // picking runs the action given. css/theme-picker.css lays it out.
  function themeList(chosen, action, mark) {
    return '<ul class="list theme-list" aria-label="Themes">' + FF.themes.list.map(function (t) {
      var on = t.id === chosen.id;
      return '<li' + (on ? ' class="is-chosen"' : "") + '><button type="button" class="theme-pick" data-action="' + action + '" data-theme-id="' + t.id + '" aria-pressed="' + on + '">' +
        '<span class="theme-previews" aria-hidden="true">' +
        '<img class="theme-thumb" src="' + t.preview + '" alt="" width="390" height="844" loading="lazy">' +
        '<img class="theme-thumb theme-thumb-dark" src="' + t.previewDark + '" alt="" width="390" height="844" loading="lazy"></span>' +
        '<span class="row-main"><span class="row-title">' + esc(t.name) + '</span><span class="meta subline">' + esc(t.blurb) + "</span>" +
        (on ? U.badge(mark, "highlight") : "") + "</span>" +
        '<span class="theme-check" aria-hidden="true">' + U.icon("check", 18) + "</span></button></li>";
    }).join("") + "</ul>";
  }
  R["/theme"] = { title: "Theme", back: "/more", backLabel: "More", render: function () {
    var v = U.viewer(), mine = FF.themes.memberChoice(v.id), fam = FF.themes.familyDefault();
    var out = '<section class="page">' + U.pageHead("Theme", { badge: U.badge("idea", "planned"), lede: "How the app looks for you. Everyone in the Family picks their own." }) + U.msg("theme") +
      '<div class="section"><h2>Your theme</h2>' + themeList(mine || fam, "pickTheme", mine ? "yours" : "the Family's") + "</div>";
    out += mine
      ? '<div class="card secondary"><p>You picked your own. The Family\'s theme is ' + esc(fam.name) + '.</p><div class="btn-row"><button class="btn btn-secondary" data-action="followFamilyTheme">Use the Family\'s theme</button></div></div>'
      : '<p class="meta">You have not picked one, so you have the Family\'s theme, ' + esc(fam.name) + ". Pick one to make it yours.</p>";
    out += '<p class="meta">Light or dark is a separate switch for each theme: the sun or moon in the dark bar at the top.</p>';
    if (U.isParent()) out += U.linkRow("/family/theme", "The Family's theme", '<span class="meta-minor">' + esc(fam.name) + "</span>");
    out += U.note([
      "An idea, not in the app or a slice yet: each Member keeps their own theme, so a Child who loves stickers and a Parent who wants a calm binder do not have to agree. View as shows each Member's own.",
      "A Child picks their own with no Proposal: it changes only how the app looks to them.",
      "Kept in this browser here (Reset leaves it alone). Guess: the app keeps it with the Member, so it follows them to every phone they sign in on.",
      "Open question: on a shared phone, before anyone has signed in, the sign-in screens show the Family's theme. Is that right?"
    ]);
    return out + "</section>";
  } };
  A.pickTheme = function (el, d) {
    FF.themes.setMember(db().viewerId, d.themeId);
    flash("theme", "Your theme is " + FF.themes.byId(d.themeId).name + ".");
  };
  A.followFamilyTheme = function () {
    FF.themes.setMember(db().viewerId, null);
    flash("theme", "You have the Family's theme again: " + FF.themes.familyDefault().name + ".");
  };

  R["/family/theme"] = { title: "The Family's theme", back: "/family", backLabel: "Family", render: function () {
    if (!U.isParent()) return U.notAllowed("The Family's theme", "Only Parents set the Family's theme. You pick your own on More, Theme.");
    var fam = FF.themes.familyDefault();
    var own = db().members.filter(function (m) { return FF.themes.memberChoice(m.id); });
    return '<section class="page">' + U.pageHead("The Family's theme", { badge: U.badge("idea", "planned"), lede: "For every Member who has not picked their own theme, and for the sign-in screens." }) + U.msg("familyTheme") +
      '<div class="section"><h2>The Family\'s theme</h2>' + themeList(fam, "pickFamilyTheme", "the Family's") + "</div>" +
      U.listSection("Picked their own", own, function (m) {
        return "<li>" + U.avatar(m) + '<span class="row-main"><span class="row-title">' + esc(m.name) + '</span><span class="meta subline">' + esc(FF.themes.memberChoice(m.id).name) + "</span></span></li>";
      }, { empty: "Nobody yet: everyone has the Family's theme.", icon: "palette" }) +
      U.note(["An idea, not in the app or a slice yet.", "Changing it changes nobody's own pick. Guess: a Parent cannot pick a theme for another Member."]) + "</section>";
  } };
  A.pickFamilyTheme = function (el, d) {
    FF.themes.setFamily(d.themeId);
    var name = FF.themes.byId(d.themeId).name;
    U.log(U.viewer().name + " set the Family's theme to " + name);
    flash("familyTheme", "The Family's theme is " + name + ".");
  };

  /* ======================= Backup ======================= */
  R["/backup"] = { title: "Backup", back: "/more", backLabel: "More", render: function () {
    if (!U.isParent()) return U.notAllowed("Backup", "Only Parents see the Backup.");
    var b = db().backups, stale = db().settings.backupStale;
    return '<section class="page">' + U.pageHead("Backup", { lede: "An encrypted copy of all the Family's data, taken every night and kept away from the deployment." }) +
      '<div class="card"><div class="section-head"><h2>Newest Backup</h2>' + (stale ? U.badge("stopped", "warn") : U.badge("on time", "ok")) + "</div>" +
      '<dl class="kv"><dt>Taken</dt><dd>' + U.when(stale ? b[0].at - 2 * 864e5 : b[0].at) + "</dd><dt>Size</dt><dd>" + b[0].sizeMb + " MB, encrypted</dd><dt>Kept</dt><dd>Away from the deployment</dd></dl>" +
      '<p class="meta">Parents are warned on every page when the newest is more than 36 hours old.</p></div>' +
      U.listSection("Last nights", b, function (x) { return '<li><span class="row-main">' + U.date(x.at) + '</span><span class="meta">' + x.sizeMb + " MB</span>" + U.badge("ok", "ok") + "</li>"; }, { icon: "backup" }) +
      '<div class="card secondary"><h3>Try it</h3><label class="check"><input type="checkbox" data-change="toggleBackupStale"' + (stale ? " checked" : "") + "> Pretend the nightly Backups stopped</label></div>" +
      U.note(["Guess: the real app has no Backup page, only the warning at the top of every page for Parents. Is a status page like this worth having?", "Restoring stays a command-line job (docs/guides/backup-and-restore.md), so no Restore button."]) + "</section>";
  } };
  C.toggleBackupStale = function (el) { db().settings.backupStale = el.checked; };

  /* ======================= The Worker ======================= */
  R["/worker"] = { title: "The Worker", back: "/more", backLabel: "More", render: function () {
    if (!U.isParent()) return U.notAllowed("The Worker", "Only Parents see the Worker.");
    var w = db().worker, down = db().settings.workerDown;
    var kinds = [["Worker check", "Small local model", null], ["Read a Lab Report or Body Scan into Drafts", "Chosen per kind", 5], ["Write a Meeting's Transcript", "Chosen per kind", 9], ["Build the Shopping List", "Chosen per kind", 8], ["Weekly family summary", "Chosen per kind", 10]];
    return '<section class="page">' + U.pageHead("The Worker", { lede: "The program on a machine the Family controls that runs AI Work. It only dials out, and its key can do nothing else." }) +
      '<div class="card"><dl class="kv"><dt>Last seen</dt><dd>' + (down ? U.when(Date.now() - 5 * 3600e3) : U.ago(w.lastSeen)) + "</dd><dt>Waiting</dt><dd>" + (down ? "3 pieces of AI Work" : "Nothing") + "</dd></dl></div>" +
      workerCard() +
      '<div class="section"><h2>Kinds of AI Work</h2><ul class="list">' + kinds.map(function (k) { return '<li><span class="row-main"><span class="row-title">' + k[0] + '</span><span class="meta subline">' + k[1] + "</span></span>" + (k[2] ? U.planned(k[2]) : U.badge("built", "ok")) + "</li>"; }).join("") + "</ul></div>" +
      '<div class="card secondary"><h3>Try it</h3><label class="check"><input type="checkbox" data-change="toggleWorkerDown"' + (down ? " checked" : "") + "> Pretend the Worker is off</label></div>" +
      U.note(["The real app shows the Worker check on the Family page and a warning on every page when AI Work waits. This page is a guess at where the rest could live."]) + "</section>";
  } };
  C.toggleWorkerDown = function (el) { db().settings.workerDown = el.checked; };

  /* ======================= Outside AI clients ======================= */
  R["/ai-clients"] = { title: "Outside AI clients", back: "/more", backLabel: "More", render: function () {
    var v = U.viewer(), isP = U.isParent();
    var url = "https://family.example.com/mcp";
    var clients = db().aiClients.filter(function (c) { return isP || c.memberId === v.id; });
    var levels = U.AREAS.map(function (a) { return U.AREA_NAMES[a] + " " + U.LEVEL_NAMES[U.actsAs(v.id, a)]; });
    var tools = ["who_am_i", "list_members", "my_proposals", "list_chores", "add_chore", "mark_chore_done", "list_rewards", "add_reward", "change_reward", "buy_reward", "points", "list_workouts", "get_program", "find_exercises", "log_workout", "change_workout", "delete_workout", "add_exercise"];
    return '<section class="page">' + U.pageHead("Outside AI clients", { lede: "Use your Agent from an AI app you already have, such as Claude or ChatGPT. It acts as you, within your Agent's Access." }) +
      '<div class="card"><h2>Connect a client</h2><ol class="steps">' +
      "<li>In the AI app, add a custom connector (or remote MCP server) with this address:</li></ol>" +
      '<div class="copy-row"><input class="input" readonly value="' + url + '" aria-label="MCP address"><button class="btn btn-secondary" data-action="toast" data-text="Address copied.">Copy</button></div>' +
      '<ol class="steps" start="2"><li>The app opens the Family\'s sign-in. Sign in as yourself.</li><li>' + (isP ? "Set your Agent's Access" : "Ask a Parent to set your Agent's Access") + ' on the Access page. Agents start with Off in every Area.</li></ol></div>' +
      '<div class="card"><div class="section-head"><h2>Your Agent can</h2>' + (isP ? '<a href="#/access">Access</a>' : "") + '</div><div class="chips">' + U.AREAS.map(function (a) { var l = U.actsAs(v.id, a); return U.badge(U.AREA_NAMES[a] + ": " + U.LEVEL_NAMES[l], l === "off" ? "" : l === "act" ? "highlight" : l === "suggest" ? "warn" : "info"); }).join("") + "</div></div>" +
      U.listSection(isP ? "Clients in the Family" : "Your clients", clients, function (c) { return '<li>' + U.avatar(U.member(c.memberId), true) + '<span class="row-main"><span class="row-title">' + esc(c.client) + '</span><span class="meta subline">' + esc(U.nameOf(c.memberId)) + "'s Agent · last used " + U.ago(c.lastUsed) + "</span></span></li>"; }, { empty: "No clients yet.", icon: "plug" }) +
      '<div class="card secondary"><h3>Stop a client</h3><p class="meta">Remove it in the AI app itself; it stops within minutes. ' + (isP ? "To stop all of a Member's clients at once, set their Agent to Off in every Area." : "A Parent can stop all your clients by setting your Agent to Off.") + "</p></div>" +
      '<details class="card"><summary class="row-title">What the Agent can use (' + tools.length + " tools)</summary><p class=\"meta tool-names\">" + tools.join(", ") + "</p><p class=\"meta\">Each later slice adds the tools of its Area, behind the same Access checks.</p></details>" +
      U.note(["Guess: the real app has no page for this; the setup lives in docs/guides/outside-ai-clients.md. This page puts the address and steps in the app.", "Guess: a list of connected clients. The app may not know them (sign-ins live in WorkOS), so this list may not be buildable as shown.", "The address is invented."]) + "</section>";
  } };

  FF.built = { choreMeta: choreMeta, nextWorkout: nextWorkout, proposalText: proposalText };
})();
