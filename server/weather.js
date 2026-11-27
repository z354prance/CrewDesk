'use strict';
// Weather (the optional Home card). Each person's own browser fetches the forecast, alerts and radar straight from the
// US National Weather Service, so the server does no weather work and needs no internet access for it:
//  - the server only turns the person's ZIP code into a point (weather-zips.txt, from the Census Bureau's ZIP Code
//    Tabulation Areas, shipped with the app; nothing is looked up online) and keeps their ZIP and °F/°C in their prefs;
//  - while an admin has Weather on (Users & roles › Sign-in options; on to start), the Content-Security-Policy lets the
//    browser reach exactly two outside addresses: api.weather.gov (data) and radar.weather.gov (the radar picture).
//    With Weather off, the policy is back to CrewDesk only and the card isn't offered.
// A person's ZIP is theirs alone (it's in their own prefs, which only they read). Nothing about weather is audited.
const fs = require('node:fs');
const path = require('node:path');

module.exports = function setupWeather({ getSetting }) {
  const API = 'https://api.weather.gov', RADAR = 'https://radar.weather.gov';
  const on = () => getSetting('weather', '1') === '1';
  let ZIPS = null;   // ZIP -> [lat, lon], read the first time someone sets a ZIP (about 34,000 lines)
  function zips() {
    if (ZIPS) return ZIPS;
    ZIPS = new Map();
    for (const line of fs.readFileSync(path.join(__dirname, 'weather-zips.txt'), 'utf8').split('\n')) {
      if (!line || line[0] === '#') continue;
      const [z, a, b] = line.split(' '); ZIPS.set(z, [+a, +b]);
    }
    return ZIPS;
  }
  // a 5-digit ZIP -> { zip, lat, lon }, or null when the Census list doesn't have it (PO boxes, some business ZIPs)
  const place = (zip) => { const z = String(zip || '').trim(); if (!/^\d{5}$/.test(z)) return null; const p = zips().get(z); return p ? { zip: z, lat: p[0], lon: p[1] } : null; };
  // the prefs value as stored: { zip, lat, lon, unit } (unit 'f' or 'c')
  function clean(v, bad) {
    if (v === null) return null;
    const p = place(v && v.zip); if (!p) bad('Enter a 5-digit US ZIP code we know. Some PO box and business ZIPs aren’t on the list: try the ZIP where you live.');
    return { ...p, unit: v.unit === 'c' ? 'c' : 'f' };
  }
  const read = (v) => (v && /^\d{5}$/.test(v.zip) && Number.isFinite(v.lat) && Number.isFinite(v.lon) ? { zip: v.zip, lat: v.lat, lon: v.lon, unit: v.unit === 'c' ? 'c' : 'f' } : null);
  // the policy's two extra addresses, only while Weather is on
  const csp = (base) => (on() ? base.replace("img-src 'self' data:", "img-src 'self' data: " + RADAR).replace("connect-src 'self'", "connect-src 'self' " + API) : base);
  return { on, place, clean, read, csp };
};
