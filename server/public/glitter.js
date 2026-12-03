// Glitter bombs (a Home break card, server/glitter.js). The card sends one, anonymously, to anyone. Receiving doesn't need
// the card: at sign-in and whenever the live connection says one arrived, this checks for bombs waiting and sets them off.
// A bomb's fuse burns down, then glitter bursts across the whole screen. It fades after a minute; Sweep up (or Escape)
// clears it at once. The overlay never takes a click except on its Sweep up button.
(function () {
'use strict';
const G = { st: null, busy: false, queue: 0, sending: false };
const FUSE_MS = 2600, FADE_MS = 60e3, SWEEP_MS = 700, BITS = 900;

// ---------- the card ----------
async function load() { try { G.st = await api('GET', '/api/fun/glitter'); } catch { G.st = null; } }
function cardHtml() {
  const s = G.st;
  if (!s) return card('Glitter bomb', '', '<p class="sub">Loading…</p>', 'dfun glcard');
  const pick = s.people.length ? '<select name="to" aria-label="Who to send it to"><option value="">Choose someone…</option>' + s.people.map((p) => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('') + '</select>' : '';
  return card('Glitter bomb', '<span class="muted fnsmall">' + (s.left ? s.left + ' of ' + s.limit + ' left today' : 'None left today') + '</span>',
    '<div class="glrow">' + bombSvg('glmini') + '<p class="muted fnsmall">Send someone a burst of glitter. It goes off on their screen. It’s anonymous: they’ll never know it was you.</p></div>' +
    (!s.people.length ? '<p class="muted fnsmall">Nobody can get one right now.</p>' : s.left ? '<form class="glsend" data-form="glSend">' + pick + '<button class="btn sm primary"' + (G.sending ? ' disabled' : '') + '>Send</button></form>' : '<p class="muted fnsmall">You’ve sent your ' + s.limit + ' for today. You can send more tomorrow.</p>') +
    '<label class="glopt"><input type="checkbox" data-change="glOff"' + (s.off ? '' : ' checked') + '> Let people send me glitter bombs</label>', 'dfun glcard');
}
function redraw() { const el = document.querySelector('.dtile[data-tile="glitter"] > section.card'); if (el) el.outerHTML = cardHtml(); }
FORM.glSend = async (d) => {
  if (!d.to) throw new Error('Choose someone to send it to.');
  const who = (G.st.people.find((p) => String(p.id) === String(d.to)) || { name: 'them' }).name;
  G.sending = true; try { G.st = await api('POST', '/api/fun/glitter', { to: +d.to }); } finally { G.sending = false; }
  redraw(); toast('Glitter bomb sent to ' + who + '.');
};
CHANGE.glOff = async (el) => {
  const off = !el.checked;
  try { G.st = await api('PUT', '/api/fun/glitter/off', { off }); } catch (e) { el.checked = !el.checked; return toast(e.message); }
  redraw(); toast(off ? 'Nobody can send you glitter bombs now.' : 'People can send you glitter bombs again.', { label: 'Undo', fn: async () => { G.st = await api('PUT', '/api/fun/glitter/off', { off: !off }); redraw(); } });
};

// ---------- the bomb going off ----------
function bombSvg(cls) {
  return '<svg class="glbomb ' + (cls || '') + '" viewBox="0 0 120 130" aria-hidden="true"><path class="glfuse" d="M78 34 C 90 18, 100 22, 104 8"/><circle class="glspark" cx="104" cy="8" r="5"/>' +
    '<rect class="glcap" x="62" y="30" width="20" height="14" rx="3" transform="rotate(30 72 37)"/><circle class="glbody" cx="55" cy="80" r="40"/><circle class="glshine" cx="40" cy="64" r="9"/>' +
    '<path class="glspk" d="M30 92 l4 -4 l4 4 l-4 4z M70 100 l3 -3 l3 3 l-3 3z M78 70 l3 -3 l3 3 l-3 3z"/></svg>';
}
const V = { el: null, cv: null, cx: null, bits: [], fade0: 0, sweep0: 0, raf: 0, W: 0, H: 0 };
function colors() { const cs = getComputedStyle(document.documentElement); return ['--accent', '--amber', '--red', '--green', '--c1', '--c2', '--accent-soft2', '--panel'].map((v) => cs.getPropertyValue(v).trim()).filter(Boolean); }
function overlay() {
  if (V.el) return;
  V.el = document.createElement('div'); V.el.className = 'glov';
  V.el.innerHTML = '<canvas></canvas><div class="glstage"></div><button type="button" class="btn glsweep" data-act="glSweep" hidden>Sweep up</button>';
  document.body.appendChild(V.el); V.cv = V.el.querySelector('canvas'); V.cx = V.cv.getContext('2d'); size();
}
function size() { if (!V.cv) return; V.W = innerWidth; V.H = innerHeight; V.cv.width = V.W * devicePixelRatio; V.cv.height = V.H * devicePixelRatio; V.cx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); }
addEventListener('resize', size);
// one bomb: its fuse burns down, then it bursts (resolves once it has)
function bomb(n, of) {
  return new Promise((done) => {
    const st = V.el.querySelector('.glstage'), x = 0.5 + (of > 1 ? (n - (of - 1) / 2) * 0.18 : 0);
    st.innerHTML = '<div class="glwho">Someone sent you a glitter bomb' + (of > 1 ? ' (' + (n + 1) + ' of ' + of + ')' : '') + '</div>' + bombSvg();
    st.style.left = (x * 100) + '%';
    const fuse = st.querySelector('.glfuse'), spark = st.querySelector('.glspark'), svg = st.querySelector('svg'), L = fuse.getTotalLength(); fuse.style.strokeDasharray = L;
    const t0 = performance.now();
    (function burn(t) {
      const k = Math.min(1, (t - t0) / FUSE_MS), p = fuse.getPointAtLength(L * (1 - k));
      fuse.style.strokeDashoffset = -L * k; spark.setAttribute('cx', p.x); spark.setAttribute('cy', p.y); spark.setAttribute('r', 4 + Math.random() * 3);
      svg.style.transform = 'rotate(' + (Math.sin(t / 40) * k * 7) + 'deg) scale(' + (1 + k * 0.08) + ')';
      if (k < 1) return requestAnimationFrame(burn);
      st.classList.add('boom'); burst(x * V.W, V.H / 2); setTimeout(() => { st.innerHTML = ''; st.classList.remove('boom'); done(); }, 220);
    })(t0);
  });
}
function burst(cx0, cy0) {
  const C = colors();
  for (let i = 0; i < BITS; i++) {
    const a = Math.random() * Math.PI * 2, v = 5 + Math.random() * 22;
    V.bits.push({ x: cx0, y: cy0, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 4, s: 3 + Math.random() * 5, c: C[i % C.length], r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, land: V.H * (0.08 + Math.random() * 0.9), done: false });
  }
  V.fade0 = performance.now(); V.sweep0 = 0; V.el.querySelector('.glsweep').hidden = false;
  if (!V.raf) V.raf = requestAnimationFrame(draw);
}
function draw(t) {
  const { cx, W, H } = V; cx.clearRect(0, 0, W, H);
  let a = Math.max(0, 1 - (t - V.fade0) / FADE_MS); if (V.sweep0) a = Math.min(a, Math.max(0, 1 - (t - V.sweep0) / SWEEP_MS));
  for (const b of V.bits) {
    if (V.sweep0) { b.vx += 1.6; b.x += b.vx; }
    else if (!b.done) { b.vy += 0.38; b.vx *= 0.975; b.x += b.vx; b.y += b.vy; b.r += b.vr; if (b.vy > 0 && b.y >= b.land) { b.done = true; b.vy = 0; } if (b.x < 0 || b.x > W) b.vx *= -1; }
    cx.globalAlpha = a * (0.55 + 0.45 * Math.sin(t / 110 + b.r * 3)); cx.fillStyle = b.c;
    cx.save(); cx.translate(b.x, b.y); cx.rotate(b.r); cx.fillRect(-b.s / 2, -b.s * 0.3, b.s, b.s * 0.6); cx.restore();
  }
  cx.globalAlpha = 1;
  if (a > 0 || G.busy) { V.raf = requestAnimationFrame(draw); return; }
  V.raf = 0; V.bits = []; cx.clearRect(0, 0, W, H); if (!G.busy) close();
}
function close() { if (V.raf) cancelAnimationFrame(V.raf); V.raf = 0; V.bits = []; if (V.el) V.el.remove(); V.el = null; }
function sweep() { if (!V.el) return; if (!V.bits.length) return close(); if (!V.sweep0) V.sweep0 = performance.now(); }
ACT.glSweep = sweep;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && V.el && !G.busy) sweep(); });
async function play(n) {
  if (G.busy) { G.queue += n; return; }
  G.busy = true; overlay(); if (V.sweep0) { V.bits = []; V.sweep0 = 0; }
  try { const of = Math.min(n, 5); for (let i = 0; i < of; i++) await bomb(i, of); } finally { G.busy = false; }
  if (G.queue) { const m = G.queue; G.queue = 0; play(m); }
}
// bombs waiting for me (sign-in, or the live connection said one arrived)
async function check() {
  if (!S.me || S.me.role === 'admin') return;
  let r; try { r = await api('POST', '/api/fun/glitter/open'); } catch { return; }
  if (r && r.n) play(r.n);
}
window.CDGLITTER = { load, card: cardHtml, check, play };
})();
