/* Runs in <head> before first paint: apply the saved (or OS-preferred) theme. */
(function () {
  var saved = null;
  try { saved = localStorage.getItem("ideavault.theme"); } catch (e) { /* storage blocked */ }
  var prefersLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.setAttribute("data-theme", saved || (prefersLight ? "light" : "dark"));
})();
