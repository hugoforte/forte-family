/* Light or dark. Follows the system setting until the Member picks one with
   the sun/moon button in the prototype bar; the pick is saved in this
   browser. Loaded in <head> so the page never flashes the wrong theme. */
(function () {
  "use strict";
  var KEY = "ff-design-d-theme";
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  var memo = null; // this page's pick, which wins even when saving it failed
  function saved() {
    if (memo) return memo;
    try { var v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : null; } catch (e) { return null; }
  }
  function resolved() { return saved() || (media && media.matches ? "dark" : "light"); }
  function apply() {
    var t = resolved();
    root.setAttribute("data-theme", t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "dark" ? "#14110e" : "#f6f1ea");
    Array.prototype.forEach.call(document.querySelectorAll("[data-theme-toggle]"), label);
  }
  function label(btn) {
    var dark = root.getAttribute("data-theme") === "dark";
    btn.setAttribute("aria-label", dark ? "Use the light theme" : "Use the dark theme");
    btn.setAttribute("title", dark ? "Light theme" : "Dark theme");
    btn.setAttribute("aria-pressed", String(dark));
  }

  apply();
  if (media) {
    var onChange = function () { if (!saved()) apply(); };
    if (media.addEventListener) media.addEventListener("change", onChange); else if (media.addListener) media.addListener(onChange);
  }
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest("[data-theme-toggle]");
    if (!btn) return;
    e.preventDefault();
    memo = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    try { localStorage.setItem(KEY, memo); } catch (err) { /* private mode: the pick lasts this page only */ }
    apply();
  });
  // The app re-renders its bar on every click: label the new button.
  new MutationObserver(function () {
    Array.prototype.forEach.call(document.querySelectorAll("[data-theme-toggle]:not([aria-label])"), label);
  }).observe(root, { childList: true, subtree: true });

  window.FF = window.FF || {};
  window.FF.themeIcon =
    '<svg class="i-moon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>' +
    '<svg class="i-sun" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
})();
