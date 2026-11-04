// Applies the saved look before the page draws (no flash): color scheme (System/Light/Dark), color theme, text size
// and colorblind-friendly status colors. The account keeps the real choice (Account › Personalization); this copy in
// the browser only makes the first paint right. Unless someone picks Dark or System, Crewdesk is light.
(function () {
  var root = document.documentElement, mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function read() {
    var l = {}; try { l = JSON.parse(localStorage.getItem('at-look') || '{}') || {}; } catch (e) {}
    if (!l.scheme) { var old = null; try { old = localStorage.getItem('at-theme'); } catch (e) {} if (old) l.scheme = old; }
    var d = null; try { d = localStorage.getItem('at-palette-default'); } catch (e) {}
    l.companyPalette = d || 'crewdesk'; return l;
  }
  function apply() {
    var l = read(), scheme = l.scheme === 'dark' ? 'dark' : l.scheme === 'system' && mq && mq.matches ? 'dark' : 'light';   // the default is light
    root.setAttribute('data-theme', scheme);
    root.setAttribute('data-palette', l.palette || l.companyPalette);
    if (l.cb) root.setAttribute('data-cb', ''); else root.removeAttribute('data-cb');
    root.style.zoom = l.size && l.size !== 100 ? l.size / 100 : '';
  }
  apply(); if (mq && mq.addEventListener) mq.addEventListener('change', apply);
  function save(l) { try { localStorage.setItem('at-look', JSON.stringify(l)); localStorage.removeItem('at-theme'); } catch (e) {} apply(); }
  window.AT_THEME = {
    get: function () { return root.getAttribute('data-theme'); },
    look: function () { var l = read(); delete l.companyPalette; return l; },
    // the light/dark button in the sidebar: an explicit choice that overrides System
    set: function (t) { var l = read(); delete l.companyPalette; l.scheme = t; save(l); },
    use: function (l) { save({ scheme: l.scheme || 'light', palette: l.palette || null, size: l.size || 100, cb: !!l.cb }); },
    companyDefault: function (p) { try { localStorage.setItem('at-palette-default', p || 'crewdesk'); } catch (e) {} apply(); },
    // on sign-out: back to light and the company theme, so the next person doesn't inherit it
    reset: function () { try { localStorage.removeItem('at-look'); localStorage.removeItem('at-theme'); } catch (e) {} apply(); },
  };
})();
