'use strict';
// Cards (birthdays and other occasions): Team › Cards, one card's page (signing with a note and a picture, GIF or
// sticker), Start a card, birthdays (Account and the Birthdays window), and the two Home pieces: "Cards to sign" and the
// "You have a card" notice. The server (server/cards.js) decides who sees what: a card is never sent to its recipient
// before its day, and after that only to them. Stickers, covers and the confetti ship here, drawn in theme colors.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, S, helpLink, av, ask, route } = window.CD;
const C = { list: null, card: null, pic: null, sticker: null, people: null };
const OCC = { birthday: 'Birthday', anniversary: 'Work anniversary', farewell: 'Farewell', thanks: 'Thank you', getwell: 'Get well' };
const COVERS = { confetti: 'Confetti', balloons: 'Balloons', cake: 'Cake', stars: 'Stars', plain: 'Plain' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayTxt = (s) => nice(parse(s)) + (parse(s).getFullYear() !== todayD().getFullYear() ? ', ' + parse(s).getFullYear() : '');
const mdTxt = (md) => (md ? MON[+md.slice(0, 2) - 1] + ' ' + +md.slice(3) : '');
const first = (n) => String(n || '').split(' ')[0];
const occOf = (o) => (OCC[o] || 'Card').toLowerCase().replace('thank you', 'thank-you').replace('get well', 'get-well');

// ---------- stickers and cover art (inline SVG, colors from the theme) ----------
const STK = {
  cake: '<rect x="8" y="51" width="48" height="5" rx="2.5" class="skd"/><rect x="12" y="30" width="40" height="22" rx="4" class="sk2"/><path d="M12 37q5 6 10 0t10 0 10 0 10 0v-3a4 4 0 0 0-4-4H16a4 4 0 0 0-4 4z" class="skw"/><rect x="30" y="17" width="4" height="13" rx="1.5" class="sk1"/><path d="M32 6c4 5 4 7 2.5 9.5a3 3 0 0 1-5 0C28 13 28 11 32 6z" class="sk3"/>',
  balloons: '<path d="M21 36c3 8 8 12 11 22M43 34c-2 9-7 14-11 24M32 38v20" class="skl"/><ellipse cx="21" cy="22" rx="10" ry="12.5" class="sk2"/><ellipse cx="43" cy="20" rx="10" ry="12.5" class="sk1"/><ellipse cx="32" cy="27" rx="9" ry="11.5" class="sk3"/><ellipse cx="18" cy="17" rx="2.5" ry="4" class="skh"/><ellipse cx="40" cy="15" rx="2.5" ry="4" class="skh"/>',
  gift: '<rect x="10" y="26" width="44" height="30" rx="3" class="sk1"/><rect x="7" y="19" width="50" height="10" rx="3" class="sk1 skdk"/><rect x="29" y="19" width="6" height="37" class="sk3"/><path d="M32 19c-6-10-16-10-15-4 1 5 9 5 15 4zM32 19c6-10 16-10 15-4-1 5-9 5-15 4z" class="sk3"/>',
  partyhat: '<path d="M32 8 50 54H14z" class="sk1"/><path d="M22.5 33l8 3-10 4zM36 18l5 13-9-3zM41 44l6 8-11-3z" class="sk3"/><rect x="11" y="52" width="42" height="5" rx="2.5" class="sk2"/><circle cx="32" cy="8" r="5" class="sk2"/>',
  star: '<path d="M32 5l8.2 17.6 19.3 2.3-14.2 13.2 3.7 19.1L32 47.6 15 57.2l3.7-19.1L4.5 24.9l19.3-2.3z" class="sk3"/><path d="M32 18l3.6 7.7 8.4 1-6.2 5.8 1.6 8.3L32 36.6l-7.4 4.2 1.6-8.3-6.2-5.8 8.4-1z" class="skh"/>',
  heart: '<path d="M32 56S6 40 6 22.5C6 14 12.5 8 20 8c5.4 0 9.6 3 12 7.5C34.4 11 38.6 8 44 8c7.5 0 14 6 14 14.5C58 40 32 56 32 56z" class="sk2"/><ellipse cx="18" cy="20" rx="4" ry="6" class="skh" transform="rotate(-25 18 20)"/>',
  trophy: '<path d="M18 8h28v12a14 14 0 0 1-28 0z" class="sk3"/><path d="M18 12H9a8 8 0 0 0 10 12M46 12h9a8 8 0 0 1-10 12" class="skl sk3s"/><rect x="29" y="33" width="6" height="11" class="sk3"/><rect x="19" y="44" width="26" height="6" rx="2" class="skd"/><rect x="15" y="50" width="34" height="6" rx="2" class="skd"/>',
  flowers: '<path d="M20 34v22M44 32v24M32 40v16M20 46q-7-2-9-8 6 0 9 8M44 44q7-3 9-9-6 0-9 9" class="skl sk0s"/><g class="sk2"><circle cx="20" cy="20" r="6"/><circle cx="28" cy="27" r="6"/><circle cx="20" cy="34" r="6"/><circle cx="12" cy="27" r="6"/></g><circle cx="20" cy="27" r="4.5" class="sk3"/><g class="sk1"><circle cx="44" cy="16" r="6"/><circle cx="52" cy="23" r="6"/><circle cx="44" cy="30" r="6"/><circle cx="36" cy="23" r="6"/></g><circle cx="44" cy="23" r="4.5" class="sk3"/><circle cx="32" cy="38" r="5" class="sk3"/>',
  thumbs: '<rect x="6" y="28" width="11" height="26" rx="3" class="sk1 skdk"/><path d="M19 30l9-18c2-4 9-2 8 4l-2 10h15c4 0 7 4 6 8l-4 16c-1 3-3 5-6 5H19z" class="sk1"/>',
  sun: '<path d="M32 4v8M32 52v8M4 32h8M52 32h8M12 12l6 6M46 46l6 6M12 52l6-6M46 18l6-6" class="skl sk3s"/><circle cx="32" cy="32" r="14" class="sk3"/><path d="M26 30h.01M38 30h.01" class="skl skds" stroke-width="4"/><path d="M26 37q6 5 12 0" class="skl skds"/>',
};
const STK_NAME = { cake: 'Cake', balloons: 'Balloons', gift: 'Gift', partyhat: 'Party hat', star: 'Star', heart: 'Heart', trophy: 'Trophy', flowers: 'Flowers', thumbs: 'Thumbs up', sun: 'Sunshine' };
const sticker = (k, cls) => (STK[k] ? '<svg class="stk' + (cls ? ' ' + cls : '') + '" viewBox="0 0 64 64" aria-hidden="true">' + STK[k] + '</svg>' : '');
// a cover's decoration: scattered pieces, the same every time for a given card
function coverArt(kind, seed, wide) {
  const W = wide ? 1000 : 400, H = wide ? 170 : 120, N = wide ? 90 : 34;
  let n = (seed || 7) * 9301 + 49297; const rnd = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
  const cls = ['sk1', 'sk2', 'sk3', 'sk0'];
  if (kind === 'confetti') return '<svg class="cdart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + Array.from({ length: N }, (_, i) => {
    let x = rnd() * W; const y = rnd() * H, r = rnd() * 360, c = cls[i % 4];
    if (wide && x > W * 0.26 && x < W * 0.74) x += x < W / 2 ? -W * 0.26 : W * 0.26;   // keep the middle clear for the title
    return i % 3 ? '<rect x="' + x.toFixed(0) + '" y="' + y.toFixed(0) + '" width="7" height="3.5" rx="1" class="' + c + '" transform="rotate(' + r.toFixed(0) + ' ' + x.toFixed(0) + ' ' + y.toFixed(0) + ')"/>' : '<circle cx="' + x.toFixed(0) + '" cy="' + y.toFixed(0) + '" r="2.6" class="' + c + '"/>'; }).join('') + '</svg>';
  if (kind === 'stars') return '<svg class="cdart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + Array.from({ length: wide ? 30 : 16 }, () => {
    let x = rnd() * W; if (wide && x > W * 0.26 && x < W * 0.74) x += x < W / 2 ? -W * 0.26 : W * 0.26; const y = rnd() * H, s = 0.12 + rnd() * 0.18; return '<g transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ') scale(' + s.toFixed(2) + ')">' + STK.star.split('<path')[1].replace(/^/, '<path') + '</g>'; }).join('') + '</svg>';
  if (kind === 'balloons') return '<span class="cdside l">' + sticker('balloons') + '</span><span class="cdside r">' + sticker('balloons') + '</span>';
  if (kind === 'cake') return '<span class="cdside l">' + sticker('cake') + '</span><span class="cdside r">' + sticker('partyhat') + '</span>';
  return '';
}
const coverHtml = (c, tag, sub) => '<header class="cdcover cv-' + esc(c.cover) + '">' + coverArt(c.cover, c.id, true) + '<div class="cdctext"><' + tag + '>' + esc(c.title) + '</' + tag + '>' + (sub ? '<p>' + sub + '</p>' : '') + '</div></header>';

