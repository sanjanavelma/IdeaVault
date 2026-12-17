/* Runs in <head> before first paint: apply the saved (or OS-preferred) theme. */
(function () {
  var saved = null;
  try { saved = localStorage.getItem("ideavault.theme"); } catch (e) { /* storage blocked */ }
  // The pinboard look is designed light-first; dark ("cozy night") is opt-in via the toggle.
  document.documentElement.setAttribute("data-theme", saved === "dark" ? "dark" : "light");
})();
