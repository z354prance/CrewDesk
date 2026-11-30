'use strict';
// The planner: personal calendar, personal notes and alerts.
// Part of the front end; shares names with the other app*.js files (see app.js).
// ---------- planner: personal calendar, notes and alerts ----------
// Everything here is private to the signed-in person (the server only ever returns their own rows).
const SOUND_NAMES = ['chime', 'bell', 'marimba', 'ping', 'doorbell', 'harp', 'kalimba', 'sonar', 'twinkle', 'cuckoo', 'gong', 'woodblock', 'fanfare', 'beep', 'digital', 'alarm', 'none'];   // same list as server/sounds.js
const soundLabel = (s) => (s === 'none' ? 'Silent' : s[0].toUpperCase() + s.slice(1));
const ALERT_TIMES = [[0, 'At time of event'], [5, '5 minutes before'], [10, '10 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [120, '2 hours before'], [1440, '1 day before'], [2880, '2 days before'], [10080, '1 week before']];
const UNIT = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' };
const tfmt = (t) => { if (!t) return ''; let [h, m] = t.split(':').map(Number); const ap = h < 12 ? 'am' : 'pm'; h = h % 12 || 12; return m ? h + ':' + pad(m) + ap : h + ap; };
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const PL = { cview: ['week', 'list', 'year'].includes(lsGet('at.calView', 'month')) ? lsGet('at.calView', 'month') : 'month', month: null, sel: null, data: null, ev: null, nq: '', notes: [], folders: [], fview: 'all', cur: null, preview: false, saveTimer: null, dayTimer: null, sound: lsGet('at.sound', 'chime') };

// --- sounds (made in the browser, no audio files) ---
let actx = null;
function audio() {
  if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; actx = new C(); }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
const soundReady = () => !!actx && actx.state === 'running';
['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, () => { audio(); setTimeout(() => { const h = $('#soundHint'); if (h) h.hidden = soundReady(); }, 60); }, { passive: true }));
function tone(c, t, f, dur, o) {
  o = Object.assign({ type: 'sine', vol: 0.25, attack: 0.01 }, o);
  const osc = c.createOscillator(), g = c.createGain();
  osc.type = o.type; osc.frequency.setValueAtTime(f, t); if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.slide || dur));   // o.to: glide to another pitch
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(o.vol, t + o.attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(c.destination); osc.start(t); osc.stop(t + dur + 0.05);
}
function playSound(name) {
  const c = audio(); if (!c || name === 'none') return 0;
  const t = c.currentTime + 0.03;
  switch (name) {
    case 'chime': tone(c, t, 1046.5, 1.2); tone(c, t + 0.25, 784, 1.6); return 2;
    case 'bell': [1, 2.76, 5.4, 8.93].forEach((m, i) => tone(c, t, 523 * m, 2.5 / (i + 1), { vol: 0.22 / (i + 1) })); return 2.5;
    case 'marimba': [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, t + i * 0.12, f, 0.45, { type: 'triangle', vol: 0.3 })); return 1;
    case 'beep': for (let i = 0; i < 3; i++) tone(c, t + i * 0.3, 1000, 0.18, { type: 'square', vol: 0.08, attack: 0.005 }); return 1;
    case 'digital': for (let r = 0; r < 2; r++) for (let i = 0; i < 4; i++) tone(c, t + r * 0.7 + i * 0.1, 2093, 0.06, { type: 'square', vol: 0.06, attack: 0.002 }); return 1.5;
    case 'ping': tone(c, t, 1568, 1.4, { vol: 0.22 }); tone(c, t, 3136, 0.5, { vol: 0.05 }); return 1.5;
    case 'doorbell': tone(c, t, 659.25, 1.4, { vol: 0.28 }); tone(c, t + 0.45, 523.25, 1.8, { vol: 0.28 }); return 2.3;
    case 'harp': [392, 493.88, 587.33, 783.99, 987.77, 1174.66].forEach((f, i) => tone(c, t + i * 0.07, f, 1.4, { type: 'triangle', vol: 0.16 })); return 1.8;
    case 'kalimba': [[1318.5, 0], [987.77, 0.16], [1174.66, 0.32], [1567.98, 0.56]].forEach(([f, d]) => { tone(c, t + d, f, 0.6, { vol: 0.24, attack: 0.003 }); tone(c, t + d, f * 3, 0.15, { vol: 0.04, attack: 0.002 }); }); return 1.2;
    case 'sonar': [0, 0.55, 1.1].forEach((d, i) => tone(c, t + d, 1200, 1.2, { vol: 0.22 / (i + 1), to: 1150, slide: 0.4 })); return 2.3;
    case 'twinkle': [2093, 2637, 3136, 2349.3, 2793.8, 3520].forEach((f, i) => tone(c, t + i * 0.09 + (i % 2) * 0.03, f, 0.5, { vol: 0.09, attack: 0.003 })); return 1.1;
    case 'cuckoo': for (let r = 0; r < 2; r++) { tone(c, t + r * 0.7, 784, 0.32, { vol: 0.25, attack: 0.02 }); tone(c, t + r * 0.7 + 0.3, 622.25, 0.4, { vol: 0.25, attack: 0.02 }); } return 1.5;
    case 'gong': [1, 1.48, 2.02, 2.69, 3.4].forEach((m, i) => tone(c, t, 110 * m, 3.2 / (1 + i * 0.4), { vol: 0.2 / (i + 1), attack: 0.03 })); return 3;
    case 'woodblock': [0, 0.18, 0.36, 0.72, 0.9].forEach((d) => tone(c, t + d, 1100, 0.08, { type: 'triangle', vol: 0.3, attack: 0.001, to: 700, slide: 0.05 })); return 1.1;
    case 'fanfare': [[523.25, 0, 0.18], [659.25, 0.2, 0.18], [783.99, 0.4, 0.18], [1046.5, 0.6, 0.7]].forEach(([f, d, l]) => { tone(c, t + d, f, l, { type: 'sawtooth', vol: 0.06, attack: 0.02 }); tone(c, t + d, f, l, { type: 'triangle', vol: 0.12, attack: 0.02 }); }); return 1.4;
    case 'alarm': for (let i = 0; i < 8; i++) tone(c, t + i * 0.25, i % 2 ? 880 : 660, 0.22, { type: 'sawtooth', vol: 0.09, attack: 0.005 }); return 2;
  }
  return 0;
}
const soundOpts = (sel) => SOUND_NAMES.map((s) => '<option value="' + s + '"' + (s === sel ? ' selected' : '') + '>' + soundLabel(s) + '</option>').join('');

// --- alert engine: runs on every page while signed in ---
const ALLDAY_AT = '09:00';   // all-day events alert at 9am
let alertEvents = [], alertCats = [], alertTimers = null, fired = {};
try { fired = JSON.parse(lsGet('at.fired', '{}')) || {}; } catch { fired = {}; }
function saveFired() { const cut = Date.now() - 3 * 86400e3; for (const k in fired) if (fired[k] < cut) delete fired[k]; lsSet('at.fired', JSON.stringify(fired)); }
async function refreshAlerts() {
  if (!S.me || S.me.mustChange) return;
  try { const d = await api('GET', '/api/cal?from=' + iso(addDays(todayD(), -1)) + '&to=' + iso(addDays(todayD(), 29))); alertEvents = d.events; alertCats = d.categories || []; } catch {}
}
const evStart = (ev) => { const [h, m] = (ev.start_time || ALLDAY_AT).split(':').map(Number), d = parse(ev.occurs); d.setHours(h, m, 0, 0); return d; };
function checkAlerts() {
  if (!S.me) return;
  const t = nowZ().getTime();   // event times are clock times in their own zone
  for (const ev of alertEvents) {
    if (ev.end_date && ev.occurs !== ev.date) continue;   // several-day events alert on their first day only
    const st = evStart(ev).getTime();
    (ev.alerts || []).forEach((a) => {
      const at = st - a.minutes * 60e3, key = ev.id + '|' + ev.occurs + '|' + a.minutes;
      if (t >= at && t - at < 15 * 60e3 && !fired[key]) { fired[key] = t; saveFired(); ring(ev, a); }
    });
  }
}
// --- the status nudge: when one of your own events (or an invite you accepted) starts, offer the status you picked for it
// in the event ("Suggest a status"); when it ends, offer Available again, only if you took the first offer and are still on it.
// Events with no status picked never ask. Only with Team status on, never while Offline. It never sets your status by itself
// (agents always set their own), and it makes no sound.
const NUDGE_WINDOW = 5 * 60e3;
function checkNudge() {
  const me = window.CDSTATUS && window.CDSTATUS.me && window.CDSTATUS.me(); if (!S.me || !me || !me.on || !me.current) return;
  const avail = me.types.find((x) => x.base === 'available');
  const t = nowZ().getTime();
  for (const ev of alertEvents) {
    if (!ev.start_time || !ev.end_time || ev.end_date || (ev.source && /^schedule:/.test(ev.source))) continue;   // timed, same-day, not a shift
    if (typeof ev.id !== 'number' && !(ev.invite && ev.invite.answer === 'yes')) continue;   // your own, or an invite you accepted
    const st = evStart(ev).getTime(), en = st + (tmin(ev.end_time) - tmin(ev.start_time)) * 60e3, key = 'nudge|' + ev.id + '|' + ev.occurs;
    const pick = ev.status_id && me.types.find((x) => x.id === ev.status_id); if (en <= st || !pick) continue;
    if (t >= st && t - st < NUDGE_WINDOW && !fired[key] && me.current.id !== pick.id && me.current.base !== 'offline') { fired[key] = t; saveFired(); nudgeCard(ev, 'start', pick); }
    else if (avail && pick.id !== avail.id && t >= en && t - en < NUDGE_WINDOW && fired[key + '|set'] && !fired[key + '|end'] && me.current.id === pick.id) { fired[key + '|end'] = t; saveFired(); nudgeCard(ev, 'end', avail); }
  }
}
function nudgeCard(ev, when, type) {
  let box = $('#ring'); if (!box) { box = document.createElement('div'); box.id = 'ring'; box.setAttribute('aria-live', 'assertive'); document.body.appendChild(box); }
  const card = document.createElement('div'); card.className = 'ringcard nudge';
  card.innerHTML = '<div class="muted" style="font-size:12px">' + ic('status') + ' Your status</div><b>' + esc(ev.title) + (when === 'start' ? ' is starting.' : ' is over.') + '</b><div class="muted">Set ' + esc(type.name) + '?</div>' +
    '<div class="acts"><button class="btn sm" data-r="no">Not now</button>' + (when === 'start' && ev.link ? '<a class="btn sm" data-r="join" href="' + esc(ev.link) + '" target="_blank" rel="noopener noreferrer">' + ic('link') + ' Join</a>' : '') + '<button class="btn sm primary" data-r="set">Set ' + esc(type.name) + '</button></div>';
  box.appendChild(card);
  const gone = setTimeout(() => card.remove(), NUDGE_WINDOW + 60e3);
  card.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-r]'); if (!b) return; clearTimeout(gone); card.remove();
    if (b.dataset.r !== 'set') return;
    try {
      await api('PUT', '/api/status/me', { typeId: type.id });
      if (when === 'start') { fired['nudge|' + ev.id + '|' + ev.occurs + '|set'] = Date.now(); saveFired(); }
      if (window.CDSTATUS.refresh) await window.CDSTATUS.refresh();
      toast('You’re ' + type.name + '.');
    } catch (err) { toast(err.message); }
  });
}
// --- Commitments' alerts (commitments.js sets them): the same card and sounds as the calendar's, for whoever's list it's on ---
const CM_ALERT_TIMES = [[0, 'When it’s due'], [5, '5 minutes before'], [10, '10 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [120, '2 hours before']];
let alertCommits = [];
const commitAlertsSet = (r) => { if (r && r.open) alertCommits = r.open.filter((c) => c.alert); };
async function commitAlertsLoad() { if (!S.me || !S.nav || !S.nav.commit || !S.nav.commit.self) return; try { commitAlertsSet(await api('GET', '/api/commitments/mine')); } catch {} }
function checkCommitAlerts() {
  const t = Date.now();   // due times are moments, not clock times
  for (const c of alertCommits) {
    if (c.wait && !c.wait.fixed) continue;   // waiting on an outage: it rings when the outage is fixed
    const at = c.wait ? c.wait.fixed : c.due - c.alert.minutes * 60e3, key = c.wait ? 'cmw|' + c.id + '|' + c.wait.fixed : 'cm|' + c.id + '|' + c.due + '|' + c.alert.minutes;
    if (t >= at && t - at < 15 * 60e3 && !fired[key]) { fired[key] = t; saveFired(); cmRing(c); }
  }
}
const CM_KIND = { call: 'Call back', email: 'Email back', other: 'Follow up' };
function cmRing(c) {
  let box = $('#ring'); if (!box) { box = document.createElement('div'); box.id = 'ring'; box.setAttribute('aria-live', 'assertive'); document.body.appendChild(box); }
  const what = CM_KIND[c.kind] + (c.ticket ? ' · ticket ' + c.ticket : ''), d = zd(c.due), mins = Math.round((c.due - Date.now()) / 60e3);
  const when = (mins > 0 ? 'Due in ' + (mins < 60 ? mins + ' min' : Math.round(mins / 60) + ' hr') + ' · ' : 'Due now · ') + timeOf(d), sound = c.alert.sound;
  const card = document.createElement('div'); card.className = 'ringcard';
  card.innerHTML = '<div class="muted" style="font-size:12px">' + ic('checkc') + ' Commitment' + (c.wait && c.wait.fixed ? ' · ' + esc(c.wait.name) + ' is fixed' : '') + '</div><b>' + esc(what) + '</b>' + (c.note ? '<div>' + esc(c.note) + '</div>' : '') + (c.account ? '<a class="cmacct" href="' + esc(c.account) + '" target="_blank" rel="noopener noreferrer">' + ic('link') + ' Open the account</a>' : '') + '<div class="muted">' + esc(when) + '</div>' + (sound !== 'none' && !soundReady() ? '<div class="muted" style="font-size:12px">Click anywhere to hear the alert sound.</div>' : '') +
    '<div class="acts"><button class="btn sm" data-r="snooze">Snooze 5 min</button><button class="btn sm" data-r="done">Done</button><button class="btn sm primary" data-r="ok">Dismiss</button></div>';
  box.appendChild(card);
  let plays = 0; const max = sound === 'alarm' ? 40 : 3, began = Date.now();
  const loop = () => { if (!card.isConnected || plays >= max || Date.now() - began > 15 * 60e3) return; let s = 0; if (soundReady()) { plays++; s = playSound(sound); } card._t = setTimeout(loop, (s + 1.5) * 1000); };
  loop();
  card.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-r]'); if (!b) return; clearTimeout(card._t); card.remove(); tabTitle();
    if (b.dataset.r === 'snooze') setTimeout(() => { if (alertCommits.some((x) => x.id === c.id)) cmRing(c); }, 5 * 60e3);
    if (b.dataset.r === 'done') { try { await api('POST', '/api/commitments/' + c.id + '/done', {}); alertCommits = alertCommits.filter((x) => x.id !== c.id); toast('Done.', { label: 'Undo', fn: async () => { await api('POST', '/api/commitments/' + c.id + '/done', { done: false }); commitAlertsLoad(); } }); if (window.CDCOMMIT) window.CDCOMMIT.repaint(); } catch (err) { toast(err.message); } }
  });
  if ('Notification' in window && Notification.permission === 'granted' && (document.hidden || !document.hasFocus())) {
    try { const n = new Notification(what, { body: when, tag: 'cm' + c.id, requireInteraction: true }); n.onclick = () => { window.focus(); n.close(); }; } catch {}
  }
  document.title = 'Due: ' + what;
}
// --- timers: each person's own countdowns (the Timers card on Home). They ring on any page while CrewDesk is open. ---
const TM = { list: [], skew: 0, rung: new Set() };
const timersSet = (r) => { if (r && r.timers) { TM.list = r.timers; TM.skew = Date.now() - r.now; } return TM.list; };
const timerLeft = (t) => (t.endsAt ? t.endsAt - (Date.now() - TM.skew) : t.leftMs);
const timerClock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return (h ? h + ':' + pad(m) : m) + ':' + pad(s % 60); };
const timerLen = (secs) => { const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60; return [h && h + ' hr', m && m + ' min', s && s + ' sec'].filter(Boolean).join(' '); };
async function timersLoad() { if (!S.me || S.me.mustChange) return; try { timersSet(await api('GET', '/api/me/timers')); } catch {} }
function timerRing(t) {
  let box = $('#ring'); if (!box) { box = document.createElement('div'); box.id = 'ring'; box.setAttribute('aria-live', 'assertive'); document.body.appendChild(box); }
  const card = document.createElement('div'); card.className = 'ringcard tmring'; card.dataset.tm = t.id;
  card.innerHTML = '<div class="muted" style="font-size:12px">' + ic('hourglass') + ' Timer done</div><b>' + esc(t.name) + '</b><div class="muted">' + timerLen(t.secs) + '</div>' + (!soundReady() ? '<div class="muted" style="font-size:12px">Click anywhere to hear the alarm.</div>' : '') +
    '<div class="acts"><button class="btn sm" data-r="again">Start again</button><button class="btn sm primary" data-r="ok">Dismiss</button></div>';
  box.appendChild(card);
  // the alarm repeats until it's answered (15 minutes at most); if the browser hasn't allowed sound yet, it waits for the first click
  const began = Date.now(), loop = () => { if (!card.isConnected || Date.now() - began > 15 * 60e3) return; let d = 0; if (soundReady()) d = playSound('alarm'); card._t = setTimeout(loop, (d + 1.5) * 1000); };
  loop();
  card.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-r]'); if (!b) return; clearTimeout(card._t); card.remove(); tabTitle();
    try { timersSet(await api('PATCH', '/api/me/timers/' + t.id, { action: 'reset' })); if (b.dataset.r === 'again') timersSet(await api('PATCH', '/api/me/timers/' + t.id, { action: 'start' })); } catch {}
    timersPaint();
  });
  document.title = 'Timer done: ' + t.name;
}
function timersTick() {
  if (!S.me) return;
  for (const t of TM.list) {
    const left = timerLeft(t), done = !!t.endsAt && left <= 0, key = t.id + ':' + t.endsAt;
    document.querySelectorAll('[data-timer="' + t.id + '"]').forEach((el) => {
      const c = el.querySelector('.tmclock'), b = el.querySelector('.tmbar i'); if (c) c.textContent = done ? 'Done' : timerClock(left);
      el.classList.toggle('done', done); el.classList.toggle('run', !!t.endsAt && !done); if (b) b.style.width = Math.max(0, Math.min(100, 100 - (left / (t.secs * 1000)) * 100)) + '%';
    });
    if (done && !TM.rung.has(key) && left > -12 * 3600e3) { TM.rung.add(key); if (!document.querySelector('.tmring[data-tm="' + t.id + '"]')) timerRing(t); }   // one that ended long ago just shows Done
  }
}
setInterval(timersTick, 500);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') timersLoad().then(timersPaint); });
function timersCard() {
  const row = (t) => { const left = timerLeft(t), done = !!t.endsAt && left <= 0, run = !!t.endsAt && !done, fresh = !t.endsAt && t.leftMs >= t.secs * 1000;
    return '<div class="tmrow' + (done ? ' done' : run ? ' run' : '') + '" data-timer="' + t.id + '"><span class="tmname"><b>' + esc(t.name) + '</b><small>' + timerLen(t.secs) + '</small></span><span class="tmclock">' + (done ? 'Done' : timerClock(left)) + '</span>' +
      '<span class="tmacts">' + (done ? '<button class="btn sm primary" data-act="tmDo" data-a="reset" data-id="' + t.id + '">Dismiss</button>' : run ? '<button class="btn sm" data-act="tmDo" data-a="pause" data-id="' + t.id + '">Pause</button>' : '<button class="btn sm primary" data-act="tmDo" data-a="start" data-id="' + t.id + '">' + (fresh ? 'Start' : 'Resume') + '</button>') +
      (!done && !fresh ? '<button class="btn sm" data-act="tmDo" data-a="reset" data-id="' + t.id + '">Reset</button>' : '') + '<button class="ibtn" data-act="tmEdit" data-id="' + t.id + '" aria-label="Change this timer" title="Change this timer">' + ic('pencil') + '</button></span>' +
      '<span class="tmbar"><i style="width:' + Math.max(0, Math.min(100, 100 - (left / (t.secs * 1000)) * 100)) + '%"></i></span></div>'; };
  return '<section class="card pad dash dtimers"><div class="between"><h2>Timers</h2><button class="linkbtn dashlink" data-act="tmEdit" data-id="">' + ic('plus') + ' New timer</button></div>' +
    (TM.list.length ? TM.list.map(row).join('') : '<p class="sub" style="margin:0">No timers yet. Add one for a break, a callback, or anything you want a nudge for. The alarm rings while CrewDesk is open in a tab.</p>') + '</section>';
}
function timersPaint() { document.querySelectorAll('.dtimers').forEach((el) => { el.outerHTML = timersCard(); }); }
ACT.tmDo = async (b) => {
  try { timersSet(await api('PATCH', '/api/me/timers/' + b.dataset.id, { action: b.dataset.a })); audio(); const c = document.querySelector('.tmring[data-tm="' + b.dataset.id + '"]'); if (c && b.dataset.a === 'reset') { clearTimeout(c._t); c.remove(); tabTitle(); } timersPaint(); } catch (e) { toast(e.message); }
};
ACT.tmEdit = (b) => {
  const t = TM.list.find((x) => x.id === +b.dataset.id) || null, secs = t ? t.secs : 15 * 60;
  modal('<h2>' + (t ? 'Change timer' : 'New timer') + '</h2><form data-form="tmSave"><input type="hidden" name="id" value="' + (t ? t.id : '') + '">' +
    '<label class="f">Name<input name="name" maxlength="40" placeholder="Break, callback, tea…" value="' + esc(t ? t.name : '') + '"></label>' +
    '<div class="row"><label class="f">Hours<input type="number" name="h" min="0" max="24" value="' + Math.floor(secs / 3600) + '"></label><label class="f">Minutes<input type="number" name="m" min="0" max="59" value="' + Math.floor((secs % 3600) / 60) + '"></label><label class="f">Seconds<input type="number" name="s" min="0" max="59" value="' + (secs % 60) + '"></label></div>' +
    '<div class="row tmquick" style="gap:6px">' + [5, 10, 15, 30, 60].map((m) => '<button type="button" class="btn sm" data-act="tmQuick" data-m="' + m + '">' + (m === 60 ? '1 hr' : m + ' min') + '</button>').join('') + '</div>' +
    (t ? '' : '<label class="nicb" style="margin-top:12px"><input type="checkbox" name="start" checked> Start it right away</label>') + '<div class="err"></div>' +
    '<div class="acts" style="justify-content:space-between">' + (t ? '<button type="button" class="btn danger" data-act="tmDel" data-id="' + t.id + '">Remove</button>' : '<span></span>') + '<span><button type="button" class="btn" data-act="closeModal">Cancel</button> <button class="btn primary" type="submit">Save</button></span></div></form>');
};
ACT.tmQuick = (b) => { const f = b.closest('form'), m = +b.dataset.m; f.elements.h.value = Math.floor(m / 60); f.elements.m.value = m % 60; f.elements.s.value = 0; };
FORM.tmSave = async (d) => {
  const secs = (+d.h || 0) * 3600 + (+d.m || 0) * 60 + (+d.s || 0); if (secs < 5) throw new Error('Set a length of at least 5 seconds.');
  const old = d.id ? TM.list.find((x) => x.id === +d.id) : null;
  timersSet(d.id ? await api('PATCH', '/api/me/timers/' + d.id, old && old.secs === secs ? { name: d.name } : { name: d.name, secs }) : await api('POST', '/api/me/timers', { name: d.name, secs, start: !!d.start }));
  audio(); closeModal(); timersPaint();
};
ACT.tmDel = async (b) => {
  const t = TM.list.find((x) => x.id === +b.dataset.id); if (!t) return;
  timersSet(await api('DELETE', '/api/me/timers/' + t.id)); closeModal(); timersPaint();
  toast('“' + t.name + '” removed.', { label: 'Undo', fn: async () => { try { timersSet(await api('POST', '/api/me/timers', { name: t.name, secs: t.secs })); timersPaint(); } catch (e) { toast(e.message); } } });
};
function startAlerts() {
  if (alertTimers) return;
  refreshAlerts().then(checkAlerts); timersLoad();
  alertTimers = [setInterval(checkAlerts, 15e3), setInterval(checkNudge, 15e3), setInterval(refreshAlerts, 5 * 60e3), setInterval(checkCommitAlerts, 15e3), setInterval(commitAlertsLoad, 5 * 60e3)];
}
function whenText(ev) {
  const st = evStart(ev), mins = Math.round((st - nowZ().getTime()) / 60e3), at = ev.start_time ? tfmt(ev.start_time) : 'all day';
  if (mins <= 0) return ev.start_time ? 'Now · ' + at : 'Today';
  if (mins < 60) return 'In ' + mins + ' min · ' + at;
  if (mins < 1440) return 'In ' + Math.round(mins / 60) + ' hr · ' + at;
  return nice(st) + ' · ' + at;
}
function ring(ev, a) {
  let box = $('#ring'); if (!box) { box = document.createElement('div'); box.id = 'ring'; box.setAttribute('aria-live', 'assertive'); document.body.appendChild(box); }
  const card = document.createElement('div'); card.className = 'ringcard'; card.style.setProperty('--ev', (alertCats.find((c) => c.id === ev.category_id) || { color: '#2F5BEA' }).color);
  card.innerHTML = '<div class="muted" style="font-size:12px">' + ic('bell') + ' Reminder</div><b>' + esc(ev.title) + '</b><div class="muted">' + esc(whenText(ev)) + '</div>' + (a.sound !== 'none' && !soundReady() ? '<div class="muted" style="font-size:12px">Click anywhere to hear the alert sound.</div>' : '') +
    '<div class="acts"><button class="btn sm" data-r="snooze">Snooze 5 min</button>' + (ev.link ? '<a class="btn sm" data-r="join" href="' + esc(ev.link) + '" target="_blank" rel="noopener noreferrer">' + ic('link') + ' Join</a>' : '') + '<button class="btn sm primary" data-r="ok">Dismiss</button></div>';
  box.appendChild(card);
  // repeat the sound until answered (alarm: up to 40 times, others: 3); if the browser hasn't allowed sound yet, wait for the first click
  let plays = 0; const max = a.sound === 'alarm' ? 40 : 3, began = Date.now();
  const loop = () => {
    if (!card.isConnected || plays >= max || Date.now() - began > 15 * 60e3) return;
    let d = 0; if (soundReady()) { plays++; d = playSound(a.sound); }
    card._t = setTimeout(loop, (d + 1.5) * 1000);
  };
  loop();
  const stop = () => { clearTimeout(card._t); card.remove(); tabTitle(); };
  card.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (!b) return; stop(); if (b.dataset.r === 'snooze') setTimeout(() => ring(ev, a), 5 * 60e3); });
  if ('Notification' in window && Notification.permission === 'granted' && (document.hidden || !document.hasFocus())) {
    try { const n = new Notification(ev.title, { body: whenText(ev), tag: ev.id + '|' + ev.occurs + '|' + a.minutes, requireInteraction: true }); n.onclick = () => { window.focus(); n.close(); }; } catch {}
  }
  document.title = 'Reminder: ' + ev.title;
}
function alertSettings() {
  const nt = !('Notification' in window) ? '' : Notification.permission === 'granted' ? '<span class="pill ok">Pop-up notifications on</span>'
    : Notification.permission === 'denied' ? '<span class="pill warn" title="Allow notifications for this site in your browser settings">Notifications blocked</span>'
    : '<button class="btn sm" data-act="plNotify">Turn on pop-up notifications</button>';
  return '<div class="flmpop flmauto plalerts" hidden><span class="flmh">Default alert sound</span><div class="row" style="align-items:center;gap:8px;padding:4px 10px 8px"><label class="sr" for="plSound">Default alert sound</label>' +
    '<select id="plSound" data-change="plSound" style="height:32px">' + soundOpts(PL.sound) + '</select><button class="btn sm" data-act="plTest" aria-label="Play">' + ic('bell') + ' Play</button></div>' + (nt ? '<div style="padding:0 10px 8px">' + nt + '</div>' : '') +
    '<div class="banner warn noprint" id="soundHint"' + (soundReady() ? ' hidden' : '') + ' style="padding:8px 12px;font-size:13px;margin:0 6px 6px">Click anywhere on this page once so your browser lets alert sounds play.</div></div>';
}
CHANGE.plSound = (el) => { PL.sound = el.value; lsSet('at.sound', PL.sound); playSound(PL.sound); };
ACT.plTest = () => playSound(PL.sound);
ACT.plNotify = async () => { if ('Notification' in window) await Notification.requestPermission(); route(); };