// ---------- confetti, once, when a card is first opened ----------
function confetti() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'); box.className = 'cdconf'; box.setAttribute('aria-hidden', 'true');
  box.innerHTML = Array.from({ length: 90 }, (_, i) => '<i class="cf' + (i % 5) + '" style="left:' + (Math.random() * 100).toFixed(1) + '%;animation-delay:' + (Math.random() * 0.9).toFixed(2) + 's;animation-duration:' + (2.2 + Math.random() * 1.8).toFixed(2) + 's;--r:' + Math.round(Math.random() * 720 - 360) + 'deg;--x:' + Math.round(Math.random() * 160 - 80) + 'px"></i>').join('');
  document.body.appendChild(box); setTimeout(() => box.remove(), 4800);
}

// ---------- the sidebar link and badge ----------
async function load() {
  try { const d = await api('GET', '/api/cards'); C.list = d; S.nav.cardsN = d.toSign.filter((x) => !x.mine).length + d.received.filter((x) => !x.opened).length;
    return d.canStart || d.toSign.length > 0 || d.received.length > 0; } catch { S.nav.cardsN = 0; return false; }
}

// ---------- Team › Cards ----------
const tile = (x, meta, side) => '<a class="cdtile" href="#/cards/' + x.id + '"><span class="cdmini cv-' + esc(x.cover) + '">' + coverArt(x.cover, x.id) + '<b>' + esc(x.title) + '</b></span><span class="cdmeta"><span>' + meta + '</span>' + (side || '') + '</span></a>';
async function viewList() {
  const d = await api('GET', '/api/cards'); C.list = d;
  S.nav.cardsN = d.toSign.filter((x) => !x.mine).length + d.received.filter((x) => !x.opened).length;
  const sec = (title, body, extra) => '<section class="cdsec"><div class="between"><h2>' + title + '</h2>' + (extra || '') + '</div>' + body + '</section>';
  const grid = (xs, f) => '<div class="cdtiles">' + xs.map(f).join('') + '</div>';
  let html = '';
  if (d.received.length) html += sec('For you', grid(d.received, (x) => tile(x, x.from + ' signed · ' + esc(dayTxt(x.deliverOn)), x.opened ? '' : '<span class="pill ok">New</span>')));
  if (d.toSign.length) html += sec('To sign', grid(d.toSign, (x) => tile(x, 'For <b>' + esc(x.recipient.name) + '</b> · opens ' + esc(dayTxt(x.deliverOn)), x.mine ? '<span class="cdsigned">' + ic('checkc') + ' Signed</span>' : '<span class="btn sm primary">Sign</span>')));
  if (d.started.length) html += sec('You started', grid(d.started, (x) => tile(x, 'For <b>' + esc(x.recipient.name) + '</b> · opens ' + esc(dayTxt(x.deliverOn)), '<span class="cdcount">' + x.signed + (x.invited ? ' of ' + x.invited : '') + ' signed</span>')));
  if (d.soon.length) html += sec('Birthdays coming up', '<div class="cdsoon">' + d.soon.map((p) => '<div class="cdsrow">' + av(p.name, 'sm', p.id) + '<span><b>' + esc(p.name) + '</b><span class="muted"> · ' + esc(dayTxt(p.on)) + '</span></span>' +
    (p.card ? '<span class="cdsigned">' + ic('checkc') + ' Card started</span>' : '<button class="btn sm" data-act="cardStart" data-user="' + p.id + '" data-occ="birthday">Start a card</button>') + '</div>').join('') + '</div>');
  if (!html) html = '<div class="card pad emptyc"><span class="emptyart">' + ic('gift') + '</span><p class="sub">' + (d.canStart ? 'Start a card for a birthday, a work anniversary, a farewell, a thank-you or to wish someone well. Everyone in the department can sign it, and it opens on the day you pick.' : 'When someone starts a card you can sign, it shows up here.') + '</p>' +
    (d.canStart ? '<button class="btn primary" data-act="cardStart">Start a card</button>' : '') + '</div>';
  shell('cards', '<header class="between cdhead"><h1>Cards' + helpLink('cards') + '</h1><div class="row">' + (d.canStart ? '<button class="btn" data-act="cardBdays">' + ic('cake') + ' Birthdays</button><button class="btn primary" data-act="cardStart">' + ic('gift') + ' Start a card</button>' : '') + '</div></header>' + html);
  paintBadges();
}

