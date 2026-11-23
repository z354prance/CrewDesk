'use strict';
// Checklists (Planner › Checklists): your own lists to tick through, any time or on a schedule, plus the Checklists
// card on Home. Only you see them; the server (server/checklists.js) holds the schedule rules and what's due today.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, helpLink, route, parse, nice } = window.CD;
const L = { d: null, open: {} };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], FULL = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const clockTxt = (hm) => { const h = +hm.slice(0, 2), m = hm.slice(3); return (h % 12 || 12) + (m === '00' ? '' : ':' + m) + (h < 12 ? 'am' : 'pm'); };
const dayTxt = (s) => nice(parse(s)) + (parse(s).getFullYear() !== new Date().getFullYear() ? ', ' + parse(s).getFullYear() : '');
// "Weekdays · due by 9am", "Every 2 weeks on Mon and Thu", "The last day of each month", "One time · Fri, Nov 20"
function schedTxt(s) {
  const bits = [];
  if (s.kind === 'once') bits.push('One time' + (s.date ? ' · ' + dayTxt(s.date) : ''));
  else if (s.kind === 'days') { const d = s.days, named = d.length === 7 ? 'Every day' : d.join() === '1,2,3,4,5' ? 'Weekdays' : d.join() === '0,6' ? 'Weekends' : d.length === 1 ? FULL[d[0]] : d.map((x) => DAYS[x]).join(', ');
    bits.push(s.every > 1 ? 'Every ' + (s.every === 2 ? 'other week' : s.every + ' weeks') + ' on ' + (d.length === 7 ? 'every day' : d.map((x) => DAYS[x]).join(', ')) : named); }
  else if (s.kind === 'month') bits.push(s.dom === 'last' ? 'The last day of each month' : 'The ' + ord(s.dom) + ' of each month');
  else bits.push('Any time');
  if (s.due) bits.push('due by ' + clockTxt(s.due));
  if (s.start && s.start > L.d.today) bits.push('starts ' + dayTxt(s.start));
  if (s.end) bits.push((s.end < L.d.today ? 'ended ' : 'until ') + dayTxt(s.end));
  return bits.join(' · ');
}
const bar = (l) => '<span class="clbar' + (l.complete ? ' full' : '') + '"><i style="width:' + (l.total ? Math.round(100 * l.done / l.total) : 0) + '%"></i></span>';
const pills = (l) => (l.complete && l.due ? '<span class="pill ok">Done</span>' : l.late ? '<span class="pill bad">' + (l.overdue ? 'Overdue' : 'Past ' + clockTxt(l.sched.due)) + '</span>' : '') + (l.paused ? '<span class="pill">Paused</span>' : '');
// the last runs of a repeating list: one square each, filled by how much got done
const history = (l) => (!l.history || !l.history.length ? '' : '<span class="clhist" title="The last ' + l.history.length + ' times">' + l.history.slice(-10).map((h) => '<i class="' + (h.total && h.done >= h.total ? 'all' : h.done ? 'some' : 'none') + '" title="' + esc(dayTxt(h.day)) + ': ' + h.done + ' of ' + h.total + '"></i>').join('') + '</span>' +
  (l.streak > 1 ? '<span class="muted clstreak">' + l.streak + ' in a row</span>' : ''));
const menu = (l) => '<span class="clacts"><button class="btn sm" data-act="clEdit" data-id="' + l.id + '">' + ic('pencil') + ' Edit</button>' +
  (l.sched.kind === 'any' && l.done ? '<button class="btn sm" data-act="clReset" data-id="' + l.id + '">' + ic('repeat') + ' Start over</button>' : '') +
  (l.finished || l.ended ? '' : '<button class="btn sm" data-act="clPause" data-id="' + l.id + '" data-on="' + (l.paused ? 0 : 1) + '">' + (l.paused ? 'Resume' : 'Pause') + '</button>') + '</span>';
