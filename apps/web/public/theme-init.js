/* global window, document */
(function () {
  var theme = 'dark';
  try {
    var stored = window.localStorage.getItem('sekereagle.theme.v1');
    if (stored === 'light' || stored === 'dark') {
      theme = stored;
    }
  } catch {
    theme = 'dark';
  }
  document.documentElement.dataset.theme = theme;
  var meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', theme);
  }
})();