// ---------- one card ----------
async function viewCard(id) {
  let c; try { c = await api('GET', '/api/cards/' + id); } catch (e) { return shell('cards', '<a class="cdback" href="#/cards">' + ic('chevdown') + 'All cards</a><div class="card pad emptyc"><span class="emptyart">' + ic('gift') + '</span><p class="sub">' + esc(e.message) + ' Once a card opens, only the person it’s for can see it.</p></div>'); }
  C.card = c;
  const sub = c.isRecipient ? 'From ' + c.signs.length + (c.signs.length === 1 ? ' person' : ' people') + ' · ' + esc(dayTxt(c.deliverOn))
    : 'For <b>' + esc(c.recipient.name) + '</b> · opens ' + esc(dayTxt(c.deliverOn)) + (c.by ? ' · started by ' + esc(c.by) : '');
  const mine = c.signs.find((s) => s.mine);
  const bar = c.canManage ? '<div class="cdbar"><span><b>' + c.signs.length + '</b> of ' + c.invited.length + ' signed</span><button class="btn sm" data-act="cardWho">Who’s signed</button><span class="cdgrow"></span>' +
      '<button class="btn sm" data-act="cardEdit">' + ic('pencil') + ' Edit</button><button class="btn sm" data-act="cardNow">Open it now</button><button class="btn sm danger" data-act="cardDel">Delete</button></div>'
    : c.canSign ? '<div class="cdbar"><span class="muted">' + c.signs.length + ' of ' + c.invitedCount + ' signed. ' + esc(first(c.recipient.name)) + ' won’t see the card until ' + esc(dayTxt(c.deliverOn)) + '.</span></div>' : '';
  const mineBox = c.canSign ? (mine ? '' : '<button class="cdnote cdadd" data-act="cardSign">' + ic('pencil') + '<b>Sign the card</b><span>A note, and a picture or a sticker if you like</span></button>') : '';
  const note = (s) => '<figure class="cdnote' + (s.mine ? ' mine' : '') + '">' + (s.pic ? '<img src="' + esc(s.pic) + '" alt="" loading="lazy">' : '') + (s.sticker ? sticker(s.sticker, 'big') : '') +
    (s.body ? '<p>' + esc(s.body) + '</p>' : '') + '<figcaption>' + av(s.user.name, 'sm', s.user.id) + '<b>' + esc(s.user.name) + '</b>' +
    (s.mine && c.canSign ? '<span class="cdgrow"></span><button class="linkbtn" data-act="cardSign">Edit</button><button class="linkbtn" data-act="cardUnsign">Remove</button>' : '') + '</figcaption></figure>';
  const notes = c.signs.length || mineBox ? '<div class="cdgrid">' + mineBox + c.signs.map(note).join('') + '</div>' : '<p class="sub cdnone">Nobody has signed this card yet.</p>';
  shell('cards', '<a class="cdback" href="#/cards">' + ic('chevdown') + 'All cards</a><article class="cdcard">' + coverHtml(c, 'h1', sub) + bar + notes + '</article>');
  if (c.firstOpen) { confetti(); api('POST', '/api/cards/' + c.id + '/opened').then(() => load()).then(() => paintBadges()).catch(() => {}); }
}
async function view(id) { return id ? viewCard(id) : viewList(); }

