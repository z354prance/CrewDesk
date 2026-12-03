'use strict';
// CARE reviews: a scored review of one call, email, chat, ticket (ATSR) or website build, inside a day of an agent's 1x1. This file has the guide that walks
// through the rubric (opened from the CARE button in the 1x1 editor), the small block the editor shows once a day has a
// review, the rubric as a page to read (from a review's "See the whole rubric" link), and the page where a department's
// leads edit their rubrics. The review itself is drawn by careBlock() in app-notes.js. The same guide is how an agent scores
// a call or email themselves when their manager asks them to first (self mode: G.self). Loaded when first needed
// (needJs('care')); the server (server/care.js) decides who sees and writes what.
(() => {
const { ACT, CHANGE, OO, $, modal, closeModal, toast, api, esc, route, shell, S, helpLink } = window.CD;
// the kinds of review, each with its own rubric: its name, and what one of it is called in a sentence ("this chat")
const KIND = { call: 'Call', email: 'Email', chat: 'Chat', atsr: 'ATSR', website: 'Website' }, KINDS = Object.keys(KIND), KEYS = ['c', 'a', 'r', 'e'];
const NOUN = { call: 'call', email: 'email', chat: 'chat', atsr: 'ticket', website: 'website' }, HAS_TEXT = { email: 1, chat: 1, atsr: 1 };
const isPr = (id) => String(id)[0] === 'p';   // 'p<id>': the practice CARE review of a practice 1x1 (Manager shadow)
const base = (id) => (isPr(id) ? '/api/practice/' + String(id).slice(1) + '/care' : '/api/oneones/' + id + '/care');
const leads = () => isMgr() && S.nav.leads && S.nav.leads.length;
const fin = (v) => (v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1));
const refresh = () => { if ($('#cpCare')) composer(); if ($('#prCare') && window.CDSHADOW) return window.CDSHADOW.practiceCare(); if (/^#\/oneones/.test(location.hash)) route(); };

// ---------- in the 1x1 editor: this day's review, once it has one ----------
async function composer() {
  const sc = CP.scope, date = CP.date, box = $('#cpCare'); if (!sc || !sc.care || !box) return;
  let r; try { r = await api('GET', base(sc.care) + '?date=' + date); } catch { box.hidden = true; return; }
  if (CP.scope !== sc || CP.date !== date || !$('#cpCare')) return;
  const c = r.review; box.hidden = !c; if (!c) { box.innerHTML = ''; return; }
  const at = ' data-id="' + sc.care + '" data-date="' + date + '"';
  box.innerHTML = '<div class="between" style="align-items:center"><b class="caret">' + ic('care') + ' CARE review · ' + KIND[c.kind] + (c.draft ? ' <span class="pill warn">Draft</span>' : '') + '</b><span class="muted" style="font-size:13px">Final score <b class="cpcarefin">' + fin(c.final) + '</b></span></div>' +
    '<div class="carechips">' + c.letters.map((l) => '<span class="carechip ck-' + l.key + '"><b>' + l.key.toUpperCase() + '</b>' + (l.level == null ? '–' : l.level) + '</span>').join('') + '</div>' +
    (c.noted || c.account ? '<div class="caresub">' + [c.noted ? 'Note left on ' + niceY(c.noted) : '', c.account ? '<a href="' + esc(c.account) + '" target="_blank" rel="noopener noreferrer">Open the account</a>' : ''].filter(Boolean).join(' · ') + '</div>' : '') +
    (c.self && c.self.done ? '<p class="caresub">' + esc(c.self.agent.split(' ')[0]) + ' scored it too, so it can’t be changed now.</p>'
      : (c.self && c.self.open ? '<p class="caresub">Waiting for ' + esc(c.self.agent.split(' ')[0]) + ' to score it.</p>' : '') +
        '<div class="careacts"><button type="button" class="btn sm" data-act="careEdit"' + at + '>' + (c.draft ? 'Finish the review' : 'Edit review') + '</button><button type="button" class="btn sm danger" data-act="careRemove"' + at + '>Remove</button></div>');
}

// ---------- the guide ----------
const G = { open: false };
const rub = () => G.rubrics[G.kind].body;
const blank = () => Object.fromEntries(KEYS.map((k) => [k, { level: null, picked: new Set(), comment: '' }]));
async function openGuide(thread, date, kind) {
  let r; try { r = await api('GET', base(thread) + '?date=' + date); } catch (e) { return toast(e.message); }
  const c = r.review, m = (c && c.media) || {};
  if (c && c.self && c.self.done) return toast(c.self.agent.split(' ')[0] + ' has scored this one too, so it can’t be changed now.');
  Object.assign(G, { self: false, thread: isPr(thread) ? String(thread) : +thread, date, rubrics: r.rubrics, kind: c ? c.kind : kind || 'call', account: c ? c.account : '', noted: c ? c.noted : '', letters: blank(), step: 0, had: !!c, dirty: false, saving: false,
    // what's reviewed: a link, a recording (call), pasted text (email, chat, ticket) and screenshots (all but a call)
    media: { link: m.link || '', audio: m.audio && m.audio.url ? m.audio.url : '', audioName: '', text: m.text || '', shots: (m.shots || []).slice() }, callHow: m.audio && m.audio.url ? 'file' : 'link',
    canAsk: !!r.canAsk && !isPr(thread), agent: r.agent || '', ask: !!(c && c.self && c.self.open) });
  if (c) c.letters.forEach((l, i) => { const items = l.level == null ? [] : rub().letters[i].items[l.level] || [];
    G.letters[l.key] = { level: l.level, picked: new Set(items.map((t, n) => (l.picked.includes(t) ? n : -1)).filter((n) => n >= 0)), comment: l.comment || '' }; });
  modal('<div class="careg" id="careG"></div>', true); $('#modal').classList.add('caremodal'); G.open = true; paintGuide();
}
// the agent scores a call or email themselves, with the rubric version their manager used; the call or email is there to read
async function openSelf(thread, date) {
  let r; try { r = await api('GET', '/api/oneones/' + (+thread) + '/care/self?date=' + date); } catch (e) { return toast(e.message); }
  const c = r.review, m = c.media || {};
  Object.assign(G, { self: true, thread: +thread, date, rubrics: { [c.kind]: r.rubric }, kind: c.kind, account: c.account, noted: c.noted, letters: blank(), step: 0, had: true, dirty: false, saving: false,
    media: { link: m.link || '', audio: m.audio || null, text: m.text || '', shots: m.shots || [] }, manager: (c.self && c.self.manager) || 'your manager', canAsk: false, ask: false });
  ((c.self && c.self.letters) || []).forEach((l, i) => { const items = l.level == null ? [] : rub().letters[i].items[l.level] || [];
    G.letters[l.key] = { level: l.level, picked: new Set(items.map((t, n) => (l.picked.includes(t) ? n : -1)).filter((n) => n >= 0)), comment: l.comment || '' }; });
  modal('<div class="careg" id="careG"></div>', true); $('#modal').classList.add('caremodal'); G.open = true; paintGuide();
}
// what's typed and ticked on the step showing goes into G before anything is redrawn or saved
function collect() {
  const root = $('#careG'); if (!root) return;
  if (G.step === 0) { const a = $('#careAcct'), n = $('#careNoted'), l = $('#careMLink'), x = $('#careMText');
    if (a && a.value.trim() !== G.account) { G.account = a.value.trim(); G.dirty = true; } if (n && n.value !== G.noted) { G.noted = n.value; G.dirty = true; }
    if (l && l.value.trim() !== G.media.link) { G.media.link = l.value.trim(); G.dirty = true; } if (x && x.value !== G.media.text) { G.media.text = x.value; G.dirty = true; } }
  else if (G.step <= 4) { const L = G.letters[KEYS[G.step - 1]], cm = $('#careCm');
    if (cm && cm.value !== L.comment) { L.comment = cm.value; G.dirty = true; }
    const now = new Set([...root.querySelectorAll('.caregitems input:checked')].map((x) => +x.value));
    if (now.size !== L.picked.size || [...now].some((n) => !L.picked.has(n))) { L.picked = now; G.dirty = true; } }
}
const sofar = () => KEYS.map((k) => k.toUpperCase() + ' ' + (G.letters[k].level == null ? '–' : G.letters[k].level)).join(' · ');
const average = () => (KEYS.every((k) => G.letters[k].level != null) ? KEYS.reduce((s, k) => s + G.letters[k].level, 0) / 4 : null);
const stepName = (n) => (n === 0 ? (G.self ? 'The ' : 'Which ') + G.kind : n === 5 ? 'Look it over' : rub().letters[n - 1].name);
function paintGuide() {
  const root = $('#careG'); if (!root) return;
  const R = rub(), n = G.step, L = n >= 1 && n <= 4 ? R.letters[n - 1] : null, mine = L ? G.letters[L.key] : null, what = NOUN[G.kind];
  const side = '<nav class="caregside" aria-label="Steps"><div class="caregk">' + (G.self ? 'Your score · ' : 'CARE review · ') + KIND[G.kind] + '</div>' +
    (n > 0 && (G.noted || G.account) ? '<div class="caregcall">' + (G.noted ? '<span class="muted">Note left on</span><b>' + niceY(G.noted) + '</b>' : '') + (G.account ? '<a href="' + esc(G.account) + '" target="_blank" rel="noopener noreferrer">Open the account</a>' : '') + '</div>' : '') +
    [0, 1, 2, 3, 4, 5].map((i) => { const k = i >= 1 && i <= 4 ? KEYS[i - 1] : null, done = k ? G.letters[k].level != null : i === 0 && n > 0;
      return '<button type="button" class="caregstep' + (i === n ? ' on' : '') + (done ? ' done' : '') + '" data-act="careStep" data-n="' + i + '"><span class="caregdot">' + (k ? k.toUpperCase() : i === 0 ? (done ? ic('check') : '1') : ic('eye')) + '</span>' + esc(i >= 1 && i <= 4 ? R.letters[i - 1].name : stepName(i)) + '</button>'; }).join('') +
    '<div class="caregsofar"><span class="muted">Score so far</span><b>' + sofar() + '</b></div></nav>';
  let head, body;
  if (n === 0) {
    if (G.self) {   // the agent: which call or email it was, to listen to or read before scoring
      head = '<h2>Score this ' + what + ' yourself</h2><p class="sub">' + esc(G.manager.split(' ')[0]) + ' reviewed this ' + what + ' and asked you to score it first, with the same rubric. As soon as you finish, you’ll see ' + esc(G.manager.split(' ')[0]) + '’s review next to yours. Once you finish, your scores can’t be changed.</p>';
      body = '<div class="caregf"><span class="caregl">The ' + what + '</span>' + (careMedia(G.media, G.kind, true) || '<p class="sub">No ' + (G.kind === 'call' ? 'recording' : 'copy of the ' + what) + ' was added. Use the account link to find it.</p>') + '</div>' +
        (G.account || G.noted ? '<div class="caregf"><span class="caregl">In the account</span><p class="sub">' + [G.noted ? 'Note left on ' + niceY(G.noted) : '', G.account ? '<a href="' + esc(G.account) + '" target="_blank" rel="noopener noreferrer">Open the account</a>' : ''].filter(Boolean).join(' · ') + '</p></div>' : '');
    } else {
    head = '<h2>Which ' + what + ' are you reviewing?</h2><p class="sub">This goes at the top of the review' + (isPr(G.thread) ? '.' : ' in the 1x1.') + '</p>';
    body = '<div class="caregf"><span class="caregl">Kind of review</span><div class="seg">' + KINDS.map((k) => '<button type="button" data-act="careKind" data-v="' + k + '"' + (k === G.kind ? ' class="on"' : '') + '>' + KIND[k] + '</button>').join('') + '</div></div>' +
      (isPr(G.thread) ? '' : mediaField()) +
      '<div class="caregf"><label class="caregl" for="careAcct">Account link</label><input id="careAcct" type="url" maxlength="500" placeholder="https://" value="' + esc(G.account) + '" autocomplete="off"><span class="muted">Paste the link to the client’s account. It shows as “Open the account” in the review.</span></div>' +
      '<div class="caregf"><label class="caregl" for="careNoted">Note left on</label><input id="careNoted" type="date" value="' + esc(G.noted) + '" style="width:200px"><span class="muted">The date of the ' + what + ' note in the account, so the agent can find it.</span></div>' +
      '<p class="sub" style="font-size:13px">' + (isPr(G.thread) ? 'Both are optional. They stay' : 'All of these are optional. The account link and date stay') + ' in the side column for the rest of the guide, and you can come back to this step to change them.</p>';
    }
  } else if (n <= 4) {
    head = '<h2>' + esc(L.name) + '</h2>' + (L.question ? '<p class="sub">' + esc(L.question) + '</p>' : '');
    const items = mine.level == null ? [] : L.items[mine.level] || [];
    body = '<div class="careglevels">' + R.levels.map((nm, i) => '<button type="button" class="careglevel' + (mine.level === i ? ' on' : '') + '" data-act="careLevel" data-n="' + i + '"><b>' + i + '</b><span>' + esc(nm) + '</span></button>').join('') + '</div>' +
      (mine.level == null ? '<p class="sub caregpick">Pick a score to see what it looks like.</p>' :
        '<div class="caregl" style="margin-top:4px">What ' + esc(R.levels[mine.level]) + ' looks like. Tick what applied to this ' + what + '.</div>' +
        (items.length ? '<div class="caregitems">' + items.map((t, i) => '<label><input type="checkbox" value="' + i + '"' + (mine.picked.has(i) ? ' checked' : '') + '><span>' + esc(t) + '</span></label>').join('') + '</div>' : '<p class="sub">The rubric has no lines for this score.</p>')) +
      '<label class="caregl" for="careCm">Your comments</label><textarea id="careCm" rows="3" maxlength="2000" placeholder="What went well, and what would make it better next time">' + esc(mine.comment) + '</textarea>';
  } else {
    const avg = average(), miss = KEYS.filter((k) => G.letters[k].level == null);
    head = '<h2>Look it over</h2><p class="sub">' + (miss.length ? 'Still to score: ' + miss.map((k) => k.toUpperCase()).join(', ') + '. You can save ' + (G.self ? 'it' : 'it as a draft') + ' and finish later.' : G.self ? 'These are your scores. Once you finish, they can’t be changed, and you’ll see ' + esc(G.manager.split(' ')[0]) + '’s review next to them.' : isPr(G.thread) ? 'This is what goes with your practice 1x1.' : 'This is what goes in the 1x1.') + '</p>';
    body = '<div class="caregsum"><div class="between" style="align-items:center"><div><b>CARE review · ' + KIND[G.kind] + '</b><div class="caresub">' + ([G.noted ? 'Note left on ' + niceY(G.noted) : '', G.account ? 'Account linked' : ''].filter(Boolean).join(' · ') || 'No account link or note date') + '</div></div><span class="carefinal"><b>' + fin(avg) + '</b><small>Final score</small></span></div>' +
      R.letters.map((l, i) => { const m = G.letters[l.key], its = m.level == null ? [] : l.items[m.level] || [];
        return '<div class="carel"><div class="carelh"><span class="careltr ck-' + l.key + '">' + l.key.toUpperCase() + '</span><b>' + esc(l.name) + '</b>' + (m.level == null ? '<button type="button" class="linkbtn" data-act="careStep" data-n="' + (i + 1) + '">Not scored yet</button>' : '<span class="pill ' + (['bad', 'hot', 'info', 'ok'][m.level] || '') + '">' + m.level + ' · ' + esc(R.levels[m.level]) + '</span>') + '</div>' +
          (m.picked.size ? '<ul>' + [...m.picked].sort((a, b) => a - b).map((x) => '<li>' + esc(its[x] || '') + '</li>').join('') + '</ul>' : '') + (m.comment.trim() ? '<p class="carecm">' + esc(m.comment.trim()).replace(/\n/g, '<br>') + '</p>' : '') + '</div>'; }).join('') + '</div>' +
      (G.canAsk ? '<label class="careask"><input type="checkbox" id="careAsk"' + (G.ask ? ' checked' : '') + ' data-change="careAsk"><span><b>Ask ' + esc(G.agent.split(' ')[0]) + ' to score this ' + what + ' first</b><span>' + esc(G.agent.split(' ')[0]) + ' won’t see your review until they’ve scored the ' + what + ' themselves with the same rubric. Then you’ll both see the two side by side. You can show your review any time.</span></span></label>' : '');
  }
  const next = n < 5 ? '<button type="button" class="btn primary" data-act="careNext">Next: ' + esc(stepName(n + 1)) + '</button>' : '<button type="button" class="btn primary" data-act="careDone"' + (average() == null ? ' disabled' : '') + '>' + (G.self ? 'Finish and compare' : 'Finish the review') + '</button>';
  root.innerHTML = side + '<div class="caregmain"><div class="careghead">' + head + '</div><div class="caregbody">' + body + '</div><div class="caregfoot"><button type="button" class="btn" data-act="careDraft">' + (G.self ? 'Save and close' : 'Save as a draft and close') + '</button><span class="row" style="gap:8px">' + (n > 0 ? '<button type="button" class="btn" data-act="careBack">Back</button>' : '') + next + '</span></div></div>';
  const b = root.querySelector('.caregbody'); if (b) b.scrollTop = 0;
}
const go = (n) => { collect(); G.step = Math.max(0, Math.min(5, n)); paintGuide(); };
ACT.careStep = (b) => go(+b.dataset.n);
ACT.careNext = () => go(G.step + 1);
ACT.careBack = () => go(G.step - 1);
ACT.careLevel = (b) => { collect(); const L = G.letters[KEYS[G.step - 1]], n = +b.dataset.n; if (L.level !== n) { L.level = n; L.picked = new Set(); G.dirty = true; } paintGuide(); };
ACT.careKind = (b) => { collect(); const k = b.dataset.v; if (k === G.kind) return;
  if (KEYS.some((x) => G.letters[x].level != null)) toast('Switched to the ' + KIND[k] + ' rubric. Scores and ticks start over; your comments are kept.');
  for (const x of KEYS) { G.letters[x].level = null; G.letters[x].picked = new Set(); } G.kind = k; G.dirty = true; paintGuide(); };
async function save(done) {
  if (G.saving) return false; collect(); G.saving = true;
  try {
    const letters = Object.fromEntries(KEYS.map((k) => [k, { level: G.letters[k].level, picked: [...G.letters[k].picked], comment: G.letters[k].comment }]));
    const r = G.self ? await api('PUT', '/api/oneones/' + G.thread + '/care/self', { date: G.date, done, letters })
      : await api('PUT', base(G.thread), { date: G.date, kind: G.kind, account: G.account, noted: G.noted, done, letters, ask: G.canAsk && G.ask,
        media: isPr(G.thread) ? undefined : { link: G.media.link, audio: G.kind === 'call' && G.callHow === 'file' ? G.media.audio : '', text: HAS_TEXT[G.kind] ? G.media.text : '', shots: G.kind !== 'call' ? G.media.shots : [] } });
    // a finished review counts as a change to that day's notes (so it shows as new): the open editor keeps in step
    if (r.entryVersion != null && CP.scope && CP.scope.care === G.thread && CP.date === G.date && CP.version != null) CP.version = r.entryVersion;
    G.dirty = false; G.had = true; return true;
  } catch (e) { toast(e.message); return false; } finally { G.saving = false; }
}
ACT.careDraft = async () => { if (await save(false)) { G.open = false; closeModal(); toast(G.self ? 'Saved. Your scores stay yours until you finish.' : 'Saved as a draft. Only you see it until it’s finished.'); refresh(); } };
ACT.careDone = async () => {
  if (G.self) { collect(); if (!(await ask('Finish your scores? Once you finish, they can’t be changed, and you’ll see ' + G.manager.split(' ')[0] + '’s review next to yours.', 'Finish and compare'))) return; }
  if (await save(true)) { G.open = false; closeModal(); toast(G.self ? 'Done. Your scores are next to ' + G.manager.split(' ')[0] + '’s.' : isPr(G.thread) ? 'Practice CARE review saved.' : G.canAsk && G.ask ? 'CARE review saved. It waits for ' + G.agent.split(' ')[0] + '’s own score.' : 'CARE review saved. It’s in the 1x1.'); refresh(); } };
CHANGE.careAsk = (el) => { G.ask = el.checked; G.dirty = true; };

// ---------- what's reviewed (the call, email, chat, ticket or website), on the guide's first step (not in practice 1x1s) ----------
function mediaField() {
  const M = G.media;
  if (G.kind === 'call') {
    const file = M.audio ? '<div class="cgfile">' + ic('music') + '<span>' + (M.audioName ? '<b>' + esc(M.audioName) + '</b>' : 'A recording is attached') + '</span><button type="button" class="linkbtn" data-act="careMAudio">Replace</button><button type="button" class="linkbtn danger" data-act="careMAudioDel">Remove</button></div>'
      : '<button type="button" class="btn" style="align-self:flex-start" data-act="careMAudio">' + ic('music') + ' Choose a sound file</button>';
    return '<div class="caregf"><span class="caregl">The call</span><div class="cgcall"><div class="seg">' + [['link', 'Link to the recording'], ['file', 'Upload a sound file']].map(([k, l]) => '<button type="button" data-act="careCallHow" data-v="' + k + '"' + (G.callHow === k ? ' class="on"' : '') + '>' + l + '</button>').join('') + '</div>' +
      (G.callHow === 'link' ? '<input id="careMLink" type="url" maxlength="500" placeholder="https://" value="' + esc(M.link) + '" autocomplete="off" aria-label="Link to the recording"><span class="muted">Paste the link to the call recording.</span>'
        : file + '<input type="file" id="careMAudioFile" accept="audio/*,.mp3,.m4a,.wav,.ogg" data-change="careMAudioFile" hidden><span class="muted">MP3, M4A, WAV or OGG, up to 50 MB. Only people who can read this 1x1 can play it, and it’s deleted 90 days after it’s added, like recordings in 1x1 notes.</span>') + '</div></div>';
  }
  const w = NOUN[G.kind];
  return '<div class="caregf"><span class="caregl">The ' + w + '</span><div class="cgcall">' +
    '<input id="careMLink" type="url" maxlength="500" placeholder="Link to the ' + w + ': https://" value="' + esc(M.link) + '" autocomplete="off" aria-label="Link to the ' + w + '">' +
    (HAS_TEXT[G.kind] ? '<textarea id="careMText" rows="5" maxlength="20000" placeholder="Or paste the ' + w + ' here" aria-label="The ' + w + '’s text">' + esc(M.text) + '</textarea>' : '') +
    '<div class="cgshots">' + M.shots.map((u, i) => '<span class="cgshot"><img src="' + esc(u) + '" alt="Screenshot ' + (i + 1) + '"><button type="button" class="ibtn del" data-act="careMShotDel" data-i="' + i + '" aria-label="Remove screenshot ' + (i + 1) + '">' + ic('close') + '</button></span>').join('') +
      (M.shots.length < 10 ? '<button type="button" class="cgadd" data-act="careMShot">' + ic('image') + '<span>Add a screenshot</span></button>' : '') + '</div>' +
    '<input type="file" id="careMShotFile" accept="image/png,image/jpeg,image/webp,image/gif" multiple data-change="careMShotFile" hidden>' +
    '<span class="muted">Use any of these: a link, ' + (HAS_TEXT[G.kind] ? 'the pasted text, ' : '') + 'screenshots (paste one with Ctrl+V). Only people who can read this 1x1 see them.</span></div></div>';
}
ACT.careCallHow = (b) => { collect(); G.callHow = b.dataset.v; G.dirty = true; paintGuide(); };
ACT.careMAudio = () => { const f = $('#careMAudioFile'); if (f) f.click(); };
ACT.careMAudioDel = () => { collect(); G.media.audio = ''; G.media.audioName = ''; G.dirty = true; paintGuide(); };
CHANGE.careMAudioFile = async (el) => {
  const f = el.files[0]; el.value = ''; if (!f) return;
  if (f.size > 50 * 1024 * 1024) return toast('That recording is larger than 50 MB, the most one can be.');
  toast('Uploading the recording…');
  let r, j = null; try { r = await fetch('/api/oneones/' + G.thread + '/audio', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'AbsenceTracker', 'Content-Type': 'application/octet-stream' }, body: f }); j = await r.json().catch(() => null); } catch { r = null; }
  if (!r || !r.ok || !j || !j.url) return toast((j && j.error) || 'The recording couldn’t be uploaded. Try again.');
  collect(); G.media.audio = j.url; G.media.audioName = f.name; G.dirty = true; paintGuide(); toast('Recording added.');
};
async function addShots(files) {
  for (const f of files) {
    if (G.media.shots.length >= 10) return toast('Add up to 10 screenshots.');
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) { toast('Use a PNG, JPEG, WebP or GIF picture.'); continue; }
    try { const data = await window.CD.smallestPicture(await new Promise((ok, no) => { const rd = new FileReader(); rd.onload = () => ok(rd.result); rd.onerror = no; rd.readAsDataURL(f); }));
      const r = await api('POST', '/api/oneones/' + G.thread + '/images', { data }); collect(); G.media.shots.push(r.url); G.dirty = true; paintGuide(); }
    catch (e) { toast(e.message); }
  }
}
ACT.careMShot = () => { const f = $('#careMShotFile'); if (f) f.click(); };
CHANGE.careMShotFile = (el) => { const files = [...el.files]; el.value = ''; addShots(files); };
ACT.careMShotDel = (b) => { collect(); const i = +b.dataset.i, was = G.media.shots[i]; G.media.shots.splice(i, 1); G.dirty = true; paintGuide();
  toast('Screenshot removed.', { label: 'Undo', fn: () => { if (!G.open) return; collect(); G.media.shots.splice(i, 0, was); paintGuide(); } }); };