// a list you can tick through: the first unticked item is "next up"
function runCard(l) {
  const next = l.items.find((i) => !i.done);
  return '<section class="card pad clcard' + (l.complete ? ' done' : '') + '"><div class="between clhead"><div><h2>' + esc(l.name) + ' ' + pills(l) + '</h2><p class="sub">' + esc(schedTxt(l.sched)) + '</p></div>' + menu(l) + '</div>' +
    '<div class="clprog"><b>' + l.done + ' of ' + l.total + '</b>' + bar(l) + history(l) + '</div><div class="clitems">' + l.items.map((i) =>
    '<label class="clrow' + (i.done ? ' done' : '') + (next && i.id === next.id ? ' next' : '') + '"><input type="checkbox" data-change="clTick" data-id="' + l.id + '" data-item="' + i.id + '"' + (i.done ? ' checked' : '') + '><span>' + esc(i.text) + '</span>' + (next && i.id === next.id ? '<em>Next up</em>' : '') + '</label>').join('') + '</div>' +
    (l.complete && l.next ? '<p class="sub clnote">' + ic('checkc') + ' All done. It comes back ' + esc(dayTxt(l.next)) + '.</p>' : '') + '</section>';
}
// a list that isn't up today: one line, opened to see what's on it
function restRow(l, why) {
  const open = !!L.open[l.id];
  return '<section class="card clrest"><div class="between"><button class="clname" data-act="clOpen" data-id="' + l.id + '"><b>' + esc(l.name) + '</b> ' + pills(l) + '<span class="muted">' + esc(schedTxt(l.sched)) + (why ? ' · ' + esc(why) : '') + '</span></button>' + history(l) + menu(l) + '</div>' +
    (open ? '<ul class="clpeek">' + (l.items.map((i) => '<li>' + esc(i.text) + '</li>').join('') || '<li class="muted">Nothing on it yet. Click Edit to add items.</li>') + '</ul>' : '') + '</section>';
}
const group = (title, html) => (html ? '<h3 class="clgrp">' + title + '</h3>' + html : '');
async function load() { L.d = await api('GET', '/api/checklists'); return L.d; }
async function view() {
  try { await load(); } catch (e) { return shell('checklists', planSwitch('checklists') + '<h1>Checklists</h1><div class="card pad emptyc"><p class="sub">' + esc(e.message) + '</p></div>'); }
  const ls = L.d.lists, due = ls.filter((l) => l.due), rest = ls.filter((l) => !l.due);
  const later = rest.filter((l) => !l.paused && !l.finished && !l.ended && l.total), paused = rest.filter((l) => l.paused), fin = rest.filter((l) => !l.paused && (l.finished || l.ended)), blank = rest.filter((l) => !l.paused && !l.total && !l.ended);
  shell('checklists', planSwitch('checklists') + '<header class="between"><div><h1>Checklists' + helpLink('checklists') + '</h1><p class="sub">Your own lists to tick through. Only you see them.</p></div><button class="btn primary" data-act="clNew">' + ic('plus') + ' New checklist</button></header>' +
    (!ls.length ? '<div class="card pad emptyc"><span class="emptyart">' + ic('checkc') + '</span><p class="sub">No checklists yet. Make one for the start of your shift, the end of your day, or anything you do in steps.</p><button class="btn primary" data-act="clNew">Make a checklist</button></div>' :
      '<div class="clwrap">' + group('Today · ' + esc(nice(parse(L.d.today))), due.sort((a, b) => a.complete - b.complete).map(runCard).join('') || '<div class="card pad"><p class="aclear">' + ic('checkc') + ' Nothing is due today.</p></div>') +
      group('Coming up', later.sort((a, b) => String(a.next || '9').localeCompare(String(b.next || '9'))).map((l) => restRow(l, l.next ? 'next ' + dayTxt(l.next) : '')).join('')) +
      group('No items yet', blank.map((l) => restRow(l)).join('')) + group('Paused', paused.map((l) => restRow(l)).join('')) +
      group('Finished', fin.map((l) => restRow(l, l.finished ? 'finished ' + dayTxt(l.finished) : '')).join('')) + '</div>'));
}
const again = () => (/^#\/checklists/.test(location.hash) ? view() : route());   // the page, or Home's card
const find = (id) => L.d && L.d.lists.find((l) => l.id === +id);

// ---------- ticking ----------
CHANGE.clTick = async (el) => {
  const id = +el.dataset.id, item = +el.dataset.item, on = el.checked; el.disabled = true;
  try { const r = await api('POST', '/api/checklists/' + id + '/tick', { itemId: item, on }); await again(); if (on && r.list.complete) toast('“' + r.list.name + '” is done. Nice work.'); }
  catch (e) { el.checked = !on; el.disabled = false; toast(e.message); }
};
ACT.clOpen = (b) => { L.open[b.dataset.id] = !L.open[b.dataset.id]; view(); };
ACT.clReset = async (b) => { const id = b.dataset.id; try { await api('POST', '/api/checklists/' + id + '/reset'); await again();
  toast('Started over.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/checklists/' + id + '/reset', { undo: true }); again(); } catch (e) { toast(e.message); } } }); } catch (e) { toast(e.message); } };