ACT.cardWho = () => { const c = C.card; if (!c || !c.invited) return;
  const yes = c.invited.filter((p) => p.signed), no = c.invited.filter((p) => !p.signed), li = (p) => '<li>' + av(p.name, 'sm', p.id) + esc(p.name) + '</li>';
  modal('<h2>Who’s signed</h2><p class="sub">Everyone in ' + esc(first(c.recipient.name)) + '’s department is invited. Nobody gets a reminder, so you can nudge people yourself.</p><div class="cdwho"><div><h3>Signed (' + yes.length + ')</h3><ul>' + (yes.map(li).join('') || '<li class="muted">Nobody yet</li>') + '</ul></div>' +
    '<div><h3>Not yet (' + no.length + ')</h3><ul>' + (no.map(li).join('') || '<li class="muted">Everyone has signed</li>') + '</ul></div></div><div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-act="closeModal">Close</button></div>'); };
ACT.cardNow = async () => { const c = C.card; if (!c) return;
  if (!(await ask('Open the card now? ' + first(c.recipient.name) + ' sees it right away, and nobody else can open or sign it after that.', 'Open it now'))) return;
  try { await api('PATCH', '/api/cards/' + c.id, { deliverNow: true }); toast('The card is open for ' + first(c.recipient.name) + '.'); location.hash = '#/cards'; await load(); } catch (e) { toast(e.message); } };