// --- categories (each one is its own calendar in calendar apps) ---
PL.cats = [];
const catOf = (e) => (e.shared === 'invite' ? { id: 'ext', name: e.cal, color: e.color } : e.shared ? { id: 'ext', name: e.cal + (e.shared === 'dept' ? ' (department event)' : ' (team event)'), color: e.color } : e.ext ? { id: 'ext', name: e.cal + ' (connected)', color: e.color } : PL.cats.find((c) => c.id === e.category_id) || PL.cats[0] || { name: '', color: '#2F5BEA' });
const evStyle = (e) => ' style="--ev:' + esc(catOf(e).color) + '"';
const hiddenKey = () => 'at.hiddenCats.' + (S.me ? S.me.id : '');
const hiddenCats = () => { try { return JSON.parse(lsGet(hiddenKey(), '[]')) || []; } catch { return []; } };
const visible = (e) => !hiddenCats().includes(catOf(e).id);
function catBar() {
  const h = hiddenCats();
  return '<div class="catbar noprint" role="group" aria-label="Show categories">' + PL.cats.map((c) => '<label class="catchip' + (h.includes(c.id) ? ' off' : '') + '" style="--ev:' + esc(c.color) + '"><input type="checkbox" data-change="catShow" value="' + c.id + '"' + (h.includes(c.id) ? '' : ' checked') + '><span class="dot"></span>' + esc(c.name) + '</label>').join('') +
    (PL.pto && PL.pto.depts.length ? '<label class="catchip ptochip' + (ptoOn() ? '' : ' off') + '"><input type="checkbox" data-change="ptoShow"' + (ptoOn() ? ' checked' : '') + '>' + ic('calendar') + ' Department time off</label>' : '') +
    (PL.cm ? '<label class="catchip ptochip' + (cmOn() ? '' : ' off') + '"><input type="checkbox" data-change="cmShow"' + (cmOn() ? ' checked' : '') + '>' + ic('phoneout') + ' My commitments</label>' : '') +
    '<button class="btn sm" data-act="catManage">Categories…</button></div>';
}
// ---------- My commitments (the Commitments module): your own open ones, at the time they're due. Never anyone else's. ----------
const CM_ICON = { call: 'phoneout', email: 'mail', other: 'checkc' };
const cmOn = () => lsGet('at.cmShow', '1') === '1';
CHANGE.cmShow = (el) => { lsSet('at.cmShow', el.checked ? '1' : '0'); el.closest('.catchip').classList.toggle('off', !el.checked); renderCalGrid(); renderCalDay(); };
// open ones due on that day, in the person's own time zone (one waiting on an outage has no time yet, so it isn't shown)
const cmDay = (k) => (PL.cm && cmOn() ? PL.cm.open.filter((c) => c.due != null && iso(zd(c.due)) === k) : []);
const cmMin = (c) => { const d = zd(c.due); return d.getHours() * 60 + d.getMinutes(); };
const cmTitle = (c) => CM_KIND[c.kind] + (c.ticket ? ' · ticket ' + c.ticket : '');
const cmLine = (c) => '<button class="evrow cmev' + (c.late ? ' late' : '') + '" data-act="cmEdit" data-id="' + c.id + '"><b>' + ic(CM_ICON[c.kind]) + ' ' + esc(cmTitle(c)) + '</b><span class="muted">' + (c.late ? 'Late · was due ' : 'Due ') + tfmt(pad(zd(c.due).getHours()) + ':' + pad(zd(c.due).getMinutes())) + (c.note ? ' · ' + esc(c.note) : '') + '</span></button>';
// ---------- shifts from Schedules: drawn as the hours you're on, with lunch and breaks marked (they're in the "Work schedule" category) ----------
const isShift = (e) => !!(e.source && /^schedule:/.test(e.source)) && !e.shared;
const shiftMarks = (e) => { try { const v = JSON.parse(e.shift_blocks || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
// an invite you haven't answered looks dashed; "Changed" until you open it. On your own events: how many are going.
const invCls = (e) => (e.invite && e.invite.answer === 'none' ? ' invpend' : '');
const invTag = (e) => (e.invite ? (e.invite.changed ? ' <span class="pill warn">Changed</span>' : e.invite.answer === 'none' ? ' <span class="pill">Invited</span>' : '')
  : e.invitees && e.invitees.length ? ' <span class="pill" title="' + esc(e.invitees.map((p) => p.name + ': ' + INV_ANSWER[p.answer][0]).join('\n')) + '">' + ic('users') + ' ' + e.invitees.filter((p) => p.answer === 'yes').length + ' of ' + e.invitees.length + ' going</span>' : '');
const shiftText = (e) => 'Shift ' + tfmt(e.start_time) + (e.end_time ? ' – ' + tfmt(e.end_time) : '');
// ---------- Department time off: who's on pre-planned time off across the department, by day (Nov 13) ----------
const ptoOn = () => lsGet('at.ptoShow', '0') === '1';
CHANGE.ptoShow = (el) => { lsSet('at.ptoShow', el.checked ? '1' : '0'); el.closest('.catchip').classList.toggle('off', !el.checked); renderCalGrid(); renderCalDay(); };
// one entry per department with time off that day: { d, x: { hours, people }, cap, over }
const ptoDay = (k) => (PL.pto && ptoOn() ? PL.pto.depts.map((d) => { const x = d.days[k]; if (!x) return null; const cap = d.people ? d.people * PL.pto.full : null; return { d, x, cap, over: cap != null && x.hours > cap }; }).filter(Boolean) : []);
function ptoPanel(k) {
  if (!PL.pto || !ptoOn()) return '';
  return PL.pto.depts.map((d) => { const x = d.days[k], cap = d.people ? d.people * PL.pto.full : null, over = !!x && cap != null && x.hours > cap;
    return '<div class="ptopanel' + (over ? ' over' : '') + '"><div class="between"><b>' + ic('calendar') + ' Time off in ' + esc(d.name) + '</b>' +
      (d.canSet ? '<button class="linkbtn" data-act="ptoDeptLimit" data-id="' + d.id + '">Limit: ' + (d.people ? d.people + ' ' + (d.people === 1 ? 'person' : 'people') : 'none') + '</button>' : '<span class="muted">' + (d.people ? 'Limit: ' + d.people + ' ' + (d.people === 1 ? 'person' : 'people') : 'No limit') + '</span>') + '</div>' +
      (x ? '<p class="muted" style="margin:4px 0">' + x.people.length + (x.people.length === 1 ? ' person, ' : ' people, ') + hrs(x.hours) + ' hours' + (cap != null ? (over ? ' · <b>over the limit (' + hrs(cap) + ' hours)</b>' : ' of ' + hrs(cap)) : '') + '</p>' +
        '<div class="list">' + x.people.map((p) => '<div>' + esc(p.name) + ' <span class="muted">· ' + esc(p.team) + ' · ' + hrs(p.hours) + ' hrs</span></div>').join('') + '</div>' : '<p class="muted" style="margin:4px 0 0">Nobody has pre-planned time off.</p>') + '</div>';
  }).join('');
}
ACT.ptoDeptLimit = async (b) => {
  const d = PL.pto.depts.find((x) => x.id === +b.dataset.id); if (!d) return;
  const was = d.people || 0;
  const v = await askText({ title: 'Department time off limit', body: 'How many people across ' + d.name + ' can be on pre-planned time off the same day. A full day counts as 8 hours. It’s a heads-up, never a block: agents see it before they save, and managers see days over it. Use 0 for no limit.', type: 'number', value: String(was), okLabel: 'Save' });
  if (v == null) return;
  const save = (n) => api('PUT', '/api/pto/limits', { scope: 'dept', id: d.id, people: n });
  try { const r = await save(+v); d.people = r.people; renderCalGrid(); renderCalDay();
    toast(r.people ? d.name + ': ' + r.people + ' ' + (r.people === 1 ? 'person' : 'people') + ' a day.' : d.name + ': no time off limit.', { label: 'Undo', fn: async () => { const u = await save(was); d.people = u.people; renderCalGrid(); renderCalDay(); toast('Put back.'); } }); }
  catch (e) { toast(e.message); }
};
CHANGE.catShow = (el) => {
  const h = hiddenCats().filter((x) => x !== +el.value); if (!el.checked) h.push(+el.value);
  lsSet(hiddenKey(), JSON.stringify(h)); el.closest('.catchip').classList.toggle('off', !el.checked); renderCalGrid(); renderCalDay();
};
function catModal() {
  modal('<h2>Categories</h2><p class="sub" style="margin-bottom:12px">Each category is its own calendar in connected calendar apps. Changes save as you make them.</p>' +
    '<div class="catlist">' + PL.cats.map((c) => '<div class="catrow"><input type="color" value="' + esc(c.color) + '" data-change="catColor" data-id="' + c.id + '" aria-label="Color for ' + esc(c.name) + '">' +
      '<input value="' + esc(c.name) + '" data-change="catName" data-id="' + c.id + '" maxlength="60" aria-label="Name">' +
      (PL.cats.length > 1 ? '<button type="button" class="ibtn del" data-act="catDelete" data-id="' + c.id + '" aria-label="Delete ' + esc(c.name) + '">' + ic('close') + '</button>' : '<span style="width:32px"></span>') + '</div>').join('') + '</div>' +
    '<form data-form="catAdd" class="catrow" style="margin-top:12px"><input type="color" name="color" value="' + (['#15803D', '#B91C1C', '#C2410C', '#7C3AED', '#0E7490', '#BE185D', '#64748B', '#2F5BEA'].find((x) => !PL.cats.some((c) => c.color.toUpperCase() === x)) || '#0E7490') + '" aria-label="Color"><input name="name" placeholder="New category, e.g. Work" maxlength="60" required aria-label="New category name"><button class="btn sm primary" type="submit">Add</button></form><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn primary" data-act="catDone">Done</button></div>');
}
ACT.catManage = () => catModal();
ACT.catDone = () => { closeModal(); route(); };
FORM.catAdd = async (d) => { const r = await api('POST', '/api/cal/categories', { name: d.name, color: d.color }); PL.cats.push(r.category); catModal(); };
CHANGE.catName = async (el) => { try { const r = await api('PATCH', '/api/cal/categories/' + el.dataset.id, { name: el.value }); Object.assign(PL.cats.find((c) => c.id === r.category.id), r.category); toast('Saved.'); } catch (e) { toast(e.message); el.value = PL.cats.find((c) => c.id === +el.dataset.id).name; } };
CHANGE.catColor = async (el) => { const r = await api('PATCH', '/api/cal/categories/' + el.dataset.id, { color: el.value }); Object.assign(PL.cats.find((c) => c.id === r.category.id), r.category); };
ACT.catDelete = (b) => {
  const c = PL.cats.find((x) => x.id === +b.dataset.id), others = PL.cats.filter((x) => x.id !== c.id);
  modal('<h2>Delete ' + esc(c.name) + '?</h2><form data-form="catDel"><input type="hidden" name="id" value="' + c.id + '">' +
    '<p class="sub">Its events move to another category, so nothing is lost. Calendar apps drop this calendar on their next sync.</p>' +
    '<label class="f">Move its events to<select name="moveTo">' + others.map((o) => '<option value="' + o.id + '">' + esc(o.name) + '</option>').join('') + '</select></label><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="catManage">Cancel</button><button class="btn danger" type="submit">Delete category</button></div></form>');
};
FORM.catDel = async (d) => {
  const r = await api('DELETE', '/api/cal/categories/' + d.id + '?moveTo=' + d.moveTo); PL.cats = PL.cats.filter((c) => c.id !== +d.id);
  toast(r.moved ? 'Deleted. ' + r.moved + ' event' + (r.moved === 1 ? '' : 's') + ' moved.' : 'Deleted.'); catModal();
};

// --- calendar ---
// keyboard shortcuts on the Calendar page: T today, M / W / L / Y the view, ← → back and forward, N a new event (never while
// typing or with a dialog open)
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !/^#\/calendar/.test(location.hash) || !$('#calGrid')) return;
  const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if ((document.getElementById('modal') && !document.getElementById('modal').hidden) || document.querySelector('.askov')) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, v = (x) => ({ dataset: { v: x } });
  const go = { t: () => ACT.calToday(), m: () => ACT.calView(v('month')), w: () => ACT.calView(v('week')), l: () => ACT.calView(v('list')), y: () => ACT.calView(v('year')), n: () => ACT.calNew(), ArrowLeft: () => ACT.calMove(v(-1)), ArrowRight: () => ACT.calMove(v(1)) }[k];
  if (go) { e.preventDefault(); go(); }
});
function calRange() {
  if (PL.cview === 'week') { const s = weekStart(); return [s, addDays(s, 6)]; }
  if (PL.cview === 'list') { const s = parse(PL.sel); return [s, addDays(s, LIST_DAYS - 1)]; }
  if (PL.cview === 'year') { const y = parse(PL.sel).getFullYear(); return [new Date(y, 0, 1), new Date(y, 11, 31)]; }
  const first = PL.month, start = addDays(first, -first.getDay());
  return [start, addDays(start, 41)];
}
const weekStart = () => { const d = parse(PL.sel); return addDays(d, -d.getDay()); };   // the Sunday of the selected day's week
const LIST_DAYS = 30;   // the List view: 30 days from the selected day
// "Nov 22 – 28, 2026", "Nov 29 – Dec 5, 2026", "Dec 27, 2026 – Jan 2, 2027"
function weekLabel() {
  const [a, b] = calRange(), M = (d) => MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate();
  return a.getFullYear() !== b.getFullYear() ? M(a) + ', ' + a.getFullYear() + ' – ' + M(b) + ', ' + b.getFullYear() : M(a) + ' – ' + (a.getMonth() === b.getMonth() ? b.getDate() : M(b)) + ', ' + b.getFullYear();
}
// which time zone the calendar's times are in, when it isn't CrewDesk's own
function calZoneNote() {
  const Z = window.CDSCHED, p = (S.me && S.me.prefs) || {}; if (!Z) return '';
  const tz = p.tz || Z.DEVICE_TZ || S.me.homeTz; return tz && tz !== S.me.homeTz ? ' Times are in ' + esc(Z.tzName(tz)) + ' (change it in <a href="#/account/look">Account › Look</a>).' : '';
}
async function viewCalendar() {
  flushNote();
  if (!PL.month) { const t = todayD(); PL.month = new Date(t.getFullYear(), t.getMonth(), 1); PL.sel = iso(t); }
  const [a, b] = calRange();
  PL.data = await api('GET', '/api/cal?from=' + iso(a) + '&to=' + iso(b)); PL.cats = PL.data.categories; PL.scopes = PL.data.scopes || [];
  // Department time off (managers in a department and its director): read-only, switched on with its chip
  const yr = PL.cview === 'year';
  PL.pto = isMgr() && !yr ? await api('GET', '/api/pto/dept?from=' + iso(a) + '&to=' + iso(b)).catch(() => null) : null;
  // My commitments: only when the person keeps their own (the Commitments module)
  const cm = !yr && S.nav && S.nav.commit && S.nav.commit.self ? await api('GET', '/api/commitments/mine').catch(() => null) : null;
  PL.cm = cm && cm.on ? cm : null; S.calCommit = PL.cm; if (PL.cm) commitAlertsSet(PL.cm);
  shell('calendar', planSwitch('calendar') + '<header class="between"><div><h1>Calendar' + helpLink('calendar') + '</h1><p class="sub">Only you can see your events and notes. Your absences and company holidays are shown for reference.' + calZoneNote() + '</p></div>' +
    '<div class="row noprint" style="align-items:center"><div class="seg calviews" role="group" aria-label="Show"><button class="' + (PL.cview === 'month' ? 'on' : '') + '" data-act="calView" data-v="month" title="Month (M)">Month</button><button class="' + (PL.cview === 'week' ? 'on' : '') + '" data-act="calView" data-v="week" title="Week (W)">Week</button><button class="' + (PL.cview === 'list' ? 'on' : '') + '" data-act="calView" data-v="list" title="The next 30 days (L)">List</button><button class="' + (yr ? 'on' : '') + '" data-act="calView" data-v="year" title="The whole year (Y)">Year</button></div>' +
    '<button class="btn" data-act="calMove" data-v="-1" aria-label="Back" title="Back (←)">‹</button><b class="calmonth">' + (yr ? parse(PL.sel).getFullYear() : PL.cview !== 'month' ? weekLabel() : MONTHS[PL.month.getMonth()] + ' ' + PL.month.getFullYear()) + '</b>' +
    '<button class="btn" data-act="calMove" data-v="1" aria-label="Forward" title="Forward (→)">›</button><button class="btn" data-act="calToday" title="Today (T)">Today</button><button class="btn primary" data-act="calNew" title="New event (N)">' + ic('plus') + ' Event</button><button class="btn" data-act="davSetup">Connect a calendar app</button><span class="flmenu"><button class="btn" data-act="flmToggle" aria-haspopup="true">' + ic('bell') + ' Alerts ' + ic('chevdown') + '</button>' + alertSettings() + '</span></div></header>' +
    catBar() +
    (yr ? '<section class="card pad calyearwrap"><div class="calyear" id="calGrid"></div><div class="calylegend"><span><i class="hol"></i>Company holiday</span><span><i class="off"></i>Your pre-planned time off</span><span><i class="abs"></i>Absent</span><span><i class="pay"></i>Payday</span><span class="muted">Click a day to open it in Month.</span></div></section>' :
    '<div class="calwrap"><section class="card calmain">' + (PL.cview === 'week' ? '<div class="calweek" id="calGrid"></div>' : PL.cview === 'list' ? '<div class="callist" id="calGrid"></div>' : '<div class="caldow">' + WD.map((w) => '<div>' + w.slice(0, 3) + '</div>').join('') + '</div><div class="calgrid" id="calGrid"></div>') + '</section>' +
    '<aside class="card pad calday" id="calDay"></aside></div>'));
  renderCalGrid(); if (!yr) renderCalDay();
  if (PL.cview === 'week') calWeekScroll();
  // events someone canceled (or took you off) since you last looked: said once
  api('GET', '/api/cal/invites/canceled').then((r) => { const c = r.canceled || []; if (c.length === 1) toast(c[0].by + (c[0].removed ? ' took you off “' : ' canceled “') + c[0].title + '”.'); else if (c.length) toast(c.length + ' events you were invited to were canceled: ' + c.map((x) => '“' + x.title + '”').join(', ') + '.'); }).catch(() => {});
}
function dayItems(k) {
  const d = PL.data, [a, b] = calRange();
  return {
    hol: holidaysBetween(a, b).filter((h) => iso(h.date) === k),
    abs: d.absences.filter((x) => x.date === k),
    evs: d.events.filter((x) => x.occurs === k && visible(x)),
    note: d.dayNotes.find((n) => n.date === k),
    pto: ptoDay(k),
    lists: (d.checklists || []).filter((x) => x.date === k),
    cms: cmDay(k),
    pay: (d.paydays || []).includes(k),   // the company's payday (an admin sets the schedule on the Holidays page)
  };
}
function renderCalGrid() {
  if (PL.cview === 'year') return renderCalYear();
  if (PL.cview === 'week') return renderCalWeek();
  if (PL.cview === 'list') return renderCalList();
  const [s] = calRange(), td = iso(todayD()); let h = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(s, i), k = iso(d), it = dayItems(k);
    const chips = it.hol.map((x) => '<div class="chip hol">' + esc(x.name) + '</div>')
      .concat(it.pay ? ['<div class="chip pay">' + ic('star') + ' Payday</div>'] : [])
      .concat(it.abs.map((x) => '<div class="chip ' + x.cat + '">' + esc(x.type) + ' ' + hrs(x.hours) + 'h</div>'))
      .concat(it.pto.map((p) => '<div class="chip pto' + (p.over ? ' over' : '') + '">Time off · ' + p.x.people.length + ', ' + hrs(p.x.hours) + 'h</div>'))
      .concat(it.evs.map((e) => isShift(e) ? '<div class="chip shiftbar"' + evStyle(e) + '>' + esc(shiftText(e)) + '</div>' : '<div class="chip' + invCls(e) + '"' + evStyle(e) + '>' + (e.start_time ? tfmt(e.start_time) + ' ' : '') + esc(e.title) + '</div>'))
      .concat(it.cms.length ? ['<div class="chip cmchip' + (it.cms.some((c) => c.late) ? ' late' : '') + '" title="' + it.cms.length + (it.cms.length === 1 ? ' commitment' : ' commitments') + '">' + ic('phoneout') + ' ' + it.cms.length + (it.cms.some((c) => c.late) ? ' · ' + it.cms.filter((c) => c.late).length + ' late' : '') + '</div>'] : [])
      .concat(it.lists.map((x) => '<div class="chip list' + (x.done >= x.total ? ' done' : '') + '">' + (x.due ? tfmt(x.due) + ' ' : '') + esc(x.name) + '</div>'));
    h += '<button class="calcell' + (d.getMonth() !== PL.month.getMonth() ? ' other' : '') + (k === td ? ' today' : '') + (k === PL.sel ? ' sel' : '') + '" data-act="calPick" data-d="' + k + '" aria-label="' + nice(d) + (chips.length ? ', ' + chips.length + ' items' : '') + '">' +
      '<span class="n">' + d.getDate() + '</span>' + chips.slice(0, 3).join('') + (chips.length > 3 ? '<span class="more">+' + (chips.length - 3) + ' more</span>' : '') +
      (it.note && it.note.body.trim() ? '<span class="chip note">' + ic('notes') + ' ' + esc(it.note.title || it.note.body.split('\n')[0]) + '</span>' : '') + '</button>';
  }
  $('#calGrid').innerHTML = h;
}
// --- the week view: a row for all-day things, then the hours, with each timed event at its time ---
const WK_H = 56;   // pixels per hour
const tmin = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
const timedEv = (e) => e.start_time && !e.end_date;   // a timed event on one day; the rest go in the all-day row
const evEnd = (s, en) => (en == null ? s + 60 : en > s ? en : 1440);   // no end time: an hour; ends after midnight: shown to midnight
function weekHours(days) {   // 7am–7pm, stretched to fit the week's events
  let a = 7 * 60, b = 19 * 60;
  for (const it of days) for (const e of it.evs.filter(timedEv)) { const s = tmin(e.start_time), en = Math.max(s + 30, evEnd(s, tmin(e.end_time))); a = Math.min(a, s); b = Math.max(b, Math.min(en, 1440)); }
  for (const it of days) for (const c of it.cms) { const m = cmMin(c); a = Math.min(a, m); b = Math.max(b, Math.min(m + 30, 1440)); }
  return [Math.floor(a / 60), Math.ceil(b / 60)];
}
// side-by-side lanes for events that overlap on one day
function lanes(evs) {
  const items = evs.map((e) => { const s = tmin(e.start_time), en = tmin(e.end_time); return { e, s, en: Math.min(1440, evEnd(s, en)) }; }).sort((x, y) => x.s - y.s || y.en - x.en);
  let group = [], end = -1; const out = [];
  const close = () => { const n = Math.max(...group.map((g) => g.lane)) + 1; group.forEach((g) => { g.of = n; out.push(g); }); group = []; };
  for (const it of items) {
    if (it.s >= end && group.length) close();
    const used = new Set(group.filter((g) => g.en > it.s).map((g) => g.lane)); let l = 0; while (used.has(l)) l++;
    it.lane = l; group.push(it); end = Math.max(end, it.en);
  }
  if (group.length) close();
  return out;
}
function renderCalWeek() {
  const s = weekStart(), td = iso(todayD()), days = [...Array(7)].map((_, i) => { const d = addDays(s, i), k = iso(d); return { d, k, ...dayItems(k) }; });
  const [h0, h1] = weekHours(days), hours = [...Array(h1 - h0)].map((_, i) => h0 + i), hl = (h) => tfmt(String(h % 24).padStart(2, '0') + ':00');
  const chipsOf = (it) => it.hol.map((x) => '<div class="chip hol">' + esc(x.name) + '</div>')
    .concat(it.pay ? ['<div class="chip pay">' + ic('star') + ' Payday</div>'] : [])
    .concat(it.abs.map((x) => '<div class="chip ' + x.cat + '">' + esc(x.type) + ' ' + hrs(x.hours) + 'h</div>'))
    .concat(it.pto.map((p) => '<div class="chip pto' + (p.over ? ' over' : '') + '">Time off · ' + p.x.people.length + ', ' + hrs(p.x.hours) + 'h</div>'))
    .concat(it.evs.filter((e) => !timedEv(e)).map((e) => '<button class="chip wkchip' + (isShift(e) ? ' shiftbar' : '') + '" data-act="calEdit" data-id="' + e.id + '" data-o="' + e.occurs + '"' + evStyle(e) + '>' + (isShift(e) ? esc(shiftText(e)) : (e.start_time ? tfmt(e.start_time) + ' ' : '') + esc(e.title)) + '</button>'))
    .concat(it.lists.map((x) => '<a class="chip list' + (x.done >= x.total ? ' done' : '') + '" href="#/checklists">' + (x.due ? tfmt(x.due) + ' ' : '') + esc(x.name) + '</a>'))
    .concat(it.note && it.note.body.trim() ? ['<span class="chip note">' + ic('notes') + ' ' + esc(it.note.title || it.note.body.split('\n')[0]) + '</span>'] : []);
  const now = nowZ(), nowMin = now.getHours() * 60 + now.getMinutes();
  $('#calGrid').innerHTML = '<div class="wkhead"><span></span>' + days.map((x) => '<button class="wkday' + (x.k === td ? ' today' : '') + (x.k === PL.sel ? ' sel' : '') + '" data-act="calPick" data-d="' + x.k + '"><span>' + WD[x.d.getDay()].slice(0, 3) + '</span><b>' + x.d.getDate() + '</b></button>').join('') + '</div>' +
    '<div class="wkallday"><span class="wklbl">All day</span>' + days.map((x) => '<div class="wkcell' + (x.k === PL.sel ? ' sel' : '') + '">' + chipsOf(x).join('') + '</div>').join('') + '</div>' +
    '<div class="wkscroll" id="wkScroll"><div class="wkbody" data-h0="' + h0 + '" style="--h:' + WK_H + 'px">' +
      '<div class="wktimes">' + hours.map((h) => '<span>' + hl(h) + '</span>').join('') + '</div>' +
      days.map((x) => '<div class="wkcol' + (x.k === td ? ' today' : '') + (x.k === PL.sel ? ' sel' : '') + '">' +
        hours.map((h) => '<button class="wkslot" data-act="calSlot" data-d="' + x.k + '" data-h="' + h + '" aria-label="New event ' + esc(nice(x.d)) + ' at ' + hl(h) + '"></button>').join('') +
        x.evs.filter((e) => timedEv(e) && isShift(e)).map((e) => shiftBand(e, h0)).join('') +
        lanes(x.evs.filter((e) => timedEv(e) && !isShift(e))).map((g) => { const L = x.evs.some((e) => timedEv(e) && isShift(e)) ? 12 : 2; const drag = typeof g.e.id === 'number'; return '<button class="wkev' + (g.en - g.s < 45 ? ' short' : '') + invCls(g.e) + '" title="' + esc(g.e.title + ' · ' + tfmt(g.e.start_time) + (g.e.end_time ? ' – ' + tfmt(g.e.end_time) : '') + (drag ? ' · drag to move' : '')) + '" data-act="calEdit" data-id="' + g.e.id + '" data-o="' + g.e.occurs + '"' + (drag ? ' data-drag="1"' : '') + evStyle(g.e).replace(/"$/, ';') +
          'top:' + ((g.s - h0 * 60) / 60 * WK_H) + 'px;height:' + Math.max(20, (g.en - g.s) / 60 * WK_H - 2) + 'px;left:calc(' + (g.lane / g.of * 100) + '% + ' + L + 'px - ' + (g.lane / g.of * (L - 2)) + 'px);width:calc(' + (100 / g.of) + '% - ' + (4 + (L - 2) / g.of) + 'px)"' + '>' +
          '<b>' + (g.e.noteId ? ic('notes') + ' ' : '') + esc(g.e.title) + '</b><span class="wkt">' + tfmt(g.e.start_time) + (g.e.end_time ? ' – ' + tfmt(g.e.end_time) : '') + '</span>' + (drag ? '<span class="wkgrip" aria-hidden="true"></span>' : '') + '</button>'; }).join('') +
        x.cms.map((c) => '<button class="wkcm' + (c.late ? ' late' : '') + '" data-act="cmEdit" data-id="' + c.id + '" title="' + esc(cmTitle(c) + (c.note ? ' · ' + c.note : '')) + '" style="top:' + ((cmMin(c) - h0 * 60) / 60 * WK_H) + 'px">' + ic(CM_ICON[c.kind]) + '<span>' + esc(cmTitle(c)) + '</span></button>').join('') +
        (x.k === td && nowMin >= h0 * 60 && nowMin <= h1 * 60 ? '<span class="wknow" style="top:' + ((nowMin - h0 * 60) / 60 * WK_H) + 'px"></span>' : '') + '</div>').join('') +
    '</div></div>';
  wkDragInit();
}
// a shift in the week view: a strip down the left edge of the day for the hours you're on, with gaps for lunch and breaks.
// Click it to open the shift (the day's whole plan is in its details).
function shiftBand(e, h0) {
  const s = tmin(e.start_time), en = Math.min(1440, evEnd(s, tmin(e.end_time))), H = (m) => m / 60 * WK_H;
  const gaps = shiftMarks(e).map((k) => [Math.max(s, s + k.at), Math.min(en, s + k.at + k.len), k]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const segs = []; let at = s; for (const [a, b] of gaps) { if (a > at) segs.push([at, a]); at = Math.max(at, b); } if (en > at) segs.push([at, en]);
  const t = (m) => tfmt(hm24(m)), tip = shiftText(e) + gaps.map(([a, b, k]) => '\n' + (k.name || (k.kind === 'lunch' ? 'Lunch' : 'Break')) + ' ' + t(a) + ' – ' + t(b)).join('');
  return '<button class="wkshift" data-act="calEdit" data-id="' + e.id + '" data-o="' + e.occurs + '" title="' + esc(tip) + '" aria-label="' + esc(tip.replace(/\n/g, ', ')) + '"' + evStyle(e).replace(/"$/, ';') + 'top:' + H(s - h0 * 60) + 'px;height:' + H(en - s) + 'px">' +
    segs.map(([a, b]) => '<span style="top:' + H(a - s) + 'px;height:' + H(b - a) + 'px"></span>').join('') + '</button>';
}

// ---------- dragging an event in the week view: to another time or day, or its bottom edge to change how long it is ----------
const hm24 = (m) => (m >= 1440 ? '23:59' : pad(Math.floor(m / 60)) + ':' + pad(m % 60));
function wkDragInit() {
  const grid = $('#calGrid'); if (!grid || grid.dataset.drag) return; grid.dataset.drag = '1';
  grid.addEventListener('pointerdown', (pe) => {
    const el = pe.target.closest('.wkev[data-drag]'); if (!el || pe.button !== 0 || PL.cview !== 'week') return;
    const ev = PL.data.events.find((x) => x.id === +el.dataset.id && x.occurs === el.dataset.o); if (!ev) return;
    const cols = [...grid.querySelectorAll('.wkcol')], day0 = cols.findIndex((c) => c.contains(el)), s0 = tmin(ev.start_time), e0 = Math.min(1440, evEnd(s0, tmin(ev.end_time)));
    const D = { ev, resize: !!pe.target.closest('.wkgrip'), ds: 0, dm: 0, moved: false }, t = el.querySelector('.wkt'), h1 = el.offsetHeight;
    const move = (m) => {
      const dy = m.clientY - pe.clientY, dx = m.clientX - pe.clientX;
      if (!D.moved && Math.hypot(dx, dy) < 5) return;
      D.moved = true; el.classList.add('dragging');
      const dm = Math.round(dy / WK_H * 4) * 15;   // in quarter hours
      if (D.resize) { D.dm = Math.max(15 - (e0 - s0), Math.min(1440 - e0, dm)); el.style.height = Math.max(20, h1 + D.dm / 60 * WK_H) + 'px'; }
      else {
        D.dm = Math.max(-s0, Math.min(1440 - e0, dm));
        const ci = cols.findIndex((c) => { const r = c.getBoundingClientRect(); return m.clientX >= r.left && m.clientX < r.right; }); if (ci >= 0) D.ds = ci - day0;
        el.style.transform = 'translate(' + (cols[day0 + D.ds].getBoundingClientRect().left - cols[day0].getBoundingClientRect().left) + 'px,' + (D.dm / 60 * WK_H) + 'px)';
      }
      const ns = D.resize ? s0 : s0 + D.dm, ne = e0 + D.dm; if (t) t.textContent = tfmt(hm24(ns)) + ' – ' + tfmt(hm24(ne));
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointercancel', up);
      if (!D.moved) return;
      const eat = (c) => { c.stopPropagation(); c.preventDefault(); }; grid.addEventListener('click', eat, { capture: true, once: true }); setTimeout(() => grid.removeEventListener('click', eat, true), 0);   // the drop isn't a click
      wkDrop(D, s0, e0).catch((err) => { toast(err.message); route(); });
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up, { once: true }); window.addEventListener('pointercancel', up, { once: true });
  });
}
// "This one and the ones after it" for a repeating event: from the day it was opened on, the series changes; the days before
// stay as they were (the server ends the old series the day before and starts a new one). Opened on the series' first day,
// it's simply the whole series. Undo puts the later days back into the old series.
const laterOnly = (ev) => ev.repeat !== 'none' && ev.occurs > ev.date;
async function splitSeries(ev, body) {
  const r = await api('POST', '/api/cal/events/' + ev.id + '/split', { ...body, from: ev.occurs });
  return async () => { await api('POST', '/api/cal/events/' + r.event.id + '/unsplit', { into: ev.id, was: r.was }); };
}
// a repeating event: just this one, or this one and the ones after it (the same choice the event form gives)
function askScope(ev) {
  return new Promise((done) => {
    PL.scopeDone = done;
    modal('<h2>Move “' + esc(ev.title) + '”?</h2><p class="sub">It repeats. Move just the one on ' + esc(nice(parse(ev.occurs))) + ', or this one and the ones after it? ' + (laterOnly(ev) ? 'The ones before stay where they are.' : '') + '</p><div class="acts"><button type="button" class="btn" data-act="dragScope" data-v="">Cancel</button><button type="button" class="btn" data-act="dragScope" data-v="all">This and later ones</button><button type="button" class="btn primary" data-act="dragScope" data-v="one">Just this one</button></div>');
  });
}
ACT.dragScope = (b) => { const f = PL.scopeDone; PL.scopeDone = null; closeModal(); if (f) f(b.dataset.v || null); };
async function wkDrop(D, s0, e0) {
  const ev = D.ev, noEnd = !ev.end_time && !D.resize;
  if (!D.ds && !D.dm) return renderCalGrid();
  const times = { start_time: hm24(D.resize ? s0 : s0 + D.dm), end_time: noEnd ? null : hm24(e0 + D.dm) };
  const day = iso(addDays(parse(ev.occurs), D.ds)), shift = (k) => iso(addDays(parse(k), D.ds));
  let scope = 'all';
  if (ev.repeat !== 'none') { renderCalGrid(); scope = await askScope(ev); if (!scope) return; }
  const back = () => { refreshAlerts(); route(); }, said = nice(parse(day)) + (times.start_time ? ', ' + tfmt(times.start_time) : '');
  if (scope === 'one') {   // split this day off the series, like the form's "Just this one"
    await api('PATCH', '/api/cal/events/' + ev.id, { exceptions: ev.exceptions.concat(ev.occurs) });
    const keep = {}; for (const k of ['category_id', 'title', 'color', 'alerts', 'details', 'link']) keep[k] = ev[k];
    keep.status = stKeep(ev);
    if (ev.invitees && ev.invitees.length) keep.invitees = ev.invitees.map((p) => p.id);
    const r = await api('POST', '/api/cal/events', { ...keep, date: day, end_date: null, ...times, repeat: 'none', interval: 1, weekdays: [], until: null });
    toast('Moved to ' + said + '.', { label: 'Undo', fn: async () => { await api('DELETE', '/api/cal/events/' + r.event.id); await api('PATCH', '/api/cal/events/' + ev.id, { exceptions: ev.exceptions }); toast('Put back.'); back(); } });
  } else if (laterOnly(ev)) {   // this one and the later ones move; the earlier ones stay
    const keep = {}; for (const k of ['category_id', 'title', 'color', 'alerts', 'details', 'link', 'repeat', 'interval']) keep[k] = ev[k];
    keep.status = stKeep(ev);
    const undo = await splitSeries(ev, { ...keep, ...times, date: day, end_date: null, weekdays: ev.weekdays.map((w) => (w + D.ds + 7) % 7),
      exceptions: ev.exceptions.filter((x) => x >= ev.occurs).map(shift), until: ev.until ? shift(ev.until) : null });
    toast('Moved this “' + ev.title + '” and the ones after it.', { label: 'Undo', fn: async () => { await undo(); toast('Put back.'); back(); } });
  } else {
    const was = { date: ev.date, start_time: ev.start_time, end_time: ev.end_time, weekdays: ev.weekdays, exceptions: ev.exceptions, until: ev.until };
    const body = ev.repeat === 'none' ? { date: day, ...times } : { ...times, ...(D.ds ? { date: shift(ev.date), exceptions: ev.exceptions.map(shift), until: ev.until ? shift(ev.until) : null, weekdays: ev.weekdays.map((w) => (w + D.ds + 7) % 7) } : {}) };
    await api('PATCH', '/api/cal/events/' + ev.id, body);
    toast(ev.repeat === 'none' ? 'Moved to ' + said + '.' : 'Moved every “' + ev.title + '”.', { label: 'Undo', fn: async () => { await api('PATCH', '/api/cal/events/' + ev.id, was); toast('Put back.'); back(); } });
  }
  PL.sel = day; back();
}
// --- the List view: what's coming up, day by day, skipping empty days ---
const joinBtn = (e, cls) => (e.link ? '<a class="btn sm ' + (cls || '') + '" href="' + esc(e.link) + '" target="_blank" rel="noopener noreferrer">' + ic('link') + ' Join</a>' : '');
function renderCalList() {
  const s = parse(PL.sel), td = iso(todayD()), tm = iso(addDays(todayD(), 1)); let h = '', n = 0;
  for (let i = 0; i < LIST_DAYS; i++) {
    const d = addDays(s, i), k = iso(d), it = dayItems(k), evs = it.evs.slice().sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''));
    const rows = it.hol.map((x) => '<div class="lsrow"><span class="lstime">All day</span><span class="chip hol">Holiday</span><b>' + esc(x.name) + '</b></div>')
      .concat(it.pay ? ['<div class="lsrow"><span class="lstime">All day</span><span class="chip pay">' + ic('star') + ' Payday</span><b>Payday</b></div>'] : [])
      .concat(it.abs.map((x) => '<div class="lsrow"><span class="lstime">' + hrs(x.hours) + ' hrs</span><span class="chip ' + x.cat + '">' + (x.cat === 'absent' ? 'Absent' : 'Pre-planned') + '</span><b>' + esc(x.type) + '</b></div>'))
      .concat(it.pto.map((p) => '<div class="lsrow"><span class="lstime">All day</span><span class="chip pto' + (p.over ? ' over' : '') + '">Time off</span><b>' + p.x.people.length + ' off in the department, ' + hrs(p.x.hours) + ' hrs</b></div>'))
      .concat(evs.map((e) => '<div class="lsrow lsev"' + evStyle(e) + '><span class="lstime">' + (e.start_time ? tfmt(e.start_time) + (e.end_time ? ' – ' + tfmt(e.end_time) : '') : 'All day') + '</span><span class="dot" aria-hidden="true"></span>' +
        '<button class="lsopen' + invCls(e) + '" data-act="calEdit" data-id="' + e.id + '" data-o="' + e.occurs + '"><b>' + (e.noteId ? ic('notes') + ' ' : '') + esc(e.title) + invTag(e) + '</b><span class="muted">' + esc(catOf(e).name) + repeatText(e) + '</span></button>' + joinBtn(e) + '</div>'))
      .concat(it.cms.map((c) => '<div class="lsrow lscm' + (c.late ? ' late' : '') + '"><span class="lstime">' + (c.late ? 'Late · ' : 'Due ') + tfmt(hm24(cmMin(c))) + '</span>' + ic(CM_ICON[c.kind]) + '<button class="lsopen" data-act="cmEdit" data-id="' + c.id + '"><b>' + esc(cmTitle(c)) + '</b>' + (c.note ? '<span class="muted">' + esc(c.note) + '</span>' : '') + '</button></div>'))
      .concat(it.lists.map((x) => '<a class="lsrow" href="#/checklists"><span class="lstime">' + (x.due ? 'By ' + tfmt(x.due) : '') + '</span>' + ic('checkc') + '<b>' + esc(x.name) + '</b><span class="muted">' + x.done + ' of ' + x.total + ' done</span></a>'))
      .concat(it.note && it.note.body.trim() ? ['<div class="lsrow"><span class="lstime"></span>' + ic('notes') + '<span class="muted">' + esc(it.note.title || it.note.body.split('\n')[0]) + '</span></div>'] : []);
    if (!rows.length) continue; n++;
    h += '<section class="lsday' + (k === PL.sel ? ' sel' : '') + '"><button class="lshead" data-act="calPick" data-d="' + k + '"><b>' + WD[d.getDay()] + ', ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate() + '</b>' +
      (k === td ? '<span class="pill">Today</span>' : k === tm ? '<span class="pill">Tomorrow</span>' : '') + '</button>' + rows.join('') + '</section>';
  }
  $('#calGrid').innerHTML = n ? h : '<div class="empty emptyc"><span class="emptyart">' + ic('calendar') + '</span>Nothing in the next ' + LIST_DAYS + ' days. <button class="linkbtn" data-act="calNew">Add an event</button></div>';
}
// --- the year view: twelve small months, marking company holidays, your own time off and paydays (nothing else), for
// planning vacations. Click a day to open it in Month.
function renderCalYear() {
  const y = parse(PL.sel).getFullYear(), td = iso(todayD()), [a, b] = calRange(), hol = new Map(), off = new Map();
  for (const h of holidaysBetween(a, b)) hol.set(iso(h.date), h.name);
  for (const x of PL.data.absences) off.set(x.date, (off.get(x.date) || []).concat(x));
  const pay = new Set(PL.data.paydays || []);
  $('#calGrid').innerHTML = MONTHS.map((mName, m) => {
    const first = new Date(y, m, 1), lead = first.getDay(), n = new Date(y, m + 1, 0).getDate();
    let cells = '<span class="yblank"></span>'.repeat(lead);
    for (let dd = 1; dd <= n; dd++) {
      const k = iso(new Date(y, m, dd)), o = off.get(k), tip = [hol.has(k) ? hol.get(k) : '', pay.has(k) ? 'Payday' : '', o ? o.map((x) => x.type + ' ' + hrs(x.hours) + 'h').join(', ') : ''].filter(Boolean);
      cells += '<button class="yday' + (hol.has(k) ? ' hol' : '') + (o ? ' off' + (o.some((x) => x.cat === 'absent') ? ' absent' : '') : '') + (pay.has(k) ? ' pay' : '') + (k === td ? ' today' : '') + '" data-act="calYearPick" data-d="' + k + '" aria-label="' + esc(nice(parse(k)) + (tip.length ? ': ' + tip.join(', ') : '')) + '"' + (tip.length ? ' title="' + esc(tip.join(' · ')) + '"' : '') + '>' + dd + '</button>';
    }
    return '<section class="ymonth"><h3>' + mName + '</h3><div class="ydow">' + WD.map((w) => '<span>' + w[0] + '</span>').join('') + '</div><div class="ydays">' + cells + '</div></section>';
  }).join('');
}
ACT.calYearPick = (b) => { const d = parse(b.dataset.d); PL.sel = b.dataset.d; PL.month = new Date(d.getFullYear(), d.getMonth(), 1); PL.cview = 'month'; lsSet('at.calView', 'month'); route(); };
// open the hours at the morning (or the week's first event), not at the top
function calWeekScroll() { const el = $('#wkScroll'); if (!el) return; const tops = [...el.querySelectorAll('.wkev,.wkshift,.wkcm')].map((x) => x.offsetTop); el.scrollTop = tops.length ? Math.max(0, Math.min(...tops) - WK_H / 2) : 0; }
const repeatText = (e) => (e.repeat === 'none' ? '' : ' · ' + ic('repeat') + ' ' + (e.interval > 1 ? 'every ' + e.interval + ' ' + UNIT[e.repeat] + 's' : e.repeat));
function renderCalDay() {
  const k = PL.sel, d = parse(k), it = dayItems(k);
  $('#calDay').innerHTML = '<h2>' + WD[d.getDay()] + '</h2><p class="sub" style="margin-bottom:12px">' + MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear() + '</p>' +
    (it.hol.length || it.abs.length || it.pay ? '<div class="list" style="margin-bottom:8px">' + (it.pay ? '<div><span class="pill pay">' + ic('star') + ' Payday</span></div>' : '') + it.hol.map((x) => '<div><span class="pill">Holiday</span> ' + esc(x.name) + ' <span class="muted">· ' + hrs(x.hours) + ' hrs</span></div>').join('') +
      it.abs.map((x) => '<div><span class="pill ' + x.cat + '">' + (x.cat === 'absent' ? 'Absent' : 'Pre-planned') + '</span> ' + esc(x.type) + ' <span class="muted">· ' + hrs(x.hours) + ' hrs' + (x.note ? ' · ' + esc(x.note) : '') + '</span></div>').join('') +
      (it.abs.length ? '<div style="font-size:13px"><a href="#/me">Change these on your Attendance page</a></div>' : '') + '</div>' : '') +
    ptoPanel(k) +
    '<h2 style="font-size:13px;color:var(--faint);text-transform:uppercase;letter-spacing:.05em;margin:8px 0">Events</h2>' +
    (it.evs.length ? it.evs.map((e) => '<button class="evrow' + invCls(e) + '"' + evStyle(e) + ' data-act="calEdit" data-id="' + e.id + '" data-o="' + e.occurs + '"><b>' + esc(e.title) + (e.noteId ? ' <span class="evnote" title="Has notes">' + ic('notes') + '</span>' : '') + invTag(e) + '</b><span class="muted">' + esc(catOf(e).name) + ' · ' +
      (e.end_date ? fmt(e.date) + (e.start_time ? ' ' + tfmt(e.start_time) : '') + ' – ' + fmt(e.end_date) + (e.end_time ? ' ' + tfmt(e.end_time) : '') : e.start_time ? tfmt(e.start_time) + (e.end_time ? ' – ' + tfmt(e.end_time) : '') : 'All day') + repeatText(e) + (e.alerts.length ? ' · ' + ic('bell') + ' ' + e.alerts.length : '') + '</span>' +
      (e.details ? '<span class="muted" style="white-space:pre-wrap">' + esc(e.details) + '</span>' : '') + '</button>' + joinBtn(e, 'evjoin')).join('') : '<p class="muted" style="margin:0 0 8px">Nothing scheduled.</p>') +
    '<button class="btn sm" data-act="calNew" style="margin-top:4px">' + ic('plus') + ' Add event on this day</button>' +
    (it.cms.length ? '<h2 style="font-size:13px;color:var(--faint);text-transform:uppercase;letter-spacing:.05em;margin:18px 0 8px">My commitments</h2>' + it.cms.map(cmLine).join('') : '') +
    (it.lists.length ? '<h2 style="font-size:13px;color:var(--faint);text-transform:uppercase;letter-spacing:.05em;margin:18px 0 8px">Checklists</h2>' + it.lists.map((x) => '<a class="evrow" href="#/checklists"><b>' + ic('checkc') + ' ' + esc(x.name) + '</b><span class="muted">' + (x.due ? 'Due by ' + tfmt(x.due) + ' · ' : '') + x.done + ' of ' + x.total + ' done</span></a>').join('') : '') +
    '<h2 style="font-size:13px;color:var(--faint);text-transform:uppercase;letter-spacing:.05em;margin:18px 0 8px">Day note</h2>' +
    fmtBar('dayNote', true) + '<textarea id="dayNote" class="ta" rows="5" placeholder="Jot something about this day…">' + esc(it.note ? it.note.body : '') + '</textarea><div class="muted" id="dayNoteState" style="font-size:12px;min-height:16px"></div>';
  const ta = $('#dayNote'); ta.dataset.d = k;
  ta.addEventListener('input', () => { $('#dayNoteState').textContent = 'Saving…'; clearTimeout(PL.dayTimer); PL.dayTimer = setTimeout(saveDayNote, 700); });
  ta.addEventListener('blur', flushDayNote);
}
function flushDayNote() { if (PL.dayTimer) { clearTimeout(PL.dayTimer); saveDayNote(); } }
async function saveDayNote() {
  PL.dayTimer = null; const ta = $('#dayNote'); if (!ta) return;
  const k = ta.dataset.d, body = ta.value, list = PL.data.dayNotes, ex = list.find((n) => n.date === k);
  try {
    if (ex && !body.trim() && !ex.title) { await api('DELETE', '/api/notes/' + ex.id); list.splice(list.indexOf(ex), 1); }
    else if (ex) { const r = await api('PATCH', '/api/notes/' + ex.id, { body }); Object.assign(ex, r.note); }
    else if (body.trim()) { const r = await api('POST', '/api/notes', { title: '', body, date: k }); list.unshift(r.note); }
    const st = $('#dayNoteState'); if (st && ta.dataset.d === k) st.textContent = 'Saved';
    renderCalGrid();
  } catch (e) { const st = $('#dayNoteState'); if (st) st.textContent = 'Not saved: ' + e.message; }
}
ACT.calPick = (b) => {
  flushDayNote(); PL.sel = b.dataset.d; const d = parse(PL.sel);
  if (PL.cview !== 'month') { renderCalGrid(); renderCalDay(); return; }
  if (d.getMonth() !== PL.month.getMonth()) { PL.month = new Date(d.getFullYear(), d.getMonth(), 1); route(); return; }
  renderCalGrid(); renderCalDay();
  if (window.innerWidth < 900) $('#calDay').scrollIntoView({ behavior: 'smooth', block: 'start' });
};
ACT.calMove = (b) => {
  flushDayNote();
  if (PL.cview === 'year') { const d = parse(PL.sel); PL.sel = iso(new Date(d.getFullYear() + +b.dataset.v, 0, 1)); return route(); }
  if (PL.cview !== 'month') { const d = addDays(parse(PL.sel), (PL.cview === 'week' ? 7 : LIST_DAYS) * +b.dataset.v); PL.sel = iso(d); PL.month = new Date(d.getFullYear(), d.getMonth(), 1); }
  else PL.month = new Date(PL.month.getFullYear(), PL.month.getMonth() + +b.dataset.v, 1);
  route();
};
// Month, Week, List or Year, remembered on this computer
ACT.calView = (b) => { flushDayNote(); PL.cview = ['week', 'list', 'year'].includes(b.dataset.v) ? b.dataset.v : 'month'; lsSet('at.calView', PL.cview); if (PL.cview === 'month') { const d = parse(PL.sel); PL.month = new Date(d.getFullYear(), d.getMonth(), 1); } route(); };
// an empty hour in the week view: a new event then, an hour long
ACT.calSlot = (b) => { flushDayNote(); PL.sel = b.dataset.d; const h = String(+b.dataset.h % 24).padStart(2, '0'); eventForm(null, b.dataset.d, h + ':00'); };
ACT.calToday = () => { flushDayNote(); const t = todayD(); PL.month = new Date(t.getFullYear(), t.getMonth(), 1); PL.sel = iso(t); route(); };
ACT.calNew = () => eventForm(null, PL.sel);
ACT.calEdit = (b) => {
  if (b.dataset.id[0] === 'i') { const e = PL.data.events.find((x) => x.id === b.dataset.id && x.occurs === b.dataset.o); return e && inviteView(e); }
  if (b.dataset.id[0] === 't') {   // a team or department event: whoever can change it gets the form, everyone else just reads it
    const e = PL.data.events.find((x) => x.id === b.dataset.id && x.occurs === b.dataset.o); if (!e) return;
    if (e.canEdit) return eventForm(e);
    const when = e.end_date ? fmt(e.date) + (e.start_time ? ' ' + tfmt(e.start_time) : '') + ' – ' + fmt(e.end_date) + (e.end_time ? ' ' + tfmt(e.end_time) : '') : nice(parse(e.occurs)) + (e.start_time ? ', ' + tfmt(e.start_time) + (e.end_time ? ' – ' + tfmt(e.end_time) : '') : ', all day');
    return modal('<h2>' + esc(e.title) + '</h2><p class="sub"><span class="extdot" style="--ev:' + esc(e.color) + '"></span>' + esc(e.cal) + ' · ' + (e.shared === 'dept' ? 'for everyone in the department' : 'for everyone on the team') + (e.by ? ', added by ' + esc(e.by) : '') + '</p><p style="margin:10px 0">' + when + repeatText(e) + '</p>' + (e.details ? '<p class="muted" style="white-space:pre-wrap">' + esc(e.details) + '</p>' : '') + joinBtn(e) +
      '<div class="acts" style="justify-content:space-between"><span>' + noteBtn(e) + '</span><button class="btn" data-act="closeModal">Close</button></div>');
  }
  eventForm(PL.data.events.find((e) => e.id === +b.dataset.id && e.occurs === b.dataset.o));
};

// --- calendar apps (CalDAV) ---
function davModal(pw) {
  const url = location.origin + '/dav/', u = S.me.username;
  const field = (label, v, id) => '<label class="f">' + label + '<span class="copyrow"><input readonly value="' + esc(v) + '" id="' + id + '"><button type="button" class="btn sm" data-act="davCopy" data-id="' + id + '">Copy</button></span></label>';
  modal('<h2>Connect a calendar app</h2><p class="sub" style="margin-bottom:12px">Your Planner shows up in calendar apps that support CalDAV, like the calendar built into Linux (GNOME or KDE), Thunderbird, Apple Calendar and DAVx5 on Android. ' +
    'Changes go both ways for <b>Planner</b>; <b>Absences</b> and <b>Company holidays</b> show up read-only.</p>' +
    '<div style="display:flex;flex-direction:column;gap:10px">' + field('Server address', url, 'davUrl') + field('Username', u, 'davUser') +
    (pw ? field('App password (shown once: copy it now)', pw, 'davPw') + '<div class="banner warn" style="font-size:13px">This password only works for calendar apps. You can turn it off here at any time.</div>'
      : S.me.dav ? '<div class="banner ok" style="font-size:13px">A calendar app password is set up' + (S.me.davCreated ? ' (made ' + when(S.me.davCreated) + ')' : '') + '. Lost it? Make a new one; the old one stops working.</div>'
      : '<div class="banner info" style="font-size:13px">Calendar apps sign in with a separate app password, not your tracker password.</div>') + '</div>' +
    '<details style="margin-top:16px"><summary style="cursor:pointer;font-weight:600">Steps for the Linux calendar</summary><ol class="steps">' +
      '<li><b>GNOME</b> (Ubuntu, Fedora): open <b>Settings \u203a Online Accounts</b>, choose <b>Calendar, Contacts and Files</b> (or <b>WebDAV</b>), enter the server address, username and app password, and leave only <b>Calendar</b> turned on. The calendars appear in the Calendar app.</li>' +
      '<li>If your GNOME has no WebDAV option: open <b>Evolution</b> \u203a <b>File \u203a New \u203a Calendar</b>, type <b>CalDAV</b>, paste the server address, click <b>Find Calendars</b> and sign in. GNOME Calendar shows them too.</li>' +
      '<li><b>KDE</b>: in <b>Merkuro</b> or <b>KOrganizer</b>, add a calendar source \u203a <b>DAV groupware resource</b> \u203a <b>CalDAV</b>, then enter the same three details.</li></ol></details>' +
    '<div class="acts" style="justify-content:space-between;margin-top:16px">' + (S.me.dav ? '<button type="button" class="btn danger" data-act="davOff">Turn off</button>' : '<span></span>') +
    '<span><button type="button" class="btn" data-act="closeModal">Close</button> <button type="button" class="btn primary" data-act="davNew">' + (S.me.dav ? 'Make a new app password' : 'Make an app password') + '</button></span></div>');
}
ACT.davSetup = () => davModal();
ACT.davNew = async () => {
  if (S.me.dav && !(await ask('Make a new app password? Calendar apps using the old one will need the new one.', 'Make a new password', false))) return;
  const r = await api('POST', '/api/me/dav'); S.me.dav = true; S.me.davCreated = Date.now(); davModal(r.password);
};
ACT.davOff = async () => { if (!(await ask('Turn off calendar app sync? Connected calendar apps will stop updating.', 'Turn off sync', true))) return; await api('DELETE', '/api/me/dav'); S.me.dav = false; davModal(); toast('Calendar app sync is off.'); };
ACT.davCopy = (b) => { const el = $('#' + b.dataset.id); el.select(); try { navigator.clipboard.writeText(el.value); } catch { document.execCommand('copy'); } b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); };

