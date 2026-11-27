'use strict';
// Commitments: what someone told a customer they'd do, with a ticket number and when it's due. An agent's own list is on
// their Today board ("My commitments"); the team's own manager sees everyone's there ("Commitments"), adds and changes
// them, and hands one to a teammate. Managers and directors keep their own, private, and can hand one down. The Home
// greeting's strip is commitStrip() in app-home.js. Loaded when first needed (needJs('commitments')); the server
// (server/commitments.js) decides who sees and does what.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, av, S, helpLink } = window.CD;
const KIND = { call: ['Call back', 'phoneout'], email: ['Email back', 'mail'], other: ['Follow up', 'checkc'] };
const C = { mine: null, team: null, teamId: null, lead: false };
const Z = () => window.CDSCHED;
const dayKey = (ms) => Z().wallZ(Z().myTz(), ms).day;
// "Today 4:30pm", "Tomorrow 10am", "Fri, Nov 27 10am"; late: "Late · was due 2pm"
function dueText(c) {
  if (c.wait && !c.wait.fixed && !c.done) return 'When ' + c.wait.name + ' is fixed';   // waiting on an outage (Outage board)
  if (c.due == null) return '';
  const d = zd(c.due), today = dayKey(Date.now()), k = dayKey(c.due), tmr = dayKey(Date.now() + 86400e3), yd = dayKey(Date.now() - 86400e3);
  const when = (k === today ? '' : k === yd ? 'yesterday ' : k === tmr ? 'Tomorrow ' : nice(d) + ' ') + timeOf(d);
  if (c.done) return 'Done ' + (dayKey(c.done) === today ? timeOf(zd(c.done)) : nice(zd(c.done)));
  return c.late ? 'Late · was due ' + when : k === today ? 'Today ' + when : when.replace(/^yesterday/, 'Yesterday');
}
const title = (c) => esc(KIND[c.kind][0]) + (c.ticket ? ' · ticket ' + esc(c.ticket) : '');
const labels = (c) => (c.wait && c.wait.fixed && !c.done ? '<span class="cmfrom cmfixed">' + ic('checkc') + ' ' + esc(c.wait.name) + ' is fixed</span>' : '') + (c.from ? '<span class="cmfrom">from ' + esc(c.from) + '</span>' : '') + (c.addedBy ? '<span class="cmfrom">added by ' + esc(c.addedBy) + '</span>' : '') + (c.changedBy ? '<span class="cmfrom">changed by ' + esc(c.changedBy) + '</span>' : '');
const soon = (c) => !c.late && c.due != null && c.due - Date.now() < 3 * 3600e3;
function row(c, opts) {
  const acts = c.done ? '<button class="linkbtn" data-act="cmDone" data-id="' + c.id + '" data-undo="1">Undo</button>'
    : (opts.hand && opts.hand.length ? '<select class="cmhand" data-change="cmHand" data-id="' + c.id + '" aria-label="Hand to a teammate"><option value="">Hand to…</option>' + opts.hand.filter((p) => !c.agent || p.id !== c.agent.id).map((p) => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('') + '</select>' : '') +
      '<button class="ibtn" data-act="cmEdit" data-id="' + c.id + '" aria-label="Change">' + ic('pencil') + '</button>' +
      (opts.done !== false ? '<button class="btn sm" data-act="cmDone" data-id="' + c.id + '">Done</button>' : '');
  return '<div class="cmrow' + (c.done ? ' isdone' : '') + '"><span class="k" aria-hidden="true">' + ic(KIND[c.kind][1]) + '</span><span><b>' + title(c) + '</b>' + labels(c) + (c.note ? '<span class="n">' + esc(c.note) + '</span>' : '') + (c.account ? '<a class="cmacct" href="' + esc(c.account) + '" target="_blank" rel="noopener noreferrer">' + ic('link') + ' Open the account</a>' : '') + '</span>' +
    '<span class="cmdue' + (c.done ? '' : c.late ? ' late' : soon(c) ? ' soon' : '') + '">' + (c.alert && !c.done ? '<span title="Alert: ' + esc((CM_ALERT_TIMES.find(([m]) => m === c.alert.minutes) || [0, ''])[1].toLowerCase()) + '">' + ic('bell') + '</span> ' : '') + esc(dueText(c)) + '</span><span class="cmacts">' + acts + '</span></div>';
}
const doneLine = (list) => (list.length ? '<details class="cmdone"><summary>' + ic('checkc') + ' ' + list.length + ' done in the last 7 days</summary><div class="cmlist">' + list.map((c) => row(c, {})).join('') + '</div></details>' : '');

// ---------- the cards on the Today board ----------
// lead: a manager or director on their Today board; teamId: the team shown (a manager sees its agents' lists)
async function paint(teamId, lead) {
  const host = $('#cmHost'); if (!host) return;
  const N = S.nav.commit || { teams: [], self: false }, mgr = lead && N.teams.some((t) => t.id === +teamId);
  const [mine, team] = await Promise.all([N.self ? api('GET', '/api/commitments/mine').catch(() => null) : null, mgr ? api('GET', '/api/teams/' + teamId + '/commitments').catch(() => null) : null]);
  if (!$('#cmHost')) return;
  Object.assign(C, { mine, team, teamId: +teamId, lead }); commitAlertsSet(mine);   // keeps the alerts (app-planner.js) current
  let html = '';
  if (team) {
    const agents = team.agents, hand = agents.map((a) => ({ id: a.id, name: a.name })), all = agents.flatMap((a) => a.open), late = all.filter((c) => c.late).length;
    html += '<section class="card pad cmcard"><div class="between"><div><h2>Commitments' + helpLink('commitments') + '</h2><p class="sub">What each agent told a customer they’d do. Hand one to a teammate any time.</p></div><span class="muted" style="font-size:13px">' + all.length + ' open' + (late ? ' · ' + late + ' late' : '') + '</span></div>' +
      (agents.length ? agents.map((a) => '<div class="cmagent' + (a.open.some((c) => c.late) ? ' haslate' : '') + '"><span class="who">' + av(a.name, 'sm', a.id) + '<span><b>' + esc(a.name) + '</b><span class="cmcount">' + (a.open.length ? a.open.length + ' open' + (a.open.some((c) => c.late) ? ' · <span class="late">' + a.open.filter((c) => c.late).length + ' late</span>' : '') : 'Nothing open') + '</span>' +
        '<button class="linkbtn" data-act="cmAdd" data-user="' + a.id + '" data-name="' + esc(a.name) + '">' + ic('plus') + ' Add for ' + esc(a.name.split(' ')[0]) + '</button></span></span><div class="cmlist">' + a.open.map((c) => row({ ...c, agent: { id: a.id } }, { hand, done: true })).join('') + '</div></div>').join('')
        : emptyBlock('users', 'No agents on this team yet.')) + '</section>';
  }
  if (mine && mine.on) {
    html += '<section class="card pad cmcard"><div class="between"><div><h2>My commitments' + (team ? '' : helpLink('commitments')) + '</h2><p class="sub">' + (lead ? 'Yours alone. Hand one to ' + (S.me.role === 'director' ? 'a manager' : 'an agent') + ' when it’s theirs to do.' : 'What you told a customer you’d do. Your manager sees these too.') + '</p></div><button class="btn primary" data-act="cmAdd">' + ic('plus') + ' Add a commitment</button></div>' +
      (mine.open.length ? '<div class="cmlist">' + mine.open.map((c) => row(c, { hand: mine.handTo })).join('') + '</div>' : '<p class="empty">Nothing open. Add one when you tell a customer you’ll get back to them.</p>') + doneLine(mine.done) + '</section>';
  }
  host.innerHTML = html;
  // the team table's Commitments column (manager's Today, Table view)
  if (team) for (const td of document.querySelectorAll('td.cmcell')) { const a = team.agents.find((x) => x.id === +td.dataset.uid), n = a ? a.open.length : 0, l = a ? a.open.filter((c) => c.late).length : 0;
    td.innerHTML = n ? n + (l ? ' · <b class="cmlate">' + l + ' late</b>' : '') : '<span class="muted">–</span>'; }
}
// after a change: the list it's on, Home, or the Calendar (its My commitments layer)
const repaint = () => { commitAlertsLoad(); if ($('#cmHost')) return paint(C.teamId, C.lead); if (/^#\/(home|calendar)/.test(location.hash) || location.hash === '') window.CD.route(); };
const find = (id) => [...((C.mine && C.mine.open) || []), ...((C.mine && C.mine.done) || []), ...((C.team && C.team.agents.flatMap((a) => a.open)) || []), ...((S.homeCommit && S.homeCommit.open) || []), ...((S.calCommit && S.calCommit.open) || [])].find((c) => c.id === +id);

// ---------- adding and changing ----------
// a new one of your own starts with the alert you picked last time (this browser only)
const lastAlert = () => { try { const v = JSON.parse(localStorage.getItem('cd.cmAlert') || 'null'); if (v && typeof v === 'object') return v; } catch {} return { on: false, minutes: 0, sound: PL_SOUND() }; };
const PL_SOUND = () => { try { return localStorage.getItem('at.sound') || 'chime'; } catch { return 'chime'; } };
ACT.cmPlay = (b) => { audio(); playSound(b.closest('.cmalert').querySelector('select[name=sound]').value); };
CHANGE.cmSound = (el) => { audio(); playSound(el.value); };
const quick = () => { const m = C.mine || S.homeCommit || {}, out = [['In 1 hour', Date.now() + 3600e3]];
  if (m.shiftEnd) out.push(['Before my shift ends', m.shiftEnd - 15 * 60e3]);
  if (m.nextShift) out.push(['Start of my next shift', m.nextShift + 30 * 60e3]);
  else { const tz = Z().myTz(), t = Z().wallZ(tz, Date.now() + 86400e3).day; out.push(['Tomorrow morning', Z().atZ(tz, t, 9 * 60)]); }
  return out; };
const dtVal = (ms) => { const w = Z().wallZ(Z().myTz(), ms); return w.day + 'T' + String(Math.floor(w.min / 60)).padStart(2, '0') + ':' + String(w.min % 60).padStart(2, '0'); };
const dtMs = (v) => { const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(v || '')); return m ? Z().atZ(Z().myTz(), m[1], +m[2] * 60 + +m[3]) : null; };
// outages going on now on the Outage board, that a commitment can wait on ("When Email is fixed")
const outages = (forUser) => ((forUser ? C.team : C.mine || S.homeCommit) || {}).outages || [];
function form(c, forUser, forName) {
  const waitId = c && c.wait && !c.wait.fixed ? c.wait.id : '', O = outages(forUser || (c && c.agent && c.agent.id)).slice();
  if (c && c.wait && !c.wait.fixed && !O.some((o) => o.id === c.wait.id)) O.unshift({ id: c.wait.id, name: c.wait.name });
  const kind = c ? c.kind : 'call', due = c && c.due != null ? c.due : Date.now() + 3600e3, Q = c ? [] : quick(), al = c ? c.alert : forUser ? null : lastAlert().on ? lastAlert() : null;
  modal('<h2>' + (c ? 'Change the commitment' : forName ? 'Add a commitment for ' + esc(forName.split(' ')[0]) : 'Add a commitment') + '</h2><p class="sub">' + (forName ? 'It goes on ' + esc(forName.split(' ')[0]) + '’s list, marked as added by you. ' : 'Something you told a customer you’d do. ') + 'Don’t put phone numbers or names here; long numbers are blanked.</p>' +
    '<form data-form="cmSave" class="cmform"><input type="hidden" name="id" value="' + (c ? c.id : '') + '"><input type="hidden" name="user" value="' + (forUser || '') + '"><input type="hidden" name="kind" value="' + kind + '"><input type="hidden" name="waitOn" value="' + waitId + '">' +
    '<fieldset class="cmkinds"><legend>What ' + (forName ? 'they owe' : 'you owe') + '</legend>' + Object.entries(KIND).map(([k, [l, icn]]) => '<button type="button" class="cmkind' + (k === kind ? ' on' : '') + '" data-act="cmKind" data-k="' + k + '">' + ic(icn) + ' ' + (k === 'other' ? 'Something else' : l) + '</button>').join('') + '</fieldset>' +
    '<div class="row2"><label class="f">Ticket number<input name="ticket" maxlength="20" value="' + esc(c ? c.ticket : '') + '" autocomplete="off"></label><label class="f">Due<input type="datetime-local" name="due" step="60" value="' + dtVal(due) + '" data-change="cmDueIn"' + (waitId ? ' class="cmwaiting"' : '') + '></label></div>' +
    (Q.length || O.length ? '<div class="cmquick">' + Q.map(([l, ms]) => '<button type="button" class="btn sm" data-act="cmQuick" data-ms="' + ms + '">' + l + '</button>').join('') +
      O.slice(0, 3).map((o) => '<button type="button" class="btn sm cmwait' + (o.id === waitId ? ' on' : '') + '" data-act="cmWait" data-id="' + o.id + '">' + ic('alert') + ' When ' + esc(o.name) + ' is fixed</button>').join('') + '</div>' : '') +
    (O.length ? '<p class="fhelp cmwaithelp">“When … is fixed” waits on the Outage board: it’s due an hour after the outage is fixed.</p>' : '') +
    '<label class="f">Note<input name="note" maxlength="200" value="' + esc(c ? c.note : '') + '" placeholder="Confirm the refund posted" autocomplete="off"></label>' +
    '<label class="f">Account link<input name="account" type="url" maxlength="500" value="' + esc(c ? c.account : '') + '" placeholder="https://" autocomplete="off"><span class="fhelp">The customer’s account in your company’s system, so it’s one click away.</span></label>' +
    '<div class="f">Alert<div class="arow cmalert"><select name="alert" aria-label="When the alert rings"><option value="">No alert</option>' + CM_ALERT_TIMES.map(([m, l]) => '<option value="' + m + '"' + (al && al.minutes === m ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>' +
      '<select name="sound" data-change="cmSound" aria-label="Sound">' + soundOpts(al ? al.sound : lastAlert().sound) + '</select><button type="button" class="ibtn" data-act="cmPlay" aria-label="Play sound">' + ic('play') + '</button></div>' +
      '<span class="fhelp">' + (forName ? 'It rings for ' + esc(forName.split(' ')[0]) + ' ' : 'It rings ') + 'while CrewDesk is open in a browser tab, like a calendar alert.</span></div>' +
    '<p class="err" role="alert"></p><div class="acts">' + (c ? '<button type="button" class="btn danger" data-act="cmDel" data-id="' + c.id + '" style="margin-right:auto">Remove</button>' : '') + '<button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">' + (c ? 'Save' : 'Add') + '</button></div></form>');
}
ACT.cmAdd = (b) => form(null, b.dataset.user ? +b.dataset.user : null, b.dataset.name || '');
ACT.cmEdit = (b) => { const c = find(b.dataset.id); if (c) form(c); };
ACT.cmKind = (b) => { const f = b.closest('form'); f.elements.kind.value = b.dataset.k; f.querySelectorAll('.cmkind').forEach((x) => x.classList.toggle('on', x === b)); };
ACT.cmQuick = (b) => { const f = b.closest('form'); f.elements.due.value = dtVal(+b.dataset.ms); f.elements.waitOn.value = ''; f.elements.due.classList.remove('cmwaiting'); f.querySelectorAll('.cmquick .btn').forEach((x) => x.classList.toggle('on', x === b)); };
ACT.cmWait = (b) => { const f = b.closest('form'); f.elements.waitOn.value = b.dataset.id; f.elements.due.classList.add('cmwaiting'); f.querySelectorAll('.cmquick .btn').forEach((x) => x.classList.toggle('on', x === b)); };
CHANGE.cmDueIn = (el) => { const f = el.closest('form'); f.elements.waitOn.value = ''; el.classList.remove('cmwaiting'); f.querySelectorAll('.cmquick .btn').forEach((x) => x.classList.remove('on')); };   // a time typed in: no longer waiting
FORM.cmSave = async (d) => {
  const wait = d.waitOn ? +d.waitOn : null, due = wait ? null : dtMs(d.due); if (!wait && due == null) throw new Error('Pick when it’s due.');
  const alert = d.alert === '' ? null : { minutes: +d.alert, sound: d.sound };
  const body = { kind: d.kind, ticket: d.ticket, note: d.note, account: d.account, alert, ...(wait ? { waitOn: wait } : { due, waitOn: null }) };
  if (!d.user) try { localStorage.setItem('cd.cmAlert', JSON.stringify(alert ? { on: true, ...alert } : { on: false, minutes: 0, sound: d.sound })); } catch {}
  if (d.id) await api('PATCH', '/api/commitments/' + d.id, body); else await api('POST', '/api/commitments', { ...body, ...(d.user ? { userId: +d.user } : {}) });
  closeModal(); toast(d.id ? 'Saved.' : 'Added.'); repaint();
};
ACT.cmDone = async (b) => {
  const id = +b.dataset.id, undo = !!b.dataset.undo;
  await api('POST', '/api/commitments/' + id + '/done', undo ? { done: false } : {}); repaint();
  if (!undo) toast('Done.', { label: 'Undo', fn: async () => { await api('POST', '/api/commitments/' + id + '/done', { done: false }); repaint(); } });
};
ACT.cmDel = async (b) => {
  const id = +b.dataset.id; await api('DELETE', '/api/commitments/' + id); closeModal(); repaint();
  toast('Removed.', { label: 'Undo', fn: async () => { await api('POST', '/api/commitments/' + id + '/restore'); repaint(); } });
};
CHANGE.cmHand = async (el) => {
  const id = +el.dataset.id, to = +el.value; if (!to) return; const name = el.options[el.selectedIndex].textContent;
  try { await api('POST', '/api/commitments/' + id + '/hand', { userId: to }); } catch (e) { el.value = ''; return toast(e.message); }
  repaint(); toast('Handed to ' + name.split(' ')[0] + '.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/commitments/' + id + '/unhand'); repaint(); } catch (e) { toast(e.message); } } });
};
window.CDCOMMIT = { paint, dueText, repaint };
})();