ACT.cardDel = async () => { const c = C.card; if (!c) return;
  if (!(await ask('Delete this card? Everyone’s notes and pictures on it are deleted too. This can’t be undone.', 'Delete card', true))) return;
  try { await api('DELETE', '/api/cards/' + c.id); toast('Card deleted.'); location.hash = '#/cards'; } catch (e) { toast(e.message); } };

// ---------- signing ----------
function signForm() {
  const c = C.card, s = c.signs.find((x) => x.mine) || {};
  C.pic = s.picId ? { id: s.picId, url: s.pic } : null; C.sticker = s.sticker || null;
  modal('<h2>' + (s.user ? 'Edit your note' : 'Sign the card') + '</h2><p class="sub">For ' + esc(c.recipient.name) + '. You can change it until ' + esc(dayTxt(c.deliverOn)) + '.</p>' +
    '<form data-form="cardSign" class="cdform"><label class="f">Your note<textarea name="body" rows="4" maxlength="500" placeholder="Happy birthday! Thanks for always…">' + esc(s.body || '') + '</textarea></label>' +
    '<div class="f"><span class="cdlab">Add a sticker</span><div class="cdstk" id="cdStk">' + Object.keys(STK).map((k) => '<button type="button" class="cdstkb' + (C.sticker === k ? ' on' : '') + '" data-act="cardStk" data-k="' + k + '" aria-pressed="' + (C.sticker === k) + '" title="' + STK_NAME[k] + '" aria-label="' + STK_NAME[k] + '">' + sticker(k) + '</button>').join('') + '</div></div>' +
    '<div class="f"><span class="cdlab">Or a picture or GIF</span><div class="cdpicrow"><label class="btn sm">' + ic('image') + ' Choose a picture<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-change="cardPic" hidden></label><span id="cdPicPrev" class="cdpicprev"></span></div></div>' +
    '<div class="err"></div><div class="row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">' + (s.user ? 'Save' : 'Sign') + '</button></div></form>', true);
  paintPic();
}
function paintPic() { const el = $('#cdPicPrev'); if (!el) return; el.innerHTML = C.pic ? '<img src="' + esc(C.pic.url) + '" alt=""><button type="button" class="linkbtn" data-act="cardPicOff">Remove picture</button>' : '';
  for (const b of document.querySelectorAll('.cdstkb')) { const on = b.dataset.k === C.sticker; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); } }
