'use strict';
// Team pulse: how the team's week felt. The team's own manager sends it (by hand, or every week on a set day and time); its
// agents answer once from a strip in the Home greeting; the manager sees the answers without names and the 1 to 5 trend;
// the director sees each team's scores on Teams overview. Loaded when first needed (needJs('pulse')). The server
// (server/pulse.js) decides who sees and does what.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, ask, helpLink } = window.CD;
const P = { team: null, d: null, sel: null };
const FEEL = ['Rough', 'Not great', 'Okay', 'Good', 'Great'];
const Q = { well: 'What went well?', bad: 'What didn’t?', know: 'Anything your manager should know?' };
const COL = { well: ['checkc', 'What went well'], bad: ['alert', 'What didn’t'], know: ['chat', 'Anything your manager should know'] };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const when = (ms) => nice(zd(ms));
const score = (v) => (v == null ? '–' : v.toFixed(1));
// minutes after midnight as "2pm" / "2:30pm"
const hm = (m) => { const h = Math.floor(m / 60), mm = m % 60; return (h % 12 || 12) + (mm ? ':' + String(mm).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm'); };

// ---------- an agent: the strip in the Home greeting, and the form ----------
// the strip itself is built by Home (pulseStrip() in app-home.js, from GET /api/pulse/mine); its buttons open these
ACT.puAnswer = (el) => {
  const id = +el.dataset.id, from = el.dataset.from || '';
  modal('<h2>Team pulse</h2><p class="sub">' + (from ? 'From ' + esc(from) + '. ' : '') + 'Your name isn’t shown with your answers, and once you send them they can’t be changed. Every question is optional.</p>' +
    '<form data-form="puSend" class="pform"><input type="hidden" name="id" value="' + id + '">' +
    '<fieldset class="pfvs"><legend>How did this week feel?</legend>' + FEEL.map((l, i) => '<label class="pfv"><input type="radio" name="score" value="' + (i + 1) + '"><b>' + (i + 1) + '</b><span>' + l + '</span></label>').join('') + '</fieldset>' +
    Object.entries(Q).map(([k, l]) => '<label class="f">' + l + '<textarea name="' + k + '" rows="2" maxlength="1000"></textarea></label>').join('') +
    '<p class="err" role="alert"></p><div class="acts"><button type="button" class="btn" data-act="puSkip" data-id="' + id + '">Not this week</button><button class="btn primary">Send</button></div></form>');
  $('#modal .modal').focus();   // no number picked for them, not even a focus ring
};
const stripGone = () => { const s = $('.dpulse'); if (s) s.remove(); };
FORM.puSend = async (d) => {
  await api('POST', '/api/pulse/' + (+d.id) + '/answer', { score: d.score ? +d.score : null, well: d.well, bad: d.bad, know: d.know });
  closeModal(); stripGone(); toast('Thanks. Your answers are in.');
};
ACT.puSkip = async (el) => {
  const id = +el.dataset.id;
  await api('POST', '/api/pulse/' + id + '/skip');
  closeModal(); const s = $('.dpulse'), html = s ? s.outerHTML : null; stripGone();
  toast('Skipped this week’s pulse.', { label: 'Undo', fn: async () => {
    try { await api('POST', '/api/pulse/' + id + '/unskip'); const at = $('.dhero .tdsumrow') || $('.dhero .dhead'); if (html && at && !$('.dpulse')) at.insertAdjacentHTML('afterend', html); }
    catch (e) { toast(e.message); }
  } });
};

// ---------- the team's manager ----------
const chart = (pulses, w) => {
  const pts = pulses.filter((p) => p.avg != null).slice(0, 12).reverse(); if (pts.length < 2) return '';
  const h = 200, L = 34, R = 14, T = 14, B = 26, x = (i) => L + (i * (w - L - R)) / (pts.length - 1), y = (v) => T + ((5 - v) * (h - T - B)) / 4;
  const grid = [1, 2, 3, 4, 5].map((v) => '<line x1="' + L + '" x2="' + (w - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="pgr"/><text x="' + (L - 10) + '" y="' + (y(v) + 4) + '" class="pax" text-anchor="end">' + v + '</text>').join('');
  const line = '<polyline class="pline" points="' + pts.map((p, i) => x(i).toFixed(1) + ',' + y(p.avg).toFixed(1)).join(' ') + '"/>';
  const dots = pts.map((p, i) => '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p.avg).toFixed(1) + '" r="' + (i === pts.length - 1 ? 5 : 3.5) + '" class="pdot' + (i === pts.length - 1 ? ' last' : '') + '"><title>' + esc(when(p.sentAt)) + ': ' + score(p.avg) + '</title></circle>' +
    '<text x="' + x(i).toFixed(1) + '" y="' + (h - 6) + '" class="pax" text-anchor="' + (i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle') + '">' + esc(MON[zd(p.sentAt).getMonth()] + ' ' + zd(p.sentAt).getDate()) + '</text>').join('');
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" class="pchart" role="img" aria-label="How the weeks felt, 1 rough to 5 great">' + grid + line + dots + '</svg>';
};
const dist = (d) => { const mx = Math.max(1, ...d); return '<div class="pdist" aria-label="How many picked each number">' + d.map((n, i) => '<span title="' + n + ' picked ' + (i + 1) + '"><i style="height:' + Math.max(3, Math.round((40 * n) / mx)) + 'px"></i>' + (i + 1) + '</span>').join('') + '</div>'; };
const detailCard = (p) => {
  if (!p) return '';
  const cols = Object.entries(COL).map(([k, [icn, l]]) => '<div class="pcol"><h3>' + ic(icn) + ' ' + l + '</h3>' + (p.answers[k].length ? '<ul>' + p.answers[k].map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '<p class="empty">Nothing here.</p>') + '</div>').join('');
  return '<section class="card pad" id="puDetail"><div class="between" style="align-items:flex-start"><div><h2>' + esc(when(p.sentAt)) + (p.open ? ' <span class="pill sm">Open</span>' : '') + '</h2><p class="sub">' + p.answered + ' of ' + p.asked + ' answered' + (p.skipped ? ' · ' + p.skipped + ' skipped' : '') + (p.avg != null ? ' · ' + score(p.avg) + ' of 5' : '') + '</p></div>' + (p.avg != null ? dist(p.dist) : '') + '</div>' +
    (p.answered ? '<div class="pcols">' + cols + '</div>' : emptyBlock('activity', p.open ? 'No answers yet. They show here as they come in, without names.' : 'Nobody answered this one.')) + '</section>';
};
function paint() {
  const D = P.d, last = D.pulses[0], open = last && last.open;
  const avg8 = (() => { const v = D.pulses.slice(0, 8).filter((p) => p.avg != null); return v.length ? v.reduce((n, p) => n + p.avg, 0) / v.length : null; })();
  const prev = D.pulses.slice(1).find((p) => p.avg != null), diff = last && last.avg != null && prev ? Math.round((last.avg - prev.avg) * 10) / 10 : null;
  const zone = D.sameZone ? '' : ' (the team’s time zone)';
  const sched = '<label class="pusched">Sends<select data-change="puSched" id="puDay" aria-label="Day the pulse goes out"><option value="">By hand only</option>' + DAYS.map((d, i) => '<option value="' + i + '"' + (D.schedule && D.schedule.weekday === i ? ' selected' : '') + '>Every ' + d + '</option>').join('') + '</select>' +
    (D.schedule ? '<select data-change="puSched" id="puTime" aria-label="Time the pulse goes out">' + Array.from({ length: 48 }, (_, k) => k * 30).map((m) => '<option value="' + m + '"' + (D.schedule.minute === m ? ' selected' : '') + '>at ' + hm(m) + '</option>').join('') + '</select>' : '') + '</label>';
  shell('attendance', '<a href="#/attendance" style="font-size:13px;text-decoration:none" class="noprint">← Team overview</a>' +
    '<header class="between"><div><h1>Team pulse' + helpLink('team-pulse') + '</h1><p class="sub">' + esc(D.team.name) + ' · answers never show who wrote them</p></div>' +
      '<div class="row noprint" style="gap:8px;align-items:center">' + sched + '<button class="btn primary" data-act="puSendNow">' + ic('send') + ' Send pulse now</button></div></header>' +
    (D.pulses.length ? '<section class="stats" style="--n:4">' +
        stat('Latest pulse', last.avg != null ? score(last.avg) + ' <small class="muted">of 5</small>' : '–', esc(when(last.sentAt)) + (diff ? ' · ' + (diff > 0 ? 'up ' : 'down ') + Math.abs(diff).toFixed(1) : '') + (open ? ' · open' : '')) +
        stat('Answered', last.answered + ' of ' + last.asked, esc(when(last.sentAt))) +
        stat('Last 8 pulses', avg8 != null ? score(avg8) : '–', 'average') +
        stat('Next pulse', D.next ? esc(when(D.next)) : 'By hand', D.next ? 'at ' + timeOf(zd(D.next)) + ', on its own' + zone : 'Pick a day to send it every week') + '</section>' +
      '<section class="card pad"><div class="between"><h2>How the weeks felt</h2><span class="muted" style="font-size:13px">1 rough · 5 great</span></div><div id="puChart"></div></section>' +
      '<div id="puDetailWrap">' + detailCard(P.sel) + '</div>' +
      (D.pulses.length > 1 ? '<section class="card pad"><h2>All pulses</h2><div class="plist">' + D.pulses.map((p) => '<div class="prow' + (P.sel && P.sel.id === p.id ? ' on' : '') + '"><b>' + esc(when(p.sentAt)) + (p.how === 'schedule' ? '' : ' <span class="muted">(sent by hand)</span>') + '</b><span>' + (p.avg != null ? score(p.avg) + ' of 5' : '–') + '</span><span class="muted">' + p.answered + ' of ' + p.asked + ' answered</span><span class="r"><button class="linkbtn" data-act="puOpen" data-id="' + p.id + '">' + (P.sel && P.sel.id === p.id ? 'Showing' : 'View') + '</button></span></div>').join('') + '</div></section>' : '')
    : '<section class="card pad">' + emptyBlock('activity', 'No pulses yet. <b>Send pulse now</b> asks your ' + D.agents + ' agent' + (D.agents === 1 ? '' : 's') + ' how their week felt, or pick a day to send it every week. Answers never show who wrote them.') + '</section>'));
  const c = $('#puChart'); if (c) { const svg = chart(D.pulses, Math.max(320, Math.floor(c.clientWidth))); c.innerHTML = svg || '<p class="empty">The trend shows once two pulses have scores.</p>'; }
}
async function view(teamId) {
  try { P.d = await api('GET', '/api/teams/' + (+teamId) + '/pulse'); }
  catch (e) { return shell('attendance', '<a href="#/attendance" style="font-size:13px;text-decoration:none">← Team overview</a><header><h1>Team pulse</h1></header><div class="card pad">' + emptyBlock('lock', 'Team pulse is for the team’s own manager.') + '</div>'); }
  P.team = +teamId; P.sel = P.d.latest; paint();
}
ACT.puOpen = async (el) => { P.sel = await api('GET', '/api/teams/' + P.team + '/pulse/' + (+el.dataset.id)); paint(); const d = $('#puDetail'); if (d) d.scrollIntoView({ block: 'nearest' }); };
ACT.puSendNow = async () => {
  const last = P.d.pulses[0];
  if (!P.d.agents) return toast('There’s nobody to ask yet: add agents with a sign-in to the team first.');
  if (!(await ask('Send a Team pulse to ' + P.d.agents + ' agent' + (P.d.agents === 1 ? '' : 's') + ' now? ' + (last && last.open ? 'This closes the one from ' + when(last.sentAt) + '. ' : '') + 'It shows in their Home greeting for a week.', 'Send'))) return;
  P.d = await api('POST', '/api/teams/' + P.team + '/pulse/send'); P.sel = P.d.latest; paint(); toast('Pulse sent.');
};
CHANGE.puSched = async () => {
  const day = $('#puDay').value, t = $('#puTime');
  P.d = await api('PUT', '/api/teams/' + P.team + '/pulse/schedule', { weekday: day === '' ? null : +day, minute: t ? +t.value : 840 });
  P.sel = P.sel && P.d.pulses.some((p) => p.id === P.sel.id) ? P.sel : P.d.latest; paint();
  toast(P.d.schedule ? 'It goes out every ' + DAYS[P.d.schedule.weekday] + ' at ' + hm(P.d.schedule.minute) + '.' : 'It goes out only when you send it.');
};

// ---------- the director: each team's scores (never the answers), on Teams overview ----------
const spark = (tr) => { const v = tr.filter((p) => p.avg != null); if (v.length < 2) return ''; const w = 160, h = 34;
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" class="pspark" aria-hidden="true"><polyline class="pline" points="' + v.map((p, i) => (6 + (i * (w - 12)) / (v.length - 1)).toFixed(1) + ',' + (h - 4 - ((p.avg - 1) * (h - 8)) / 4).toFixed(1)).join(' ') + '"/></svg>'; };
const dirCard = (teams) => '<section class="card pad" id="puDir"><div class="between"><h2>Team pulse</h2><span class="muted" style="font-size:13px">Last 8 pulses, 1 rough · 5 great. The written answers stay with each team’s manager.</span></div><div class="plist">' +
  teams.map((t) => '<div class="prow"><b>' + esc(t.name) + '</b><span>' + (t.latest.avg != null ? score(t.latest.avg) + ' of 5' : '–') + '</span><span class="muted">' + t.latest.answered + ' of ' + t.latest.asked + ' answered · ' + esc(when(t.latest.sentAt)) + '</span><span class="r">' + spark(t.trend) + '</span></div>').join('') + '</div></section>';

window.CDPULSE = { view, dirCard };
})();
