// Applies the saved light/dark choice before the page draws (no flash). Falls back to the system setting.
(function () {
  var pref = null; try { pref = localStorage.getItem('at-theme'); } catch (e) {}
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function apply() { var p = null; try { p = localStorage.getItem('at-theme'); } catch (e) {} document.documentElement.setAttribute('data-theme', p || (mq && mq.matches ? 'dark' : 'light')); }
  apply(); if (mq && mq.addEventListener) mq.addEventListener('change', apply);
  window.AT_THEME = { get: function () { return document.documentElement.getAttribute('data-theme'); }, set: function (t) { try { localStorage.setItem('at-theme', t); } catch (e) {} apply(); } };
})();