ACT.cardSign = () => { if (C.card) signForm(); };
ACT.cardStk = (b) => { C.sticker = C.sticker === b.dataset.k ? null : b.dataset.k; if (C.sticker) C.pic = null; paintPic(); };
ACT.cardPicOff = () => { C.pic = null; paintPic(); };
CHANGE.cardPic = (inp) => { const f = inp.files && inp.files[0]; inp.value = ''; if (!f) return;
  if (f.size > 3.5e6) return toast('That picture is too large (3.5 MB max).');
  const rd = new FileReader(); rd.onload = async () => { try { const r = await api('POST', '/api/cards/' + C.card.id + '/images', { data: rd.result }); C.pic = r; C.sticker = null; paintPic(); } catch (e) { toast(e.message); } }; rd.readAsDataURL(f); };
FORM.cardSign = async (d) => {
  const c = C.card; await api('PUT', '/api/cards/' + c.id + '/sign', { body: d.body, sticker: C.sticker, pic: C.pic ? C.pic.id : null });
  closeModal(); toast(c.signs.some((s) => s.mine) ? 'Your note is saved.' : 'Thanks for signing.'); await load(); route();
};
ACT.cardUnsign = async () => { const c = C.card; if (!c) return;
  try { const r = await api('DELETE', '/api/cards/' + c.id + '/sign'); await load(); route();
    toast('Your note is removed.', { label: 'Undo', fn: async () => { try { await api('PUT', '/api/cards/' + c.id + '/sign', r.was || {}); await load(); route(); } catch (e) { toast(e.message); } } }); } catch (e) { toast(e.message); } };

