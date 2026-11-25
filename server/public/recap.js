'use strict';
// "Your year in CrewDesk": the card that slides up with confetti on someone's first visit in January, with their own year
// (server/recap.js builds it, only for them). Only the button closes it, and closing it is for good: it never comes back for
// that year. Loaded when needed by recapCheck() in app-main.js.
(() => {
const { api, esc } = window.CD;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (d) => (d ? MON[+d.slice(5, 7) - 1] + ' ' + +d.slice(8, 10) : '');
const CONFETTI = ['--accent', '--amber', '--c0', '--brand2', '--c3', '--logo1', '--c2'];

function confetti() {
  const box = document.createElement('div'); box.className = 'rcconf'; box.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 160; i++) {
    const p = document.createElement('i');
    p.style.left = (Math.random() * 100) + '%';
    p.style.background = 'var(' + CONFETTI[i % CONFETTI.length] + ')';
    p.style.animationDuration = (3.2 + Math.random() * 2.8).toFixed(2) + 's';
    p.style.animationDelay = (Math.random() * 1.4).toFixed(2) + 's';
    p.style.setProperty('--rcx', Math.round(Math.random() * 160 - 80) + 'px');
    p.style.setProperty('--rcr', Math.round(360 + Math.random() * 720) + 'deg');
    p.style.width = (6 + Math.random() * 6).toFixed(0) + 'px';
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 8000);   // it all falls away; nothing stays over the card
}

function show(r) {
  if (document.querySelector('.rccard')) return;
  const tile = (t) => '<div class="rctile"><span class="ic">' + ic(t.icon) + '</span><div class="n">' + esc(t.n) + '</div><div class="l">' + esc(t.label) + '</div>' + (t.sub ? '<div class="s">' + esc(t.sub) + '</div>' : '') + '</div>';
  const line = (l) => '<div class="rcline">' + ic(l.icon) + '<span>' + esc(l.text) + '</span><span class="d">' + esc(short(l.day)) + '</span></div>';
  const back = document.createElement('div'); back.className = 'rcback';
  const card = document.createElement('section'); card.className = 'rccard'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Your year in CrewDesk');
  card.innerHTML = '<div class="rchead"><div class="rcspark">' + ic('sparkle') + '</div><div class="rcyear">' + r.year + '</div><h2>' + (r.first ? 'Your first weeks in CrewDesk' : 'Your year in CrewDesk') + '</h2>' +
      '<p>Hi ' + esc(r.name) + ', here’s what your ' + (r.first ? 'first weeks' : 'year') + ' looked like. Only you can see this.</p></div>' +
    (r.hero ? '<div class="rchero"><div class="big">' + esc(r.hero.n) + '</div><div><b>' + esc(r.hero.label) + '</b>' + (r.hero.sub ? '<span>' + esc(r.hero.sub) + '</span>' : '') + '</div></div>' : '') +
    (r.tiles.length ? '<div class="rcgrid">' + r.tiles.map(tile).join('') + '</div>' : '') +
    (r.goals.length ? '<div class="rcsec"><h3>Goals you reached</h3>' + r.goals.map((g) => line({ icon: 'checkc', text: g.title, day: g.day })).join('') + '</div>' : '') +
    (r.lines.length ? '<div class="rcsec"><h3>Your year</h3>' + r.lines.map(line).join('') + '</div>' : '') +
    '<div class="rcfoot"><small>This shows once. When you close it, it’s gone for good.</small><button class="btn primary" type="button">Here’s to ' + r.next + '</button></div>';
  document.body.append(back, card); confetti();
  card.querySelector('.rcfoot .btn').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { await api('POST', '/api/recap/seen', { year: r.year }); } catch {}
    card.classList.add('out'); back.classList.add('out');
    setTimeout(() => { card.remove(); back.remove(); }, 450);
  });
}
window.CDRECAP = { show };
})();
