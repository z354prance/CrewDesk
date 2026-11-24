'use strict';
// Holiday touches: small decorations around major holidays, from 3 days before to 3 days after each one.
//  - a hat on the logo's ring (drawn inside the logo's own SVG, so it stays put when the sidebar folds to icons)
//  - a little scene just above the sidebar's search box
//  - a faint pattern in the corner of the Home greeting
// Which holidays someone gets follows the country of their own time zone (Account › Look, else this device, else the
// server's), so people in other countries see their own. New Year's Eve and New Year's Day count as one holiday.
// Decorations only: nothing to click, nothing animated, hidden when printing. Off for anyone who turns off Holiday
// touches in Account › Look, and for everyone when an admin turns them off (Users › Sign-in options).
// The art uses classes (f-red, f-gold...) whose colors are --fest-* variables in app.css, like every other color.
(function () {
  // ---------- the country of a time zone ----------
  // A good guess, not a certainty: a zone that isn't listed (or UTC) gets only the holidays everyone shares.
  const ZONE_COUNTRY = {};
  const zones = (cc, list) => list.split(' ').forEach((z) => { ZONE_COUNTRY[z] = cc; });
  zones('US', 'America/New_York America/Detroit America/Chicago America/Menominee America/Denver America/Boise America/Phoenix America/Los_Angeles ' +
    'America/Anchorage America/Juneau America/Sitka America/Metlakatla America/Yakutat America/Nome America/Adak Pacific/Honolulu ' +
    'America/Indiana/Indianapolis America/Indiana/Knox America/Indiana/Marengo America/Indiana/Petersburg America/Indiana/Tell_City America/Indiana/Vevay ' +
    'America/Indiana/Vincennes America/Indiana/Winamac America/Kentucky/Louisville America/Kentucky/Monticello America/North_Dakota/Beulah ' +
    'America/North_Dakota/Center America/North_Dakota/New_Salem America/Indianapolis America/Louisville US/Eastern US/Central US/Mountain US/Pacific ' +
    'US/Alaska US/Hawaii US/Arizona America/Puerto_Rico');
  zones('CA', 'America/Toronto America/Montreal America/Vancouver America/Edmonton America/Winnipeg America/Regina America/Halifax America/St_Johns ' +
    'America/Moncton America/Glace_Bay America/Goose_Bay America/Whitehorse America/Dawson America/Yellowknife America/Iqaluit America/Rankin_Inlet ' +
    'America/Resolute America/Cambridge_Bay America/Inuvik America/Swift_Current America/Dawson_Creek America/Fort_Nelson America/Creston ' +
    'America/Atikokan America/Blanc-Sablon America/Nipigon America/Thunder_Bay America/Rainy_River Canada/Eastern Canada/Central Canada/Mountain Canada/Pacific Canada/Atlantic');
  zones('MX', 'America/Mexico_City America/Cancun America/Merida America/Monterrey America/Matamoros America/Chihuahua America/Ojinaga America/Mazatlan ' +
    'America/Bahia_Banderas America/Hermosillo America/Tijuana America/Ciudad_Juarez');
  zones('GB', 'Europe/London Europe/Belfast'); zones('IE', 'Europe/Dublin'); zones('PH', 'Asia/Manila'); zones('IN', 'Asia/Kolkata Asia/Calcutta');
  zones('AU', 'Australia/Sydney Australia/Melbourne Australia/Brisbane Australia/Adelaide Australia/Perth Australia/Hobart Australia/Darwin Australia/Canberra');
  zones('NZ', 'Pacific/Auckland Pacific/Chatham');
  zones('DE', 'Europe/Berlin'); zones('FR', 'Europe/Paris'); zones('ES', 'Europe/Madrid Atlantic/Canary'); zones('IT', 'Europe/Rome'); zones('NL', 'Europe/Amsterdam');
  zones('PT', 'Europe/Lisbon'); zones('PL', 'Europe/Warsaw'); zones('ZA', 'Africa/Johannesburg');
  zones('BR', 'America/Sao_Paulo America/Fortaleza America/Recife America/Bahia America/Belem America/Manaus America/Cuiaba America/Campo_Grande');
  const countryOf = (tz) => ZONE_COUNTRY[tz] || null;

  // ---------- the holidays ----------
  // each: the countries that get it ('*' = everyone) and its first and last day in a given year, as [month, day]
  const WEST = 'US CA MX GB IE AU NZ PH DE FR ES IT NL PT PL ZA BR';
  const nthWeekday = (y, m, wd, n) => { const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); return [m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7]; };   // e.g. the 4th Thursday
  const easter = (y) => {   // Western Easter Sunday (the anonymous Gregorian calculation)
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    return [Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1];
  };
  const HOLIDAYS = [
    { key: 'newyear', name: 'New Year’s', where: '*', days: () => [[12, 31], [13, 1]] },   // Dec 31 to Jan 1 (month 13 = January of the next year)
    { key: 'valentines', name: 'Valentine’s Day', where: WEST, days: () => [[2, 14], [2, 14]] },
    { key: 'stpatricks', name: 'St. Patrick’s Day', where: 'US CA IE GB AU NZ', days: () => [[3, 17], [3, 17]] },
    { key: 'easter', name: 'Easter', where: WEST, days: (y) => { const e = easter(y); return [e, e]; } },
    { key: 'canadaday', name: 'Canada Day', where: 'CA', days: () => [[7, 1], [7, 1]] },
    { key: 'july4', name: 'Independence Day', where: 'US', days: () => [[7, 4], [7, 4]] },
    { key: 'thanksgiving', name: 'Thanksgiving', where: 'CA', days: (y) => { const d = nthWeekday(y, 10, 1, 2); return [d, d]; } },   // 2nd Monday of October
    { key: 'halloween', name: 'Halloween', where: 'US CA IE GB', days: () => [[10, 31], [10, 31]] },
    { key: 'thanksgiving', name: 'Thanksgiving', where: 'US', days: (y) => { const d = nthWeekday(y, 11, 4, 4); return [d, d]; } },   // 4th Thursday of November
    { key: 'christmas', name: 'Christmas', where: WEST + ' IN', days: () => [[12, 25], [12, 25]] },
  ];
  const WINDOW = 3;   // days before the first day and after the last
  const dayNo = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / 864e5);   // month 13 rolls into the next year
  // the holiday on a date (in the person's own zone) for a country: the one whose window holds the date; when two windows
  // overlap (Christmas and New Year's on Dec 28), the nearer holiday wins
  function pick(y, m, d, cc) {
    const t = dayNo(y, m, d); let best = null;
    for (const h of HOLIDAYS) {
      if (h.where !== '*' && !(cc && h.where.split(' ').includes(cc))) continue;
      for (const yy of [y - 1, y, y + 1]) {
        const [[m1, d1], [m2, d2]] = h.days(yy), a = dayNo(yy, m1, d1), b = dayNo(yy, m2, d2);
        if (t < a - WINDOW || t > b + WINDOW) continue;
        const dist = t < a ? a - t : t > b ? t - b : 0;
        if (!best || dist < best.dist) best = { key: h.key, name: h.name, dist };
      }
    }
    return best ? { key: best.key, name: best.name } : null;
  }

  // ---------- the art ----------
  // hat: viewBox width and height, the brim's left and right x and middle y, and how wide the brim is drawn in the logo's
  // units (the logo is 300 x 64; its ring is 35 across). shelf: 130 x 64. hero: 220 x 90.
  const heart = (x, y, s, c) => '<path class="' + c + '" transform="translate(' + x + ' ' + y + ') scale(' + s + ')" d="M0 5 C-9 -2 -5 -11 0 -5 C5 -11 9 -2 0 5Z"/>';
  const leaf = (x, y, r, s, c) => '<g transform="translate(' + x + ' ' + y + ') rotate(' + r + ') scale(' + s + ')"><path class="' + c + '" d="M0 -14 C9 -9 11 3 0 14 C-11 3 -9 -9 0 -14Z"/><path class="f-ln" d="M0 -12V16"/></g>';
  const maple = (x, y, r, s, c) => '<path class="' + c + '" transform="translate(' + x + ' ' + y + ') rotate(' + r + ') scale(' + s + ')" d="M0 -14 L3 -7 L7 -9 L6 -3 L12 -5 L9 0 L13 2 L6 5 L7 9 L1 7 L1 13 L-1 13 L-1 7 L-7 9 L-6 5 L-13 2 L-9 0 L-12 -5 L-6 -3 L-7 -9 L-3 -7Z"/>';
  const shamrock = (x, y, r, s, c) => '<g transform="translate(' + x + ' ' + y + ') rotate(' + r + ') scale(' + s + ')"><path class="f-st-sham" d="M0 0 Q2 8 5 13"/>' + [0, 120, 240].map((a) => '<path class="' + c + '" transform="rotate(' + a + ') translate(0 -6)" d="M0 5 C-8 -1 -5 -10 0 -5 C5 -10 8 -1 0 5Z"/>').join('') + '</g>';
  const burst = (cx, cy, r, c) => '<g class="f-st-' + c + '">' + [0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const a = i * Math.PI / 4; return '<path d="M' + (cx + r * 0.35 * Math.cos(a)).toFixed(1) + ' ' + (cy + r * 0.35 * Math.sin(a)).toFixed(1) + 'L' + (cx + r * Math.cos(a)).toFixed(1) + ' ' + (cy + r * Math.sin(a)).toFixed(1) + '"/>'; }).join('') + '</g>';
  const star = (x, y, s, c) => '<path class="' + c + '" transform="translate(' + x + ' ' + y + ') scale(' + s + ')" d="M0 -6 L1.8 -1.9 L6 -1.9 L2.6 0.8 L3.8 5 L0 2.5 L-3.8 5 L-2.6 0.8 L-6 -1.9 L-1.8 -1.9Z"/>';
  const flake = (x, y, s) => '<g class="f-st-snow" transform="translate(' + x + ' ' + y + ') scale(' + s + ')"><path d="M0 -8V8M-7 -4L7 4M-7 4L7 -4"/></g>';
  const egg = (x, y, c, c2) => '<g transform="translate(' + x + ' ' + y + ')"><path class="' + c + '" d="M0 -16 C10 -16 13 2 13 6 C13 14 7 18 0 18 C-7 18 -13 14 -13 6 C-13 2 -10 -16 0 -16Z"/><path class="f-st-' + c2 + '" d="M-12 2 L-6 -3 L0 2 L6 -3 L12 2"/><path class="f-st-' + c2 + '" d="M-12 10 L12 10"/></g>';
  const pumpkin = (x, y, s, face) => '<g transform="translate(' + x + ' ' + y + ') scale(' + s + ')"><ellipse class="f-orange" cx="0" cy="0" rx="28" ry="20"/><path class="f-st-orange2" d="M0 -19 C-8 -13 -8 13 0 20 M0 -19 C8 -13 8 13 0 20 M-18 -13 C-26 -4 -24 12 -14 18 M18 -13 C26 -4 24 12 14 18"/><path class="f-st-stem" d="M0 -18 C0 -26 3 -30 7 -31"/>' +
    (face ? '<path class="f-dark" d="M-14 -4 l6 -6 l6 6Z M2 -4 l6 -6 l6 6Z M-14 6 Q0 16 14 6 Q0 10 -14 6Z"/>' : '') + '</g>';
  const ART = {
    christmas: {
      hat: [76, 62, 6, 62, 50.5, 35, '<path class="f-red" d="M10 47 C12 25 28 7 46 8 C60 9 69 19 68 33 C63 26 57 25 54 29 C51 35 55 42 58 47 Z"/><path class="f-st-red2" d="M46 8 C60 9 69 19 68 33"/><circle class="f-cream" cx="67" cy="37" r="7"/><rect class="f-cream" x="6" y="44" width="56" height="13" rx="6.5"/>'],
      shelf: '<rect class="f-green" x="2" y="26" width="42" height="38" rx="3"/><rect class="f-gold" x="20" y="26" width="6" height="38"/><rect class="f-gold" x="2" y="40" width="42" height="6"/><path class="f-gold" d="M23 26 C14 14 6 20 12 26 Z M23 26 C32 14 40 20 34 26 Z"/>' +
        '<rect class="f-red" x="48" y="38" width="32" height="26" rx="3"/><rect class="f-cream" x="61" y="38" width="6" height="26"/><path class="f-cream" d="M64 38 C57 29 51 34 56 38 Z M64 38 C71 29 77 34 72 38 Z"/>' +
        '<rect class="f-blue" x="84" y="18" width="42" height="46" rx="3"/><rect class="f-gold" x="102" y="18" width="6" height="46"/><rect class="f-gold" x="84" y="36" width="42" height="6"/><path class="f-gold" d="M105 18 C96 6 88 12 94 18 Z M105 18 C114 6 122 12 116 18 Z"/>',
      hero: flake(30, 20, 1) + flake(80, 52, 0.7) + flake(130, 18, 0.9) + flake(175, 60, 1.1) + flake(205, 22, 0.6) + flake(110, 80, 0.6) + flake(55, 78, 0.5),
    },
    thanksgiving: {
      hat: [66, 62, 2, 64, 51, 37.5, '<ellipse class="f-brown" cx="33" cy="51" rx="31" ry="6.5"/><path class="f-brown2" d="M15 50 L19 12 Q33 8 47 12 L51 50 Z"/><rect class="f-dark" x="16.5" y="37" width="33" height="9"/><rect class="f-st-gold3" x="27" y="35.5" width="12" height="12" rx="1.5"/>'],
      shelf: pumpkin(40, 44, 1, false) + '<path class="f-crust" d="M78 46 L124 46 L118 62 L84 62 Z"/><path class="f-pie" d="M76 46 C82 30 120 30 126 46 Z"/><path class="f-st-crust" d="M84 40 l8 -4 M98 36 l8 0 M112 38 l8 4"/>' +
        leaf(100, 20, 40, 0.8, 'f-rust') + leaf(20, 14, -20, 0.7, 'f-gold'),
      hero: leaf(40, 25, -30, 0.8, 'f-orange') + leaf(120, 60, 35, 0.7, 'f-rust') + leaf(190, 22, 80, 0.7, 'f-gold') + leaf(80, 75, -60, 0.5, 'f-gold'),
    },
    newyear: {
      hat: [60, 62, 9, 51, 52.5, 27, '<path class="f-purple" d="M13 52 L30 7 L47 52 Z"/><path class="f-st-gold4" d="M19 39 L42 33 M23 27 L38 23 M27 16 L34 14"/><circle class="f-gold" cx="30" cy="7" r="5.5"/><rect class="f-cream" x="9" y="48" width="42" height="9" rx="4.5"/>'],
      shelf: burst(28, 28, 22, 'gold') + burst(80, 22, 18, 'pink') + burst(112, 42, 14, 'cyan') + '<text class="f-gold f-year" x="54" y="60"></text>',
      hero: [[20, 20, 'purple', 30], [60, 60, 'gold', -20], [100, 15, 'pink', 60], [140, 55, 'cyan', 10], [185, 25, 'green', -45], [205, 70, 'gold', 25], [120, 80, 'purple', -60]]
        .map(([x, y, c, r]) => '<rect class="f-' + c + '" x="' + x + '" y="' + y + '" width="7" height="3" rx="1.5" transform="rotate(' + r + ' ' + x + ' ' + y + ')"/>').join(''),
    },
    halloween: {
      hat: [76, 62, 3, 73, 52, 42, '<ellipse class="f-witch" cx="38" cy="52" rx="35" ry="7"/><path class="f-witch2" d="M22 50 L36 10 Q46 3 54 12 Q46 12 44 19 L54 50 Z"/><rect class="f-orange" x="21.5" y="41" width="33" height="7"/><rect class="f-st-gold2" x="34" y="40" width="8" height="9" rx="1"/>'],
      shelf: pumpkin(38, 44, 1, true) + '<path class="f-witch" d="M84 22 Q92 14 98 20 Q101 14 104 20 Q110 14 118 22 Q108 22 104 30 Q101 26 98 30 Q94 22 84 22Z"/>' + pumpkin(104, 52, 0.55, false),
      hero: '<g class="f-st-web"><path d="M220 0 L160 0 M220 0 L170 40 M220 0 L205 70"/><path d="M190 0 Q195 12 205 20 Q210 30 212 36"/><path d="M175 0 Q182 22 196 32 Q204 46 208 54"/></g>',
    },
    valentines: {
      hat: [60, 56, 6, 54, 49, 36, '<path class="f-st-spring" d="M20 46 C18 36 14 28 15 18 M40 46 C42 36 46 28 45 18"/>' + heart(15, 14, 1.4, 'f-pink') + heart(45, 14, 1.4, 'f-red') + '<path class="f-st-band" d="M7 50 Q30 42 53 50"/>'],
      shelf: heart(30, 38, 3.2, 'f-red') + heart(70, 44, 2.2, 'f-pink') + heart(104, 34, 2.8, 'f-rose'),
      hero: heart(30, 25, 1.2, 'f-pink f-soft') + heart(90, 60, 0.9, 'f-red f-soft') + heart(140, 20, 1.1, 'f-rose f-soft') + heart(190, 58, 1.3, 'f-pink f-soft') + heart(60, 80, 0.7, 'f-rose f-soft'),
    },
    stpatricks: {
      hat: [64, 62, 2, 62, 51, 38, '<ellipse class="f-green2" cx="32" cy="51" rx="30" ry="6.5"/><path class="f-green" d="M14 50 L17 12 Q32 8 47 12 L50 50 Z"/><rect class="f-dark" x="15.5" y="37" width="33" height="9"/><rect class="f-st-gold3" x="26" y="35.5" width="12" height="12" rx="1.5"/>' + shamrock(46, 22, 20, 0.7, 'f-lime')],
      shelf: '<path class="f-pot" d="M58 30 Q54 64 82 64 Q110 64 106 30 Z"/><rect class="f-pot2" x="54" y="26" width="56" height="7" rx="3.5"/>' +
        [[66, 24], [76, 20], [86, 23], [96, 24], [72, 28], [90, 28], [81, 27]].map(([x, y]) => '<circle class="f-gold" cx="' + x + '" cy="' + y + '" r="5"/>').join('') + shamrock(24, 36, -15, 1.5, 'f-green') + shamrock(118, 46, 20, 1, 'f-lime'),
      hero: shamrock(30, 22, -20, 1, 'f-green f-soft') + shamrock(100, 62, 15, 0.8, 'f-lime f-soft') + shamrock(160, 20, 30, 0.9, 'f-green f-soft') + shamrock(200, 64, -10, 1, 'f-lime f-soft'),
    },
    easter: {
      hat: [60, 66, 6, 54, 59, 36, '<path class="f-cream" d="M17 56 C8 40 8 8 17 4 C25 8 26 40 22 56 Z M38 56 C35 40 36 8 44 4 C53 8 52 40 43 56 Z"/><path class="f-pink" d="M17 50 C12 38 12 14 17 10 C21 14 21 38 19 50 Z M41 50 C39 38 40 14 44 10 C48 14 48 38 43 50 Z"/><path class="f-st-band2" d="M7 60 Q30 52 53 60"/>'],
      shelf: '<path class="f-grass" d="M0 64 L4 50 L8 62 L13 48 L17 62 L22 50 L26 64 Z M104 64 L108 50 L112 62 L117 47 L121 62 L126 50 L130 64 Z"/>' + egg(34, 44, 'f-sky', 'cream') + egg(66, 46, 'f-pink', 'cream') + egg(98, 44, 'f-lemon', 'purple'),
      hero: '<g class="f-soft">' + egg(30, 30, 'f-sky', 'cream').replace('translate(30 30)', 'translate(30 30) scale(.5)') + egg(110, 60, 'f-pink', 'cream').replace('translate(110 60)', 'translate(110 60) scale(.45)') + egg(185, 28, 'f-lemon', 'purple').replace('translate(185 28)', 'translate(185 28) scale(.5)') + '</g>',
    },
    july4: {
      hat: [64, 64, 2, 62, 54, 38, '<ellipse class="f-blue" cx="32" cy="54" rx="30" ry="6.5"/><path class="f-cream" d="M14 53 L17 8 Q32 4 47 8 L50 53 Z"/><path class="f-red" d="M16.4 16 L47.6 16 L48 22 L16 22 Z M15.6 28 L48.4 28 L48.8 34 L15.2 34 Z"/><rect class="f-blue" x="14.8" y="39" width="34.4" height="11"/>' + star(24, 44.5, 0.6, 'f-cream') + star(32, 44.5, 0.6, 'f-cream') + star(40, 44.5, 0.6, 'f-cream')],
      shelf: burst(28, 28, 22, 'red') + burst(76, 22, 18, 'cream') + burst(110, 40, 16, 'blue2') + star(56, 54, 1, 'f-gold'),
      hero: star(30, 22, 1.4, 'f-red f-soft') + star(90, 60, 1.1, 'f-blue2 f-soft') + star(140, 20, 1.2, 'f-red f-soft') + star(195, 58, 1.4, 'f-blue2 f-soft') + star(60, 78, 0.8, 'f-gold f-soft'),
    },
    canadaday: {
      hat: [60, 62, 9, 51, 52.5, 27, '<path class="f-red" d="M13 52 L30 7 L47 52 Z"/><path class="f-st-cream4" d="M19 39 L42 33 M23 27 L38 23"/><circle class="f-cream" cx="30" cy="7" r="5.5"/><rect class="f-cream" x="9" y="48" width="42" height="9" rx="4.5"/>'],
      shelf: maple(34, 36, -10, 1.9, 'f-red') + burst(84, 24, 18, 'red') + burst(114, 44, 13, 'cream'),
      hero: maple(30, 25, -20, 1, 'f-red f-soft') + maple(110, 62, 15, 0.8, 'f-red f-soft') + maple(190, 26, 30, 0.9, 'f-red f-soft'),
    },
  };
  const svg = (vb, body, cls) => '<svg class="' + cls + '" viewBox="' + vb + '" aria-hidden="true" focusable="false">' + body + '</svg>';

  // ---------- on the page ----------
  // what's showing today for the signed-in person, or null (off, or no holiday near)
  function today() {
    const me = typeof S !== 'undefined' && S.me; if (!me || !me.fest || (me.prefs && me.prefs.nofest)) return null;   // me.fest: the site allows them
    const tz = (me.prefs && me.prefs.tz) || DEVICE_ZONE || me.homeTz, d = zd(Date.now());
    return pick(d.getFullYear(), d.getMonth() + 1, d.getDate(), countryOf(tz));
  }
  // called after every page draw (shell): adds the touches for today's holiday, or takes them away
  function apply() {
    const h = today(), root = document.documentElement;
    document.querySelectorAll('.festhat,.festshelf,.festhero').forEach((e) => e.remove());
    if (!h || !ART[h.key]) { delete root.dataset.fest; return; }
    root.dataset.fest = h.key;
    const A = ART[h.key], [w, hh, x1, x2, yc, bw, body] = A.hat, k = bw / (x2 - x1);
    // the hat: its brim centered on the ring (x 32) and resting on the ring's top edge (y 14.8 in the logo), tilted a little
    const hat = '<svg class="festhat" x="' + (32 - ((x1 + x2) / 2) * k).toFixed(2) + '" y="' + (18 - yc * k).toFixed(2) + '" width="' + (w * k).toFixed(2) + '" height="' + (hh * k).toFixed(2) + '" viewBox="0 0 ' + w + ' ' + hh + '" overflow="visible" aria-hidden="true"><g transform="rotate(-5 ' + ((x1 + x2) / 2) + ' ' + yc + ')">' + body + '</g></svg>';
    document.querySelectorAll('nav.side .cdlogo').forEach((l) => l.insertAdjacentHTML('beforeend', hat));
    const search = document.querySelector('nav.side .sidesearch');   // inside the search form, drawn just above it, so the sidebar's spacing is untouched
    if (search) search.insertAdjacentHTML('afterbegin', '<div class="festshelf noprint" aria-hidden="true">' + svg('0 0 130 64', A.shelf, '') + '</div>');
    const hero = document.querySelector('#main section.dhero');
    if (hero) { hero.insertAdjacentHTML('beforeend', '<div class="festhero noprint" aria-hidden="true" hidden>' + svg('0 0 220 90', A.hero, '') + '</div>'); placeHero(); }
    document.querySelectorAll('.festshelf .f-year').forEach((t) => { const d = zd(Date.now()); t.textContent = d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear(); });   // the year that's starting
  }
  // the Home greeting's pattern sits in the free space just after "Good morning, Name", centered on that line, and stops
  // short of anything else on the line (the buttons, on a wide screen). Not enough room (a narrow screen, a title that
  // wraps): it isn't shown. Placed again when the window is resized.
  function placeHero() {
    const el = document.querySelector('#main .festhero'), hero = el && el.parentElement, h1 = hero && hero.querySelector('h1'); if (!el) return;
    if (!h1) { el.hidden = true; return; }
    const rg = document.createRange(); rg.selectNodeContents(h1);
    const t = rg.getBoundingClientRect(), hr = hero.getBoundingClientRect(), gap = 18;
    let right = hr.right - 24;
    for (const o of hero.querySelectorAll('button, a, input, select, .qacts')) {
      const r = o.getBoundingClientRect();
      if (r.width && r.left >= t.right && r.top < t.bottom && r.bottom > t.top) right = Math.min(right, r.left - gap);
    }
    const w = Math.min(170, right - t.right - gap), h = (w * 90) / 220;
    el.hidden = w < 80; if (el.hidden) return;
    el.style.left = (t.right + gap - hr.left) + 'px'; el.style.top = (t.top - hr.top + (t.height - h) / 2) + 'px';
    el.style.width = w + 'px'; el.style.height = h + 'px';
  }
  let resizeT = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(placeHero, 120); });
  window.CDFEST = { apply, pick, countryOf, HOLIDAYS, ART };
})();