// ---------- start a card, or change one ----------
const coverPick = (cur) => '<div class="cdcovers">' + Object.entries(COVERS).map(([k, l]) => '<label class="cdcvopt"><input type="radio" name="cover" value="' + k + '"' + (k === cur ? ' checked' : '') + '><span class="cdmini cv-' + k + '">' + coverArt(k, 3) + '</span><span>' + l + '</span></label>').join('') + '</div>';
const tomorrow = () => iso(addDays(todayD(), 1));
ACT.cardStart = async (b) => {
  let P; try { P = await api('GET', '/api/cards/people'); } catch (e) { return toast(e.message); }
  C.people = P.people; const pre = b && b.dataset && b.dataset.user ? +b.dataset.user : null, occ = (b && b.dataset && b.dataset.occ) || 'birthday';
  if (!P.people.length) return toast('There’s nobody you can start a card for yet.');
  const opt = (p) => '<option value="' + p.id + '"' + (p.id === pre ? ' selected' : '') + '>' + esc(p.name) + '</option>', ag = P.people.filter((p) => p.role === 'agent'), mg = P.people.filter((p) => p.role !== 'agent');
  modal('<h2>Start a card</h2><p class="sub">Everyone in their department can sign it. They won’t see it until the day it opens.</p><form data-form="cardStart" class="cdform">' +
    '<div class="cdtwo"><label class="f">For<select name="recipientId" data-change="cardWhoFill" required>' + (pre ? '' : '<option value="">Pick someone</option>') + (ag.length ? '<optgroup label="Agents">' + ag.map(opt).join('') + '</optgroup>' : '') + (mg.length ? '<optgroup label="Managers">' + mg.map(opt).join('') + '</optgroup>' : '') + '</select></label>' +
    '<label class="f">Occasion<select name="occasion" data-change="cardWhoFill">' + Object.entries(OCC).map(([k, l]) => '<option value="' + k + '"' + (k === occ ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label></div>' +
    '<div class="cdtwo"><label class="f">Opens on<input type="date" name="deliverOn" min="' + tomorrow() + '" required></label><label class="f">Title (optional)<input name="title" maxlength="80" placeholder="Happy birthday, Jake!"></label></div><p class="muted cdhint" id="cdHint"></p>' +
    '<div class="f"><span class="cdlab">Cover</span>' + coverPick('confetti') + '</div><div class="err"></div><div class="row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Start the card</button></div></form>', true);
  fillWho();
};
const DEF = { birthday: 'Happy birthday, {n}!', anniversary: 'Happy work anniversary, {n}!', farewell: 'We’ll miss you, {n}!', thanks: 'Thank you, {n}!', getwell: 'Get well soon, {n}!' };
function fillWho() {
  const f = $('form[data-form=cardStart]'); if (!f) return; const p = (C.people || []).find((x) => x.id === +f.recipientId.value), occ = f.occasion.value;
  f.title.placeholder = DEF[occ].replace('{n}', p ? first(p.name) : 'Jake');
  const hint = $('#cdHint'); hint.textContent = '';
  if (p && occ === 'birthday' && p.next) { if (p.next > iso(todayD())) { f.deliverOn.value = p.next; hint.textContent = first(p.name) + '’s birthday is ' + dayTxt(p.next) + ', so the card opens then.'; } else hint.textContent = first(p.name) + '’s birthday is today. Pick a day for the card to open.'; }
  else if (p && occ === 'birthday') hint.textContent = 'You don’t have ' + first(p.name) + '’s birthday. You can add it under Birthdays.';
}
CHANGE.cardWhoFill = () => fillWho();
FORM.cardStart = async (d) => {
  try { const r = await api('POST', '/api/cards', { recipientId: +d.recipientId, occasion: d.occasion, cover: d.cover, title: d.title, deliverOn: d.deliverOn }); closeModal(); toast('Card started. Sign it first if you like.'); await load(); location.hash = '#/cards/' + r.id; }
  catch (e) { if (e.id) { closeModal(); toast(e.message); location.hash = '#/cards/' + e.id; return; } throw e; }
};
ACT.cardEdit = () => { const c = C.card; if (!c) return;
  modal('<h2>Edit the card</h2><form data-form="cardEdit" class="cdform"><div class="cdtwo"><label class="f">Opens on<input type="date" name="deliverOn" min="' + tomorrow() + '" value="' + esc(c.deliverOn) + '" required></label>' +
    '<label class="f">Title (optional)<input name="title" maxlength="80" value="' + esc(c.customTitle || '') + '" placeholder="' + esc(DEF[c.occasion].replace('{n}', first(c.recipient.name))) + '"></label></div>' +
    '<div class="f"><span class="cdlab">Cover</span>' + coverPick(c.cover) + '</div><div class="err"></div><div class="row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>', true); };
FORM.cardEdit = async (d) => { await api('PATCH', '/api/cards/' + C.card.id, { cover: d.cover, title: d.title, deliverOn: d.deliverOn }); closeModal(); toast('Card saved.'); route(); };

// ---------- birthdays: your own in Account, your people's in Cards › Birthdays ----------
const mdPick = (uid, md) => { const m = md ? +md.slice(0, 2) : 0, dd = md ? +md.slice(3) : 0;
  return '<span class="cdmd"><select data-change="cardBday" data-user="' + uid + '" data-part="m" aria-label="Month"><option value="">Month</option>' + MONTHS.map((x, i) => '<option value="' + (i + 1) + '"' + (i + 1 === m ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>' +
    '<select data-change="cardBday" data-user="' + uid + '" data-part="d" aria-label="Day"><option value="">Day</option>' + Array.from({ length: 31 }, (_, i) => '<option' + (i + 1 === dd ? ' selected' : '') + '>' + (i + 1) + '</option>').join('') + '</select></span>'; };
CHANGE.cardBday = async (el) => {
  const box = el.closest('.cdmd'), m = box.querySelector('[data-part=m]').value, d = box.querySelector('[data-part=d]').value, uid = el.dataset.user;
  if ((m && !d) || (!m && d)) return;   // wait for both (or both cleared)
  const md = m ? String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0') : null;
  try { await api('PUT', uid === 'me' ? '/api/me/birthday' : '/api/cards/birthdays/' + uid, { birthday: md }); toast(md ? 'Birthday saved: ' + mdTxt(md) + '.' : 'Birthday removed.'); }
  catch (e) { toast(e.message); }
};
ACT.cardBdays = async () => {
  let P; try { P = await api('GET', '/api/cards/people'); } catch (e) { return toast(e.message); }
  const canSet = (p) => p.role === 'agent' || S.me.role === 'director';   // a manager's birthday is set by them or their director
  const rows = P.people.map((p) => '<div class="cdbrow">' + av(p.name, 'sm', p.id) + '<b>' + esc(p.name) + '</b><span class="cdgrow"></span>' + (canSet(p) ? mdPick(p.id, p.birthday) : '<span class="muted">Only their director sets this</span>') + '</div>').join('');
  modal('<h2>Birthdays</h2><p class="sub">Just the month and day. Only the person, their managers and their director see it. A birthday fills in the day when you start a birthday card, and shows under Birthdays coming up three weeks ahead.</p><div class="cdblist">' + (rows || '<p class="muted">Nobody here yet.</p>') + '</div><div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-act="closeModal">Done</button></div>', true);
};
async function bdayPaint() {
  const box = $('#bdayBox'); if (!box) return;
  let r; try { r = await api('GET', '/api/me/birthday'); } catch { box.remove(); return; }
  box.innerHTML = '<h2>Birthday</h2><p class="sub" style="font-size:13px;margin:2px 0 12px">Optional, just the month and day. Your managers and director see it so they can start a card for you. Nobody else does.</p>' + mdPick('me', r.birthday);
}

// ---------- Home: "Cards to sign" and the notice for a card that just opened ----------
const homeData = () => api('GET', '/api/cards');
function homeBanner(d) {
  const x = d && d.received.find((r) => !r.opened); if (!x) return '';
  return '<a class="cdgot" href="#/cards/' + x.id + '">' + sticker(x.occasion === 'birthday' ? 'cake' : x.occasion === 'farewell' ? 'balloons' : x.occasion === 'thanks' ? 'heart' : x.occasion === 'getwell' ? 'flowers' : 'trophy') +
    '<span><b>You have a card!</b> ' + x.from + (x.from === 1 ? ' person' : ' people') + ' signed your ' + occOf(x.occasion) + ' card.</span><span class="btn sm primary">Open it</span></a>';
}
function homeCard(d) {
  if (!d) return '';
  const sign = d.toSign.filter((x) => !x.mine).slice(0, 4), soon = d.soon.filter((p) => !p.card).slice(0, 3);
  if (!sign.length && !soon.length) return '';
  const rows = sign.map((x) => '<a class="arow cdhrow" href="#/cards/' + x.id + '">' + av(x.recipient.name, 'sm', x.recipient.id) + '<span class="atext"><span><b>' + esc(x.recipient.name) + '</b>’s ' + occOf(x.occasion) + ' card</span><span class="muted">Opens ' + esc(dayTxt(x.deliverOn)) + ' · ' + x.signed + ' signed</span></span><span class="btn sm">Sign</span></a>').join('') +
    soon.map((p) => '<div class="arow cdhrow">' + av(p.name, 'sm', p.id) + '<span class="atext"><span><b>' + esc(p.name) + '</b>’s birthday</span><span class="muted">' + esc(dayTxt(p.on)) + '</span></span><button class="btn sm" data-act="cardStart" data-user="' + p.id + '" data-occ="birthday">Start a card</button></div>').join('');
  return '<section class="card pad dash dattn"><div class="between"><h2>' + (sign.length ? 'Cards to sign' : 'Birthdays coming up') + '</h2><a class="dashlink" href="#/cards">All cards</a></div>' + rows + '</section>';
}

window.CDCARDS = { load, view, homeData, homeBanner, homeCard, bdayPaint };
})();
