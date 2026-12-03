// The Weather card (optional, from Home › Edit layout › Add a card) and the weather warning banner on Home.
// This browser fetches straight from the US National Weather Service (api.weather.gov and the radar pictures on
// radar.weather.gov); CrewDesk's server only knows the person's ZIP and the point it stands for (server/weather.js).
// Each browser keeps its own copy for 15 minutes (the point lookup for a day), so CrewDesk adds no load of its own.
(() => {
  const API = 'https://api.weather.gov', RADAR = 'https://radar.weather.gov/ridge/standard/';
  const FRESH = 15 * 60e3, POINT_FRESH = 24 * 3600e3;
  const wx = () => (S.me && S.me.prefs && S.me.prefs.wx) || null;
  const unit = () => (wx() && wx().unit === 'c' ? 'c' : 'f');
  const lsGetJ = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const lsSetJ = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  async function get(url) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 12e3);
    try { const r = await fetch(url, { headers: { Accept: 'application/geo+json' }, signal: ac.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); if (!r.ok) throw new Error('NWS ' + r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }
  // the grid point, forecast links, nearest radar and place name for a lat/lon (changes rarely: kept a day)
  async function point(w) {
    const k = 'cd.wx.pt.' + w.lat + ',' + w.lon, c = lsGetJ(k); if (c && Date.now() - c.at < POINT_FRESH) return c.p;
    const p = (await get(API + '/points/' + w.lat + ',' + w.lon)).properties, rel = p.relativeLocation && p.relativeLocation.properties;
    const out = { forecast: p.forecast, hourly: p.forecastHourly, stations: p.observationStations, radar: p.radarStation || null, place: rel ? rel.city + ', ' + rel.state : '' };
    lsSetJ(k, { at: Date.now(), p: out }); return out;
  }
  // everything the card and banner show, from this browser's copy if it's under 15 minutes old
  async function load(force) {
    const w = wx(); if (!w) return null;
    const k = 'cd.wx.' + w.lat + ',' + w.lon, c = lsGetJ(k);
    if (!force && c && Date.now() - c.at < FRESH) return c.d;
    const p = await point(w);
    const [fc, hr, al, obs] = await Promise.all([
      get(p.forecast), get(p.hourly),
      get(API + '/alerts/active?point=' + w.lat + ',' + w.lon).catch(() => ({ features: [] })),
      get(p.stations).then((s) => (s.features && s.features[0] ? get(API + '/stations/' + s.features[0].properties.stationIdentifier + '/observations/latest') : null)).catch(() => null),
    ]);
    const o = obs && obs.properties;
    const d = {
      place: p.place, radar: p.radar, updated: Date.now(),
      now: o && o.temperature && o.temperature.value != null ? { c: o.temperature.value, feels: (o.windChill && o.windChill.value) ?? (o.heatIndex && o.heatIndex.value) ?? null, text: o.textDescription || '', windKmh: o.windSpeed && o.windSpeed.value, windDeg: o.windDirection && o.windDirection.value, at: Date.parse(o.timestamp) } : null,
      hours: (hr.properties.periods || []).slice(0, 13).map((x) => ({ at: Date.parse(x.startTime), f: x.temperature, text: x.shortForecast, day: x.isDaytime, pop: x.probabilityOfPrecipitation && x.probabilityOfPrecipitation.value, wind: x.windSpeed, dir: x.windDirection })),
      days: (fc.properties.periods || []).map((x) => ({ at: Date.parse(x.startTime), name: x.name, f: x.temperature, text: x.shortForecast, day: x.isDaytime, detail: x.detailedForecast })),
      alerts: (al.features || []).map((a) => a.properties).filter(Boolean).map((a) => ({ event: a.event, headline: a.headline, severity: a.severity, ends: Date.parse(a.ends || a.expires) || null, desc: a.description || '', what: a.instruction || '' })),
    };
    lsSetJ(k, { at: Date.now(), d }); return d;
  }
  // ---------- showing it ----------
  const temp = (f) => (f == null ? '–' : Math.round(unit() === 'c' ? (f - 32) * 5 / 9 : f) + '°');
  const tempC = (c) => (c == null ? '–' : Math.round(unit() === 'c' ? c : c * 9 / 5 + 32) + '°');
  const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const wind = (kmh, deg) => (kmh == null ? '' : kmh < 2 ? 'Calm' : (deg != null ? COMPASS[Math.round(deg / 45) % 8] + ' ' : '') + (unit() === 'c' ? Math.round(kmh) + ' km/h' : Math.round(kmh / 1.609) + ' mph'));
  // our own icon for the forecast's words (the NWS's icons are pictures from its server, which the page doesn't load)
  function wicon(text, day) {
    const t = String(text || '').toLowerCase();
    return /thunder|t-storm|tstorm/.test(t) ? 'wstorm' : /snow|flurr|sleet|ice|wintry|freezing/.test(t) ? 'wsnow' : /rain|shower|drizzle/.test(t) ? 'wrain'
      : /fog|haze|smoke|mist|dust/.test(t) ? 'wfog' : /partly|mostly sunny|mostly clear|few clouds/.test(t) ? (day === false ? 'wmoon' : 'wpartly')
      : /sunny|clear|fair/.test(t) ? (day === false ? 'wmoon' : 'wsun') : /wind|breezy|blustery/.test(t) ? 'wwind' : 'wcloud';
  }
  const hm = (ms) => { const d = zd(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const hourLabel = (ms) => tfmt(hm(ms)).replace(':00', '');
  const dayLabel = (ms) => { const d = zd(ms); return iso(d) === iso(todayD()) ? 'Today' : WD[d.getDay()].slice(0, 3); };
  const whenEnds = (ms) => { const d = zd(ms); return (iso(d) === iso(todayD()) ? '' : WD[d.getDay()].slice(0, 3) + ' ') + tfmt(hm(ms)); };
  const isWarning = (a) => /warning|emergency/i.test(a.event) || a.severity === 'Extreme' || a.severity === 'Severe';
  // highs and lows by day: each daytime period's high with the night after it as the low
  function daysOf(d) {
    const out = [];
    for (let i = 0; i < d.days.length && out.length < 5; i++) {
      const x = d.days[i];
      if (x.day) { const n = d.days[i + 1] && !d.days[i + 1].day ? d.days[i + 1] : null; out.push({ at: x.at, hi: x.f, lo: n ? n.f : null, text: x.text, day: true }); if (n) i++; }
      else if (!out.length) out.push({ at: x.at, hi: null, lo: x.f, text: x.text, day: false, tonight: true });
    }
    return out;
  }
  const setupCard = (msg) => '<div class="card pad wxcard"><div class="wxhead">' + ic('wpartly') + '<b>Weather</b></div>' +
    '<form class="wxset" data-form="wxZip"><label class="f">Your ZIP code<span class="row" style="gap:8px;flex-wrap:nowrap"><input name="zip" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" required placeholder="60540" autocomplete="postal-code" value="' + esc(wx() ? wx().zip : '') + '" style="width:110px">' +
    '<select name="unit" aria-label="Units"><option value="f"' + (unit() === 'f' ? ' selected' : '') + '>°F</option><option value="c"' + (unit() === 'c' ? ' selected' : '') + '>°C</option></select><button class="btn primary">Show weather</button></span></label>' +
    '<p class="fhelp">' + (msg || 'The forecast, warnings and radar for where you are, from the National Weather Service (US only). Only you see your ZIP code. You can change it in Account.') + '</p><div class="err"></div></form></div>';
  function card(d, err) {
    const w = wx();
    if (!w) return setupCard();
    if (!d) return '<div class="card pad wxcard"><div class="wxhead">' + ic('wpartly') + '<b>Weather</b><span class="muted">· ' + esc(w.zip) + '</span></div>' +
      '<div class="emptyc"><span class="emptyart">' + ic('wcloud') + '</span><p class="sub">' + (err ? 'This computer couldn’t reach the National Weather Service. Your network may block weather.gov.' : 'Getting the weather…') + '</p>' + (err ? '<button class="btn sm" data-act="wxRetry">Try again</button>' : '') + '</div></div>';
    const n = d.now, h0 = d.hours[0], hours = d.hours.filter((_, i) => i % 2 === 1).slice(0, 6);
    const al = d.alerts.slice(0, 2).map((a) => '<button type="button" class="wxal' + (isWarning(a) ? ' warn' : '') + '" data-act="wxAlert" data-i="' + d.alerts.indexOf(a) + '">' + ic('alert') + esc(a.event) + (a.ends ? ' until ' + whenEnds(a.ends) : '') + '</button>').join('');
    const nowText = n ? n.text : h0 ? h0.text : '', nowTemp = n ? tempC(n.c) : h0 ? temp(h0.f) : '–';
    const feels = n && n.feels != null && Math.abs(n.feels - n.c) >= 1 ? 'Feels like ' + tempC(n.feels) : '', wnd = n ? wind(n.windKmh, n.windDeg) : h0 ? (h0.dir + ' ' + h0.wind) : '';
    return '<div class="card pad wxcard"><div class="wxhead">' + ic(wicon(nowText, h0 ? h0.day : true)) + '<b>Weather</b><span class="muted">· ' + esc(d.place || w.zip) + '</span>' +
      '<span class="wxupd muted">' + (n && n.at ? 'Updated ' + tfmt(hm(n.at)) : '') + '<button type="button" class="linkbtn" data-act="wxUnit" title="Switch between °F and °C">°' + unit().toUpperCase() + '</button><button type="button" class="linkbtn" data-act="wxChange" title="Change your ZIP code">' + esc(w.zip) + '</button></span></div>' +
      (al ? '<div class="wxals">' + al + '</div>' : '') +
      '<div class="wxgrid"><div class="wxmain">' +
        '<div class="wxnow">' + ic(wicon(nowText, h0 ? h0.day : true), 'wxbig') + '<span class="wxt">' + nowTemp + '</span><span class="wxdesc"><b>' + esc(nowText) + '</b><span class="muted">' + [feels, wnd].filter(Boolean).map(esc).join(' · ') + '</span></span></div>' +
        '<div class="wxhours">' + hours.map((x) => '<div><span class="muted">' + hourLabel(x.at) + '</span>' + ic(wicon(x.text, x.day)) + '<b>' + temp(x.f) + '</b><span class="wxpop' + (x.pop >= 30 ? ' on' : '') + '">' + (x.pop != null ? x.pop + '%' : '') + '</span></div>').join('') + '</div>' +
        '<div class="wxdays">' + daysOf(d).map((x) => '<span>' + (x.tonight ? 'Tonight' : dayLabel(x.at)) + '</span>' + ic(wicon(x.text, x.day)) + '<span class="muted wxdt">' + esc(x.text) + '</span><span class="wxhl">' + (x.hi != null ? '<b>' + temp(x.hi) + '</b>' : '') + (x.lo != null ? ' <span class="muted">' + temp(x.lo) + '</span>' : '') + '</span>').join('') + '</div>' +
      '</div>' + (d.radar ? '<div class="wxradar"><button type="button" class="wxrbtn" data-act="wxRadar" title="Hover to play the last hour. Click to open it larger."><img src="' + RADAR + encodeURIComponent(d.radar) + '_0.gif" data-loop="' + RADAR + encodeURIComponent(d.radar) + '_loop.gif" alt="Radar around ' + esc(d.place || w.zip) + '" loading="lazy" referrerpolicy="no-referrer"></button><span class="muted">Radar · ' + esc(d.radar) + ' · hover to play</span></div>' : '') +
      '</div><p class="wxsrc muted">From the National Weather Service</p></div>';
  }
  // the banner at the top of Home: warnings only (watches and advisories stay on the card)
  function banner(d) {
    const ws = d && d.alerts ? d.alerts.filter(isWarning) : []; if (!ws.length) return '';
    const a = ws[0];
    return '<div class="banner warn wxbanner" role="status">' + ic('alert') + '<span><b>' + esc(a.event) + '</b> for your area' + (a.ends ? ' until ' + whenEnds(a.ends) : '') + '.' + (ws.length > 1 ? ' And ' + (ws.length - 1) + ' more.' : '') + '</span><button type="button" class="linkbtn" data-act="wxAlert" data-i="' + d.alerts.indexOf(a) + '">Details</button></div>';
  }
  // ---------- actions ----------
  let LAST = null;
  async function homeData() { if (!S.me.weather || !wx()) return { d: null }; try { LAST = await load(); return { d: LAST }; } catch { return { d: null, err: true }; } }
  const homeTile = (R) => ({ k: 'weather', label: 'Weather', html: card(R && R.d, R && R.err) });
  const savePrefs = async (v) => { const r = await api('PUT', '/api/me/prefs', { wx: v }); S.me.prefs = r.prefs; };
  FORM.wxZip = async (d) => { await savePrefs({ zip: d.zip, unit: d.unit }); route(); };
  ACT.wxRetry = async () => { try { await load(true); } catch {} route(); };
  ACT.wxUnit = async () => { await savePrefs({ zip: wx().zip, unit: unit() === 'f' ? 'c' : 'f' }); route(); };
  ACT.wxChange = () => { const t = document.querySelector('.dtile[data-tile="weather"] .card'); if (t) t.outerHTML = setupCard('Enter a new ZIP code, or pick °F or °C.'); };
  ACT.wxAlert = (b) => {
    const a = LAST && LAST.alerts[+b.dataset.i]; if (!a) return;
    modal('<h2>' + esc(a.event) + '</h2><p class="sub">' + esc(a.headline || '') + '</p>' + (a.desc ? '<p style="white-space:pre-wrap">' + esc(a.desc) + '</p>' : '') + (a.what ? '<h3 style="margin-top:12px">What to do</h3><p style="white-space:pre-wrap">' + esc(a.what) + '</p>' : '') +
      '<p class="muted" style="font-size:12px">From the National Weather Service.</p><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
  };
  ACT.wxRadar = (b) => {
    const img = b.querySelector('img'); if (!img) return;
    modal('<h2>Radar · ' + esc(LAST && LAST.place || '') + '</h2><p class="sub">The last hour from radar ' + esc(LAST && LAST.radar || '') + ', looping.</p><img class="wxbigradar" src="' + esc(img.dataset.loop) + '" alt="Radar loop" referrerpolicy="no-referrer"><p class="muted" style="font-size:12px">From the National Weather Service.</p><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>', 'wide');
  };
  // the radar plays only while the pointer is over it (the loop is about a megabyte, so it loads only then)
  document.addEventListener('mouseover', (e) => { const i = e.target.closest && e.target.closest('.wxradar img'); if (i && !i.dataset.still) { i.dataset.still = i.src; i.src = i.dataset.loop; } });
  document.addEventListener('mouseout', (e) => { const i = e.target.closest && e.target.closest('.wxradar img'); if (i && i.dataset.still && !i.contains(e.relatedTarget)) { i.src = i.dataset.still; delete i.dataset.still; } });
  document.addEventListener('error', (e) => { if (e.target && e.target.closest && e.target.closest('.wxradar') && !e.target.dataset.failed) { e.target.dataset.failed = '1'; e.target.closest('.wxradar').innerHTML = '<span class="muted">The radar picture isn’t available right now.</span>'; } }, true);
  // ---------- Warnings for leads ----------
  // An agent's browser checks the National Weather Service for Warnings at their Weather ZIP every 10 minutes while they're
  // signed in, and sends CrewDesk only each warning's name and end time. The ZIP and the point stay here.
  let WATCH = 0;
  async function watchTick() {
    const w = wx(); if (!w || !S.me || S.me.role !== 'agent' || !S.me.weather) return;
    let al; try { al = await get(API + '/alerts/active?point=' + w.lat + ',' + w.lon); } catch { return; }
    const ws = (al.features || []).map((a) => a.properties).filter((a) => a && /\bwarning\b/i.test(a.event || '')).map((a) => ({ event: a.event, ends: Date.parse(a.ends || a.expires) || null }));
    const sig = JSON.stringify(ws), k = 'cd.wx.sent.' + S.me.id; let last = null; try { last = sessionStorage.getItem(k); } catch {}
    if (sig === last || (!ws.length && last == null)) return;
    try { await api('POST', '/api/weather/warnings', { warnings: ws }); try { sessionStorage.setItem(k, sig); } catch {} } catch {}
  }
  function watch() { if (WATCH) return; WATCH = setInterval(watchTick, 10 * 60e3); watchTick(); }
  // what a lead sees: the warnings for their agents, each until someone acknowledges it
  function leadRows(list) {
    return list.map((a) => '<div class="wxlead' + (a.ack ? ' seen' : '') + '">' + ic('alert') + '<span><b>' + esc(a.name) + '</b>: ' + esc(a.event) + (a.over ? ' <span class="muted">(ended)</span>' : a.ends ? ' until ' + whenEnds(a.ends) : '') +
      '<span class="muted wxleadsub">' + (a.ack ? 'Seen by ' + esc(a.ack.by) + ' · ' + when(a.ack.at) : 'Reported ' + when(a.at).replace(/^(Today|Yesterday)/, (x) => x.toLowerCase())) + ' · ' + esc(a.team.name) + '</span></span>' +
      (a.ack ? '' : '<button type="button" class="btn sm" data-act="wxAck" data-id="' + a.id + '">Got it</button>') + '</div>').join('');
  }
  async function leadsBox(el, teamId) {
    if (!el) return; let r; try { r = await api('GET', '/api/weather/leads?team=' + teamId); } catch { return; }
    el.innerHTML = r.alerts.length ? '<section class="card pad wxleads"><h2>' + ic('alert') + ' Severe weather</h2>' + leadRows(r.alerts) + '</section>' : '';
  }
  ACT.wxAck = async (b) => {
    const id = b.dataset.id; b.disabled = true;
    try { await api('POST', '/api/weather/leads/' + id + '/ack', {}); } catch (e) { b.disabled = false; return toast(e.message); }
    toast('Marked as seen for everyone.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/weather/leads/' + id + '/ack', { undo: true }); } catch (e) { toast(e.message); } route(); } });
    route();
  };
  window.CDWEATHER = { homeData, homeTile, banner, card, daysOf, wicon, watch, leadRows, leadsBox };
})();