// --- event form (modal) ---
// ev: the event to change (null for a new one); at: a start time for a new event ("14:00", from an hour in the week view);
// "Suggest a status" (Team status, for agents): the status an event offers to set when it starts. Only statuses from your
// own team's list (never Offline). One that's no longer on the list (removed, or after a move to another team) counts as none.
const stMine = () => { const me = window.CDSTATUS && window.CDSTATUS.me && window.CDSTATUS.me(); return me && me.on ? me.types.filter((t) => t.base !== 'offline') : null; };
const stKeep = (e) => { const L = stMine(); return e && e.status_id && L && L.some((t) => t.id === e.status_id) ? e.status_id : null; };
function stSuggestField(cur) {
  const L = stMine(); if (!L) return '';
  return '<label class="f" id="evStatF">Suggest a status<select name="status" id="evStatus"><option value="">Don’t suggest one</option>' + L.map((t) => '<option value="' + t.id + '"' + (t.id === cur ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' +
    '<span class="fhelp">When it starts, CrewDesk asks if you want to switch to this status, and offers Available again when it ends. It never changes your status by itself. Events with a start and end time on one day.</span></label>';
}
// src: an event to copy into the new one (Duplicate): its title, times, category, details, link and alerts, as a one-off
function eventForm(ev, date, at, src) {
  const P = ev || src || null;   // where the fields' values come from
  const shared = !!ev && !!ev.shared, series = !!ev && ev.repeat !== 'none' && !shared;   // a team event changes as a whole series
  const scopes = PL.scopes || [], forSel = scopes.length && (!ev || shared) ? '<label class="f">For<select name="forwho" data-change="evFor">' + (shared ? '' : '<option value="">Just me</option>') +
    scopes.map((s) => '<option value="' + s.scope + ':' + s.id + '"' + (shared && ev.shared === s.scope && ev.scopeId === s.id ? ' selected' : '') + '>Everyone ' + (s.scope === 'dept' ? 'in the ' + esc(s.name) + ' department' : 'on ' + esc(s.name)) + '</option>').join('') +
    '</select><span class="fhelp" id="evForHelp" hidden>It shows on each person’s calendar and Home. They can’t change it, and it has no alerts.</span></label>' : '';
  PL.ev = { ev, status: stKeep(P), alerts: P ? P.alerts.map((a) => ({ ...a })) : [{ minutes: 10, sound: PL.sound }], weekdays: ev ? ev.weekdays.slice() : [], invitees: ev && ev.invitees ? ev.invitees.map((p) => ({ ...p })) : [], category: P && P.category_id ? P.category_id : (PL.lastCat && PL.cats.some((c) => c.id === PL.lastCat) ? PL.lastCat : PL.cats[0] && PL.cats[0].id) };
  const o = (arr, cur) => arr.map(([v, l]) => '<option value="' + v + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + l + '</option>').join('');
  modal('<h2>' + (ev ? 'Edit event' : src ? 'Duplicate “' + esc(src.title) + '”' : 'New event') + '</h2>' + (src ? '<p class="sub">Pick the date for the copy. It doesn’t repeat; change anything else you like.</p>' : '') + '<form data-form="calEvent" id="evForm">' +
    (series ? '<div class="banner info" style="font-size:13px">This event repeats. Change:<label class="radio"><input type="radio" name="scope" value="one" data-change="evScope" checked> Only ' + nice(parse(ev.occurs)) + '</label>' +
      '<label class="radio"><input type="radio" name="scope" value="all" data-change="evScope"> This one and the ones after it</label>' + (laterOnly(ev) ? '<span class="fhelp">The ones before ' + nice(parse(ev.occurs)) + ' stay as they are.</span>' : '') + '</div>' : '') +
    '<label class="f">Title<input name="title" required maxlength="200" value="' + esc(P ? P.title : '') + '"></label>' + forSel +
    '<div class="row"><label class="f">Date<input type="date" name="date" required value="' + (series ? ev.occurs : ev ? ev.date : date || iso(todayD())) + '"></label>' +
    '<label class="f" id="evEndF">Ends on (optional)<input type="date" name="end_date" value="' + (ev && ev.end_date || '') + '"></label>' +
    '<label class="f" id="evRepeatF">Repeats<select name="repeat" data-change="evRepeat">' + o([['none', 'Never'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']], ev ? ev.repeat : 'none') + '</select></label></div>' +
    '<div class="repbox" id="evRep"><div class="row" style="align-items:center">Every<input type="number" name="interval" min="1" max="365" value="' + (ev ? ev.interval : 1) + '" style="width:72px;height:34px"><span id="evUnit"></span></div>' +
      '<div class="row" id="evWdRow" style="align-items:center">On<span class="wdpick">' + WD.map((w, i) => '<button type="button" data-act="evWd" data-v="' + i + '" title="' + w + '" aria-pressed="false">' + w[0] + '</button>').join('') + '</span></div>' +
      '<div class="row" style="align-items:center">Ends<select name="ends" data-change="evRepeat" style="height:34px">' + o([['never', 'Never'], ['on', 'On date']], ev && ev.until ? 'on' : 'never') + '</select><input type="date" name="until" value="' + (ev && ev.until || '') + '" style="height:34px"></div>' +
      '<div class="muted" id="evHint" style="font-size:12px"></div></div>' +
    '<div class="row"><label class="f">Start time (optional)<input type="time" name="start_time" value="' + (P && P.start_time || at || '') + '"></label><label class="f">End time<input type="time" name="end_time" value="' + (P && P.end_time || (at && !ev ? String(Math.min(23, +at.slice(0, 2) + 1)).padStart(2, '0') + at.slice(2) : '')) + '"></label></div>' +
    '<div class="fgrp" id="evAlertsF">Alerts<div id="evAlerts"></div><button type="button" class="btn sm" data-act="evAlertAdd" id="evAlertAdd" style="align-self:flex-start">' + ic('plus') + ' Add alert</button>' +
      '<span class="fhelp">All-day events alert from 9am. Alerts ring while CrewDesk is open in a browser tab.</span></div>' + (shared || isShift(ev || {}) ? '' : stSuggestField(PL.ev.status)) +
    '<label class="f" id="evCatF">Category<span class="row" style="gap:8px;align-items:center;flex-wrap:nowrap"><span class="dot big" id="evCatDot"></span><select name="category_id" data-change="evCat" style="flex:1">' + PL.cats.map((c) => '<option value="' + c.id + '"' + (c.id === PL.ev.category ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') + '<option value="new">New category…</option></select></span></label>' +
    '<label class="f">Meeting link<input name="link" type="url" maxlength="500" placeholder="https://" autocomplete="off" value="' + esc(P && P.link || '') + '"><span class="fhelp">Teams, Zoom or any web link: the event and its alert get a <b>Join</b> button.</span></label>' +
    '<label class="f">Details<textarea name="details" rows="2" class="ta">' + esc(P ? P.details : '') + '</textarea><span class="fhelp" id="evDetHelp"' + (PL.ev.invitees.length ? '' : ' hidden') + '>Only you see the details. People you invite see the title, times and link.</span></label>' +
    (shared || isShift(ev || {}) ? '' : '<div class="fgrp" id="evInvF">Invite people<div class="invchips" id="evInv"></div><span class="invsearch"><input id="evInvQ" type="search" placeholder="Type a name to invite someone" autocomplete="off" aria-label="Invite someone"><span class="invpick" id="evInvPick" hidden></span></span>' +
      '<span class="fhelp">Anyone in CrewDesk. It shows on their calendar with your name; they accept or decline, and you see their answer.</span></div>') +
    '<div class="err"></div>' +
    '<div class="acts" style="justify-content:space-between">' + (ev ? '<span class="row" style="gap:8px"><button type="button" class="btn danger" data-act="evDelete">Delete</button>' + (shared ? '' : '<button type="button" class="btn" data-act="evDup">' + ic('copy') + ' Duplicate</button>') + noteBtn(ev) + '</span>' : '<span></span>') +
    '<span><button type="button" class="btn" data-act="closeModal">Cancel</button> <button class="btn primary" type="submit">Save</button></span></div></form>');
  const f = $('#evForm');
  ['interval', 'until', 'date'].forEach((n) => f.elements[n].addEventListener('input', evRepeatUI));
  renderEvAlerts(); evCatDot(); evRepeatUI(); evForUI(); invWire();
  if (src) { f.elements.date.focus(); } else f.elements.title.focus();
}
// ---------- invites: the owner picks people in the event form; answers show next to each name ----------
const INV_ANSWER = { yes: ['Going', 'ok'], no: ['Declined', 'bad'], none: ['Not answered', ''] };
function renderInv() {
  const box = $('#evInv'); if (!box) return; const L = PL.ev.invitees;
  box.innerHTML = L.map((p, i) => '<span class="invchip">' + av(p.name, 'sm', p.id) + esc(p.name) + (p.answer ? '<span class="invans ' + INV_ANSWER[p.answer][1] + '">' + INV_ANSWER[p.answer][0] + '</span>' : '<span class="invans">New</span>') +
    '<button type="button" class="ibtn" data-act="invRemove" data-i="' + i + '" aria-label="Take ' + esc(p.name) + ' off">' + ic('close') + '</button></span>').join('');
  const h = $('#evDetHelp'); if (h) h.hidden = !L.length;
}
function invWire() {
  renderInv(); const qi = $('#evInvQ'), pick = $('#evInvPick'); if (!qi) return; let tm, seq = 0;
  qi.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(async () => {
    const term = qi.value.trim(), my = ++seq; if (term.length < 2) { pick.hidden = true; return; }
    const r = await api('GET', '/api/cal/people?q=' + encodeURIComponent(term)).catch(() => ({ people: [] })); if (my !== seq) return;
    const list = r.people.filter((p) => !PL.ev.invitees.some((x) => x.id === p.id)); PL.invFound = list;
    pick.innerHTML = list.length ? list.map((p, i) => '<button type="button" data-act="invAdd" data-i="' + i + '">' + av(p.name, 'sm', p.id) + esc(p.name) + '<span class="muted">' + esc(p.role === 'agent' ? 'Agent' : p.role === 'manager' ? 'Manager' : 'Director') + '</span></button>').join('') : '<span class="muted">Nobody by that name.</span>';
    pick.hidden = false;
  }, 200); });
  qi.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const b = pick.querySelector('button'); if (b && !pick.hidden) b.click(); } });
}
ACT.invAdd = (b) => { const p = PL.invFound[+b.dataset.i]; if (p && PL.ev.invitees.length < 50) PL.ev.invitees.push({ id: p.id, name: p.name, answer: null }); const qi = $('#evInvQ'); qi.value = ''; $('#evInvPick').hidden = true; renderInv(); qi.focus(); };
ACT.invRemove = (b) => { PL.ev.invitees.splice(+b.dataset.i, 1); renderInv(); };

// ---------- an event you're invited to: read-only, with Accept / Decline and your own alerts ----------
function inviteView(e) {
  const I = e.invite, when = e.end_date ? fmt(e.date) + (e.start_time ? ' ' + tfmt(e.start_time) : '') + ' – ' + fmt(e.end_date) + (e.end_time ? ' ' + tfmt(e.end_time) : '') : nice(parse(e.occurs)) + (e.start_time ? ', ' + tfmt(e.start_time) + (e.end_time ? ' – ' + tfmt(e.end_time) : '') : ', all day');
  PL.ev = { ev: e, status: stKeep(e), alerts: e.alerts.map((a) => ({ ...a })) };
  modal('<h2>' + esc(e.title) + (I.changed ? ' <span class="pill warn">Changed</span>' : '') + '</h2><p class="sub">' + esc(e.cal) + '</p><p style="margin:10px 0">' + when + repeatText(e) + '</p>' + joinBtn(e) +
    '<div class="invanswer" role="group" aria-label="Your answer"><span>' + (I.answer === 'yes' ? 'You’re going.' : 'Are you going?') + '</span><button type="button" class="btn' + (I.answer === 'yes' ? ' on' : ' primary') + '" data-act="invAnswer" data-v="yes">' + ic('check') + ' Accept</button><button type="button" class="btn" data-act="invAnswer" data-v="no">Decline</button></div>' +
    '<div class="fgrp">Your alerts<div id="evAlerts"></div><button type="button" class="btn sm" data-act="evAlertAdd" id="evAlertAdd" style="align-self:flex-start">' + ic('plus') + ' Add alert</button><span class="fhelp">Just for you. They ring while CrewDesk is open in a browser tab.</span></div>' + stSuggestField(PL.ev.status) +
    '<div class="acts" style="justify-content:space-between"><span>' + noteBtn(e) + '</span><span><button type="button" class="btn" data-act="closeModal">Close</button> <button type="button" class="btn primary" data-act="invAlerts">Save alerts</button></span></div>');
  renderEvAlerts();
  if (I.changed) api('POST', '/api/cal/invites/' + I.id + '/seen').then(() => { I.changed = false; renderCalGrid(); renderCalDay(); }).catch(() => {});
}
ACT.invAnswer = async (b) => {
  const e = PL.ev.ev, id = e.invite.id, was = e.invite.answer, a = b.dataset.v;
  await api('POST', '/api/cal/invites/' + id + '/answer', { answer: a }); closeModal();
  const back = async () => { await api('POST', '/api/cal/invites/' + id + '/answer', { answer: was }); refreshAlerts(); route(); };
  if (a === 'no') toast('Declined “' + e.title + '”. It’s off your calendar.', { label: 'Undo', fn: back }); else toast('You’re going. ' + (e.by || 'They').split(' ')[0] + ' can see that.');
  refreshAlerts(); route();
};
ACT.invAlerts = async () => { const s = $('#evStatus'); await api('PATCH', '/api/cal/invites/' + PL.ev.ev.invite.id, { alerts: PL.ev.alerts, ...(s ? { status: +s.value || null } : {}) }); closeModal(); toast('Saved.'); refreshAlerts(); route(); };

// ---------- notes taken on an event: one personal note per event and day ----------
// a meeting (an event you invited people to, or one you're invited to) starts its note with who and the usual headings;
// an invitee sees only who invited them, since invitees don't see each other
const meetingNote = (e) => {
  const who = e.invite ? 'Invited by ' + (e.by || 'the organizer') : e.invitees && e.invitees.length ? 'Invited: ' + e.invitees.map((p) => p.name).join(', ') : '';
  return who ? '**' + who + '**\n\n## Agenda\n\n- \n\n## Notes\n\n\n\n## Next steps\n\n- [ ] \n' : '';
};
const evRefOf = (e) => (typeof e.id === 'number' ? 'e:' + e.id : String(e.id)[0] + ':' + String(e.id).slice(1));
const noteBtn = (e) => (e && e.id != null && e.occurs ? '<button type="button" class="btn" data-act="evNotes" data-id="' + esc(String(e.id)) + '" data-o="' + e.occurs + '">' + ic('notes') + (e.noteId ? ' Open notes' : ' Take notes') + '</button>' : '');
ACT.evNotes = async (b) => {
  const e = PL.data.events.find((x) => String(x.id) === b.dataset.id && x.occurs === b.dataset.o); if (!e) return;
  let id = e.noteId;
  if (!id) { const d = parse(e.occurs), r = await api('POST', '/api/notes', { title: e.title + ' · ' + WD[d.getDay()].slice(0, 3) + ', ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate(), body: meetingNote(e), eventRef: evRefOf(e), eventOn: e.occurs }); id = r.note.id; }
  closeModal(); PL.cur = { id }; PL.openEdit = !e.noteId; PL.fview = 'all'; location.hash = '#/notes';   // a note just made for the event opens ready to type
};
// from the note back to its day on the Calendar
ACT.noteToCal = () => { const k = PL.cur && PL.cur.event_on; if (!k) return; flushNote(); const d = parse(k); PL.sel = k; PL.month = new Date(d.getFullYear(), d.getMonth(), 1); location.hash = '#/calendar'; };
// Duplicate: the same event as a new one-off, on a date picked next
ACT.evDup = () => { const src = PL.ev && PL.ev.ev; if (!src) return; closeModal(); eventForm(null, src.occurs || src.date, null, src); };
// "For": a team or department event has no alerts or category of its own
function evForUI() { const f = $('#evForm'), on = !!(f && f.elements.forwho && f.elements.forwho.value); for (const id of ['evAlertsF', 'evStatF', 'evCatF', 'evInvF']) { const el = $('#' + id); if (el) el.hidden = on; } const h = $('#evForHelp'); if (h) h.hidden = !on; }
CHANGE.evFor = () => evForUI();
function evRepeatUI() {
  const f = $('#evForm'); if (!f) return;
  const one = PL.ev.ev && PL.ev.ev.repeat !== 'none' && f.elements.scope && f.elements.scope.value === 'one';
  const r = f.elements.repeat.value, n = Math.max(1, +f.elements.interval.value || 1);
  $('#evRepeatF').hidden = one; $('#evRep').hidden = one || r === 'none';
  $('#evEndF').hidden = r !== 'none' || one; if (r !== 'none') f.elements.end_date.value = '';
  if (r === 'none') return;
  $('#evUnit').textContent = UNIT[r] + (n > 1 ? 's' : '');
  $('#evWdRow').hidden = r !== 'weekly' && r !== 'daily'; f.elements.until.hidden = f.elements.ends.value !== 'on';
  const allOn = r === 'daily' && !PL.ev.weekdays.length;
  document.querySelectorAll('[data-act=evWd]').forEach((b) => { const on = allOn || PL.ev.weekdays.includes(+b.dataset.v); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const d = f.elements.date.value ? parse(f.elements.date.value) : todayD();
  let s = n === 1 ? { daily: 'Every day', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' }[r] : 'Every ' + n + ' ' + UNIT[r] + 's';
  if (r === 'daily' && PL.ev.weekdays.length) {
    const w = PL.ev.weekdays.slice().sort(), off = [0, 1, 2, 3, 4, 5, 6].filter((i) => !w.includes(i));
    s += w.join() === '1,2,3,4,5' ? ', Monday to Friday' : off.length <= 3 ? ' except ' + off.map((i) => WD[i].slice(0, 3)).join(', ') : ' on ' + w.map((i) => WD[i].slice(0, 3)).join(', ');
  }
  if (r === 'weekly') s += ' on ' + (PL.ev.weekdays.length ? PL.ev.weekdays.slice().sort().map((i) => WD[i].slice(0, 3)).join(', ') : WD[d.getDay()]);
  if (r === 'monthly') s += ' on day ' + d.getDate() + (d.getDate() > 28 ? ' (or the last day of shorter months)' : '');
  if (r === 'yearly') s += ' on ' + MONTHS[d.getMonth()] + ' ' + d.getDate();
  if (f.elements.ends.value === 'on' && f.elements.until.value) s += ', until ' + niceY(f.elements.until.value);
  $('#evHint').textContent = s + '.';
}
CHANGE.evRepeat = evRepeatUI;
CHANGE.evScope = (el) => { const f = $('#evForm'); f.elements.date.value = el.value === 'one' || laterOnly(PL.ev.ev) ? PL.ev.ev.occurs : PL.ev.ev.date; evRepeatUI(); };
ACT.evWd = (b) => {
  const v = +b.dataset.v, daily = $('#evForm').elements.repeat.value === 'daily';
  if (daily && !PL.ev.weekdays.length) PL.ev.weekdays = [0, 1, 2, 3, 4, 5, 6];   // daily starts with every day on; tap days to turn them off
  const w = PL.ev.weekdays, i = w.indexOf(v);
  if (i >= 0) { if (daily && w.length === 1) { toast('Keep at least one day.'); return; } w.splice(i, 1); } else w.push(v);
  if (daily && w.length === 7) PL.ev.weekdays = [];
  evRepeatUI();
};
function evCatDot() { const c = PL.cats.find((x) => x.id === PL.ev.category); if (c) $('#evCatDot').style.background = c.color; }
CHANGE.evCat = async (el) => {
  if (el.value !== 'new') { PL.ev.category = +el.value; evCatDot(); return; }
  const name = (await askText({ title: 'New category', body: 'For example Work, Personal or Medical.', max: 40, okLabel: 'Add' }) || '').trim();
  if (!name) { el.value = String(PL.ev.category); return; }
  try {
    const r = await api('POST', '/api/cal/categories', { name }); PL.cats.push(r.category); PL.ev.category = r.category.id;
    const o = document.createElement('option'); o.value = r.category.id; o.textContent = r.category.name; el.insertBefore(o, el.querySelector('option[value=new]')); el.value = String(r.category.id); evCatDot();
  } catch (e) { toast(e.message); el.value = String(PL.ev.category); }
};
function renderEvAlerts() {
  const al = PL.ev.alerts;
  $('#evAlerts').innerHTML = al.length ? al.map((a, i) => '<div class="arow"><select data-change="evAlert" data-i="' + i + '" data-k="minutes" aria-label="When">' +
    ALERT_TIMES.map(([m, l]) => '<option value="' + m + '"' + (m === a.minutes ? ' selected' : '') + '>' + l + '</option>').join('') +
    (ALERT_TIMES.some(([m]) => m === a.minutes) ? '' : '<option value="' + a.minutes + '" selected>' + a.minutes + ' minutes before</option>') + '</select>' +
    '<select data-change="evAlert" data-i="' + i + '" data-k="sound" aria-label="Sound">' + soundOpts(a.sound) + '</select>' +
    '<button type="button" class="ibtn" data-act="evAlertPlay" data-i="' + i + '" aria-label="Play sound">' + ic('play') + '</button><button type="button" class="ibtn del" data-act="evAlertDel" data-i="' + i + '" aria-label="Remove alert">' + ic('close') + '</button></div>').join('')
    : '<span style="font-weight:400">No alerts.</span>';
  $('#evAlertAdd').hidden = al.length >= 5;
}
CHANGE.evAlert = (el) => { const a = PL.ev.alerts[+el.dataset.i]; if (el.dataset.k === 'minutes') a.minutes = +el.value; else { a.sound = el.value; playSound(a.sound); } };
ACT.evAlertAdd = () => { PL.ev.alerts.push({ minutes: PL.ev.alerts.length ? 60 : 10, sound: PL.sound }); renderEvAlerts(); };
ACT.evAlertDel = (b) => { PL.ev.alerts.splice(+b.dataset.i, 1); renderEvAlerts(); };
ACT.evAlertPlay = (b) => playSound(PL.ev.alerts[+b.dataset.i].sound);
FORM.calEvent = async (d) => {
  const st = PL.ev, ev = st.ev, one = ev && ev.repeat !== 'none' && d.scope === 'one';
  if (d.end_date && d.end_date < d.date) throw new Error('The event ends before it starts.');
  const body = { title: d.title, date: d.date, end_date: d.repeat === 'none' && d.end_date && d.end_date !== d.date ? d.end_date : null, start_time: d.start_time || null, end_time: d.end_time || null, repeat: d.repeat, interval: +d.interval || 1, weekdays: st.weekdays,
    until: d.ends === 'on' && d.until ? d.until : null, details: d.details, link: d.link, category_id: st.category, alerts: st.alerts, invitees: st.invitees.map((p) => p.id), ...('status' in d ? { status: +d.status || null } : {}) };
  if (d.forwho || (ev && ev.shared)) {   // for a team or a department: kept apart from your own events
    const [scope, scopeId] = (d.forwho || ev.shared + ':' + ev.scopeId).split(':'), tb = { ...body, scope, scopeId: +scopeId }; delete tb.category_id; delete tb.alerts; delete tb.invitees; delete tb.status;
    if (ev) await api('PATCH', '/api/cal/team-events/' + String(ev.id).slice(1), tb); else await api('POST', '/api/cal/team-events', tb);
    PL.sel = d.date; const dd = parse(d.date); PL.month = new Date(dd.getFullYear(), dd.getMonth(), 1);
    closeModal(); toast('Saved. It’s on everyone’s calendar now.'); refreshAlerts(); route(); return;
  }
  PL.lastCat = st.category;
  if (one) {   // split this one day off the series: skip it there, save it as its own event
    await api('PATCH', '/api/cal/events/' + ev.id, { exceptions: ev.exceptions.concat(ev.occurs) });
    await api('POST', '/api/cal/events', { ...body, repeat: 'none', interval: 1, weekdays: [], until: null, end_date: null });
  } else if (ev && laterOnly(ev)) {   // this one and the ones after it; skipped days after it stay skipped if the date didn't move
    const undo = await splitSeries(ev, { ...body, exceptions: d.date === ev.occurs ? ev.exceptions.filter((x) => x >= ev.occurs) : [] });
    PL.sel = d.date; const dd = parse(d.date); PL.month = new Date(dd.getFullYear(), dd.getMonth(), 1);
    closeModal(); toast('Saved from ' + nice(parse(ev.occurs)) + ' on. The ones before stay as they were.', { label: 'Undo', fn: async () => { await undo(); toast('Put back.'); refreshAlerts(); route(); } }); refreshAlerts(); route(); return;
  } else if (ev) await api('PATCH', '/api/cal/events/' + ev.id, body);
  else await api('POST', '/api/cal/events', body);
  PL.sel = d.date; const dd = parse(d.date); PL.month = new Date(dd.getFullYear(), dd.getMonth(), 1);
  closeModal(); toast('Saved.'); refreshAlerts(); route();
};
ACT.evDelete = async () => {
  const ev = PL.ev.ev, f = $('#evForm'), one = ev.repeat !== 'none' && f.elements.scope && f.elements.scope.value === 'one';
  // no "are you sure": it's done, and Undo puts it back
  const after = () => { refreshAlerts(); route(); };
  if (ev.shared) {
    const tid = String(ev.id).slice(1); await api('DELETE', '/api/cal/team-events/' + tid);
    closeModal(); toast('“' + ev.title + '” is off everyone’s calendar.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/cal/team-events/' + tid + '/restore'); toast('Put back.'); } catch (e) { toast(e.message); } after(); } });
    return after();
  }
  if (one) {
    await api('PATCH', '/api/cal/events/' + ev.id, { exceptions: ev.exceptions.concat(ev.occurs) });
    closeModal(); toast('Skipped on ' + nice(parse(ev.occurs)) + '.', { label: 'Undo', fn: async () => { await api('PATCH', '/api/cal/events/' + ev.id, { exceptions: ev.exceptions }); toast('Put back.'); after(); } });
  } else if (laterOnly(ev)) {   // this one and the ones after it: the series just ends the day before
    const was = { until: ev.until, exceptions: ev.exceptions };
    await api('PATCH', '/api/cal/events/' + ev.id, { until: iso(addDays(parse(ev.occurs), -1)), exceptions: ev.exceptions.filter((x) => x < ev.occurs) });
    closeModal(); toast('Deleted from ' + nice(parse(ev.occurs)) + ' on. The ones before stay.', { label: 'Undo', fn: async () => { await api('PATCH', '/api/cal/events/' + ev.id, was); toast('Put back.'); after(); } });
  } else {
    await api('DELETE', '/api/cal/events/' + ev.id);
    const keep = {}; for (const k of ['category_id', 'title', 'date', 'end_date', 'start_time', 'end_time', 'color', 'repeat', 'interval', 'weekdays', 'until', 'exceptions', 'alerts', 'details', 'link']) keep[k] = ev[k];
    keep.status = stKeep(ev);
    if (ev.invitees && ev.invitees.length) keep.invitees = ev.invitees.map((p) => p.id);   // Undo invites them again
    closeModal(); toast('“' + ev.title + '” deleted.', { label: 'Undo', fn: async () => { await api('POST', '/api/cal/events', keep); toast('Put back.'); after(); } });
  }
  after();
};

// --- notes ---
async function viewNotes() {
  flushDayNote();
  [PL.notes, PL.folders] = await Promise.all([api('GET', '/api/notes' + (PL.nq ? '?q=' + encodeURIComponent(PL.nq) : '')).then((r) => { PL.bin = r.bin || 0; return r.notes; }), api('GET', '/api/notes/folders').then((r) => r.folders)]);
  if (PL.cur) { PL.cur = PL.notes.find((n) => n.id === PL.cur.id) || null; PL.preview = !PL.openEdit && noteHasText(PL.cur); PL.openEdit = false; }
  shell('notes', notesKind('personal') + '<header class="between"><div><h1>Personal notes' + helpLink('notes') + '</h1><p class="sub">Private to you.</p></div><div class="row"><button class="btn" data-act="nfOpen" data-kind="me">Import</button>' + nbinBtn('/api/notes', PL.bin) + '</div></header>' +
    '<div class="notesgrid withfp' + (PL.cur ? ' editing' : '') + '" id="notesGrid"><section class="card fpane" id="nfpane" aria-label="Folders"></section><section class="card nlist"><div class="nsearch"><input id="nq" type="search" placeholder="Search notes" aria-label="Search notes" value="' + esc(PL.nq) + '"><button class="btn primary" data-act="noteNew">' + ic('plus') + ' New</button></div><div id="nselbar"></div><div id="nitems"></div></section>' +
    '<section class="card neditor" id="neditor"></section></div>');
  let tm; $('#nq').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(async () => { PL.nq = e.target.value.trim(); PL.notes = (await api('GET', '/api/notes' + (PL.nq ? '?q=' + encodeURIComponent(PL.nq) : ''))).notes; renderNoteList(); }, 250); });
  renderNoteList(); renderEditor();
}
const noteTitle = (n) => n.title || (n.body.split('\n').find((l) => l.trim()) || '').replace(/^#+\s*/, '').slice(0, 80) || 'Untitled';
// folders: a menu above the list shows one folder (or the notes in none)
// ---------- the folder pane: personal notes and shared notes ----------
// Each page registers an adapter in FPA (folders, notes as { id, folderId, pinned }, the current view, whether this person can
// change things, and how to reach the server). Folders nest; notes and folders move by dragging onto a folder, or with Move to….
const FPA = {}, FPOPEN = {}, FPSEL = {};
const fpKids = (folders) => { const m = new Map(); for (const f of folders) { const p = f.parent || 0; if (!m.has(p)) m.set(p, []); m.get(p).push(f); } return m; };
function fpPath(folders, id) { const by = new Map(folders.map((f) => [f.id, f])), out = []; let f = by.get(id); for (let i = 0; f && i < 20; i++) { out.unshift(f.name); f = f.parent ? by.get(f.parent) : null; } return out.join(' / '); }
const fpUnder = (folders, id) => { const kids = fpKids(folders), out = new Set([id]); const walk = (p) => (kids.get(p) || []).forEach((k) => { out.add(k.id); walk(k.id); }); walk(id); return out; };
// <option>s for a folder picker, each as its path, sorted the way the tree reads
function fpOptions(folders, sel, skip) {
  const kids = fpKids(folders), out = [];
  const walk = (p, d) => (kids.get(p) || []).forEach((f) => { if (skip && skip.has(f.id)) return; out.push('<option value="' + f.id + '"' + (f.id === sel ? ' selected' : '') + '>' + ' '.repeat(d) + esc(f.name) + '</option>'); walk(f.id, d + 1); });
  walk(0, 0); return out.join('');
}
function fpHtml(A) {
  const kids = fpKids(A.folders), real = A.notes.filter((n) => !n.template), tpls = A.notes.length - real.length, cnt = (fn) => real.filter(fn).length, open = (FPOPEN[A.key] ||= new Set()), W = A.canWrite;
  if (A.view[0] === 'f') { const by = new Map(A.folders.map((f) => [f.id, f])); let f = by.get(+A.view.slice(1)); while (f && f.parent) { open.add(f.parent); f = by.get(f.parent); } }   // the open folder's path stays open
  const row = (v, label, n, icon, depth, f, drop) => '<div class="fprow' + (A.view === v ? ' on' : '') + '" style="--d:' + depth + '"' + (W && drop != null ? ' data-fdrop="' + drop + '" data-fk="' + A.key + '"' : '') + (W && f ? ' draggable="true" data-fdrag="' + f.id + '" data-fk="' + A.key + '"' : '') + '>' +
    (f && kids.has(f.id) ? '<button class="fptog' + (open.has(f.id) ? ' open' : '') + '" data-act="fpTog" data-k="' + A.key + '" data-id="' + f.id + '" aria-label="' + (open.has(f.id) ? 'Close ' : 'Open ') + esc(f.name) + '">' + ic('chevdown') + '</button>' : '<span class="fptog"></span>') +
    '<button class="fpbtn" data-act="fpView" data-k="' + A.key + '" data-v="' + v + '">' + ic(icon) + '<span>' + esc(label) + '</span>' + (n ? '<small>' + n + '</small>' : '') + '</button>' +
    (W && f ? '<button class="ibtn fpmore" data-act="fpMenu" data-k="' + A.key + '" data-id="' + f.id + '" aria-label="Options for ' + esc(f.name) + '" title="Rename, move or delete">' + ic('more') + '</button>' : '') + '</div>';
  const branch = (p, d) => (kids.get(p) || []).map((f) => row('f' + f.id, f.name, cnt((n) => n.folderId === f.id), 'folder', d, f, f.id) + (kids.has(f.id) && open.has(f.id) ? branch(f.id, d + 1) : '')).join('');
  const pins = cnt((n) => n.pinned);
  return '<div class="fphead"><b>Folders</b>' + (W ? '<button class="btn sm" data-act="fpNew" data-k="' + A.key + '" data-p="">' + ic('plus') + ' Folder</button>' : '') + '</div><div class="fptree">' +
    row('all', 'All notes', real.length, A.allIcon || 'notes', 0, null, null) + (pins ? row('pinned', 'Pinned', pins, 'pin', 0, null, null) : '') + (tpls ? row('tpl', 'Templates', tpls, 'copy', 0, null, null) : '') +
    branch(0, 0) + (A.folders.length ? row('none', 'No folder', cnt((n) => !n.folderId), 'inbox', 0, null, '') : '') +
    (A.months && A.months.length ? '<p class="fpsub">By month</p>' + A.months.map((m) => row('m' + m.k, m.label, m.n, 'calendar', 0, null, null)).join('') : '') +
    (W ? (lsGet('cd.fpTipped', '') && !A.tipOpen ? '<button type="button" class="fptipq" data-act="fpTip" data-k="' + A.key + '" title="How to arrange notes and folders" aria-label="How to arrange notes and folders">?</button>'
      : '<p class="fpnote">' + (A.folders.length ? 'Drag a note up or down the list to change the order, or onto a folder to move it. Drag a folder above or below another to reorder, or onto one to put it inside.' : 'Drag a note up or down the list to change the order. Make folders with <b>Folder</b>, then drag notes onto them.') + '</p>') : '') + '</div>';
}
function fpPaint(key) { const A = FPA[key], box = A && $(A.box); if (box) box.innerHTML = fpHtml(A); }
ACT.fpView = (b) => { const A = FPA[b.dataset.k]; if (A) A.setView(b.dataset.v); };
ACT.fpTip = (b) => { const A = FPA[b.dataset.k]; if (!A) return; A.tipOpen = true; fpPaint(A.key); };
const fpTipped = () => lsSet('cd.fpTipped', '1');   // once someone has dragged something, the tips shrink to a ?
ACT.fpTog = (b) => { const o = (FPOPEN[b.dataset.k] ||= new Set()), id = +b.dataset.id; if (o.has(id)) o.delete(id); else o.add(id); fpPaint(b.dataset.k); };
ACT.fpNew = (b) => {
  const A = FPA[b.dataset.k], p = b.dataset.p ? +b.dataset.p : '';
  modal('<h2>New folder</h2><form data-form="fpNew"><input type="hidden" name="k" value="' + esc(A.key) + '"><label class="f">Name<input name="name" maxlength="60" required autocomplete="off"></label>' +
    '<label class="f">Inside<select name="parent"><option value="">Top level</option>' + fpOptions(A.folders, p) + '</select></label><p class="err"></p><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Make folder</button></div></form>');
  setTimeout(() => { const i = document.querySelector('#modalBody input[name=name]'); if (i) i.focus(); }, 30);
};
FORM.fpNew = async (d) => { const A = FPA[d.k], r = await A.api('POST', A.base + '/folders', { name: d.name, parent: d.parent ? +d.parent : null }); if (d.parent) (FPOPEN[A.key] ||= new Set()).add(+d.parent); closeModal(); await A.reload(); A.setView('f' + r.id); };
ACT.fpMenu = (b) => {
  const A = FPA[b.dataset.k], f = A.folders.find((x) => x.id === +b.dataset.id); if (!f) return;
  const n = A.notes.filter((x) => x.folderId === f.id).length, sub = (fpKids(A.folders).get(f.id) || []).length;
  modal('<h2>' + esc(f.name) + '</h2><p class="sub" style="margin-top:-4px">' + esc(fpPath(A.folders, f.id)) + ' · ' + n + ' note' + (n === 1 ? '' : 's') + (sub ? ', ' + sub + ' folder' + (sub === 1 ? '' : 's') : '') + '</p>' +
    '<form data-form="fpEdit"><input type="hidden" name="k" value="' + esc(A.key) + '"><input type="hidden" name="id" value="' + f.id + '"><label class="f">Name<input name="name" maxlength="60" required value="' + esc(f.name) + '"></label>' +
    '<label class="f">Inside<select name="parent"><option value="">Top level</option>' + fpOptions(A.folders, f.parent || null, fpUnder(A.folders, f.id)) + '</select></label><p class="err"></p>' +
    '<div class="acts" style="justify-content:space-between"><span class="row" style="gap:8px"><button type="button" class="btn danger" data-act="fpDel" data-k="' + esc(A.key) + '" data-id="' + f.id + '">Delete</button><button type="button" class="btn" data-act="fpNew" data-k="' + esc(A.key) + '" data-p="' + f.id + '">New folder inside</button></span>' +
    '<span><button type="button" class="btn" data-act="closeModal">Cancel</button> <button class="btn primary" type="submit">Save</button></span></div></form>');
};
FORM.fpEdit = async (d) => {
  const A = FPA[d.k], f = A.folders.find((x) => x.id === +d.id), was = { name: f.name, parent: f.parent || null }, now = { name: d.name, parent: d.parent ? +d.parent : null };
  await A.api('PATCH', A.base + '/folders/' + f.id, now); closeModal(); await A.reload();
  if (was.parent !== now.parent) toast('Moved “' + now.name + '”.', { label: 'Undo', fn: async () => { try { await A.api('PATCH', A.base + '/folders/' + f.id, was); await A.reload(); } catch (e) { toast(e.message); } } });
};
ACT.fpDel = async (b) => {
  const A = FPA[b.dataset.k], f = A.folders.find((x) => x.id === +b.dataset.id); if (!f) return;
  const up = f.parent ? '“' + fpPath(A.folders, f.parent) + '”' : 'No folder';
  let r; try { r = await A.api('DELETE', A.base + '/folders/' + f.id); } catch (e) { return toast(e.message); }
  closeModal(); if (A.view === 'f' + f.id) A.setView(f.parent ? 'f' + f.parent : 'all'); await A.reload();
  if (!r.bin) return toast('Folder deleted.');
  const mine = A.base === '/api/notes'; if (mine) PL.bin = (PL.bin || 0) + 1; else if (typeof SN !== 'undefined' && SN.d) SN.d.bin = (SN.d.bin || 0) + 1; nbinPaint(mine ? PL.bin : SN.d.bin);
  toast('Folder moved to the recycle bin. Its notes moved up to ' + up + '.', { label: 'Undo', fn: async () => {
    try { await A.api('POST', A.base + '/bin/' + r.bin + '/restore'); } catch (e) { return toast(e.message); }
    if (mine) PL.bin = Math.max(0, (PL.bin || 1) - 1); else if (SN.d) SN.d.bin = Math.max(0, (SN.d.bin || 1) - 1);
    nbinPaint(mine ? PL.bin : SN.d.bin); await A.reload();
  } });
};
// moving notes: by dragging, or Move to… after selecting; Undo puts each one back where it was
async function fpMoveNotes(A, ids, fid) {
  const back = ids.map((id) => ({ id, folderId: (A.notes.find((n) => n.id === id) || {}).folderId || null })).filter((m) => m.folderId !== fid);
  if (!back.length) { fpSel(A.key).clear(); A.selecting = false; A.list(); toast(ids.length === 1 ? 'That note is already there.' : 'Those notes are already there.'); return; }
  await A.api('POST', A.base + '/move', { moves: back.map((m) => ({ id: m.id, folderId: fid })) });
  (FPSEL[A.key] ||= new Set()).clear(); A.selecting = false; await A.reload();
  const where = fid ? '“' + fpPath(A.folders, fid) + '”' : 'No folder';
  toast('Moved ' + back.length + (back.length === 1 ? ' note' : ' notes') + ' to ' + where + '.', { label: 'Undo', fn: async () => { try { await A.api('POST', A.base + '/move', { moves: back }); await A.reload(); } catch (e) { toast(e.message); } } });
}
// selecting several notes in the list
const fpSel = (key) => (FPSEL[key] ||= new Set());
function fpSelBar(A) {
  if (!A.canWrite) return '';
  const s = fpSel(A.key);
  if (!A.selecting) return '<div class="fpselbar"><button class="linkbtn" data-act="fpSelect" data-k="' + A.key + '">Select notes to move</button></div>';
  return '<div class="fpselbar on"><b>' + s.size + ' selected</b><button class="linkbtn" data-act="fpSelAll" data-k="' + A.key + '">Select all</button><span class="row fpselacts"><button class="btn sm primary" data-act="fpMoveTo" data-k="' + A.key + '"' + (s.size ? '' : ' disabled') + '>Move to…</button><button class="btn sm" data-act="fpSelect" data-k="' + A.key + '">Done</button></span></div>';
}
ACT.fpSelect = (b) => { const A = FPA[b.dataset.k]; A.selecting = !A.selecting; fpSel(A.key).clear(); A.list(); };
ACT.fpSelAll = (b) => { const A = FPA[b.dataset.k], s = fpSel(A.key); A.shown().forEach((n) => s.add(n.id)); A.list(); };
CHANGE.fpPick = (el) => { const A = FPA[el.dataset.k], s = fpSel(A.key), id = +el.dataset.id; if (el.checked) s.add(id); else s.delete(id); const bar = el.closest('.nlist').querySelector('.fpselbar'); if (bar) bar.outerHTML = fpSelBar(A); };
ACT.fpMoveTo = (b) => {
  const A = FPA[b.dataset.k], n = fpSel(A.key).size; if (!n) return;
  modal('<h2>Move ' + n + (n === 1 ? ' note' : ' notes') + '</h2><form data-form="fpMoveTo"><input type="hidden" name="k" value="' + esc(A.key) + '"><label class="f">To<select name="to"><option value="">No folder</option>' + fpOptions(A.folders, A.view[0] === 'f' ? +A.view.slice(1) : null) + '</select></label>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Move</button></div></form>');
};
FORM.fpMoveTo = async (d) => { const A = FPA[d.k]; closeModal(); await fpMoveNotes(A, [...fpSel(A.key)], d.to ? +d.to : null); };
// a note's row in the list: draggable for writers, with a tick box while selecting
const fpItemAttrs = (A, id) => (A.canWrite && !A.selecting ? ' draggable="true" data-ndrag="' + id + '" data-fk="' + A.key + '"' : '');
const fpItemTick = (A, id) => (A.selecting ? '<input type="checkbox" class="fptick" data-change="fpPick" data-k="' + A.key + '" data-id="' + id + '"' + (fpSel(A.key).has(id) ? ' checked' : '') + ' aria-label="Select this note">' : '');
// dragging: notes (the selected ones too, if this one is selected) and folders, onto a folder or onto No folder
let FPD = null;
document.addEventListener('dragstart', (e) => {
  const n = e.target.closest && e.target.closest('[data-ndrag]'), f = !n && e.target.closest && e.target.closest('[data-fdrag]'); if (!n && !f) return;
  const A = FPA[(n || f).dataset.fk]; if (!A) return;
  if (n) { const id = +n.dataset.ndrag, s = fpSel(A.key); FPD = { k: A.key, notes: s.has(id) ? [...s] : [id] }; } else FPD = { k: A.key, folder: +f.dataset.fdrag };
  e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', 'crewdesk'); } catch {}
  document.body.classList.add('fpdragging'); fpTipped();
});
document.addEventListener('dragend', () => { FPD = null; document.body.classList.remove('fpdragging'); document.querySelectorAll('.fprow.drop').forEach((x) => x.classList.remove('drop')); fpRowClear(); });
// dropping notes on another note in the list puts them just above or below it (pinned notes stay among the pinned ones)
const fpRowClear = (keep) => document.querySelectorAll('.nitemw.dropb,.nitemw.dropa').forEach((x) => { if (x !== keep) x.classList.remove('dropb', 'dropa'); });
function fpRowTarget(e) {
  if (!FPD || !FPD.notes) return null; const w = e.target.closest && e.target.closest('.nitemw[data-ndrag]'); if (!w || w.dataset.fk !== FPD.k) return null;
  const A = FPA[FPD.k], id = +w.dataset.ndrag; if (!A || !A.canArrange || !A.canArrange() || FPD.notes.includes(id)) return null;
  const r = w.getBoundingClientRect(); return { w, id, after: e.clientY > r.top + r.height / 2 };
}
async function fpArrange(A, moving, target, after) {
  const full = A.order(), pin = new Map(A.notes.map((n) => [n.id, n.pinned]));
  if (moving.some((id) => pin.get(id) !== pin.get(target))) return toast('Pinned notes stay at the top. Unpin a note to move it among the others.');
  const mv = full.filter((id) => moving.includes(id)), rest = full.filter((id) => !moving.includes(id)), at = rest.indexOf(target) + (after ? 1 : 0);
  const next = rest.slice(0, at).concat(mv, rest.slice(at)); if (next.join() === full.join()) return;
  try {
    await A.api('POST', A.base + '/order', { ids: next }); fpSel(A.key).clear(); A.selecting = false; await A.reload();
    toast(mv.length === 1 ? 'Note moved.' : mv.length + ' notes moved.', { label: 'Undo', fn: async () => { try { await A.api('POST', A.base + '/order', { ids: full }); await A.reload(); } catch (e) { toast(e.message); } } });
  } catch (e) { toast(e.message); }
}
document.addEventListener('dragover', (e) => {
  const t = fpRowTarget(e); fpRowClear(t && t.w); if (t) { e.preventDefault(); t.w.classList.toggle('dropa', t.after); t.w.classList.toggle('dropb', !t.after); return; }
  if (!FPD) return; const r = e.target.closest && e.target.closest('[data-fdrop]'); document.querySelectorAll('.fprow.drop,.fprow.dropb,.fprow.dropa').forEach((x) => { if (x !== r) x.classList.remove('drop', 'dropb', 'dropa'); });
  if (!r || r.dataset.fk !== FPD.k) return;
  const z = FPD.folder ? fpZone(e, r) : 'into'; if (!z) return;
  e.preventDefault(); r.classList.toggle('drop', z === 'into'); r.classList.toggle('dropb', z === 'before'); r.classList.toggle('dropa', z === 'after');
});
// a folder dragged over a folder row: its top edge puts it above, its bottom edge below, the middle inside (not into itself)
function fpZone(e, r) {
  const A = FPA[FPD.k], under = fpUnder(A.folders, FPD.folder), id = r.dataset.fdrop ? +r.dataset.fdrop : null;
  if (id == null) return 'into';   // No folder: the top level
  if (id === FPD.folder) return null;
  const t = A.folders.find((f) => f.id === id), box = r.getBoundingClientRect(), y = (e.clientY - box.top) / box.height;
  if (y < 0.3 || y > 0.7) return under.has(t && t.parent) ? null : y < 0.3 ? 'before' : 'after';
  return under.has(id) ? null : 'into';
}
document.addEventListener('drop', async (e) => {
  const t = fpRowTarget(e); if (t) { const D = FPD; FPD = null; document.body.classList.remove('fpdragging'); e.preventDefault(); fpRowClear(); await fpArrange(FPA[D.k], D.notes, t.id, t.after); return; }
  if (!FPD) return; const r = e.target.closest && e.target.closest('[data-fdrop]'), D = FPD;
  const z = r && r.dataset.fk === D.k ? (D.folder ? fpZone(e, r) : 'into') : null;
  FPD = null; document.body.classList.remove('fpdragging'); document.querySelectorAll('.fprow.drop,.fprow.dropb,.fprow.dropa').forEach((x) => x.classList.remove('drop', 'dropb', 'dropa'));
  if (!z) return; e.preventDefault();
  const A = FPA[D.k], to = r.dataset.fdrop ? +r.dataset.fdrop : null;
  try {
    if (D.notes) return await fpMoveNotes(A, D.notes, to);
    await fpPlaceFolder(A, D.folder, to, z);
  } catch (err) { toast(err.message); }
});
// moving or reordering a folder by dragging: asks first, then Undo puts it back where it was
async function fpPlaceFolder(A, id, to, z) {
  const f = A.folders.find((x) => x.id === id); if (!f) return;
  const t = to ? A.folders.find((x) => x.id === to) : null, was = f.parent || null;
  const sibs = A.folders.filter((x) => (x.parent || null) === was), next = sibs[sibs.indexOf(f) + 1];   // where it sits now, for Undo
  let msg, body;
  if (z === 'into') {
    if (was === to) return toast(to ? '“' + f.name + '” is already in “' + t.name + '”.' : '“' + f.name + '” is already at the top level.');
    msg = to ? 'Put “' + f.name + '” inside “' + fpPath(A.folders, to) + '”? Its notes and folders go with it.' : 'Move “' + f.name + '” to the top level? Its notes and folders go with it.';
    body = { parent: to, atEnd: true };
  } else {
    const same = (t.parent || null) === was, where = (z === 'before' ? 'above' : 'below') + ' “' + t.name + '”';
    msg = same ? 'Move “' + f.name + '” ' + where + '?' : 'Move “' + f.name + '” ' + where + ', in ' + (t.parent ? '“' + fpPath(A.folders, t.parent) + '”' : 'the top level') + '? Its notes and folders go with it.';
    body = { target: to, after: z === 'after' };
  }
  if (!(await ask(msg, z === 'into' ? 'Move folder' : 'Move it'))) return;
  await A.api('PATCH', A.base + '/folders/' + f.id, body); if (body.parent) (FPOPEN[A.key] ||= new Set()).add(body.parent); await A.reload();
  toast('Moved “' + f.name + '”.', { label: 'Undo', fn: async () => { try { await A.api('PATCH', A.base + '/folders/' + f.id, next ? { target: next.id, after: false } : { parent: was, atEnd: true }); await A.reload(); } catch (e2) { toast(e2.message); } } });
}
// personal notes' adapter
function noteFP() {
  return (FPA.me = Object.assign(FPA.me || {}, {
    key: 'me', box: '#nfpane', base: '/api/notes', canWrite: true, api, folders: PL.folders, view: PL.fview,
    notes: PL.notes.map((n) => ({ id: n.id, folderId: n.folder_id || null, pinned: !!n.pinned, template: !!n.template })),
    setView: (v) => { PL.fview = v; if (PL.cur && !noteShown().includes(PL.cur)) { flushNote(); PL.cur = null; $('#notesGrid').classList.remove('editing'); renderEditor(); } renderNoteList(); },
    reload: async () => { flushNote(); [PL.notes, PL.folders] = await Promise.all([api('GET', '/api/notes' + (PL.nq ? '?q=' + encodeURIComponent(PL.nq) : '')).then((r) => r.notes), api('GET', '/api/notes/folders').then((r) => r.folders)]);
      if (PL.cur) PL.cur = PL.notes.find((n) => n.id === PL.cur.id) || null; if (PL.fview[0] === 'f' && !PL.folders.some((f) => 'f' + f.id === PL.fview)) PL.fview = 'all'; renderNoteList(); renderEditor(); },
    list: () => renderNoteList(), shown: () => noteShown(), order: () => PL.notes.map((n) => n.id), canArrange: () => !PL.nq,
  }));
}
const noteShown = () => PL.notes.filter((n) => (PL.fview === 'tpl' ? !!n.template : !n.template && (PL.fview === 'all' || (PL.fview === 'pinned' ? n.pinned : PL.fview === 'none' ? !n.folder_id : n.folder_id === +PL.fview.slice(1)))));
function renderNoteList() {
  if (PL.fview[0] === 'f' && !PL.folders.some((f) => 'f' + f.id === PL.fview)) PL.fview = 'all';
  const A = noteFP(); fpPaint('me'); const bar = $('#nselbar'); if (bar) bar.innerHTML = fpSelBar(A);
  const fname = new Map(PL.folders.map((f) => [f.id, fpPath(PL.folders, f.id)])), shown = noteShown();
  $('#nitems').innerHTML = shown.length ? shown.map((n) => '<div class="nitemw' + (A.selecting ? ' sel' : '') + '"' + fpItemAttrs(A, n.id) + '>' + fpItemTick(A, n.id) + '<button class="nitem' + (PL.cur && PL.cur.id === n.id ? ' on' : '') + '" data-act="' + (A.selecting ? 'fpTickRow' : 'noteOpen') + '" data-k="me" data-id="' + n.id + '"><b>' + (n.pinned ? ic('pin') + ' ' : '') + esc(noteTitle(n)) + '</b>' +
    '<span class="muted">' + esc(notePlain(n.body).replace(/\s+/g, ' ').slice(0, 110)) + '</span><span class="muted" style="font-size:11px">' + (n.folder_id && PL.fview === 'all' ? ic('folder') + ' ' + esc(fname.get(n.folder_id) || '') + ' · ' : '') + (n.date ? ic('calendar') + ' ' + niceY(n.date) + ' · ' : '') + 'edited ' + when(n.updated_at) + '</span></button></div>').join('')
    : '<div class="empty emptyc"><span class="emptyart">' + ic('notes') + '</span>' + (PL.nq ? 'No notes match.' : PL.notes.length ? (PL.fview === 'pinned' ? 'No pinned notes.' : 'No notes in this folder.') : 'No notes yet.') + '</div>';
}
// while selecting, clicking a note's row ticks it
ACT.fpTickRow = (b) => { const c = b.parentNode.querySelector('.fptick'); if (c) { c.checked = !c.checked; CHANGE.fpPick(c); } };
function renderEditor() {
  const n = PL.cur, box = $('#neditor');
  if (!n) { box.innerHTML = '<div class="emptyc" style="padding:56px 20px"><span class="emptyart">' + ic('notes') + '</span><p class="sub">Pick a note, or make a new one.</p></div>'; return; }
  box.innerHTML = '<div class="nbar"><button class="btn sm nback" data-act="noteBack">‹ Notes</button>' + (n.template ? '<button class="btn sm primary" data-act="noteFromTpl">' + ic('copy') + ' Use this template</button>' : '<button class="btn sm" data-act="notePin">' + (n.pinned ? 'Unpin' : ic('pin') + ' Pin') + '</button>') +
    '<button class="btn sm" data-act="noteTpl" title="' + (n.template ? 'Make this a regular note again' : 'Keep this note as a template to start new notes from') + '">' + (n.template ? 'Not a template' : 'Save as template') + '</button>' +
    '<button class="btn sm' + (PL.preview ? ' primary' : '') + '" data-act="notePreview">' + (PL.preview ? ic('pencil') + ' Edit' : 'Done') + '</button>' + (PL.preview ? '' : '<button class="btn sm" data-act="notePic" title="Add a picture (or paste one into the note)">' + ic('image') + ' Picture</button>') + '<span class="muted" id="nState" style="font-size:12px;margin-left:auto"></span><button class="btn sm danger" data-act="noteDelete">Delete</button></div>' +
    (n.event_on ? '<p class="nevline">' + ic('calendar') + ' Notes for an event on ' + esc(nice(parse(n.event_on))) + ' · <button class="linkbtn" data-act="noteToCal">Open in Calendar</button></p>' : '') +
    '<input id="nTitle" class="ntitle" placeholder="Title" aria-label="Title" value="' + esc(n.title) + '"><div class="row" style="padding:0 20px;align-items:center;font-size:13px;flex-wrap:wrap" ><span class="muted">Linked day</span><input type="date" id="nDate" value="' + (n.date || '') + '" style="height:32px">' +
      '<span class="muted" style="margin-left:8px">Folder</span><select data-change="noteFolder" style="height:32px" aria-label="Folder"><option value="">No folder</option>' + fpOptions(PL.folders, n.folder_id) + '</select></div>' +
    (PL.preview ? '<div class="nprev" id="nPrev">' + noteLinksHtml(md(n.body)) + '</div>' : fmtBar('nBody') + '<span class="nlinkwrap"><textarea id="nBody" class="nbody" aria-label="Note" placeholder="Write here… Type [[ to link another note.">' + esc(n.body) + '</textarea><span class="nlinkpick" id="nLinkPick" hidden></span></span>') +
    backlinks(n);
  const sched = () => { $('#nState').textContent = 'Saving…'; clearTimeout(PL.saveTimer); PL.saveTimer = setTimeout(saveNote, 700); };
  $('#nTitle').addEventListener('input', sched); $('#nDate').addEventListener('change', sched); if ($('#nBody')) { $('#nBody').addEventListener('input', sched); notePicWire($('#nBody'), () => ({ kind: 'me' })); noteLinkWire($('#nBody')); }
}
// ---------- links between personal notes: [[Title]] links to your note with that title; each note lists what links to it ----------
const nkey = (t) => String(t || '').trim().toLowerCase();
const noteByTitle = (t) => PL.notes.find((n) => !n.template && nkey(n.title) === nkey(t));
const LINK_RE = /\[\[([^\[\]\n]{1,200})\]\]/g;
// in Preview, [[Title]] becomes a link (md() leaves the brackets alone); a title with no note shows as such
const noteLinksHtml = (html) => html.replace(LINK_RE, (m, t) => { const n = noteByTitle(t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
  return n ? '<button type="button" class="nlink" data-act="noteOpen" data-id="' + n.id + '">' + t + '</button>' : '<span class="nlink none" title="You have no note with this title">' + t + '</span>'; });
function backlinks(n) {
  if (!n.title || !n.title.trim()) return '';
  const k = nkey(n.title), from = PL.notes.filter((x) => x.id !== n.id && !x.template && [...String(x.body || '').matchAll(LINK_RE)].some((m) => nkey(m[1]) === k));
  return from.length ? '<div class="nbacklinks"><span class="muted">' + ic('link') + ' Linked from</span>' + from.map((x) => '<button type="button" class="linkbtn" data-act="noteOpen" data-id="' + x.id + '">' + esc(x.title || 'Untitled') + '</button>').join('') + '</div>' : '';
}
// in the editor: typing [[ offers your other notes' titles
function noteLinkWire(ta) {
  const pick = $('#nLinkPick'); let found = [];
  const close = () => { pick.hidden = true; found = []; };
  const at = () => { const before = ta.value.slice(0, ta.selectionStart), m = /\[\[([^\[\]\n]{0,60})$/.exec(before); return m ? { start: ta.selectionStart - m[1].length, term: m[1] } : null; };
  const insert = (n) => { const a = at(); if (!a) return close(); const after = ta.value.slice(ta.selectionStart).replace(/^[^\]\n]*\]\]/, ''); ta.value = ta.value.slice(0, a.start) + n.title + ']]' + after; const c = a.start + n.title.length + 2; ta.setSelectionRange(c, c); ta.dispatchEvent(new Event('input')); close(); ta.focus(); };
  ta.addEventListener('input', () => {
    const a = at(); if (!a) return close();
    found = PL.notes.filter((n) => n.id !== PL.cur.id && !n.template && n.title && nkey(n.title).includes(nkey(a.term))).slice(0, 8);
    if (!found.length) return close();
    pick.innerHTML = '<span class="muted">Link a note</span>' + found.map((n, i) => '<button type="button" data-i="' + i + '"' + (i ? '' : ' class="on"') + '>' + ic('notes') + esc(n.title) + '</button>').join(''); pick.hidden = false;
  });
  ta.addEventListener('keydown', (e) => { if (pick.hidden) return; if (e.key === 'Escape') { e.preventDefault(); close(); } else if ((e.key === 'Enter' || e.key === 'Tab') && found[0]) { e.preventDefault(); insert(found[0]); } });
  pick.addEventListener('mousedown', (e) => { const b = e.target.closest('button[data-i]'); if (b) { e.preventDefault(); insert(found[+b.dataset.i]); } });
  ta.addEventListener('blur', () => setTimeout(close, 150));
}
function flushNote() { if (PL.saveTimer) { clearTimeout(PL.saveTimer); saveNote(); } }
async function saveNote(extra) {
  PL.saveTimer = null; const n = PL.cur; if (!n || !$('#nTitle')) return;
  const body = { title: $('#nTitle').value, date: $('#nDate').value || null, body: $('#nBody') ? $('#nBody').value : n.body, ...(extra || {}) };
  try {
    const r = await api('PATCH', '/api/notes/' + n.id, body); Object.assign(n, r.note);
    const i = PL.notes.findIndex((x) => x.id === n.id); if (i >= 0) PL.notes[i] = n;
    if ($('#nState')) $('#nState').textContent = 'Saved'; if ($('#nitems')) renderNoteList();
  } catch (e) { if ($('#nState')) $('#nState').textContent = 'Not saved: ' + e.message; }
}
CHANGE.noteFolder = async (el) => { flushNote(); await saveNote({ folderId: el.value ? +el.value : null }); };
// templates: a note kept to start new ones from (a call checklist, an escalation write-up)
ACT.noteTpl = async () => { const n = PL.cur; if (!n) return; flushNote(); const on = !n.template;
  const r = await api('PATCH', '/api/notes/' + n.id, { template: on }); Object.assign(n, r.note); const i = PL.notes.findIndex((x) => x.id === n.id); if (i >= 0) PL.notes[i] = n;
  PL.fview = on ? 'tpl' : 'all'; renderNoteList(); renderEditor(); toast(on ? 'Saved as a template. It’s under Templates.' : 'It’s a regular note again.', { label: 'Undo', fn: async () => { await api('PATCH', '/api/notes/' + n.id, { template: !on }); n.template = on ? 0 : 1; PL.fview = 'all'; renderNoteList(); renderEditor(); } }); };
ACT.noteFromTpl = async () => { const t = PL.cur; if (!t) return; flushNote(); const r = await api('POST', '/api/notes', { title: t.title, body: t.body });
  PL.notes.unshift(r.note); PL.cur = r.note; PL.preview = false; PL.fview = 'all'; renderNoteList(); renderEditor(); toast('New note from the template.'); const ti = $('#nTitle'); if (ti) ti.select(); };
ACT.noteNew = async () => { flushNote(); const r = await api('POST', '/api/notes', { title: '', body: '', folderId: PL.fview[0] === 'f' ? +PL.fview.slice(1) : null }); PL.notes.unshift(r.note); PL.cur = r.note; PL.preview = false; $('#notesGrid').classList.add('editing'); renderNoteList(); renderEditor(); $('#nTitle').focus(); };
// a saved note opens formatted (Edit to change it, like Shared notes); an empty one opens ready to type
const noteHasText = (n) => !!(n && n.body && n.body.trim());
ACT.noteOpen = (b) => { flushNote(); PL.cur = PL.notes.find((n) => n.id === +b.dataset.id); PL.preview = noteHasText(PL.cur); $('#notesGrid').classList.add('editing'); renderNoteList(); renderEditor(); };
ACT.noteBack = () => { flushNote(); PL.cur = null; $('#notesGrid').classList.remove('editing'); renderNoteList(); renderEditor(); };
// the Folders window: make, rename and delete (a deleted folder's notes stay, with no folder)
ACT.notePin = async () => { flushNote(); await saveNote({ pinned: !PL.cur.pinned }); PL.notes.sort((a, b) => b.pinned - a.pinned || b.updated_at - a.updated_at); renderNoteList(); renderEditor(); };
ACT.notePreview = () => { if ($('#nBody')) PL.cur.body = $('#nBody').value; flushNote(); PL.preview = !PL.preview; renderEditor(); };
ACT.noteDelete = async () => {
  clearTimeout(PL.saveTimer); PL.saveTimer = null; if ($('#nBody')) PL.cur.body = $('#nBody').value;
  const r = await api('DELETE', '/api/notes/' + PL.cur.id); PL.notes = PL.notes.filter((n) => n.id !== PL.cur.id); PL.cur = null;
  if (r.bin) { PL.bin = (PL.bin || 0) + 1; nbinPaint(PL.bin); }
  $('#notesGrid').classList.remove('editing'); renderNoteList(); renderEditor();
  toast('Note moved to the recycle bin.', r.bin ? { label: 'Undo', fn: async () => { const b = await api('POST', '/api/notes/bin/' + r.bin + '/restore'); PL.cur = null; await viewNotes(); PL.cur = PL.notes.find((n) => n.id === b.id) || null; renderNoteList(); renderEditor(); toast('Note put back.'); } } : null);
};
// ---------- the notes recycle bin (Personal notes, and a team's Shared notes): deleted notes wait here 30 days, then they're removed for good ----------
const nbinBtn = (base, n) => '<button class="btn" id="nbinBtn" data-act="nbin" data-base="' + esc(base) + '">' + ic('archive') + ' Recycle bin' + (n ? ' <span class="sub">' + n + '</span>' : '') + '</button>';
const nbinPaint = (n) => { const b = $('#nbinBtn'); if (b) b.innerHTML = ic('archive') + ' Recycle bin' + (n ? ' <span class="sub">' + n + '</span>' : ''); };
const nbinRefresh = async (base) => { if (/\/api\/(teams\/\d+\/notes|departments\/\d+\/notes|leadnotes\/\d+\/notes|oneones\/\d+)$/.test(base)) return route();   // a day of team, department or leadership notes, or a 1x1 day
  if (base === '/api/notes') { const keep = PL.cur && PL.cur.id; await viewNotes(); if (keep) { PL.cur = PL.notes.find((n) => n.id === keep) || null; renderNoteList(); renderEditor(); } } else await snReload(); };
async function nbinOpen(base) {
  let d; try { d = await api('GET', base + '/bin'); } catch (e) { return toast(e.message); }
  const can = d.canEmpty !== false;   // a team's writers put notes back; only the manager deletes for good
  modal('<h2>Recycle bin</h2><p class="sub" style="font-size:13px;margin-top:-4px">' + (/shared-notes$|^\/api\/notes$/.test(base) ? 'Deleted notes and folders' : 'Removed days of notes') + ' wait here ' + d.days + ' days, then they’re removed for good.' + (can ? '' : ' Your manager can delete them for good.') + '</p>' +
    (d.items.length ? '<div class="nbin">' + d.items.map((it) => '<div class="nbinrow"><div class="nbinwho"><b>' + (it.folder ? ic('folder') + ' ' : '') + esc(it.title || 'Untitled note') + '</b>' + (it.snippet || it.folder ? '<p class="sub nbinsn">' + (it.folder ? 'Folder' + (it.snippet ? ' · ' : '') : '') + esc(it.snippet) + '</p>' : '') +
      '<p class="sub">Deleted ' + when(it.deletedAt) + (it.by ? ' by ' + esc(it.by) : '') + ' · gone ' + monDay(zd(it.purgeAt)) + '</p></div><div class="nbinacts"><button class="btn sm" data-act="nbinRestore" data-base="' + esc(base) + '" data-id="' + it.id + '">Restore</button>' +
      (can ? '<button class="btn sm danger" data-act="nbinForget" data-base="' + esc(base) + '" data-id="' + it.id + '">Delete for good</button>' : '') + '</div></div>').join('') + '</div>'
      : emptyBlock('archive', 'The recycle bin is empty.')) +
    '<div class="row" style="justify-content:space-between;margin-top:16px;gap:8px">' + (can && d.items.length ? '<button class="btn danger" data-act="nbinEmpty" data-base="' + esc(base) + '">Empty the recycle bin</button>' : '<span></span>') + '<button class="btn" data-act="closeModal">Done</button></div>');
}
ACT.nbin = (b) => nbinOpen(b.dataset.base);
ACT.nbinRestore = async (b) => { let r; try { r = await api('POST', b.dataset.base + '/bin/' + b.dataset.id + '/restore'); } catch (e) { return toast(e.message); } toast(r.ok === true && !('folder' in r) && !/shared-notes$|^\/api\/notes$/.test(b.dataset.base) ? 'Put back.' : r.folder ? 'Folder put back' + (r.notes || r.folders ? ' with ' + [r.notes ? r.notes + (r.notes === 1 ? ' note' : ' notes') : '', r.folders ? r.folders + (r.folders === 1 ? ' folder' : ' folders') : ''].filter(Boolean).join(' and ') : '') + '.' : 'Note put back.'); await nbinRefresh(b.dataset.base); nbinOpen(b.dataset.base); };
ACT.nbinForget = async (b) => { if (!(await ask('Delete this for good? This can’t be undone.', 'Delete for good', true))) return; try { await api('DELETE', b.dataset.base + '/bin/' + b.dataset.id); } catch (e) { return toast(e.message); } await nbinRefresh(b.dataset.base); nbinOpen(b.dataset.base); };
ACT.nbinEmpty = async (b) => { if (!(await ask('Delete everything in the recycle bin for good? This can’t be undone.', 'Empty the recycle bin', true))) return; try { await api('DELETE', b.dataset.base + '/bin'); } catch (e) { return toast(e.message); } toast('Recycle bin emptied.'); await nbinRefresh(b.dataset.base); nbinOpen(b.dataset.base); };
CHANGE.mdTask = (el) => {   // tick a checklist item in preview
  const lines = PL.cur.body.split('\n'), i = +el.dataset.line;
  lines[i] = lines[i].replace(/\[( |x|X)\]/, el.checked ? '[x]' : '[ ]'); PL.cur.body = lines.join('\n');
  saveNote({ body: PL.cur.body });
};
// small, safe Markdown renderer (everything is escaped first)
// ---------- pictures in personal and shared notes: kept like team notes' pictures (not in Files) ----------
// The note holds a Markdown picture: ![picture](/api/notes/images/N) for personal notes, ![picture](/api/teams/T/shared-notes/images/N) for a
// team's shared notes. The server checks who may see it each time. Older notes may point at Files (…/download?inline=1); those still show.
const notePicUrl = (where) => (where.kind === 'me' ? '/api/notes/images' : '/api/teams/' + where.id + '/shared-notes/images');
async function notePicData(dataUrl, where) { return (await api('POST', notePicUrl(where), { data: await smallestPicture(dataUrl) })).url; }
async function notePicUpload(where, file) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error('Choose a PNG, JPEG, GIF or WebP picture.');
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('That picture couldn’t be read.')); r.readAsDataURL(file); });
  return '![picture](' + await notePicData(url, where) + ')';
}
// the picture button, paste and drop, for a note's text box
async function notePicInsert(ta, where, file) {
  if (!ta) return;
  const at = ta.dataset.touched ? null : ta.value.length, st = at ?? ta.selectionStart, en = at ?? ta.selectionEnd; toast('Adding the picture…');   // never clicked into: it goes at the end
  try {
    const mdText = await notePicUpload(where, file); if (!mdText) return;
    const v = ta.value, before = v.slice(0, st), lead = before && !before.endsWith('\n') ? '\n' : '';
    ta.value = before + lead + mdText + '\n' + v.slice(en); ta.selectionStart = ta.selectionEnd = st + lead.length + mdText.length + 1;
    ta.dispatchEvent(new Event('input')); toast('Picture added.');
  } catch (e) { toast(e.message); }
}
// list previews: "[picture]" instead of the address, and the text without its formatting marks
const notePlain = (s) => String(s || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '[picture]').replace(/\[([^\]]+)\]\((https?:[^)]*)\)/g, '$1')
  .replace(/^\s*(#{1,3}\s+|[-*]\s+\[[ xX]\]\s+|[-*]\s+|\d+[.)]\s+|>\s?|```.*|(-{3,}|\*{3,}|_{3,})\s*$)/gm, '').replace(/\*\*([^*]+)\*\*|~~([^~]+)~~|`([^`]+)`|\*([^*]+)\*/g, (m, a, b, c, d) => a || b || c || d);
function notePicWire(ta, where) {
  if (!ta) return;
  ta.addEventListener('focus', () => { ta.dataset.touched = '1'; });
  ta.addEventListener('paste', (e) => { const f = [...(e.clipboardData ? e.clipboardData.files : [])].find((x) => /^image\//.test(x.type)); if (f) { e.preventDefault(); notePicInsert(ta, where(), f); } });
  ta.addEventListener('dragover', (e) => { if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) e.preventDefault(); });
  ta.addEventListener('drop', (e) => { const f = [...e.dataTransfer.files].find((x) => /^image\//.test(x.type)); if (f) { e.preventDefault(); notePicInsert(ta, where(), f); } });
}
function notePicPick(ta, where) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/gif,image/webp';
  inp.addEventListener('change', () => { if (inp.files[0]) notePicInsert(ta, where, inp.files[0]); }); inp.click();
}
ACT.notePic = () => notePicPick($('#nBody'), { kind: 'me' });
// ---------- the formatting bar over a note (personal and shared notes): it writes the same Markdown the note is kept in ----------
const FMT = [['bold', '<b>B</b>', 'Bold (Ctrl+B)'], ['italic', '<i>I</i>', 'Italic (Ctrl+I)'], ['strike', '<s>S</s>', 'Strikethrough'], ['sep'],
  ['h1', 'H1', 'Big heading'], ['h2', 'H2', 'Heading'], ['h3', 'H3', 'Small heading'], ['sep'],
  ['bullet', ic('list'), 'Bulleted list'], ['number', ic('olist'), 'Numbered list'], ['task', ic('checkc'), 'Checklist'], ['quote', ic('quote'), 'Quote'], ['sep'],
  ['link', ic('link'), 'Link (Ctrl+K)'], ['code', ic('code'), 'Code'], ['rule', ic('hrule'), 'Divider line']];
const FMT_SM = new Set(['bold', 'italic', 'strike', 'bullet', 'number', 'task', 'link']);   // the narrow day-note bar keeps the everyday ones
const fmtBar = (id, small) => '<div class="fmtbar' + (small ? ' sm' : '') + '" role="toolbar" aria-label="Formatting">' + FMT.filter((x) => !small || FMT_SM.has(x[0])).map((x) => x[0] === 'sep' ? '<span class="fmtsep"></span>'
  : '<button type="button" class="fmtb fmt-' + x[0] + '" data-act="fmt" data-k="' + x[0] + '" data-t="' + id + '" title="' + x[2] + '" aria-label="' + x[2] + '">' + x[1] + '</button>').join('') + '</div>';
function fmtApply(ta, k) {
  const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd, sel = v.slice(a, b);
  const put = (text, s0, s1) => { ta.focus(); ta.setRangeText(text, a, b, 'end'); ta.setSelectionRange(a + s0, a + s1); ta.dispatchEvent(new Event('input', { bubbles: true })); };
  const wrap = (m, ph) => {
    if (v.slice(a - m.length, a) === m && v.slice(b, b + m.length) === m) {   // already wrapped: take it off
      ta.focus(); ta.setRangeText(sel, a - m.length, b + m.length, 'select'); ta.dispatchEvent(new Event('input', { bubbles: true })); return; }
    const t = sel || ph; put(m + t + m, m.length, m.length + t.length);
  };
  if (k === 'bold') return wrap('**', 'bold text');
  if (k === 'italic') return wrap('*', 'italic text');
  if (k === 'strike') return wrap('~~', 'struck text');
  if (k === 'link') { const t = sel || 'link text'; return put('[' + t + '](https://)', t.length + 3, t.length + 11); }
  if (k === 'code') { if (sel.includes('\n')) return put('```\n' + sel + '\n```', 4, 4 + sel.length); return wrap('`', 'code'); }
  if (k === 'rule') { const pre = a && v[a - 1] !== '\n' ? '\n' : ''; return put(pre + '---\n', pre.length + 4, pre.length + 4); }
  // line formats: every line the selection touches gets (or loses) the prefix
  const s = v.lastIndexOf('\n', a - 1) + 1, eRaw = v.indexOf('\n', b > a && v[b - 1] === '\n' ? b - 1 : b), e = eRaw < 0 ? v.length : eRaw;
  const lines = v.slice(s, e).split('\n'), strip = (l) => l.replace(/^(#{1,3}\s+|\s*[-*]\s+\[[ xX]\]\s+|\s*[-*]\s+|\s*\d+[.)]\s+|>\s?)/, '');
  const pre = { h1: () => '# ', h2: () => '## ', h3: () => '### ', bullet: () => '- ', task: () => '- [ ] ', quote: () => '> ', number: (i) => (i + 1) + '. ' }[k];
  if (!pre) return;
  const has = (l, i) => (k === 'number' ? /^\s*\d+[.)]\s+/.test(l) : k === 'bullet' ? /^\s*[-*]\s+(?!\[[ xX]\])/.test(l) : l.startsWith(pre(i)));
  const off = lines.every((l, i) => !l.trim() || has(l, i)), out = lines.map((l, i) => (!l.trim() && lines.length > 1 ? l : off ? strip(l) : pre(i) + strip(l))).join('\n');
  ta.focus(); ta.setRangeText(out, s, e, 'end'); if (a === b && lines.length === 1) ta.setSelectionRange(s + out.length, s + out.length); else ta.setSelectionRange(s, s + out.length);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}
ACT.fmt = (b) => { const ta = document.getElementById(b.dataset.t); if (ta) fmtApply(ta, b.dataset.k); };
document.addEventListener('keydown', (e) => {
  const ta = e.target; if (!(e.ctrlKey || e.metaKey) || e.altKey || !ta || ta.tagName !== 'TEXTAREA' || !(ta.closest('.neditor') || ta.id === 'dayNote')) return;
  const k = { b: 'bold', i: 'italic', k: 'link' }[e.key.toLowerCase()]; if (k && !e.shiftKey) { e.preventDefault(); fmtApply(ta, k); }
});
function md(src) {
  const inline = (s) => esc(s).replace(/!\[([^\]]*)\]\((\/api\/(?:notes\/images\/\d+|teams\/\d+\/shared-notes\/images\/\d+|files\/node\/\d+\/download\?inline=1))\)/g, '<img class="nimg" src="$2" alt="$1" loading="lazy">')   // only CrewDesk's own picture addresses
    .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/~~([^~]+)~~/g, '<s>$1</s>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  let out = '', list = null, code = false;
  const close = () => { if (list) { out += '</' + list + '>'; list = null; } };
  src.split('\n').forEach((l, i) => {
    let m;
    if (l.startsWith('```')) { close(); out += code ? '</pre>' : '<pre>'; code = !code; return; }
    if (code) { out += esc(l) + '\n'; return; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { close(); out += '<hr>'; return; }   // a divider line
    if ((m = l.match(/^(#{1,3})\s+(.*)/))) { close(); out += '<h' + (m[1].length + 1) + '>' + inline(m[2]) + '</h' + (m[1].length + 1) + '>'; }
    else if ((m = l.match(/^\s*[-*]\s+\[( |x|X)\]\s*(.*)/))) { if (list !== 'ul') { close(); out += '<ul class="tasks">'; list = 'ul'; } out += '<li><label><input type="checkbox" data-change="mdTask" data-line="' + i + '"' + (m[1] !== ' ' ? ' checked' : '') + '> ' + inline(m[2]) + '</label></li>'; }
    else if ((m = l.match(/^\s*[-*]\s+(.*)/))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += '<li>' + inline(m[1]) + '</li>'; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += '<li>' + inline(m[1]) + '</li>'; }
    else if ((m = l.match(/^>\s?(.*)/))) { close(); out += '<blockquote>' + inline(m[1]) + '</blockquote>'; }
    else if (!l.trim()) close();
    else { close(); out += '<p>' + inline(l) + '</p>'; }
  });
  close(); if (code) out += '</pre>';
  return out || '<p class="muted">Nothing to preview.</p>';
}
window.addEventListener('hashchange', () => { flushNote(); flushDayNote(); });
{ const signOut = ACT.logout; ACT.logout = async () => { flushNote(); flushDayNote(); alertEvents = []; Object.assign(PL, { month: null, sel: null, data: null, notes: [], cur: null, nq: '' }); S.nav = { teams: [], oneones: false, unread: { team: { count: 0, mention: false }, oneone: 0 } }; dropComposer(); TN.team = null; OO.cur = null; const r = $('#ring'); if (r) r.innerHTML = ''; document.title = 'CrewDesk'; await signOut(); if (window.AT_THEME) AT_THEME.reset(); }; }
window.addEventListener('beforeunload', () => { flushNote(); flushDayNote(); });

