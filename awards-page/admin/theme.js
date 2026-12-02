// Light or dark builder, remembered in this browser. Loaded in <head> so the page never flashes the wrong theme.
(function () {
  var KEY = 'apb-theme';
  function saved() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function apply(t) {
    document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
    var b = document.getElementById('theme-toggle');
    if (b) {
      var dark = t === 'dark';
      b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      b.title = dark ? 'Light mode' : 'Dark mode';
      b.setAttribute('aria-pressed', String(dark));
    }
  }
  apply(saved() || 'light');
  window.apbTheme = {
    toggle: function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, next); } catch (e) {}
      apply(next);
    },
    refresh: function () { apply(saved() || 'light'); },
  };
  document.addEventListener('DOMContentLoaded', function () {
    window.apbTheme.refresh();
    var b = document.getElementById('theme-toggle');
    if (b) b.addEventListener('click', window.apbTheme.toggle);
  });
})();