ACT.clPause = async (b) => { const id = b.dataset.id, on = b.dataset.on === '1'; try { await api('PUT', '/api/checklists/' + id, { paused: on }); await again();
  toast(on ? 'Paused. It stays off Today until you resume it.' : 'Resumed.', { label: 'Undo', fn: async () => { try { await api('PUT', '/api/checklists/' + id, { paused: !on }); again(); } catch (e) { toast(e.message); } } }); } catch (e) { toast(e.message); } };

// ---------- making and changing a list ----------
const opt = (v, label, cur) => '<option value="' + v + '"' + (String(cur) === String(v) ? ' selected' : '') + '>' + label + '</option>';
function form(l) {
  const s = (l && l.sched) || { kind: 'days', days: [1, 2, 3, 4, 5], every: 1 }, days = s.days || [1, 2, 3, 4, 5];
  modal('<h2>' + (l ? 'Edit checklist' : 'New checklist') + '</h2><form data-form="clSave" class="cdform clform"' + (l ? ' data-id="' + l.id + '"' : '') + '>' +
    '<label class="f">Name<input name="name" maxlength="80" required value="' + esc(l ? l.name : '') + '" placeholder="Start of shift"></label>' +
    '<label class="f">Items, one on each line<textarea name="items" rows="7" placeholder="Check voicemail&#10;Open the queue&#10;Read the bulletin">' + esc(l ? l.items.map((i) => i.text).join('\n') : '') + '</textarea></label>' +
    '<label class="f">When<select name="kind" data-change="clKind">' + opt('days', 'On certain days of the week', s.kind) + opt('month', 'Once a month', s.kind) + opt('once', 'One time', s.kind) + opt('any', 'Any time (no schedule)', s.kind) + '</select></label>' +
    '<div class="clk" data-k="days"><div class="cldays">' + DAYS.map((d, i) => '<label><input type="checkbox" name="d' + i + '"' + (days.includes(i) ? ' checked' : '') + '><span>' + d + '</span></label>').join('') + '</div>' +
      '<div class="row clquick"><button type="button" class="btn sm" data-act="clDays" data-d="1,2,3,4,5">Weekdays</button><button type="button" class="btn sm" data-act="clDays" data-d="0,1,2,3,4,5,6">Every day</button>' +
      '<label class="clev">Every <select name="every">' + [1, 2, 3, 4, 6, 8].map((n) => opt(n, n === 1 ? 'week' : n === 2 ? 'other week' : n + ' weeks', s.every || 1)).join('') + '</select></label></div></div>' +
    '<div class="clk" data-k="month"><label class="f">Day of the month<select name="dom">' + Array.from({ length: 31 }, (_, i) => opt(i + 1, 'The ' + ord(i + 1), s.dom || 1)).join('') + opt('last', 'The last day', s.dom) + '</select></label><p class="sub">A month that’s too short uses its last day.</p></div>' +
    '<div class="clk" data-k="once"><label class="f">For (optional)<input type="date" name="date" value="' + esc(s.date || '') + '"></label><p class="sub">It shows on Today from that day until everything is ticked.</p></div>' +
    '<div class="clk" data-k="any"><p class="sub">Always there. Click Start over to untick everything and go again.</p></div>' +
    '<div class="clgrid"><label class="f">Due by (optional)<input type="time" name="due" value="' + esc(s.due || '') + '"></label>' +
      '<label class="f clk" data-k="days month">Starts (optional)<input type="date" name="start" value="' + esc(s.start || '') + '"></label><label class="f clk" data-k="days month">Ends (optional)<input type="date" name="end" value="' + esc(s.end || '') + '"></label></div>' +
    '<p class="err" hidden></p><div class="between">' + (l ? '<button type="button" class="btn danger" data-act="clDel" data-id="' + l.id + '">Delete</button>' : '<span></span>') +
    '<span class="row"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></span></div></form>');
  kindShow(s.kind);
}
const kindShow = (k) => document.querySelectorAll('.clform .clk').forEach((x) => { x.hidden = !x.dataset.k.split(' ').includes(k); });
CHANGE.clKind = (el) => kindShow(el.value);
ACT.clDays = (b) => { const on = b.dataset.d.split(','); DAYS.forEach((_, i) => { b.closest('form').elements['d' + i].checked = on.includes(String(i)); }); };
ACT.clNew = async () => { if (!L.d) await load(); form(null); };
ACT.clEdit = async (b) => { if (!L.d) await load(); form(find(b.dataset.id)); };
FORM.clSave = async (d, f) => {
  const k = d.kind, sched = { kind: k, due: d.due || '' };
  if (k === 'days') Object.assign(sched, { days: DAYS.map((_, i) => i).filter((i) => d['d' + i]), every: +d.every });
  if (k === 'month') sched.dom = d.dom === 'last' ? 'last' : +d.dom;
  if (k === 'once') sched.date = d.date || '';
  if (k === 'days' || k === 'month') Object.assign(sched, { start: d.start || '', end: d.end || '' });
  const body = { name: d.name, sched, items: String(d.items || '').split('\n') };
  if (f.dataset.id) await api('PUT', '/api/checklists/' + f.dataset.id, body); else await api('POST', '/api/checklists', body);
  closeModal(); await again(); toast('Checklist saved.');
};
ACT.clDel = async (b) => { const id = b.dataset.id, l = find(id); try { await api('DELETE', '/api/checklists/' + id); closeModal(); await again();
  toast('Deleted “' + (l ? l.name : 'the checklist') + '”.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/checklists/' + id + '/restore'); again(); } catch (e) { toast(e.message); } } }); } catch (e) { toast(e.message); } };

