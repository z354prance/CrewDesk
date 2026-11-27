'use strict';
// CalDAV for the CrewDesk planner (RFC 4791 subset), Node built-ins only.
//
//   /.well-known/caldav                      -> redirects to /dav/
//   /dav/                                    root (tells the app who you are)
//   /dav/principals/<user>/                  you
//   /dav/calendars/<user>/                   your calendars
//   /dav/calendars/<user>/planner/           your events: read + write
//   /dav/calendars/<user>/absences/          your absence entries: read-only
//   /dav/calendars/<user>/holidays/          company holidays: read-only
//   /dav/calendars/<user>/invitations/       events others invited you to (server/invites.js): read-only, declined ones left out
//
// Sign-in is HTTP Basic with the tracker username and a calendar app password (never the real password).
const crypto = require('node:crypto');

module.exports = function setupDav(x) {
  const { q, now, sha256, rateLimit, rateFull = () => false, perAddr = (n) => n, clientIp, HttpError, cleanEvent, eventOut, occurrences, insertEvent, updateEvent, isDate, categories, addCategory, HEX, invitesFor = () => [] } = x;
  const PRODID = '-//CrewDesk//CrewDesk//EN';
  const fs = require('node:fs'), path = require('node:path'), DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  // Troubleshooting log of what calendar apps send: on while data/dav-debug-on exists (tools\20/21 switch it), or with DAV_DEBUG_LOG set.
  const debugLog = () => process.env.DAV_DEBUG_LOG || (fs.existsSync(path.join(DATA_DIR, 'dav-debug-on')) ? path.join(DATA_DIR, 'dav-debug.log') : '');
  const dlog = (text) => { const f = debugLog(); if (f) try { fs.appendFileSync(f, text); } catch {} };
  const ALLDAY_AT = 9 * 60;   // the tracker rings all-day alerts at 9:00 AM
  const SOUNDS = require('./sounds.js');
  // closest match in the freedesktop sound theme that Linux desktops ship (/usr/share/sounds/freedesktop/stereo)
  const SOUND_FILE = { chime: 'complete', bell: 'bell', marimba: 'message-new-instant', beep: 'dialog-warning', digital: 'phone-incoming-call', alarm: 'alarm-clock-elapsed' };
  const soundUri = (s) => 'file:///usr/share/sounds/freedesktop/stereo/' + SOUND_FILE[s] + '.oga';
  const COLORS = { blue: '#2F5BEA', green: '#15803D', red: '#B91C1C', orange: '#C2410C', purple: '#7C3AED', gray: '#64748B' };
  const FIXED = {
    absences: { name: 'Absences', desc: 'Your absent and pre-planned time (read-only; change it in CrewDesk)', color: '#B91C1C', write: false },
    holidays: { name: 'Company holidays', desc: 'Company holidays (read-only)', color: '#64748B', write: false },
    invitations: { name: 'Invitations', desc: 'Events people invited you to (read-only; answer them in CrewDesk)', color: '#2F5BEA', write: false },
  };
  // the person's calendars: one per category (read + write), then absences and holidays (read-only)
  function calList(user) {
    const out = {};
    for (const c of categories(user.id)) out[c.slug] = { name: c.name, desc: 'CrewDesk category: ' + c.name, color: c.color, write: true, catId: c.id };
    return Object.assign(out, FIXED);
  }
  class DavError extends Error { constructor(status, msg, cond) { super(msg); this.status = status; this.cond = cond; } }

  // ---------- small helpers ----------
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const xmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const D = (s) => new Date(s + 'T00:00:00Z');
  const ds = (d) => d.toISOString().slice(0, 10);
  const addDays = (s, n) => ds(new Date(D(s).getTime() + n * 86400e3));
  const httpDate = (ms) => new Date(ms).toUTCString();
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const compact = (s) => s.replace(/-/g, '');
  const etagOf = (text) => '"' + crypto.createHash('sha1').update(text).digest('hex') + '"';

  // ---------- iCalendar writing ----------
  const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function fold(line) {   // lines longer than 75 bytes continue on the next line after a space
    const b = Buffer.from(line, 'utf8'); if (b.length <= 75) return line;
    const out = []; let cur = '', len = 0;
    for (const ch of line) { const l = Buffer.byteLength(ch); if (len + l > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; } cur += ch; len += l; }
    out.push(cur); return out.join('\r\n ');
  }
  const cal = (lines) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:' + PRODID, 'CALSCALE:GREGORIAN', ...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
  const WDC = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  function trigger(min) {   // minutes relative to start -> iCalendar duration
    const neg = min < 0, m = Math.abs(min);
    if (m === 0) return 'PT0S';
    const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    return (neg ? '-' : '') + 'P' + (d ? d + 'D' : '') + (h || mm ? 'T' + (h ? h + 'H' : '') + (mm ? mm + 'M' : '') : '');
  }
  // A VTIMEZONE block for the tracker's own zone (with its daylight-saving rules), built from Node's zone data.
  // Timed events name this zone; some calendar apps read times without a zone as UTC.
  const tzCache = new Map();
  function vtimezone(tz = HOME_TZ) {
    if (tzCache.has(tz)) return tzCache.get(tz);
    const y = new Date().getUTCFullYear(), off = (ms) => zoneOffsetMs(tz, ms);
    const fmtOff = (ms) => { const m = Math.round(ms / 60e3), a = Math.abs(m); return (m < 0 ? '-' : '+') + pad(Math.floor(a / 60)) + pad(a % 60); };
    const abbr = (ms) => { try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(ms)).find((x) => x.type === 'timeZoneName').value; } catch { return tz; } };
    const changes = []; let prev = off(Date.UTC(y, 0, 1));
    for (let d = 1; d <= 366; d++) {
      const t = Date.UTC(y, 0, 1) + d * 86400e3, o = off(t);
      if (o !== prev) {   // find the exact minute of the change
        let lo = t - 86400e3, hi = t;
        while (hi - lo > 60e3) { const mid = lo + Math.floor((hi - lo) / 120e3) * 60e3; if (off(mid) === prev) lo = mid; else hi = mid; }
        changes.push({ at: hi, from: prev, to: o }); prev = o;
      }
    }
    const L = ['BEGIN:VTIMEZONE', 'TZID:' + tz];
    if (!changes.length) L.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:' + fmtOff(prev), 'TZOFFSETTO:' + fmtOff(prev), 'TZNAME:' + abbr(Date.UTC(y, 0, 1)), 'END:STANDARD');
    for (const c of changes) {
      const w = new Date(c.at + c.from), mon = w.getUTCMonth(), day = w.getUTCDate(), wd = w.getUTCDay();
      const last = new Date(Date.UTC(y, mon + 1, 0)).getUTCDate(), nth = day + 7 > last ? -1 : Math.ceil(day / 7);
      // the same rule's date in 1970, as DTSTART
      let d70; if (nth === -1) { d70 = new Date(Date.UTC(1970, mon + 1, 0)); while (d70.getUTCDay() !== wd) d70 = new Date(d70.getTime() - 86400e3); }
      else { d70 = new Date(Date.UTC(1970, mon, 1)); while (d70.getUTCDay() !== wd) d70 = new Date(d70.getTime() + 86400e3); d70 = new Date(d70.getTime() + (nth - 1) * 7 * 86400e3); }
      const kind = c.to > c.from ? 'DAYLIGHT' : 'STANDARD';
      L.push('BEGIN:' + kind, 'DTSTART:' + compact(ds(d70)) + 'T' + pad(w.getUTCHours()) + pad(w.getUTCMinutes()) + '00', 'TZOFFSETFROM:' + fmtOff(c.from), 'TZOFFSETTO:' + fmtOff(c.to),
        'TZNAME:' + abbr(c.at + 3600e3), 'RRULE:FREQ=YEARLY;BYMONTH=' + (mon + 1) + ';BYDAY=' + nth + WDC[wd], 'END:' + kind);
    }
    L.push('END:VTIMEZONE');
    tzCache.set(tz, L); return L;
  }
  const zoneOf = (ev) => (ev.tz && validZone(ev.tz) ? ev.tz : HOME_TZ);   // each event's clock times are in its own zone
  const utcStamp = (date, time, tz = HOME_TZ) => {   // local wall time in a zone -> UTC "Z" stamp
    const wall = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), +time.slice(0, 2), +time.slice(3, 5), +(time.slice(6, 8) || 0));
    let ms = wall - zoneOffsetMs(tz, wall); ms = wall - zoneOffsetMs(tz, ms); return stamp(ms);
  };
  function eventIcs(ev) { const L = eventLines(ev); return cal(ev.start_time ? [...vtimezone(zoneOf(ev)), ...L] : L); }
  // one downloadable calendar file with many events (Calendar › Export), for importing into Outlook, Google, Apple...
  function exportIcs(events, calName) {
    const L = ['X-WR-CALNAME:' + icsText(calName), 'METHOD:PUBLISH'];
    for (const z of new Set(events.filter((e) => e.start_time).map(zoneOf))) L.push(...vtimezone(z));
    for (const e of events) { const v = eventLines(e); if (e.categoryName) v.splice(v.length - 1, 0, 'CATEGORIES:' + icsText(e.categoryName)); L.push(...v); }
    return cal(L);
  }
  function eventLines(ev) {
    const allDay = !ev.start_time, Z = zoneOf(ev), dt = (date, time) => (allDay ? ';VALUE=DATE:' + compact(date) : ';TZID=' + Z + ':' + compact(date) + 'T' + time.replace(':', '') + '00');
    const L = ['BEGIN:VEVENT', 'UID:' + ev.uid, 'DTSTAMP:' + stamp(ev.updated_at), 'CREATED:' + stamp(ev.created_at), 'LAST-MODIFIED:' + stamp(ev.updated_at),
      'SUMMARY:' + icsText(ev.title), 'DTSTART' + dt(ev.date, ev.start_time)];
    if (allDay) L.push('DTEND;VALUE=DATE:' + compact(addDays(ev.end_date || ev.date, 1)));
    else if (ev.end_time || ev.end_date) L.push('DTEND' + dt(ev.end_date || (ev.end_time && ev.end_time < ev.start_time ? addDays(ev.date, 1) : ev.date), ev.end_time || ev.start_time));   // an overnight shift ends the next morning
    if (ev.repeat !== 'none') {
      let r = 'RRULE:FREQ=' + ev.repeat.toUpperCase();
      if (ev.interval > 1) r += ';INTERVAL=' + ev.interval;
      if ((ev.repeat === 'weekly' || ev.repeat === 'daily') && ev.weekdays.length) r += ';BYDAY=' + ev.weekdays.map((i) => WDC[i]).join(',');
      if (ev.until) r += ';UNTIL=' + (allDay ? compact(ev.until) : utcStamp(ev.until, '23:59:59', Z));   // with a zone, UNTIL must be UTC
      L.push(r);
      if (ev.exceptions.length) L.push('EXDATE' + (allDay ? ';VALUE=DATE:' + ev.exceptions.map(compact).join(',') : ';TZID=' + Z + ':' + ev.exceptions.map((d) => compact(d) + 'T' + ev.start_time.replace(':', '') + '00').join(',')));
    }
    if (ev.details) L.push('DESCRIPTION:' + icsText(ev.details));
    if (ev.link) L.push('URL:' + ev.link);   // the meeting link (checked to be http/https when saved)
    for (const a of ev.alerts) {   // all-day alerts ring at 9:00 AM, i.e. 9 hours after the start of the day
      const trig = 'TRIGGER:' + trigger(allDay ? ALLDAY_AT - a.minutes : -a.minutes);
      if (SOUND_FILE[a.sound]) L.push('BEGIN:VALARM', 'ACTION:AUDIO', trig, 'ATTACH;FMTTYPE=audio/ogg:' + soundUri(a.sound), 'X-AT-SOUND:' + a.sound, 'END:VALARM');
      else L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(ev.title), trig, 'X-AT-SOUND:' + a.sound, 'END:VALARM');
    }
    L.push('END:VEVENT');
    return L;
  }
  function simpleIcs(uid, date, endExcl, summary, desc, cats, updated) {
    return cal(['BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + stamp(updated), 'SUMMARY:' + icsText(summary), 'DTSTART;VALUE=DATE:' + compact(date), 'DTEND;VALUE=DATE:' + compact(endExcl),
      'TRANSP:TRANSPARENT', ...(desc ? ['DESCRIPTION:' + icsText(desc)] : []), 'CATEGORIES:' + cats, 'CLASS:PRIVATE', 'END:VEVENT']);
  }

  // ---------- iCalendar reading ----------
  function parseIcs(text) {
    const lines = String(text).replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
    const root = { name: 'ROOT', props: [], comps: [] }, stack = [root];
    for (const raw of lines) {
      if (!raw.trim()) continue;
      let i = 0, inQ = false; for (; i < raw.length; i++) { const c = raw[i]; if (c === '"') inQ = !inQ; else if (c === ':' && !inQ) break; }
      const head = raw.slice(0, i), value = raw.slice(i + 1);
      const parts = head.match(/(?:[^;"]|"[^"]*")+/g) || [''];
      const name = parts[0].toUpperCase(), params = {};
      for (const p of parts.slice(1)) { const j = p.indexOf('='); if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, ''); }
      if (name === 'BEGIN') { const c = { name: value.toUpperCase(), props: [], comps: [] }; stack[stack.length - 1].comps.push(c); stack.push(c); }
      else if (name === 'END') { if (stack.length > 1) stack.pop(); }
      else stack[stack.length - 1].props.push({ name, params, value });
    }
    return root;
  }
  const prop = (c, n) => c.props.find((p) => p.name === n);
  const props = (c, n) => c.props.filter((p) => p.name === n);
  const unText = (s) => String(s || '').replace(/\\n|\\N/g, '\n').replace(/\\([\\;,])/g, '$1');
  // time-zone math with the built-in Intl data
  function zoneOffsetMs(tz, utcMs) {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const o = {}; for (const p of f.formatToParts(new Date(utcMs))) o[p.type] = p.value;
    return Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour, +o.minute, +o.second) - utcMs;
  }
  const validZone = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };
  // "America/Chicago", or GNOME's "/freeassociation.sourceforge.net/America/Chicago", or "/mozilla.org/.../America/Chicago"
  function zoneName(tzid) {
    if (!tzid) return null;
    const segs = String(tzid).split('/').filter(Boolean);
    for (let n = Math.min(3, segs.length); n >= 1; n--) { const z = segs.slice(-n).join('/'); if ((n > 1 || z === 'UTC') && validZone(z)) return z; }
    return null;
  }
  // the tracker's own time zone, worked out with Node's built-in zone data (doesn't depend on the container having tzdata)
  let HOME_TZ = validZone(process.env.TZ || '') ? process.env.TZ : 'America/Chicago';   // server.js changes it when an admin picks another (setHomeTz)
  const localOf = (ms) => { const d = new Date(ms + zoneOffsetMs(HOME_TZ, ms)); return { date: ds(d), time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) }; };
  // DATE or DATE-TIME (UTC, with TZID, or floating) -> this server's local date + time
  function readDT(p) {
    if (!p) return null;
    const v = p.value.trim().split(',')[0], m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
    if (!m) throw new DavError(400, 'Unreadable date: ' + v);
    const date = m[1] + '-' + m[2] + '-' + m[3];
    if (!m[4] || (p.params.VALUE || '').toUpperCase() === 'DATE') return { date, time: null, allDay: true };
    const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    if (m[7]) return { ...localOf(wall), allDay: false };
    const tz = zoneName(p.params.TZID);
    if (tz) { let ms = wall - zoneOffsetMs(tz, wall); ms = wall - zoneOffsetMs(tz, ms); return { ...localOf(ms), allDay: false }; }
    return { date, time: m[4] + ':' + m[5], allDay: false };   // floating, or a zone name we don't know: take the clock time as written
  }
  function dateList(c, name) {
    const out = [];
    for (const p of props(c, name)) for (const v of p.value.split(',')) { const d = readDT({ value: v, params: p.params }); if (d) out.push(d.date); }
    return out;
  }
  function durMinutes(s) {   // -P1DT2H30M -> -1590
    const m = String(s).trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
    if (!m) return null;
    const v = (+(m[2] || 0)) * 10080 + (+(m[3] || 0)) * 1440 + (+(m[4] || 0)) * 60 + (+(m[5] || 0)) + Math.round((+(m[6] || 0)) / 60);
    return m[1] === '-' ? -v : v;
  }
  const unsupported = (what) => { throw new DavError(403, 'The CrewDesk calendar can\u2019t store ' + what + '. Change it in the calendar app, or set it up in the tracker.', 'valid-calendar-object-resource'); };

  // VEVENT -> tracker event fields (validated by the same rules as the web app)
  function fromVevent(ve, existing) {
    const st = readDT(prop(ve, 'DTSTART')); if (!st) throw new DavError(400, 'The event has no start date.');
    let en = readDT(prop(ve, 'DTEND'));
    const dur = prop(ve, 'DURATION');
    if (!en && dur) { const m = durMinutes(dur.value); if (m != null) { if (st.allDay) en = { date: addDays(st.date, Math.max(1, Math.round(m / 1440))), allDay: true }; else { const t = new Date(D(st.date).getTime() + (+st.time.slice(0, 2) * 60 + +st.time.slice(3)) * 60e3 + m * 60e3); en = { date: ds(t), time: pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()), allDay: false }; } } }
    const e = { title: unText(prop(ve, 'SUMMARY') && prop(ve, 'SUMMARY').value).trim() || '(No title)', date: st.date, start_time: st.allDay ? null : st.time, end_time: null, end_date: null };
    if (st.allDay) { if (en && en.date > addDays(st.date, 1)) e.end_date = addDays(en.date, -1); }
    else if (en) { if (en.date > st.date) { e.end_date = en.date; e.end_time = en.time; if (en.date === addDays(st.date, 1) && en.time < st.time && prop(ve, 'RRULE')) e.end_date = null; } else if (en.time > st.time) e.end_time = en.time; }   // a repeating overnight shift: just the end time
    const loc = prop(ve, 'LOCATION'), desc = unText(prop(ve, 'DESCRIPTION') && prop(ve, 'DESCRIPTION').value);
    e.details = (loc && loc.value.trim() && !desc.includes(unText(loc.value)) ? 'Location: ' + unText(loc.value) + (desc ? '\n' : '') : '') + desc;
    // the meeting link: from URL if the app sends one (only http/https), else kept as it was (some apps drop URL)
    const url = prop(ve, 'URL'), uv = url ? url.value.trim() : '';
    e.link = /^https?:\/\/\S+$/i.test(uv) && uv.length <= 500 ? uv : existing ? existing.link || '' : '';
    e.color = existing ? existing.color : 'blue';
    // repeats
    e.repeat = 'none'; e.interval = 1; e.weekdays = []; e.until = null;
    if (props(ve, 'RDATE').length) unsupported('extra one-off dates in a repeating event (RDATE)');
    const rr = prop(ve, 'RRULE');
    if (rr) {
      const r = {}; for (const kv of rr.value.split(';')) { const j = kv.indexOf('='); if (j > 0) r[kv.slice(0, j).toUpperCase()] = kv.slice(j + 1).toUpperCase(); }
      const freq = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }[r.FREQ];
      if (!freq) unsupported('this kind of repeat (' + (r.FREQ || '?') + ')');
      for (const k of Object.keys(r)) if (!['FREQ', 'INTERVAL', 'UNTIL', 'COUNT', 'BYDAY', 'WKST', 'BYMONTHDAY', 'BYMONTH'].includes(k)) unsupported('repeats using ' + k);
      e.repeat = freq; e.interval = r.INTERVAL ? +r.INTERVAL : 1;
      const startDay = +st.date.slice(8), startMonth = +st.date.slice(5, 7), startWd = D(st.date).getUTCDay();
      if (r.BYDAY) {
        const days = r.BYDAY.split(',');
        if (freq === 'weekly' && days.every((d) => WDC.includes(d))) e.weekdays = days.map((d) => WDC.indexOf(d));
        else if (freq === 'daily' && days.every((d) => WDC.includes(d))) e.weekdays = days.map((d) => WDC.indexOf(d));   // e.g. every day except weekends
        else unsupported('repeats like \u201c2nd Tuesday of the month\u201d');
      }
      if (r.BYMONTHDAY && (freq === 'monthly' || freq === 'yearly') && r.BYMONTHDAY !== String(startDay)) unsupported('a monthly repeat on a different day than the start date');
      if (r.BYMONTHDAY && freq !== 'monthly' && freq !== 'yearly') unsupported('repeats using BYMONTHDAY');
      if (r.BYMONTH && !(freq === 'yearly' && r.BYMONTH === String(startMonth))) unsupported('repeats using BYMONTH');
      if (e.repeat === 'weekly' && e.weekdays.length === 1 && e.weekdays[0] === startWd) e.weekdays = [];
      if (r.UNTIL) e.until = readDT({ value: r.UNTIL, params: {} }).date;
      if (r.COUNT) {   // "ends after N times" -> the date of the Nth time
        const n = +r.COUNT; if (!(n >= 1 && n <= 5000)) unsupported('that many repeats');
        const probe = { ...e, exceptions: [], until: null, weekdays: e.weekdays };
        let d = e.date, got = []; for (let span = 400; got.length < n && span < 400 * 60; span += 400) { got = occurrences(probe, e.date, addDays(e.date, span)); }
        e.until = got[Math.min(n, got.length) - 1] || e.date;
      }
    }
    e.exceptions = dateList(ve, 'EXDATE');
    // alerts: minutes before the start (all-day: before 9:00 AM), sounds kept from the tracker when known
    e.alerts = [];
    for (const al of ve.comps.filter((c) => c.name === 'VALARM')) {
      const tr = prop(al, 'TRIGGER'); if (!tr) continue;
      let rel = null;
      if ((tr.params.VALUE || '').toUpperCase() === 'DATE-TIME') { const at = readDT(tr); const startMs = D(st.date).getTime() + (st.allDay ? 0 : (+st.time.slice(0, 2) * 60 + +st.time.slice(3)) * 60e3); rel = Math.round((D(at.date).getTime() + (+(at.time || '00:00').slice(0, 2) * 60 + +(at.time || '00:00').slice(3)) * 60e3 - startMs) / 60e3); }
      else rel = durMinutes(tr.value);
      if (rel == null) continue;
      let before = st.allDay ? ALLDAY_AT - rel : -rel;
      before = Math.max(0, Math.min(40320, before));
      // which sound: ours if the app kept it, else the sound file the app chose, else what this alert (or the one in its place) had
      const snd = prop(al, 'X-AT-SOUND'), att = prop(al, 'ATTACH'), act = ((prop(al, 'ACTION') || {}).value || '').toUpperCase();
      const fromFile = att && Object.keys(SOUND_FILE).find((k) => att.value.trim().endsWith('/' + SOUND_FILE[k] + '.oga'));
      const prior = existing && (existing.alerts.find((a) => a.minutes === before) || existing.alerts[e.alerts.length]);
      const sound = snd && SOUNDS.includes(snd.value.trim()) ? snd.value.trim() : fromFile || (prior ? prior.sound : act === 'AUDIO' ? 'chime' : 'chime');
      if (!e.alerts.some((a) => a.minutes === before) && e.alerts.length < 5) e.alerts.push({ minutes: before, sound });
    }
    return e;
  }

  // ---------- holidays (same rules as the web app) ----------
  function holidayDate(h, y) {
    let d;
    if (h.kind === 'fixed') d = new Date(Date.UTC(y, h.month - 1, h.day));
    else if (h.kind === 'nth') {
      if (h.nth === 5) { d = new Date(Date.UTC(y, h.month, 0)); while (d.getUTCDay() !== h.weekday) d = new Date(d.getTime() - 86400e3); }
      else { d = new Date(Date.UTC(y, h.month - 1, 1)); while (d.getUTCDay() !== h.weekday) d = new Date(d.getTime() + 86400e3); d = new Date(d.getTime() + 7 * (h.nth - 1) * 86400e3); }
    } else { if (+h.date.slice(0, 4) !== y) return null; d = D(h.date); }
    if (h.shift) { const w = d.getUTCDay(); if (w === 6) d = new Date(d.getTime() - 86400e3); else if (w === 0) d = new Date(d.getTime() + 86400e3); }
    return ds(d);
  }

  // ---------- the three collections ----------
  function listResources(user, calName, cals) {
    const cat = (cals || calList(user))[calName];
    if (cat && cat.catId) {
      return q('SELECT * FROM cal_events WHERE user_id=? AND category_id=? ORDER BY id').all(user.id, cat.catId).map((r) => {
        const ev = eventOut(r), body = eventIcs(ev);
        return { href: r.href, body, etag: etagOf(body), modified: r.updated_at, id: r.id };
      });
    }
    if (calName === 'absences') {
      if (!user.person_id) return [];
      return q('SELECT * FROM entries WHERE person_id=? AND deleted=0 AND date>=? ORDER BY date').all(user.person_id, ds(new Date(Date.now() - 1100 * 86400e3))).map((e) => {
        // '@absence-tracker' is the app's old name. It stays: calendar apps match events by this ID, so changing it
        // would make every synced calendar drop its events and add them again.
        const body = simpleIcs('absence-' + e.id + '@absence-tracker', e.date, addDays(e.date, 1), (e.cat === 'absent' ? 'Absent' : 'Pre-planned') + ': ' + e.type + ' (' + e.hours + ' h)', e.note, e.cat === 'absent' ? 'Absent' : 'Pre-planned', e.updated_at || e.created_at);
        return { href: 'absence-' + e.id + '.ics', body, etag: etagOf(body), modified: e.updated_at || e.created_at };
      });
    }
    if (calName === 'invitations') {   // the title, times and meeting link only; "Invited by" in place of the owner's details; your own alerts
      return invitesFor(user).map(({ inv, ev }) => { const body = eventIcs(ev); return { href: 'invite-' + inv.id + '.ics', body, etag: etagOf(body), modified: ev.updated_at }; });
    }
    if (calName === 'holidays') {
      const y = new Date().getFullYear(), out = [];
      for (const h of q('SELECT * FROM holidays ORDER BY id').all()) for (let yy = y - 1; yy <= y + 2; yy++) {
        const d = holidayDate(h, yy); if (!d || d < h.active_from || (h.active_until && d > h.active_until)) continue;
        const body = simpleIcs('holiday-' + h.id + '-' + yy + '@absence-tracker', d, addDays(d, 1), h.name, h.hours + ' holiday hours', 'Holiday', Date.UTC(yy, 0, 1));
        out.push({ href: 'holiday-' + h.id + '-' + yy + '.ics', body, etag: etagOf(body), modified: Date.UTC(yy, 0, 1) });
      }
      return out;
    }
    return null;
  }
  const ctagOf = (list) => '"' + crypto.createHash('sha1').update(list.map((r) => r.href + r.etag).join('|')).digest('hex') + '"';

  // ---------- XML ----------
  const NS = { 'DAV:': 'd', 'urn:ietf:params:xml:ns:caldav': 'c', 'http://calendarserver.org/ns/': 'cs', 'http://apple.com/ns/ical/': 'ic' };
  const NSDECL = Object.entries(NS).map(([u, p]) => 'xmlns:' + p + '="' + u + '"').join(' ');
  // which properties the client asked for: [{ ns, local }]  (null = everything)
  function requestedProps(xml) {
    if (!xml || !xml.trim() || /<([\w-]+:)?allprop\b/.test(xml)) return null;
    const ns = { '': '' }; xml.replace(/xmlns(?::([\w-]+))?\s*=\s*["']([^"']*)["']/g, (_, p, u) => { ns[p || ''] = u; return ''; });
    // walk the tags; the requested properties are the direct children of the first <prop>
    const re = /<(\/)?(?:([\w-]+):)?([\w-]+)\b[^>]*?(\/)?>/g, out = []; let t, depth = -1;
    while ((t = re.exec(xml))) {
      const [, close, pfx, local, self] = t;
      if (depth < 0) { if (!close && local === 'prop') { if (self) return []; depth = 0; } continue; }
      if (close) { if (depth === 0) break; depth--; continue; }
      if (depth === 0) out.push({ ns: ns[pfx || ''] ?? '', local });
      if (!self) depth++;
    }
    return depth < 0 ? null : out;
  }
  function response(href, have, wanted) {
    const ok = [], missing = [];
    if (wanted === null) for (const [k, v] of Object.entries(have)) ok.push(v === '' ? '<' + k + '/>' : '<' + k + '>' + v + '</' + k + '>');
    else for (const w of wanted) {
      const key = (NS[w.ns] || '') + ':' + w.local;
      if (NS[w.ns] && key in have) ok.push(have[key] === '' ? '<' + key + '/>' : '<' + key + '>' + have[key] + '</' + key + '>');
      else missing.push('<x:' + w.local + ' xmlns:x="' + xmlEsc(w.ns) + '"/>');
    }
    return '<d:response><d:href>' + xmlEsc(href) + '</d:href>' +
      (ok.length || !missing.length ? '<d:propstat><d:prop>' + ok.join('') + '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>' : '') +
      (missing.length ? '<d:propstat><d:prop>' + missing.join('') + '</d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>' : '') + '</d:response>';
  }
  const multistatus = (parts) => '<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus ' + NSDECL + '>' + parts.join('') + '</d:multistatus>';
  const hrefXml = (h) => '<d:href>' + xmlEsc(h) + '</d:href>';
  const READ_PRIVS = '<d:privilege><d:read/></d:privilege><d:privilege><d:read-current-user-privilege-set/></d:privilege>';
  const WRITE_PRIVS = READ_PRIVS + '<d:privilege><d:write/></d:privilege><d:privilege><d:write-content/></d:privilege><d:privilege><d:write-properties/></d:privilege><d:privilege><d:bind/></d:privilege><d:privilege><d:unbind/></d:privilege>';

  // ---------- auth ----------
  function authUser(req) {
    const h = req.headers.authorization || '', m = h.match(/^Basic\s+(.+)$/i); if (!m) return null;
    // too many wrong tries from this address: refused before the password is even checked, so a right guess doesn't get in either
    if (rateFull('dav:' + clientIp(req), perAddr(30), 15 * 60e3)) throw new HttpError(429, 'Too many failed sign-ins. Wait a few minutes.');
    const raw = Buffer.from(m[1], 'base64').toString('utf8'), i = raw.indexOf(':'); if (i < 1) return null;
    const username = raw.slice(0, i), pw = raw.slice(i + 1).trim().toLowerCase();
    const u = q('SELECT * FROM users WHERE username=?').get(username);
    const want = Buffer.from(u && u.dav_hash ? u.dav_hash : sha256('x' + crypto.randomBytes(8).toString('hex'))), got = Buffer.from(sha256(pw));
    const ok = crypto.timingSafeEqual(want, got) && u && u.dav_hash && !u.disabled;
    if (!ok) { rateLimit('dav:' + clientIp(req), perAddr(30), 15 * 60e3); return null; }
    return u;
  }

  // ---------- request handling ----------
  function readRaw(req, max) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > max) { reject(new DavError(413, 'Too large.')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); req.on('error', reject);
    });
  }
  const DAV_HDR = '1, 3, calendar-access';
  const ALLOW = 'OPTIONS, GET, HEAD, PUT, DELETE, MOVE, PROPFIND, PROPPATCH, REPORT, MKCALENDAR';
  function send(res, status, body, headers) {
    res.writeHead(status, { DAV: DAV_HDR, 'Cache-Control': 'no-store', ...(body != null ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...headers });
    res.end(body == null ? undefined : body);
  }
  const sendXml = (res, status, xml) => send(res, status, xml, { 'Content-Type': 'application/xml; charset=utf-8' });
  function sendError(res, e) {
    if (e instanceof HttpError && e.status === 429) return send(res, 429, 'Too many failed sign-ins. Wait a few minutes.', { 'Content-Type': 'text/plain' });
    if (!(e instanceof DavError)) { if (e instanceof HttpError) e = new DavError(e.status, e.message); else { console.error(e); e = new DavError(500, 'Server error.'); } }
    if (e.cond) return sendXml(res, e.status, '<?xml version="1.0" encoding="utf-8"?>\n<d:error ' + NSDECL + '><c:' + e.cond + '/><d:responsedescription>' + xmlEsc(e.message) + '</d:responsedescription></d:error>');
    send(res, e.status, e.message, { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  function handles(p) { return p === '/dav' || p.startsWith('/dav/') || p === '/.well-known/caldav' || p === '/.well-known/carddav'; }
  async function handle(req, res, url) {
    try {
      const p = url.pathname;
      if (p.startsWith('/.well-known/')) {
        if (p === '/.well-known/carddav') return send(res, 404, 'No contacts here.', { 'Content-Type': 'text/plain' });
        return send(res, 301, '', { Location: '/dav/' });
      }
      if (req.method === 'OPTIONS') return send(res, 200, '', { Allow: ALLOW });
      const user = authUser(req);
      if (!user) dlog('-- 401 ' + req.method + ' ' + p + '\n');
      if (!user) return send(res, 401, 'Sign in with your tracker username and a calendar app password (CrewDesk > Calendar > Connect a calendar app).', { 'WWW-Authenticate': 'Basic realm="Crewdesk calendar", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' });
      let parts; try { parts = p.replace(/^\/dav\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); } catch { return send(res, 400, 'That address isn’t valid.', { 'Content-Type': 'text/plain' }); }
      const CALS = calList(user);
      const me = user.username, base = '/dav/', principal = '/dav/principals/' + encodeURIComponent(me) + '/', home = '/dav/calendars/' + encodeURIComponent(me) + '/';
      // which resource is this?
      let kind;
      if (!parts.length) kind = { t: 'root', href: base };
      else if (parts[0] === 'principals' && parts.length === 1) kind = { t: 'principals', href: '/dav/principals/' };
      else if (parts[0] === 'principals' && parts.length === 2) kind = { t: 'principal', href: principal, who: parts[1] };
      else if (parts[0] === 'calendars' && parts.length === 1) kind = { t: 'calendars', href: '/dav/calendars/' };
      else if (parts[0] === 'calendars' && parts.length === 2) kind = { t: 'home', href: home, who: parts[1] };
      else if (parts[0] === 'calendars' && parts.length === 3 && CALS[parts[2]]) kind = { t: 'cal', href: home + parts[2] + '/', who: parts[1], cal: parts[2] };
      else if (parts[0] === 'calendars' && parts.length === 4 && CALS[parts[2]]) kind = { t: 'item', href: home + parts[2] + '/' + encodeURIComponent(parts[3]), who: parts[1], cal: parts[2], name: parts[3] };
      else if (parts[0] === 'calendars' && parts.length === 3 && ['MKCALENDAR', 'MKCOL'].includes(req.method)) kind = { t: 'newcal', href: home + encodeURIComponent(parts[2]) + '/', who: parts[1], slug: parts[2] };
      else return send(res, 404, 'Not found.', { 'Content-Type': 'text/plain' });
      if (kind.who && kind.who.toLowerCase() !== me.toLowerCase()) return send(res, 403, 'That calendar belongs to someone else.', { 'Content-Type': 'text/plain' });
      const body = ['PROPFIND', 'REPORT', 'PUT', 'PROPPATCH', 'MKCALENDAR', 'MKCOL'].includes(req.method) ? await readRaw(req, 2e6) : '';
      { const write = ['PUT', 'DELETE', 'MOVE', 'PROPPATCH', 'MKCALENDAR'].includes(req.method);
        dlog((write ? '==== ' : '-- ') + new Date().toISOString() + ' ' + req.method + ' ' + p + ' (' + (req.headers['user-agent'] || '?') + ')\n' + (write ? body + '\n' : '')); }

      const principalProps = { 'd:current-user-principal': hrefXml(principal), 'd:principal-URL': hrefXml(principal), 'c:calendar-home-set': hrefXml(home),
        'c:calendar-user-address-set': hrefXml(principal), 'd:displayname': xmlEsc(user.name), 'd:owner': hrefXml(principal) };
      const propsFor = (k) => {
        if (k.t === 'root' || k.t === 'principals' || k.t === 'calendars') return { ...principalProps, 'd:resourcetype': '<d:collection/>', 'd:displayname': 'CrewDesk', 'd:current-user-privilege-set': READ_PRIVS };
        if (k.t === 'principal') return { ...principalProps, 'd:resourcetype': '<d:collection/><d:principal/>', 'd:current-user-privilege-set': READ_PRIVS };
        if (k.t === 'home') return { 'd:resourcetype': '<d:collection/>', 'd:displayname': 'Calendars', 'd:current-user-principal': hrefXml(principal), 'd:owner': hrefXml(principal), 'd:current-user-privilege-set': READ_PRIVS };
        if (k.t === 'cal') {
          const c = CALS[k.cal], list = listResources(user, k.cal, CALS);
          return { 'd:resourcetype': '<d:collection/><c:calendar/>', 'd:displayname': xmlEsc(c.name), 'c:calendar-description': xmlEsc(c.desc), 'ic:calendar-color': c.color,
            'c:supported-calendar-component-set': '<c:comp name="VEVENT"/>', 'c:supported-calendar-data': '<c:calendar-data content-type="text/calendar" version="2.0"/>',
            'cs:getctag': xmlEsc(ctagOf(list)), 'd:getetag': xmlEsc(ctagOf(list)), 'd:current-user-principal': hrefXml(principal), 'd:owner': hrefXml(principal),
            'd:current-user-privilege-set': c.write ? WRITE_PRIVS : READ_PRIVS, 'c:max-resource-size': '2000000',
            'd:supported-report-set': '<d:supported-report><d:report><c:calendar-multiget/></d:report></d:supported-report><d:supported-report><d:report><c:calendar-query/></d:report></d:supported-report>' };
        }
        return null;
      };
      const itemProps = (r, withData) => ({ 'd:getetag': xmlEsc(r.etag), 'd:getcontenttype': 'text/calendar; charset=utf-8; component=vevent', 'd:resourcetype': '',
        'd:getlastmodified': httpDate(r.modified || 0), 'd:getcontentlength': String(Buffer.byteLength(r.body)), ...(withData ? { 'c:calendar-data': xmlEsc(r.body) } : {}) });
      const findItem = (k) => { const list = listResources(user, k.cal, CALS); return { list, item: list.find((r) => r.href === k.name) } };

      switch (req.method) {
        case 'PROPFIND': {
          const depth = req.headers.depth === '0' ? 0 : 1, wanted = requestedProps(body);
          const wantsData = wanted && wanted.some((w) => w.local === 'calendar-data');
          if (kind.t === 'item') {
            const { item } = findItem(kind); if (!item) return send(res, 404, 'Not found.');
            return sendXml(res, 207, multistatus([response(kind.href, itemProps(item, wantsData), wanted)]));
          }
          const out = [response(kind.href, propsFor(kind), wanted)];
          if (depth === 1) {
            if (kind.t === 'root') out.push(response(principal, propsFor({ t: 'principal' }), wanted));
            if (kind.t === 'principals') out.push(response(principal, propsFor({ t: 'principal' }), wanted));
            if (kind.t === 'calendars') out.push(response(home, propsFor({ t: 'home' }), wanted));
            if (kind.t === 'home') for (const c of Object.keys(CALS)) out.push(response(home + c + '/', propsFor({ t: 'cal', cal: c }), wanted));
            if (kind.t === 'cal') for (const r of listResources(user, kind.cal, CALS)) out.push(response(kind.href + encodeURIComponent(r.href), itemProps(r, wantsData), wanted));
          }
          return sendXml(res, 207, multistatus(out));
        }
        case 'REPORT': {
          if (kind.t !== 'cal') return sendXml(res, 207, multistatus([]));
          const wanted = requestedProps(body), list = listResources(user, kind.cal, CALS);
          const withData = (r) => itemProps(r, true);
          if (/calendar-multiget/.test(body)) {
            const hrefs = []; body.replace(/<(?:[\w-]+:)?href>\s*([^<]+?)\s*<\/(?:[\w-]+:)?href>/g, (_, h) => { hrefs.push(h.replace(/&amp;/g, '&')); return ''; });
            return sendXml(res, 207, multistatus(hrefs.map((h) => {
              let path = h; try { path = new URL(h, 'http://x').pathname; } catch {}
              const name = decodeURIComponent(path.split('/').pop()), r = list.find((x) => x.href === name);
              return r ? response(h, withData(r), wanted) : '<d:response>' + hrefXml(h) + '<d:status>HTTP/1.1 404 Not Found</d:status></d:response>';
            })));
          }
          if (/sync-collection/.test(body)) return sendXml(res, 403, '<?xml version="1.0" encoding="utf-8"?>\n<d:error ' + NSDECL + '><d:valid-sync-token/></d:error>');
          // calendar-query: honor a time-range filter loosely (keep anything that could overlap), otherwise return everything
          let items = list;
          const tr = body.match(/<(?:[\w-]+:)?time-range\b([^>]*)>/);
          if (tr && !CALS[kind.cal].catId) {
            const s = (tr[1].match(/start="(\d{8})/) || [])[1], e = (tr[1].match(/end="(\d{8})/) || [])[1];
            items = list.filter((r) => { const d = (r.body.match(/DTSTART;VALUE=DATE:(\d{8})/) || [])[1]; return !d || ((!s || d >= s) && (!e || d <= e)); });
          }
          return sendXml(res, 207, multistatus(items.map((r) => response(kind.href + encodeURIComponent(r.href), withData(r), wanted))));
        }
        case 'GET': case 'HEAD': {
          if (kind.t !== 'item') return send(res, 200, req.method === 'HEAD' ? null : 'CrewDesk calendar. Add https://' + (req.headers.host || '') + '/dav/ to your calendar app.', { 'Content-Type': 'text/plain; charset=utf-8' });
          const { item } = findItem(kind); if (!item) return send(res, 404, 'Not found.');
          res.writeHead(200, { DAV: DAV_HDR, 'Content-Type': 'text/calendar; charset=utf-8', ETag: item.etag, 'Last-Modified': httpDate(item.modified || 0), 'Content-Length': Buffer.byteLength(item.body), 'Cache-Control': 'no-store' });
          return res.end(req.method === 'HEAD' ? undefined : item.body);
        }
        case 'PUT': {
          if (kind.t !== 'item') throw new DavError(405, 'Put events inside a calendar.');
          if (!CALS[kind.cal].write) throw new DavError(403, CALS[kind.cal].name + ' is read-only. Change it in CrewDesk.', 'need-privileges');
          const { item } = findItem(kind);
          const ifMatch = req.headers['if-match'], ifNone = req.headers['if-none-match'];
          if (ifNone === '*' && item) throw new DavError(412, 'That event already exists.');
          if (ifMatch && (!item || (ifMatch !== '*' && !ifMatch.split(',').map((s) => s.trim()).includes(item.etag)))) throw new DavError(412, 'The event changed on the server. Refresh and try again.');
          const root = parseIcs(body), vcal = root.comps.find((c) => c.name === 'VCALENDAR');
          const evs = vcal ? vcal.comps.filter((c) => c.name === 'VEVENT') : [];
          if (!evs.length) throw new DavError(415, 'Only events (VEVENT) can be stored here.', 'supported-calendar-component');
          const master = evs.find((v) => !prop(v, 'RECURRENCE-ID')) || evs[0];
          const uid = (prop(master, 'UID') || {}).value || crypto.randomUUID();
          const existingRow = item ? q('SELECT * FROM cal_events WHERE user_id=? AND href=?').get(user.id, kind.name) : null;
          const existing = existingRow ? eventOut(existingRow) : null;
          const moving = existingRow ? null : q('SELECT * FROM cal_events WHERE user_id=? AND uid=?').get(user.id, uid);   // moved here from another calendar
          let fields = { ...fromVevent(master, existing || (moving && eventOut(moving))), category_id: CALS[kind.cal].catId };
          // "this occurrence only" changes arrive as extra VEVENTs with RECURRENCE-ID: skip that day in the series
          // and store the changed day as its own event (cancelled ones are just skipped)
          const overrides = evs.filter((v) => v !== master && prop(v, 'RECURRENCE-ID'));
          const ovDay = (ov) => { const r = readDT(prop(ov, 'RECURRENCE-ID')); if (!r) throw new DavError(400, 'A changed day of a repeating event has no date CrewDesk can read.', 'valid-calendar-data'); return r.date; };
          for (const ov of overrides) fields.exceptions.push(ovDay(ov));
          if (prop(master, 'RECURRENCE-ID') && !evs.some((v) => !prop(v, 'RECURRENCE-ID'))) unsupported('a single changed day without its repeating event');
          let e;
          try { e = cleanEvent({ ...fields, exceptions: [...new Set(fields.exceptions)] }); }
          catch (err) { throw new DavError(403, err.message, 'valid-calendar-object-resource'); }
          dlog('   stored as: ' + e.date + (e.end_date ? '..' + e.end_date : '') + ' ' + (e.start_time || 'all day') + (e.end_time ? '-' + e.end_time : '') + ' repeat=' + e.repeat + ' alerts=' + e.alerts + '\n');
          if (existingRow) updateEvent(user.id, existingRow.id, e);
          else if (moving) {
            if (q('SELECT 1 FROM cal_events WHERE user_id=? AND href=? AND id<>?').get(user.id, kind.name, moving.id)) throw new DavError(409, 'Another event already uses that name.');
            updateEvent(user.id, moving.id, e); q('UPDATE cal_events SET href=? WHERE id=?').run(kind.name, moving.id);
          } else insertEvent(user.id, e, uid, kind.name);
          for (const ov of overrides) {
            if ((prop(ov, 'STATUS') || {}).value === 'CANCELLED') continue;
            const ouid = uid + '-' + compact(ovDay(ov));
            let oe; try { oe = cleanEvent({ ...fromVevent(ov, existing), category_id: CALS[kind.cal].catId, repeat: 'none', interval: 1, weekdays: [], until: null, exceptions: [] }); } catch (err) { throw new DavError(403, err.message, 'valid-calendar-object-resource'); }
            const prev = q('SELECT id FROM cal_events WHERE user_id=? AND uid=?').get(user.id, ouid);
            if (prev) updateEvent(user.id, prev.id, oe); else insertEvent(user.id, oe, ouid, ouid + '.ics');
          }
          // no ETag on purpose: the stored event may differ slightly from what was sent, so the app re-reads it
          return send(res, existingRow || moving ? 204 : 201, null);
        }
        case 'DELETE': {
          if (kind.t === 'cal' && CALS[kind.cal].catId) {   // removing a whole calendar = deleting an empty category
            const n = listResources(user, kind.cal, CALS).length;
            if (n) throw new DavError(403, CALS[kind.cal].name + ' still has ' + n + ' events. Move or delete them first, or delete the category in CrewDesk.', 'need-privileges');
            if (Object.values(CALS).filter((c) => c.catId).length === 1) throw new DavError(403, 'You need at least one category.', 'need-privileges');
            q('DELETE FROM cal_categories WHERE id=? AND user_id=?').run(CALS[kind.cal].catId, user.id);
            return send(res, 204, null);
          }
          if (kind.t !== 'item') throw new DavError(403, 'That can\u2019t be deleted from here.', 'need-privileges');
          if (!CALS[kind.cal].write) throw new DavError(403, CALS[kind.cal].name + ' is read-only. Change it in CrewDesk.', 'need-privileges');
          const { item } = findItem(kind); if (!item) return send(res, 204, null);   // already gone (e.g. moved to another calendar)
          const ifMatch = req.headers['if-match'];
          if (ifMatch && ifMatch !== '*' && !ifMatch.split(',').map((s) => s.trim()).includes(item.etag)) throw new DavError(412, 'The event changed on the server.');
          q('DELETE FROM cal_events WHERE id=? AND user_id=?').run(item.id, user.id);
          return send(res, 204, null);
        }
        case 'PROPPATCH': {   // renaming or recoloring a category calendar is saved; other settings are accepted and ignored
          const cat = kind.t === 'cal' && CALS[kind.cal].catId ? CALS[kind.cal] : null;
          if (cat) {
            const set = (body.match(/<(?:[\w-]+:)?set\b[\s\S]*?<\/(?:[\w-]+:)?set>/) || [''])[0];
            const dn = set.match(/<(?:[\w-]+:)?displayname[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?displayname>/), col = set.match(/<(?:[\w-]+:)?calendar-color[^>]*>\s*(#[0-9A-Fa-f]{6})/);
            const name = dn && dn[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim().slice(0, 60);
            if (name && !q('SELECT 1 FROM cal_categories WHERE user_id=? AND name=? COLLATE NOCASE AND id<>?').get(user.id, name, cat.catId)) q('UPDATE cal_categories SET name=? WHERE id=? AND user_id=?').run(name, cat.catId, user.id);
            if (col) q('UPDATE cal_categories SET color=? WHERE id=? AND user_id=?').run(col[1].toUpperCase(), cat.catId, user.id);
          }
          const names = []; body.replace(/<(?:([\w-]+):)?([\w-]+)\b[^>]*?\/?>/g, (m0, pfx, local) => { if (!['propertyupdate', 'set', 'remove', 'prop'].includes(local) && !m0.startsWith('</')) names.push(local); return ''; });
          return sendXml(res, 207, multistatus(['<d:response>' + hrefXml(kind.href) + '<d:propstat><d:prop>' + [...new Set(names)].map((n) => '<x:' + n + ' xmlns:x="DAV:"/>').join('') + '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>']));
        }
        case 'MKCALENDAR': case 'MKCOL': {   // a new calendar made in the app becomes a new category
          if (kind.t === 'cal') throw new DavError(405, 'That calendar already exists.');
          if (kind.t !== 'newcal') throw new DavError(403, 'Calendars can only be made in your calendar home.', 'need-privileges');
          if (!/^[A-Za-z0-9._-]{1,80}$/.test(kind.slug) || FIXED[kind.slug]) throw new DavError(403, 'Choose a different calendar name.', 'need-privileges');
          if (req.method === 'MKCOL' && !/calendar/.test(body)) throw new DavError(403, 'Only calendars can be made here.', 'need-privileges');
          const dn = body.match(/<(?:[\w-]+:)?displayname[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?displayname>/), col = body.match(/<(?:[\w-]+:)?calendar-color[^>]*>\s*(#[0-9A-Fa-f]{6})/);
          let name = (dn ? dn[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim() : '') || kind.slug;
          name = name.slice(0, 60);
          if (q('SELECT 1 FROM cal_categories WHERE user_id=? AND name=? COLLATE NOCASE').get(user.id, name)) name = (name + ' (' + kind.slug + ')').slice(0, 60);
          try { addCategory(user.id, name, col ? col[1] : null, kind.slug); } catch (err) { throw new DavError(403, err.message, 'need-privileges'); }
          return send(res, 201, null);
        }
        case 'MOVE': {   // moving an event to another calendar
          if (kind.t !== 'item' || !CALS[kind.cal].catId) throw new DavError(403, 'Only events can be moved.', 'need-privileges');
          const { item } = findItem(kind); if (!item) return send(res, 404, 'Not found.');
          let dest; try { dest = decodeURIComponent(new URL(req.headers.destination || '', 'http://x').pathname); } catch { dest = ''; }
          const dp = dest.replace(/^\/dav\/?/, '').split('/').filter(Boolean);
          if (dp.length !== 4 || dp[0] !== 'calendars' || dp[1].toLowerCase() !== me.toLowerCase() || !CALS[dp[2]] || !CALS[dp[2]].catId) throw new DavError(403, 'Events can only move into your own category calendars.', 'need-privileges');
          const clash = q('SELECT id FROM cal_events WHERE user_id=? AND href=? AND id<>?').get(user.id, dp[3], item.id);
          if (clash && req.headers.overwrite === 'F') throw new DavError(412, 'An event with that name is already there.');
          if (clash) q('DELETE FROM cal_events WHERE id=?').run(clash.id);
          q('UPDATE cal_events SET category_id=?, href=?, updated_at=? WHERE id=? AND user_id=?').run(CALS[dp[2]].catId, dp[3], now(), item.id, user.id);
          return send(res, clash ? 204 : 201, null);
        }
        default: return send(res, 405, 'Method not allowed.', { Allow: ALLOW });
      }
    } catch (e) { if (!res.headersSent) sendError(res, e); }
  }
  // a whole .ics file (from Outlook, Google, Apple, or our own export) → events ready for cleanEvent, for importing.
  // Changed days of a repeating event become their own events and are skipped in the series, as with a calendar app.
  function icsToEvents(text) {
    const vcal = parseIcs(text).comps.find((c) => c.name === 'VCALENDAR'); if (!vcal) return null;
    const groups = new Map(); let skipped = 0;
    for (const v of vcal.comps.filter((c) => c.name === 'VEVENT')) { const uid = (prop(v, 'UID') || {}).value || crypto.randomUUID(); if (!groups.has(uid)) groups.set(uid, []); groups.get(uid).push(v); }
    const out = [];
    for (const [uid, evs] of groups) {
      const master = evs.find((v) => !prop(v, 'RECURRENCE-ID'));
      if (!master) { skipped += evs.length; continue; }
      if ((prop(master, 'STATUS') || {}).value === 'CANCELLED') continue;
      try {
        const f = fromVevent(master), overrides = evs.filter((v) => v !== master);
        for (const ov of overrides) { const r = readDT(prop(ov, 'RECURRENCE-ID')); if (r) f.exceptions.push(r.date); }
        f.exceptions = [...new Set(f.exceptions)];
        out.push({ uid, fields: f });
        for (const ov of overrides) {
          if ((prop(ov, 'STATUS') || {}).value === 'CANCELLED') continue;
          try { out.push({ uid: uid + '-' + compact(readDT(prop(ov, 'RECURRENCE-ID')).date), fields: { ...fromVevent(ov), repeat: 'none', interval: 1, weekdays: [], until: null, exceptions: [] } }); } catch { skipped++; }
        }
      } catch { skipped += evs.length; }
    }
    return { events: out, skipped, name: unText((prop(vcal, 'X-WR-CALNAME') || {}).value || '') };
  }
  return { setHomeTz: (z) => { HOME_TZ = z; }, handles, handle, exportIcs, icsToEvents, holidayDate, ics: { parseIcs, prop, props, unText, readDT, dateList, durMinutes }, _test: { parseIcs, fromVevent, eventIcs, readDT, durMinutes } };
};
