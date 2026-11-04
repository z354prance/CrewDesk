'use strict';
// Company data reader: the weekly "Time Off Requests" CSV the company's system exports (pay_period_id, emp_name, absent,
// date_requested, hours_requested, earning, time_of_request, non_approved_time, ...). Turns its rows into Crewdesk entries.
// Runs in the browser; nothing is uploaded until the manager adds the entries. Also loadable in Node for testing.
(function (root) {
  function rows(text) {
    text = String(text || '').replace(/^﻿/, ''); const out = []; let row = [], f = '', qt = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (qt) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else qt = false; } else f += ch; }
      else if (ch === '"') qt = true; else if (ch === ',') { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); out.push(row); row = []; f = ''; } else f += ch;
    }
    if (f || row.length) { row.push(f); out.push(row); }
    return out.filter((r) => r.some((c) => c.trim()));
  }
  const pad = (n) => String(n).padStart(2, '0');
  // the company's times are UTC ("2026-10-16T17:30:00Z"): the day is the one it was here
  const localDay = (s) => { const d = new Date(String(s).trim()); if (isNaN(d)) return null; return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  // "Brewer, Jerry" and "Jerry Brewer" are the same person
  const normName = (s) => { let n = String(s || '').trim().toLowerCase(); const m = n.match(/^([^,]+),\s*(.+)$/); if (m) n = m[2] + ' ' + m[1]; return n.replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim(); };
  const NEED = ['emp_name', 'absent', 'date_requested', 'hours_requested'];

  // { list: [{ name, date, hours, kind: 'absent'|'scheduled', earning, requested, notice }], names: [...], bad }
  function read(text) {
    const r = rows(text); if (!r.length) throw new Error('That file is empty.');
    const head = r[0].map((h) => h.trim().toLowerCase()), col = (k) => head.indexOf(k);
    const missing = NEED.filter((k) => col(k) < 0);
    if (missing.length) throw new Error('This doesn’t look like the company’s Time Off Requests file: it has no ' + missing.join(', ') + ' column' + (missing.length === 1 ? '' : 's') + '.');
    const list = [], names = new Map(); let bad = 0;
    for (const line of r.slice(1)) {
      const g = (k) => (col(k) >= 0 ? String(line[col(k)] || '').trim() : '');
      const name = g('emp_name'), date = localDay(g('date_requested')), hours = Math.round(parseFloat(g('hours_requested')) * 100) / 100, kind = g('absent').toLowerCase();
      if (!name || !date || !(hours > 0 && hours <= 24) || !['absent', 'scheduled'].includes(kind)) { bad++; continue; }
      const notice = g('non_approved_time') !== '' && !isNaN(+g('non_approved_time')) ? +g('non_approved_time') : null;   // days between asking and the day off
      names.set(normName(name), name);
      list.push({ name, key: normName(name), date, hours, kind, earning: g('earning'), requested: localDay(g('time_of_request')), notice });
    }
    if (!list.length) throw new Error('No time off rows could be read from that file.');
    return { list, names: [...names.values()].sort(), bad };
  }
  // what one row becomes: Absent rows are unplanned (call-outs), Scheduled rows are pre-planned; holidays aren't tracked.
  // The type comes from the earning code where there's a match in Crewdesk's lists.
  function entryFor(row) {
    const e = row.earning.toLowerCase();
    if (/holiday/.test(e)) return { cat: 'skip', type: 'Holiday' };
    if (row.kind === 'absent') return { cat: 'absent', type: /sick/.test(e) ? 'Sick' : 'UPTO' };
    return { cat: 'planned', type: /birthday/.test(e) ? 'Birthday' : /bereave/.test(e) ? 'Bereavement' : /jury/.test(e) ? 'Jury duty' : /fmla|\bada\b|leave of absence/.test(e) ? 'FMLA/ADA' : /vacation/.test(e) ? 'Vacation' : 'PTO' };
  }
  const api = { read, entryFor, normName, localDay };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.CompanyCsv = api;
})(typeof window !== 'undefined' ? window : globalThis);
