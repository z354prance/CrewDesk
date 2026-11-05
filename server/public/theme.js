// Applies the saved look before the page draws (no flash): color scheme (System/Light/Dark), color theme, text size
// and colorblind-friendly status colors. The account keeps the real choice (Account › Personalization); this copy in
// the browser only makes the first paint right. Unless someone picks otherwise, Crewdesk is Crewdesk Light.
(function () {
  var root = document.documentElement, mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function read() {
    var l = {}; try { l = JSON.parse(localStorage.getItem('at-look') || '{}') || {}; } catch (e) {}
    if (!l.scheme) { var old = null; try { old = localStorage.getItem('at-theme'); } catch (e) {} if (old) l.scheme = old; }
    return l;
  }
  function apply() {
    var l = read(), scheme = l.scheme === 'dark' ? 'dark' : l.scheme === 'system' && mq && mq.matches ? 'dark' : 'light';   // the default is light
    root.setAttribute('data-theme', scheme);
    root.setAttribute('data-palette', l.palette || 'crewdesk');   // the default is Crewdesk
    if (l.cb) root.setAttribute('data-cb', ''); else root.removeAttribute('data-cb');
    root.style.zoom = l.size && l.size !== 100 ? l.size / 100 : '';
    if (l.density === 'compact') root.setAttribute('data-density', 'compact'); else root.removeAttribute('data-density');
    if (l.nav === 'rail') root.setAttribute('data-nav', 'rail'); else root.removeAttribute('data-nav');
  }
  apply(); if (mq && mq.addEventListener) mq.addEventListener('change', apply);
  function save(l) { try { localStorage.setItem('at-look', JSON.stringify(l)); localStorage.removeItem('at-theme'); } catch (e) {} apply(); }
  window.AT_THEME = {
    get: function () { return root.getAttribute('data-theme'); },
    look: function () { return read(); },
    // the light/dark button in the sidebar: an explicit choice that overrides System
    set: function (t) { var l = read(); l.scheme = t; save(l); },
    use: function (l) { save({ scheme: l.scheme || 'light', palette: l.palette || null, size: l.size || 100, cb: !!l.cb, density: l.density || null, nav: l.nav || null }); },
    // on sign-out: back to Crewdesk Light, so the next person doesn't inherit it
    reset: function () { try { localStorage.removeItem('at-look'); localStorage.removeItem('at-theme'); } catch (e) {} apply(); },
  };
})();