// a screenshot pasted anywhere on the first step (all but a call)
document.addEventListener('paste', (e) => {
  if (!G.open || G.self || G.step !== 0 || G.kind === 'call' || isPr(G.thread) || !$('#careG')) return;
  const files = [...((e.clipboardData && e.clipboardData.files) || [])].filter((f) => /^image\//.test(f.type)); if (!files.length) return;
  e.preventDefault(); addShots(files);
});
ACT.careSelf = (b) => openSelf(b.dataset.id, b.dataset.date);
// the writer stops waiting for the agent's own score: the agent sees the review as it is
ACT.careShow = async (b) => {
  try { await api('POST', '/api/oneones/' + b.dataset.id + '/care/show', { date: b.dataset.date }); toast('Your review is showing now.'); refresh(); } catch (e) { toast(e.message); }
};
// closed some other way (Escape, a click outside): what was done so far is kept as a draft
document.addEventListener('modalclosed', async () => { if (!G.open) return; G.open = false; if (G.dirty && (await save(false))) { toast('Kept as a draft.'); refresh(); } });

ACT.careStart = async (b) => { const p = b.closest('.tpop'); if (p) p.hidden = true;
  if (b.closest('[data-form=prSave]')) { const id = await window.CDSHADOW.practiceId(); if (id) openGuide('p' + id, '', b.dataset.v); return; }   // in a practice 1x1
  if (CP.scope && CP.scope.care) openGuide(CP.scope.care, CP.date, b.dataset.v); };
ACT.careEdit = (b) => openGuide(b.dataset.id, b.dataset.date);
ACT.careRemove = async (b) => {
  const id = b.dataset.id, date = b.dataset.date;
  try { await api('DELETE', base(id) + '?date=' + date); refresh();
    toast('CARE review removed.', { label: 'Undo', fn: async () => { try { await api('POST', base(id) + '/restore', { date }); refresh(); toast('Put back.'); } catch (e) { toast(e.message); } } });
  } catch (e) { toast(e.message); }
};
// a letter that needs work becomes a follow-up at the top of the 1x1
ACT.careFollow = async (b) => {
  const e = OO.th && OO.th.entries.find((x) => x.date === b.dataset.date), l = e && e.care && e.care.letters.find((x) => x.key === b.dataset.k); if (!l) return;
  const text = ('CARE ' + l.key.toUpperCase() + ' (' + l.name + '): ' + (l.comment || l.levelName).replace(/\s+/g, ' ')).slice(0, 300);
  try { await api('POST', '/api/oneones/' + b.dataset.id + '/followups', { text }); toast('Added to the follow-ups at the top.'); route(); } catch (err) { toast(err.message); }
};

// ---------- the rubric as a page to read ----------
async function viewRubric(thread, date, kind) {
  let r; try { r = await api('GET', base(thread) + '/rubric?date=' + date); }
  catch { return shell('oneones', '<a href="#/oneones" style="font-size:13px;text-decoration:none" class="noprint">← 1x1s</a><header><h1>CARE rubric</h1></header><div class="card pad">' + emptyBlock('care', 'That review isn’t there any more, or it isn’t yours to read.') + '</div>'); }
  const k = kind && r.rubrics[kind] ? kind : r.kind, own = k === r.kind, rb = r.rubrics[k], B = rb.body, here = '#/care/rubric/' + thread + '/' + date, whose = r.mine ? 'your' : esc(r.name) + '’s';
  shell('oneones', '<a href="' + (r.mine ? '#/oneones' : '#/oneones/' + thread) + '" style="font-size:13px;text-decoration:none" class="noprint">← Back to ' + (r.mine ? 'your 1x1s' : 'the 1x1') + '</a>' +
    '<header class="between"><div><h1>CARE rubric · ' + KIND[k] + helpLink('care') + '</h1><p class="sub">What each score means. ' + (own ? 'This is the version ' + whose + ' ' + niceY(r.date) + ' review was scored with.' + (rb.newer ? ' The rubric has changed since then.' : '') : 'This is the ' + KIND[k] + ' rubric as it is now; that review was ' + (r.kind === 'atsr' ? 'an ATSR' : 'a ' + KIND[r.kind].toLowerCase()) + ' review.') + '</p></div>' +
    '<span class="row noprint" style="gap:8px;align-items:center"><span class="seg">' + KINDS.map((x) => '<a href="' + here + '/' + x + '"' + (x === k ? ' class="on"' : '') + '>' + KIND[x] + '</a>').join('') + '</span><button class="btn" data-act="careOpenAll">Open all</button>' + (leads() ? '<a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="#/care/rubrics">Edit the rubric</a>' : '') + '</span></header>' +
    (B.tips && B.tips.length ? '<section class="caretips"><b>Tips to do on every ' + NOUN[k] + '</b><ul>' + B.tips.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul></section>' : '') +
    B.letters.map((l, i) => { const sc = own ? r.scores[l.key] : null;
      return '<details class="card carerub"' + (i === 0 ? ' open' : '') + '><summary><span class="careltr big ck-' + l.key + '">' + l.key.toUpperCase() + '</span><span class="carerubn"><b>' + esc(l.name) + '</b>' + (l.question ? '<span class="muted">' + esc(l.question) + '</span>' : '') + '</span>' +
        (sc != null ? '<span class="muted carerubs">' + (r.mine ? 'You scored' : 'Scored') + ' <b>' + sc + '</b> on this review</span>' : '') + '<span class="carerubc" aria-hidden="true">' + ic('chevdown') + '</span></summary>' +
        '<div class="carerubg">' + B.levels.map((nm, n) => '<div class="carerubl' + (sc === n ? ' on' : '') + '"><div class="carerubh"><b>' + n + '</b><span>' + esc(nm) + '</span></div>' + (l.items[n].length ? '<ul>' + l.items[n].map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '<p class="muted">Nothing listed.</p>') + '</div>').join('') + '</div></details>'; }).join('') +
    '<p class="sub" style="font-size:13px">Read-only. No one else’s scores are on this page.</p>');
}
ACT.careOpenAll = (b) => { const all = [...document.querySelectorAll('details.carerub')], open = !all.every((d) => d.open); all.forEach((d) => { d.open = open; }); b.textContent = open ? 'Close all' : 'Open all'; };

// ---------- a department's leads edit its rubrics ----------
const E = {};
const TABS = ['C', 'A', 'R', 'E', 'Tips'];
async function viewEdit(deptId, kind) {
  let d; try { d = await api('GET', '/api/care/rubrics'); } catch { d = { depts: [] }; }
  const back = '<a href="#/oneones" style="font-size:13px;text-decoration:none" class="noprint">← 1x1s</a>';
  if (!d.depts.length) return shell('oneones', back + '<header><h1>CARE rubric' + helpLink('care') + '</h1></header><div class="card pad">' + emptyBlock('care', 'A department’s director and the managers who own a team in it edit its CARE rubric. For a team that isn’t in a department, its manager does.') + '</div>');
  const D = (deptId && d.depts.find((x) => x.id === +deptId)) || (E.dept && d.depts.find((x) => x.id === E.dept)) || d.depts[0];
  if (E.dept !== D.id || !E.work) { E.work = Object.fromEntries(KINDS.map((k) => [k, structuredClone(D[k].body)])); E.tab = 0; }
  Object.assign(E, { depts: d.depts, dept: D.id, saved: Object.fromEntries(KINDS.map((k) => [k, D[k]])), kind: kind || E.kind || 'call' });
  shell('oneones', back + '<div id="careEd"></div>'); paintEdit();
}
function collectEdit() {
  const root = $('#careEd'); if (!root || !E.work) return; const W = E.work[E.kind], val = (el) => el.value.replace(/\s+/g, ' ').trim();
  const lv = [...root.querySelectorAll('.careedlv input')]; if (lv.length === 4) W.levels = lv.map(val);
  if (E.tab === 4) { W.tips = [...root.querySelectorAll('.careedl[data-lv="tips"] textarea')].map(val); return; }
  const L = W.letters[E.tab], nm = $('#careEdName'), qn = $('#careEdQ'); if (nm) L.name = val(nm); if (qn) L.question = val(qn);
  [0, 1, 2, 3].forEach((n) => { L.items[n] = [...root.querySelectorAll('.careedl[data-lv="' + n + '"] textarea')].map(val); });
}
const changed = (k) => JSON.stringify(tidy(E.work[k])) !== JSON.stringify(E.saved[k].body);
const tidy = (b) => ({ ...b, tips: (b.tips || []).filter(Boolean), letters: b.letters.map((l) => ({ ...l, items: l.items.map((x) => x.filter(Boolean)) })) });
function paintEdit() {
  const root = $('#careEd'); if (!root) return; const W = E.work[E.kind], D = E.depts.find((x) => x.id === E.dept);
  const lines = (lv, list, title) => '<section class="careedl" data-lv="' + lv + '"><h3>' + title + '</h3>' + list.map((t, i) => '<div class="careedrow"><textarea rows="3" maxlength="400" aria-label="Line ' + (i + 1) + '">' + esc(t) + '</textarea><button type="button" class="ibtn del" data-act="careLineDel" data-lv="' + lv + '" data-i="' + i + '" aria-label="Remove this line" title="Remove">' + ic('close') + '</button></div>').join('') +
    '<button type="button" class="linkbtn" data-act="careLineAdd" data-lv="' + lv + '">' + ic('plus') + ' Add a line</button></section>';
  const L = E.tab < 4 ? W.letters[E.tab] : null;
  root.innerHTML = '<header class="between"><div><h1>CARE rubric' + helpLink('care') + '</h1><p class="sub">' + (E.depts.length > 1 ? '' : esc(D.name) + '. ') + 'Changes apply to new reviews. Earlier reviews keep the wording they were scored with.</p></div>' +
    '<span class="row noprint" style="gap:8px;align-items:center">' + (E.depts.length > 1 ? '<select data-change="careDept" aria-label="Department" style="height:40px">' + E.depts.map((x) => '<option value="' + x.id + '"' + (x.id === E.dept ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select>' : '') +
    '<button class="btn primary" data-act="careSave">Save</button></span></header>' +
    '<div class="row" style="gap:12px;align-items:center;flex-wrap:wrap"><span class="seg">' + KINDS.map((k) => '<button type="button" data-act="careTab" data-v="' + k + '"' + (k === E.kind ? ' class="on"' : '') + '>' + KIND[k] + '</button>').join('') + '</span><span class="muted" style="font-size:13px">Version ' + E.saved[E.kind].version + '</span></div>' +
    '<section class="card pad careedlv"><b>What the scores are called</b><div class="careedlvrow">' + W.levels.map((nm, i) => '<label class="f">' + i + '<input maxlength="30" value="' + esc(nm) + '" aria-label="Name of score ' + i + '"></label>').join('') + '</div></section>' +
    '<section class="card careed"><div class="careedtabs" role="tablist">' + TABS.map((t, i) => '<button type="button" role="tab" aria-selected="' + (i === E.tab) + '" class="' + (i === E.tab ? 'on' : '') + '" data-act="careLetter" data-n="' + i + '">' + (i < 4 ? t + ' · ' + esc(W.letters[i].name) : 'Tips') + '</button>').join('') + '</div><div class="careedbody">' +
    (L ? '<div class="careedtop"><label class="f">Name<input id="careEdName" maxlength="60" value="' + esc(L.name) + '"></label><label class="f">Question we ask to score<input id="careEdQ" maxlength="200" value="' + esc(L.question) + '"></label></div>' +
      '<div class="careedgrid">' + [0, 1, 2, 3].map((n) => lines(n, L.items[n], n + ' · ' + esc(W.levels[n]))).join('') + '</div>'
      : '<p class="sub" style="margin:0 0 12px">Shown at the top of the ' + KIND[E.kind] + ' rubric when someone reads it.</p>' + lines('tips', W.tips || [], 'Tips to do on every ' + NOUN[E.kind])) + '</div></section>';
}
ACT.careTab = (b) => { collectEdit(); E.kind = b.dataset.v; paintEdit(); };
ACT.careLetter = (b) => { collectEdit(); E.tab = +b.dataset.n; paintEdit(); };
const listOf = (lv) => (lv === 'tips' ? (E.work[E.kind].tips ||= []) : E.work[E.kind].letters[E.tab].items[+lv]);
ACT.careLineAdd = (b) => { collectEdit(); const l = listOf(b.dataset.lv); if (l.length >= (b.dataset.lv === 'tips' ? 10 : 15)) return toast('That’s the most lines it can have.'); l.push(''); paintEdit();
  const t = [...document.querySelectorAll('.careedl[data-lv="' + b.dataset.lv + '"] textarea')].pop(); if (t) t.focus(); };
ACT.careLineDel = (b) => { collectEdit(); const l = listOf(b.dataset.lv), i = +b.dataset.i, was = l[i], kind = E.kind, tab = E.tab, lv = b.dataset.lv; l.splice(i, 1); paintEdit();
  if (was) toast('Line removed.', { label: 'Undo', fn: () => { if (E.kind !== kind || E.tab !== tab) { collectEdit(); E.kind = kind; E.tab = tab; } else collectEdit(); listOf(lv).splice(i, 0, was); paintEdit(); } }); };
CHANGE.careDept = (el) => { E.work = null; E.dept = +el.value; if (location.hash === '#/care/rubrics') route(); else location.hash = '#/care/rubrics'; };
async function putBoth(bodies) {
  for (const k of Object.keys(bodies)) { const r = await api('PUT', '/api/care/rubrics', { dept: E.dept, kind: k, body: bodies[k] }); E.saved[k] = r.rubric; E.work[k] = structuredClone(r.rubric.body);
    const D = E.depts.find((x) => x.id === E.dept); if (D) D[k] = r.rubric; }
}
ACT.careSave = async () => {
  collectEdit(); const kinds = KINDS.filter(changed); if (!kinds.length) return toast('Nothing has changed.');
  const before = Object.fromEntries(kinds.map((k) => [k, E.saved[k].body])), dept = E.dept;
  try { await putBoth(Object.fromEntries(kinds.map((k) => [k, tidy(E.work[k])]))); paintEdit();
    toast('Rubric saved. New reviews use it.', { label: 'Undo', fn: async () => { if (E.dept !== dept) return; try { await putBoth(before); paintEdit(); toast('Put back.'); } catch (e) { toast(e.message); } } });
  } catch (e) { toast(e.message); }
};

window.CDCARE = { composer, viewRubric, viewEdit, openSelf };
})();
