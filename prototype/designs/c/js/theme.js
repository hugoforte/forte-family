/* Design C: light or dark. Follows the system setting until the toggle in
   the dark bar is used; the choice is then saved in localStorage. Loaded in
   <head> so the first paint already has the right colors. */
(function () {
  "use strict";
  var KEY = "ff-design-c-theme";
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function saved() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function current() {
    var s = saved();
    if (s === "light" || s === "dark") return s;
    return mq && mq.matches ? "dark" : "light";
  }
  function apply() {
    var t = current(), root = document.documentElement;
    root.setAttribute("data-theme", t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "dark" ? "#0c0907" : "#251d17");
    Array.prototype.forEach.call(document.querySelectorAll(".theme-toggle"), function (b) {
      b.setAttribute("aria-pressed", t === "dark" ? "true" : "false");
    });
  }
  apply();
  document.addEventListener("DOMContentLoaded", apply);
  if (mq) {
    if (mq.addEventListener) mq.addEventListener("change", apply);
    else if (mq.addListener) mq.addListener(apply);
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".theme-toggle");
    if (!b) return;
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    try {
      localStorage.setItem(KEY, next);
      apply();
    } catch (err) {
      // Storage refused (private mode): the choice lasts until the page reloads.
      document.documentElement.setAttribute("data-theme", next);
      b.setAttribute("aria-pressed", next === "dark" ? "true" : "false");
    }
  });
  window.FFTheme = {
    button: function () {
      var dark = document.documentElement.getAttribute("data-theme") === "dark";
      return '<button type="button" class="theme-toggle" aria-label="Dark mode" aria-pressed="' + dark + '" title="Light or dark">' +
        '<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6L6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/></svg>' +
        '<svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"/></svg></button>';
    }
  };
})();
