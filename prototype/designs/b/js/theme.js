/* Light or dark. Follows the system until the toggle saves a choice in
   localStorage ("ff-design-b-theme"). Loaded in <head> so the page never flashes the
   wrong theme. The toggle is any button with data-theme-toggle. */
(function () {
  "use strict";
  var KEY = "ff-design-b-theme";
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  var SUN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>';

  var memo = null; // this page's choice, which wins even when saving it failed
  function saved() {
    var s = memo;
    if (!s) try { s = localStorage.getItem(KEY); } catch (e) { /* blocked: follow the system */ }
    return s === "light" || s === "dark" ? s : null;
  }
  function isDark() { var s = saved(); return s ? s === "dark" : !!(media && media.matches); }

  function paint(btn) {
    var dark = isDark();
    btn.innerHTML = dark ? SUN : MOON;
    btn.setAttribute("aria-pressed", String(dark));
    btn.setAttribute("aria-label", "Dark mode");
    btn.setAttribute("title", dark ? "Dark mode is on" : "Dark mode is off");
  }
  function apply() {
    var s = saved();
    if (s) root.setAttribute("data-theme", s); else root.removeAttribute("data-theme");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", isDark() ? "#15130f" : "#f7f3ec");
    Array.prototype.forEach.call(document.querySelectorAll("[data-theme-toggle]"), paint);
  }

  window.FFTheme = {
    isDark: isDark,
    /* The toggle's markup, for the app's banner. */
    button: function () {
      var dark = isDark();
      return '<button type="button" class="theme-btn" data-theme-toggle aria-pressed="' + dark + '" aria-label="Dark mode" title="' + (dark ? "Dark mode is on" : "Dark mode is off") + '">' + (dark ? SUN : MOON) + "</button>";
    }
  };

  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest("[data-theme-toggle]");
    if (!btn) return;
    memo = isDark() ? "light" : "dark";
    try { localStorage.setItem(KEY, memo); } catch (err) { /* blocked: the choice lasts this page only */ }
    apply();
  });
  if (media) {
    var onChange = function () { if (!saved()) apply(); };
    if (media.addEventListener) media.addEventListener("change", onChange); else if (media.addListener) media.addListener(onChange);
  }
  apply();
  document.addEventListener("DOMContentLoaded", apply);
})();
