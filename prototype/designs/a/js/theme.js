/* Light or dark. Loaded in <head> so the page paints in the right theme.
   Follows the system until a .theme-toggle is pressed; that choice is saved
   in localStorage and wins from then on. Sets <html data-theme>. */
(function () {
  "use strict";
  var KEY = "ff-design-a-theme";
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  var memo = null; // this page's choice, which wins even when saving it failed
  function stored() {
    if (memo) return memo;
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function current() {
    var s = stored();
    if (s === "dark" || s === "light") return s;
    return mq && mq.matches ? "dark" : "light";
  }
  function apply() {
    var t = current();
    root.setAttribute("data-theme", t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "dark" ? "#0b0907" : "#211b14");
    Array.prototype.forEach.call(document.querySelectorAll(".theme-toggle"), function (b) {
      b.setAttribute("aria-pressed", String(t === "dark"));
    });
  }

  apply();
  if (mq) {
    if (mq.addEventListener) mq.addEventListener("change", apply);
    else if (mq.addListener) mq.addListener(apply);
  }
  document.addEventListener("DOMContentLoaded", apply);
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".theme-toggle");
    if (!b) return;
    e.preventDefault();
    memo = current() === "dark" ? "light" : "dark";
    try { localStorage.setItem(KEY, memo); } catch (err) { /* private mode: the choice lasts this page only */ }
    apply();
  });

  window.FFTheme = {
    isDark: function () { return current() === "dark"; },
    /* The toggle's markup, shared by the app's banner and the screen list. */
    button: function () {
      return '<button type="button" class="theme-toggle" aria-label="Dark mode" aria-pressed="' + (current() === "dark") + '" title="Light or dark">' +
        '<svg class="i-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>' +
        '<svg class="i-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg></button>';
    }
  };
})();