// ---------- Home: today's lists, with the next thing to tick ----------
async function homeCard() {
  await load(); const ls = L.d.lists, due = ls.filter((l) => l.due).sort((a, b) => a.complete - b.complete);
  if (!ls.length) return { html: '<div class="emptyc"><span class="emptyart">' + ic('checkc') + '</span><p class="sub">Lists to tick through, any time or on a schedule. Only you see them.</p><a class="btn sm primary" href="#/checklists">Make a checklist</a></div>' };
  if (!due.length) { const nx = ls.filter((l) => l.next && !l.paused).sort((a, b) => a.next.localeCompare(b.next))[0]; return { html: '<p class="aclear">' + ic('checkc') + ' Nothing is due today.' + (nx ? ' Next: <b>' + esc(nx.name) + '</b> on ' + esc(dayTxt(nx.next)) + '.' : '') + '</p>' }; }
  return { html: '<div class="clhome">' + due.slice(0, 5).map((l) => { const next = l.items.find((i) => !i.done);
    return '<div class="clh' + (l.complete ? ' done' : '') + '"><a class="between" href="#/checklists"><b>' + esc(l.name) + ' ' + pills(l) + '</b><span class="muted">' + l.done + ' of ' + l.total + (l.sched.due && !l.complete && !l.late ? ' · by ' + clockTxt(l.sched.due) : '') + '</span></a>' + bar(l) +
      (next ? '<label class="clrow next"><input type="checkbox" data-change="clTick" data-id="' + l.id + '" data-item="' + next.id + '"><span>' + esc(next.text) + '</span></label>' : '') + '</div>'; }).join('') +
    (due.length > 5 ? '<p class="muted" style="font-size:13px;margin:6px 0 0">And ' + (due.length - 5) + ' more today.</p>' : '') + '</div>' };
}
window.CDLISTS = { view, homeCard };
})();
