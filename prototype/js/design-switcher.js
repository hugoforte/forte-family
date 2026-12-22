/* A slim strip above the app that opens the same screen in another design,
   so one screen can be compared across designs. It is the prototype's own
   tool, not part of any design: its look is in css/design-switcher.css.
   Every design's app.html loads this one file; it finds the site's root from
   its own address. The app's state and Reset are shared by all designs, so a
   switch keeps the viewer and what was done. */
(function () {
  "use strict";
  var FF = (window.FF = window.FF || {});
  var DESIGNS = [
    { id: "Current", label: "Current", name: "Current", path: "app.html" },
    { id: "A", label: "A", name: "A, Sticker Chart", path: "designs/a/app.html" },
    { id: "B", label: "B", name: "B, Rooms", path: "designs/b/app.html" },
    { id: "C", label: "C", name: "C, Family Binder", path: "designs/c/app.html" },
    { id: "D", label: "D", name: "D, Fridge Door", path: "designs/d/app.html" }
  ];
  var script = document.currentScript;
  if (!script) throw new Error("design-switcher.js must be loaded by a <script src> tag");
  var root = new URL("../", script.src);

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  var nav = document.createElement("nav");
  nav.className = "ffd-switch";
  nav.setAttribute("aria-label", "Designs");

  function draw() {
    var hash = location.hash || "#/";
    nav.innerHTML =
      '<a class="ffd-home" href="' + esc(new URL("index.html", root).href) + '">Designs</a>' +
      DESIGNS.map(function (d) {
        var here = d.id === FF.DESIGN;
        return '<a class="ffd-pick" href="' + esc(new URL(d.path, root).href + hash) + '" title="' + esc(d.name) + '" aria-label="Design ' + esc(d.name) + '"' + (here ? ' aria-current="page"' : "") + ">" + esc(d.label) + "</a>";
      }).join("");
  }

  draw();
  document.body.insertBefore(nav, document.body.firstChild);
  window.addEventListener("hashchange", draw);
  FF.designSwitcher = { DESIGNS: DESIGNS };
})();
