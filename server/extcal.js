'use strict';
// Connected calendars: each person can show their own calendars from any CalDAV server (work, Nextcloud, iCloud, Fastmail...), read-only.
// CrewDesk pulls the events every 15 minutes for a window around today and shows them in that person's Calendar and Home
// page only. Addresses that point back at this server itself (loopback, link-local) are refused.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

module.exports = function setupExtCal(x) {
  const { db, q, now, route, bad, deny, HttpError, DATA_DIR, ics, audit, getSetting, setSetting, str, isDate } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS ext_cals(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, server TEXT NOT NULL, url TEXT NOT NULL,
    name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#64748B', username TEXT NOT NULL, secret TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
    last_sync INTEGER, last_ok INTEGER, error TEXT, created_at INTEGER NOT NULL, UNIQUE(user_id, url));
  CREATE TABLE IF NOT EXISTS ext_events(id INTEGER PRIMARY KEY, cal_id INTEGER NOT NULL REFERENCES ext_cals(id) ON DELETE CASCADE, uid TEXT,
    title TEXT NOT NULL, date TEXT NOT NULL, end_date TEXT, start_time TEXT, end_time TEXT, location TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS ext_events_cal ON ext_events(cal_id, date);
  `);
  if (!q('PRAGMA table_info(ext_cals)').all().some((x) => x.name === 'content_hash')) db.exec('ALTER TABLE ext_cals ADD COLUMN content_hash TEXT');   // to skip rewriting unchanged calendars
  const BACK_DAYS = 31, AHEAD_DAYS = 183, EVERY_MS = 15 * 60e3, HEX = /^#[0-9a-fA-F]{6}$/;
  const pad = (n) => String(n).padStart(2, '0');
  const ds = (d) => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  const D = (s) => new Date(s + 'T00:00:00Z');
  const addDays = (s, n) => ds(new Date(D(s).getTime() + n * 86400e3));
  const localToday = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

  // ---------- passwords: AES-256-GCM with a key that lives next to the data, never in the database or backups ----------
  let KEY = null;
  function key() {
    if (KEY) return KEY;
    const env = process.env.CALDAV_SECRET_KEY;
    if (env) { const b = /^[0-9a-f]{64}$/i.test(env) ? Buffer.from(env, 'hex') : Buffer.from(env, 'base64'); if (b.length === 32) return (KEY = b); console.error('CALDAV_SECRET_KEY must be 32 bytes (64 hex characters); using the key file instead'); }
    const f = path.join(DATA_DIR, 'secret.key');
    if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    return (KEY = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex'));
  }
  function enc(text) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv), ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]); return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); }
  function dec(s) {
    try { const b = Buffer.from(String(s).replace(/^v1:/, ''), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
    catch { throw new HttpError(400, 'The saved password can’t be read on this server (for example after moving to a new machine). Enter it again.'); }
  }

  // ---------- which addresses may be contacted: any http(s) server except this machine itself ----------
  // (loopback and link-local addresses would let someone probe services on the CrewDesk server; private network
  // addresses stay allowed, since home and office calendar servers live there). CALDAV_ALLOW_LOCAL=true lifts this.
  const dns = require('node:dns').promises, net = require('node:net');
  const originOf = (u) => { try { return new URL(u).origin; } catch { return null; } };
  const localIp = (ip) => { ip = ip.replace(/^::ffff:/i, ''); if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number); return a === 127 || a === 0 || (a === 169 && b === 254); } const v = ip.toLowerCase(); return v === '::1' || v === '::' || /^fe[89ab]/.test(v); };
  async function checkAddress(u) {
    let url; try { url = new URL(u); } catch { throw new HttpError(400, 'That server address isn’t valid.'); }
    if (!/^https?:$/.test(url.protocol)) throw new HttpError(400, 'The server address needs to start with https:// (or http://).');
    if (url.username || url.password) throw new HttpError(400, 'Put your username and password in their own boxes, not in the address.');
    if (process.env.CALDAV_ALLOW_LOCAL === 'true') return;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addrs; try { addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address); } catch { throw new HttpError(400, 'The server ' + host + ' couldn’t be found. Check the address.'); }
    if (/^localhost$/i.test(host) || addrs.some(localIp)) throw new HttpError(400, 'That address points at the CrewDesk server itself, which isn’t allowed.');
  }
  const cleanUrl = (u) => { u = String(u || '').trim(); if (u && !/^[a-z]+:\/\//i.test(u)) u = 'https://' + u; try { return new URL(u).href; } catch { bad('That server address isn’t valid.'); } };

  // ---------- talking to the server: WebDAV over fetch, Basic or Digest sign-in, every hop checked ----------
  const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
  function digestHeader(www, method, uri, user, pass, nc) {
    const p = {}; String(www).replace(/^Digest\s+/i, '').replace(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g, (_, k, a, b) => { p[k.toLowerCase()] = a ?? b; return ''; });
    const cnonce = crypto.randomBytes(8).toString('hex'), ncs = String(nc).padStart(8, '0'), qop = (p.qop || '').split(',').map((v) => v.trim()).includes('auth') ? 'auth' : '';
    const algo = (p.algorithm || 'MD5').toUpperCase(), ha1a = md5(user + ':' + p.realm + ':' + pass), ha1 = algo === 'MD5-SESS' ? md5(ha1a + ':' + p.nonce + ':' + cnonce) : ha1a, ha2 = md5(method + ':' + uri);
    const resp = qop ? md5([ha1, p.nonce, ncs, cnonce, qop, ha2].join(':')) : md5([ha1, p.nonce, ha2].join(':'));
    return 'Digest username="' + user + '", realm="' + p.realm + '", nonce="' + p.nonce + '", uri="' + uri + '", response="' + resp + '"' + (p.opaque ? ', opaque="' + p.opaque + '"' : '') + (qop ? ', qop=auth, nc=' + ncs + ', cnonce="' + cnonce + '"' : '') + (p.algorithm ? ', algorithm=' + p.algorithm : '');
  }
  // A redirect is followed with the username and password only to the same server: the same host name, or one under the same
  // site (cal.example.com to p12.example.com), and never from https down to http. Anything else would hand the calendar
  // password to whatever server the first one names.
  const siteOf = (host) => { if (net.isIP(host.replace(/^\[|\]$/g, ''))) return host; const p = host.toLowerCase().split('.'), n = p.length >= 3 && p[p.length - 1].length === 2 && p[p.length - 2].length <= 3 ? 3 : 2; return p.slice(-n).join('.'); };
  function nextHop(from, location) {
    const a = new URL(from), b = new URL(location, from);
    if (a.protocol === 'https:' && b.protocol !== 'https:') throw new HttpError(502, 'The calendar server tried to send CrewDesk to an address that isn’t secure (' + b.host + '), so CrewDesk stopped.');
    if (a.hostname !== b.hostname && (siteOf(a.hostname) !== siteOf(b.hostname) || b.hostname.split('.').length < 2)) throw new HttpError(502, 'The calendar server sent CrewDesk on to a different server (' + b.host + '). CrewDesk doesn’t pass your password along. If that’s the right server, enter its address instead.');
    return b.href;
  }
  const MAX_REPLY = 30 * 1024 * 1024;   // a calendar server's answer, at most
  async function replyText(r) {
    if (+r.headers.get('content-length') > MAX_REPLY) throw new HttpError(502, 'The calendar server’s answer is too big to read.');
    if (!r.body) return '';
    const parts = []; let n = 0;
    for await (const chunk of r.body) { n += chunk.length; if (n > MAX_REPLY) throw new HttpError(502, 'The calendar server’s answer is too big to read.'); parts.push(chunk); }
    return Buffer.concat(parts).toString('utf8');
  }
  async function dav(method, url, { user, pass, depth, body }) {
    for (let hop = 0; hop < 4; hop++) {
      await checkAddress(url);
      const u = new URL(url), headers = { 'User-Agent': 'CrewDesk', Accept: 'application/xml, text/xml, text/calendar' };
      if (depth != null) headers.Depth = String(depth);
      if (body) headers['Content-Type'] = 'application/xml; charset=utf-8';
      const go = (auth) => fetch(url, { method, headers: { ...headers, ...(auth ? { Authorization: auth } : {}) }, body, redirect: 'manual', signal: AbortSignal.timeout(20000) });
      let r;
      try {
        r = await go('Basic ' + Buffer.from(user + ':' + pass).toString('base64'));
        if (r.status === 401 && /digest/i.test(r.headers.get('www-authenticate') || '')) r = await go(digestHeader(r.headers.get('www-authenticate'), method, u.pathname + u.search, user, pass, 1));
      } catch (e) {
        const why = e.name === 'TimeoutError' ? 'it didn’t answer within 20 seconds' : /certificate|self.signed|CERT/i.test(String(e.cause && e.cause.code || e.cause || e)) ? 'its security certificate isn’t trusted by this server (see NODE_EXTRA_CA_CERTS in DEPLOY.md)' : 'it couldn’t be reached (' + ((e.cause && e.cause.code) || e.message) + ')';
        throw new HttpError(502, 'The calendar server didn’t respond: ' + why + '.');
      }
      if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.get('location')) { await r.arrayBuffer().catch(() => {}); url = nextHop(url, r.headers.get('location')); continue; }
      if (r.status === 401 || r.status === 403) throw new HttpError(400, 'The calendar server didn’t accept that username and password.');
      if (r.status >= 400) { await r.body?.cancel().catch(() => {}); throw new HttpError(502, 'The calendar server answered with an error (' + r.status + ').'); }
      const text = await replyText(r);
      return { status: r.status, text, url };
    }
    throw new HttpError(502, 'The calendar server redirected too many times.');
  }

  // ---------- a small XML reader (namespaces dropped: we only need element names) ----------
  const unXml = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
  function xml(text) {
    const root = { name: '#', kids: [], text: '' }, stack = [root], re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)([^>]*?)(\/?)>|([^<]+)/g;
    let m;
    while ((m = re.exec(text))) {
      const top = stack[stack.length - 1];
      if (m[1] != null) top.text += m[1];
      else if (m[4]) { if (m[2]) { if (stack.length > 1) stack.pop(); } else { const el = { name: m[4].toLowerCase(), attrs: m[5] || '', kids: [], text: '' }; top.kids.push(el); if (!m[6]) stack.push(el); } }
      else if (m[7]) top.text += unXml(m[7]);
    }
    return root;
  }
  const kids = (el, n) => (el ? el.kids.filter((k) => k.name === n) : []);
  const kid = (el, n) => kids(el, n)[0];
  const all = (el, n, out = []) => { if (!el) return out; for (const k of el.kids) { if (k.name === n) out.push(k); all(k, n, out); } return out; };
  const deep = (el, ...names) => { let e = el; for (const n of names) { e = e && all(e, n)[0]; } return e; };
  const txt = (el) => (el ? (el.text + el.kids.map(txt).join('')).trim() : '');
  const PF = (props) => '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ic="http://apple.com/ns/ical/"><d:prop>' + props + '</d:prop></d:propfind>';
  // what a PROPFIND says about each resource: [{ href, props: element }]
  function msResponses(text, base) {
    return all(xml(text), 'response').map((r) => {
      const ok = kids(r, 'propstat').find((ps) => /\s200\s/.test(' ' + txt(kid(ps, 'status')) + ' ')) || kid(r, 'propstat');
      return { href: new URL(txt(kid(r, 'href')), base).href, prop: ok ? kid(ok, 'prop') : null };
    });
  }

  // ---------- finding the person's calendars ----------
  async function discover(server, user, pass) {
    const A = { user, pass };
    const tryFind = async (url) => {
      const r = await dav('PROPFIND', url, { ...A, depth: 0, body: PF('<d:current-user-principal/><d:resourcetype/><c:calendar-home-set/><d:displayname/>') });
      const me = msResponses(r.text, r.url)[0]; return { me, base: r.url };
    };
    let found = await tryFind(server);
    if (found.me && found.me.prop && deep(found.me.prop, 'resourcetype', 'calendar')) return calsFrom(await dav('PROPFIND', found.base, { ...A, depth: 0, body: PF(CALPROPS) }));   // they pasted a calendar's own address
    let principal = found.me && found.me.prop && txt(deep(found.me.prop, 'current-user-principal', 'href'));
    if (!principal) { try { found = await tryFind(new URL('/.well-known/caldav', server).href); principal = found.me && found.me.prop && txt(deep(found.me.prop, 'current-user-principal', 'href')); } catch (e) { if (e.status === 400) throw e; } }
    let home = found.me && found.me.prop && txt(deep(found.me.prop, 'calendar-home-set', 'href'));
    if (principal && !home) {
      const r = await dav('PROPFIND', new URL(principal, found.base).href, { ...A, depth: 0, body: PF('<c:calendar-home-set/>') });
      const p = msResponses(r.text, r.url)[0]; home = p && p.prop && txt(deep(p.prop, 'calendar-home-set', 'href')); found.base = r.url;
    }
    if (!home) throw new HttpError(400, 'No calendars were found at that address. Check the server address, or paste the address of the calendar itself.');
    return calsFrom(await dav('PROPFIND', new URL(home, found.base).href, { ...A, depth: 1, body: PF(CALPROPS) }));
  }
  const CALPROPS = '<d:resourcetype/><d:displayname/><ic:calendar-color/><c:supported-calendar-component-set/>';
  function calsFrom(r) {
    return msResponses(r.text, r.url).filter((x) => x.prop && deep(x.prop, 'resourcetype', 'calendar')).filter((x) => {
      const comps = all(kid(x.prop, 'supported-calendar-component-set'), 'comp'); return !comps.length || comps.some((c) => /name\s*=\s*["']VEVENT["']/i.test(c.attrs));   // skip task-only lists
    }).map((x) => {
      let color = txt(kid(x.prop, 'calendar-color')).slice(0, 7); if (!HEX.test(color)) color = '#64748B';
      return { url: x.href, name: txt(kid(x.prop, 'displayname')) || decodeURIComponent(x.href.replace(/\/$/, '').split('/').pop()) || 'Calendar', color };
    });
  }

  // ---------- reading events: ask the server to expand repeats; expand simple ones ourselves if it doesn't ----------
  const utc = (s) => s.replace(/-/g, '') + 'T000000Z';
  const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  function parts(p) { const m = String(p.value).trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/); return m ? { y: +m[1], mo: +m[2], d: +m[3], t: m[4] ? m[4] + m[5] + m[6] : null, z: !!m[7] } : null; }
  // the dates a repeating event falls on (wall-clock dates in its own zone), within [from, to]
  function expandDates(start, rr, from, to) {
    const r = {}; for (const kv of rr.split(';')) { const [k, v] = kv.split('='); if (k && v) r[k.toUpperCase()] = v.toUpperCase(); }
    const freq = r.FREQ, n = Math.max(1, +r.INTERVAL || 1), count = r.COUNT ? +r.COUNT : Infinity, until = r.UNTIL ? r.UNTIL.slice(0, 4) + '-' + r.UNTIL.slice(4, 6) + '-' + r.UNTIL.slice(6, 8) : null;
    if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return [];
    const DAY = 86400e3, s0 = Date.UTC(start.y, start.mo - 1, start.d), toMs = D(to).getTime(), fromMs = D(from).getTime(), out = []; let made = 0;
    const byday = (r.BYDAY || '').split(',').filter(Boolean).map((t) => { const m = t.match(/^([+-]?\d+)?([A-Z]{2})$/); return m ? { n: m[1] ? +m[1] : 0, wd: WD.indexOf(m[2]) } : null; }).filter((b) => b && b.wd >= 0);
    const bymd = (r.BYMONTHDAY || '').split(',').filter(Boolean).map(Number), bymo = (r.BYMONTH || '').split(',').filter(Boolean).map(Number);
    const inMonth = (y, m) => {   // the days a MONTHLY / YEARLY rule picks in one month
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), days = [];
      if (bymd.length) for (const md of bymd) { const d = md > 0 ? md : last + md + 1; if (d >= 1 && d <= last) days.push(d); }
      else if (byday.length) for (const b of byday) { const hits = []; for (let d = 1; d <= last; d++) if (new Date(Date.UTC(y, m, d)).getUTCDay() === b.wd) hits.push(d); if (!b.n) days.push(...hits); else { const h = b.n > 0 ? hits[b.n - 1] : hits[hits.length + b.n]; if (h) days.push(h); } }
      else if (start.d <= last) days.push(start.d);
      return [...new Set(days)].sort((a, b) => a - b).map((d) => Date.UTC(y, m, d));
    };
    const period = (i) => {   // [first day of period i, the candidate days in it]
      if (freq === 'DAILY') { const ms = s0 + i * n * DAY, d = new Date(ms); return [ms, (!byday.length || byday.some((b) => b.wd === d.getUTCDay())) && (!bymo.length || bymo.includes(d.getUTCMonth() + 1)) ? [ms] : []]; }
      if (freq === 'WEEKLY') { const wk = s0 - new Date(s0).getUTCDay() * DAY + i * n * 7 * DAY; return [wk, [...new Set(byday.length ? byday.map((b) => b.wd) : [new Date(s0).getUTCDay()])].sort((a, b) => a - b).map((w) => wk + w * DAY)]; }
      if (freq === 'MONTHLY') { const k = start.mo - 1 + i * n, y = start.y + Math.floor(k / 12), m = k % 12; return [Date.UTC(y, m, 1), bymo.length && !bymo.includes(m + 1) ? [] : inMonth(y, m)]; }
      const y = start.y + i * n; return [Date.UTC(y, 0, 1), (bymo.length ? bymo : [start.mo]).flatMap((mo) => (bymd.length || byday.length ? inMonth(y, mo - 1) : [Date.UTC(y, mo - 1, start.d)].filter((ms) => new Date(ms).getUTCDate() === start.d)))];
    };
    // without a COUNT, jump straight to the periods near the window instead of walking from a start years ago
    let i = 0;
    if (count === Infinity && fromMs > s0) {
      const span = { DAILY: n * DAY, WEEKLY: n * 7 * DAY, MONTHLY: n * 28 * DAY, YEARLY: n * 365 * DAY }[freq];
      i = Math.max(0, Math.floor((fromMs - s0) / span) - 2);
      if (freq === 'MONTHLY') i = Math.max(0, Math.floor(((new Date(fromMs).getUTCFullYear() - start.y) * 12 + new Date(fromMs).getUTCMonth() - (start.mo - 1)) / n) - 1);
      if (freq === 'YEARLY') i = Math.max(0, Math.floor((new Date(fromMs).getUTCFullYear() - start.y) / n) - 1);
    }
    for (let guard = 0; guard < 6000; i++, guard++) {
      const [p0, cands] = period(i); if (p0 > toMs) break;
      for (const ms of cands) {
        if (ms < s0) continue;
        const day = ds(new Date(ms));
        if ((until && day > until) || made >= count || ms > toMs) return out;
        made++; if (ms >= fromMs) out.push(day);
      }
    }
    return out;
  }
  // one VEVENT (or one repeat of it) -> a stored row in this server's local time
  function instance(ve, startProp, endProp, durMin) {
    const st = ics.readDT(startProp); let en = endProp ? ics.readDT(endProp) : null;
    if (!en && durMin != null) {
      if (st.allDay) en = { date: addDays(st.date, Math.max(1, Math.round(durMin / 1440))), allDay: true };
      else { const t = new Date(D(st.date).getTime() + (+st.time.slice(0, 2) * 60 + +st.time.slice(3)) * 60e3 + durMin * 60e3); en = { date: ds(t), time: pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()), allDay: false }; }
    }
    const P = (n) => ics.prop(ve, n), row = { uid: (P('UID') || {}).value || null, title: ics.unText(P('SUMMARY') && P('SUMMARY').value).trim().slice(0, 200) || '(No title)', location: ics.unText(P('LOCATION') && P('LOCATION').value).trim().slice(0, 200), details: ics.unText(P('DESCRIPTION') && P('DESCRIPTION').value).trim().slice(0, 2000) };
    if (st.allDay) { const last = en && en.date > st.date ? addDays(en.date, -1) : st.date; return { ...row, date: st.date, end_date: last > st.date ? last : null, start_time: null, end_time: null }; }
    let endDate = en ? en.date : st.date, endTime = en ? en.time : null;
    if (endDate === addDays(st.date, 1) && endTime && endTime <= st.time) endDate = st.date;   // overnight: the "ends the next morning" form the app already uses (end time before the start)
    if (endDate === st.date && endTime === st.time) endTime = null;
    return { ...row, date: st.date, end_date: endDate > st.date ? endDate : null, start_time: st.time, end_time: endTime };
  }
  const RR_OK = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'WKST']);
  const rrSupported = (v) => String(v).split(';').every((kv) => !kv || RR_OK.has(kv.split('=')[0].toUpperCase())) && /FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/i.test(v);
  // own = true: work out repeats here, in each event's own time zone (daylight-saving safe), and list the ones with
  // rules we don't handle in `need`; own = false: the server already expanded them, take the instances as they come
  function rowsFromIcs(text, from, to, own = true, need = new Set()) {
    const out = [], cal = ics.parseIcs(text);
    const vevents = []; (function walk(c) { for (const k of c.comps) { if (k.name === 'VEVENT') vevents.push(k); else walk(k); } })(cal);
    const byUid = new Map(); for (const ve of vevents) { const u = (ics.prop(ve, 'UID') || {}).value || Math.random().toString(36); if (!byUid.has(u)) byUid.set(u, []); byUid.get(u).push(ve); }
    for (const list of byUid.values()) {
      const master = list.find((v) => !ics.prop(v, 'RECURRENCE-ID')) || list[0], overrides = list.filter((v) => v !== master && ics.prop(v, 'RECURRENCE-ID'));
      const add = (ve, sp, ep, dur) => { if (String((ics.prop(ve, 'STATUS') || {}).value || '').toUpperCase() === 'CANCELLED') return; try { out.push(instance(ve, sp, ep, dur)); } catch {} };
      const sp = ics.prop(master, 'DTSTART'); if (!sp) continue;
      const ep = ics.prop(master, 'DTEND'), dur = ics.prop(master, 'DURATION') ? ics.durMinutes(ics.prop(master, 'DURATION').value) : null, rr = ics.prop(master, 'RRULE');
      if (rr && own && !rrSupported(rr.value)) { need.add((ics.prop(master, 'UID') || {}).value); continue; }
      if (!rr || !own) { add(master, sp, ep, dur); for (const o of overrides) add(o, ics.prop(o, 'DTSTART'), ics.prop(o, 'DTEND'), ics.prop(o, 'DURATION') ? ics.durMinutes(ics.prop(o, 'DURATION').value) : null); continue; }
      // the server sent the repeat rule itself: work out the dates, then apply exceptions and moved occurrences
      const s = parts(sp); if (!s) continue;
      const lenMs = (() => { if (ep) { const e = parts(ep); if (e) { const a = Date.UTC(s.y, s.mo - 1, s.d, s.t ? +s.t.slice(0, 2) : 0, s.t ? +s.t.slice(2, 4) : 0), b = Date.UTC(e.y, e.mo - 1, e.d, e.t ? +e.t.slice(0, 2) : 0, e.t ? +e.t.slice(2, 4) : 0); return b - a; } } return dur != null ? dur * 60e3 : (s.t ? 0 : 86400e3); })();
      const skip = new Set(); for (const p of ics.props(master, 'EXDATE')) for (const v of p.value.split(',')) skip.add(v.trim().slice(0, 8));
      for (const o of overrides) skip.add(String(ics.prop(o, 'RECURRENCE-ID').value).trim().slice(0, 8));
      for (const day of expandDates(s, rr.value, addDays(from, -1), addDays(to, 1))) {
        const c = day.replace(/-/g, ''); if (skip.has(c)) continue;
        const stv = c + (s.t ? 'T' + s.t + (s.z ? 'Z' : '') : ''), st0 = Date.UTC(+c.slice(0, 4), +c.slice(4, 6) - 1, +c.slice(6, 8), s.t ? +s.t.slice(0, 2) : 0, s.t ? +s.t.slice(2, 4) : 0, s.t ? +s.t.slice(4, 6) : 0);
        const e = new Date(st0 + lenMs), env = e.getUTCFullYear() + pad(e.getUTCMonth() + 1) + pad(e.getUTCDate()) + (s.t ? 'T' + pad(e.getUTCHours()) + pad(e.getUTCMinutes()) + pad(e.getUTCSeconds()) + (s.z ? 'Z' : '') : '');
        const params = s.t ? { ...sp.params } : { VALUE: 'DATE' };
        add(master, { value: stv, params }, { value: env, params }, null);
      }
      for (const o of overrides) add(o, ics.prop(o, 'DTSTART'), ics.prop(o, 'DTEND'), ics.prop(o, 'DURATION') ? ics.durMinutes(ics.prop(o, 'DURATION').value) : null);
    }
    return out.filter((r) => (r.end_date || r.date) >= from && r.date <= to);
  }
  async function fetchEvents(c) {
    const from = addDays(localToday(), -BACK_DAYS), to = addDays(localToday(), AHEAD_DAYS), range = 'start="' + utc(addDays(from, -1)) + '" end="' + utc(addDays(to, 2)) + '"';
    const query = (expand) => '<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data' + (expand ? '><c:expand ' + range + '/></c:calendar-data>' : '/>') + '</d:prop>' +
      '<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range ' + range + '/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>';
    const A = { user: c.username, pass: dec(c.secret), depth: 1 }, rows = [], need = new Set();
    const r = await dav('REPORT', c.url, { ...A, body: query(false) });
    for (const resp of all(xml(r.text), 'response')) { const data = all(resp, 'calendar-data')[0]; if (data) rows.push(...rowsFromIcs(txt(data), from, to, true, need)); }
    if (need.size) {   // repeat rules we don't handle (like "the last weekday of the month"): let the server expand just those
      try {
        const r2 = await dav('REPORT', c.url, { ...A, body: query(true) });
        for (const resp of all(xml(r2.text), 'response')) { const data = all(resp, 'calendar-data')[0]; if (data) rows.push(...rowsFromIcs(txt(data), from, to, false).filter((x) => need.has(x.uid))); }
      } catch {}
    }
    const seen = new Set(); return rows.filter((x) => { const k = [x.uid, x.date, x.start_time, x.title].join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
  }
  const running = new Set();
  async function syncCal(id) {
    if (running.has(id)) return; running.add(id);
    const c = q('SELECT * FROM ext_cals WHERE id=?').get(id);
    try {
      if (!c) return;
      const rows = await fetchEvents(c);
      // nothing changed since the last check: just note the time, instead of rewriting every event (saves disk writes)
      const hash = crypto.createHash('sha256').update(JSON.stringify(rows.slice(0, 5000).map((e) => [e.uid, e.title, e.date, e.end_date, e.start_time, e.end_time, e.location, e.details]))).digest('base64');
      if (hash === c.content_hash && !c.error) { q('UPDATE ext_cals SET last_sync=?, last_ok=? WHERE id=?').run(now(), now(), c.id); return rows.length; }
      db.exec('BEGIN');
      try {
        q('DELETE FROM ext_events WHERE cal_id=?').run(c.id);
        const ins = db.prepare('INSERT INTO ext_events(cal_id,uid,title,date,end_date,start_time,end_time,location,details) VALUES(?,?,?,?,?,?,?,?,?)');
        for (const e of rows.slice(0, 5000)) ins.run(c.id, e.uid, e.title, e.date, e.end_date, e.start_time, e.end_time, e.location, e.details);
        q('UPDATE ext_cals SET last_sync=?, last_ok=?, error=NULL, content_hash=? WHERE id=?').run(now(), now(), hash, c.id);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return rows.length;
    } catch (e) {
      if (c) q('UPDATE ext_cals SET last_sync=?, error=? WHERE id=?').run(now(), String(e.message || e).slice(0, 300), c.id);
      throw e;
    } finally { running.delete(id); }
  }
  // every few minutes: refresh calendars that are due (one at a time, so a slow server never piles up)
  async function tick() {
    for (const c of q('SELECT id FROM ext_cals WHERE enabled=1 AND (last_sync IS NULL OR last_sync<?) ORDER BY last_sync').all(now() - EVERY_MS + 30e3)) { try { await syncCal(c.id); } catch {} }
  }
  setTimeout(() => tick(), 30e3).unref();
  setInterval(() => tick(), 5 * 60e3).unref();

  // ---------- routes ----------
  const calOut = (c) => ({ id: c.id, name: c.name, color: c.color, server: c.server, url: c.url, username: c.username, enabled: !!c.enabled, lastSync: c.last_sync, lastOk: c.last_ok, error: c.error,
    events: q('SELECT COUNT(*) n FROM ext_events WHERE cal_id=?').get(c.id).n });
  const mine = (user, id) => { const c = q('SELECT * FROM ext_cals WHERE id=? AND user_id=?').get(+id, user.id); if (!c) deny(); return c; };
  route('GET', '/api/extcal', ({ user }) => ({ cals: q('SELECT * FROM ext_cals WHERE user_id=? ORDER BY name').all(user.id).map(calOut) }));
  // someone who signed up and isn't on a team yet can't have CrewDesk contact other servers for them
  const onTeam = (user) => { if (user.role === 'agent' && !(user.person_id && q('SELECT 1 FROM people WHERE id=? AND deleted=0 AND team_id IS NOT NULL').get(user.person_id))) throw new HttpError(403, 'You can connect a calendar once you’re on a team. Ask your manager to add you.'); };
  route('POST', '/api/extcal/discover', async ({ user, body, req }) => {
    onTeam(user);
    x.rateLimit('extcal:' + user.id, 20, 15 * 60e3);
    const url = cleanUrl(body.url); if (!body.url) bad('Enter the calendar server’s address.');
    return { calendars: await discover(url, str(body.username, 200, 'Username'), String(body.password || '')) };
  });
  route('POST', '/api/extcal', async ({ user, body }) => {
    onTeam(user);
    const username = str(body.username, 200, 'Username'), password = String(body.password || ''); if (!password) bad('Enter your password.');
    const list = Array.isArray(body.calendars) ? body.calendars.slice(0, 20) : []; if (!list.length) bad('Choose at least one calendar.');
    const ids = [];
    for (const c of list) {
      const url = cleanUrl(c.url); await checkAddress(url); const srv = { url: originOf(url) + '/' };
      const color = HEX.test(c.color || '') ? c.color : '#64748B', name = str(c.name, 80, 'Calendar name');
      q(`INSERT INTO ext_cals(user_id,server,url,name,color,username,secret,created_at) VALUES(?,?,?,?,?,?,?,?)
         ON CONFLICT(user_id,url) DO UPDATE SET name=excluded.name, color=excluded.color, username=excluded.username, secret=excluded.secret, enabled=1, error=NULL`).run(user.id, srv.url, url, name, color, username, enc(password), now());
      ids.push(q('SELECT id FROM ext_cals WHERE user_id=? AND url=?').get(user.id, url).id);
    }
    audit(user.id, 'extcal.connected', { detail: { calendars: ids.length } });   // no names or addresses: what's in someone's calendar stays theirs
    const results = []; for (const id of ids) { try { results.push({ id, events: await syncCal(id) }); } catch (e) { results.push({ id, error: e.message }); } }
    return { results };
  });
  route('PATCH', '/api/extcal/:id', ({ user, params, body }) => {
    const c = mine(user, params.id);
    if (body.enabled != null) q('UPDATE ext_cals SET enabled=? WHERE id=?').run(body.enabled ? 1 : 0, c.id);
    if (body.color != null) { if (!HEX.test(body.color)) bad('Choose a color.'); q('UPDATE ext_cals SET color=? WHERE id=?').run(body.color, c.id); }
    if (body.name != null) q('UPDATE ext_cals SET name=? WHERE id=?').run(str(body.name, 80, 'Calendar name'), c.id);
    if (body.password != null) { if (!String(body.password)) bad('Enter your password.'); q('UPDATE ext_cals SET secret=? WHERE user_id=? AND username=? AND server=?').run(enc(body.password), user.id, c.username, c.server); }
    return { ok: true };
  });
  route('POST', '/api/extcal/:id/sync', async ({ user, params }) => { const c = mine(user, params.id); x.rateLimit('extsync:' + user.id, 30, 15 * 60e3); return { events: await syncCal(c.id) }; });
  route('DELETE', '/api/extcal/:id', ({ user, params }) => { const c = mine(user, params.id); q('DELETE FROM ext_cals WHERE id=?').run(c.id); audit(user.id, 'extcal.removed'); return { ok: true }; });
  // events for /api/cal: read-only, one entry per day they touch, shaped like the person's own events
  function eventsFor(user, from, to, occurrences) {
    const out = [];
    for (const r of q(`SELECT e.*, c.name AS cal, c.color FROM ext_events e JOIN ext_cals c ON c.id=e.cal_id WHERE c.user_id=? AND c.enabled=1 AND e.date<=date(?, '+1 day') AND COALESCE(e.end_date,e.date)>=date(?, '-1 day')`).all(user.id, to, from)) {
      const ev = { id: 'x' + r.id, ext: true, cal: r.cal, color: r.color, title: r.title, date: r.date, end_date: r.end_date, start_time: r.start_time, end_time: r.end_time, details: [r.location ? 'Location: ' + r.location : '', r.details].filter(Boolean).join('\n'),
        repeat: 'none', interval: 1, weekdays: [], until: null, exceptions: [], alerts: [], category_id: null };
      out.push(...occurrences(ev, from, to));   // already in the viewer's own time zone
    }
    return out;
  }
  return { eventsFor, syncCal, enc, dec, _test: { rowsFromIcs, expandDates, xml, discover } };
};
