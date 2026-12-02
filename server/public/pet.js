// The desk pet (a Home break card, server/pet.js). Lazy-loaded when the Desk pet card is on someone's Home, and at sign-in
// for the same people, because the pet roams every page: it walks along the bottom of the window and the tops of cards,
// hops between them, naps by the sidebar when it's asleep, and now and then does its own little trick. Clicking it pets it.
// It never blocks a click on the page: only the pet itself takes clicks. "Call it home" keeps it in its card instead.
// The drawings are original doodles in the theme's ink color. Only the person ever sees their pet.
(function () {
'use strict';

// ---------- the drawings ----------
// Each pet: its doodle (without eyes), where its right eye sits (the left one mirrors it), and its trick (see .pgag-* in
// app.css). `gx` is anything extra the trick needs (a ball of yarn, a fly, a campfire), hidden until the trick plays.
const PETS = {
  cat: { label: 'Cat', eye: [9, -7], gag: 'pounce', art: '<path d="M-26 -14 Q-30 -44 -14 -30 Q0 -35 14 -31 Q29 -45 27 -13 Q33 14 2 18 Q-31 16 -26 -14 Z"/><path d="M-17 18 Q-26 48 -10 50 L12 51 Q27 47 18 17"/><path d="M18 44 Q42 46 36 22 Q33 13 28 18"/><path d="M-3 2 Q-1.5 5 0 2 Q1.5 5 3 2"/><path d="M-24 0 L-36 -2 M-24 4 L-35 7 M24 0 L36 -2 M24 4 L35 7" stroke-width="1.6"/><path d="M-5 50 L-5 44 M5 50 L5 44" stroke-width="1.6"/>',
    gx: '<g class="pgx pg-yarn"><circle cx="-46" cy="44" r="7"/><path d="M-51 42 Q-46 38 -41 44 M-49 48 Q-44 42 -40 48" stroke-width="1.4"/></g>' },
  dog: { label: 'Dog', eye: [8, -10], gag: 'bone', art: '<path d="M-22 -22 Q0 -42 22 -22 Q30 4 16 16 Q0 24 -16 16 Q-30 4 -22 -22 Z"/><path d="M-21 -24 Q-38 -24 -34 4 Q-30 10 -24 -2"/><path d="M21 -24 Q38 -24 34 4 Q30 10 24 -2"/><path d="M-14 18 Q-20 50 -6 50 L10 50 Q22 48 15 18"/><path class="pg-wag" d="M16 38 Q34 34 30 22"/><path d="M-4 0 Q0 4 4 0 Q0 -3 -4 0 Z" fill="var(--ink)"/><path d="M0 3 L0 7 M-5 8 Q0 12 5 8"/>',
    gx: '<g class="pgx pg-dirt"><path d="M-58 52 Q-50 34 -36 38 Q-24 36 -18 52 Z" fill="var(--ink)" fill-opacity=".3" stroke-width="1.8"/><circle class="pg-bit" cx="-40" cy="40" r="1.8" fill="var(--ink)"/><circle class="pg-bit pg-bit2" cx="-32" cy="38" r="1.5" fill="var(--ink)"/><circle class="pg-bit pg-bit3" cx="-46" cy="42" r="1.4" fill="var(--ink)"/></g><g class="pgx pg-bone" fill="var(--panel)" stroke-width="1.8"><circle cx="-48" cy="28" r="4"/><circle cx="-48" cy="36" r="4"/><circle cx="-24" cy="28" r="4"/><circle cx="-24" cy="36" r="4"/><rect x="-48" y="28" width="24" height="8" stroke="none"/><path d="M-46 28.5 L-26 28.5 M-46 35.5 L-26 35.5"/></g>' },
  bunny: { label: 'Bunny', eye: [8, -10], gag: 'carrot', art: '<path d="M-12 -22 Q-20 -62 -6 -58 Q2 -52 -3 -26"/><path d="M5 -26 Q8 -60 18 -56 Q26 -48 12 -22"/><path d="M-22 -10 Q-24 -28 0 -28 Q24 -28 22 -10 Q26 12 0 14 Q-26 12 -22 -10 Z"/><path d="M-16 14 Q-26 48 -6 50 L8 50 Q26 48 16 14"/><path d="M18 40 Q28 36 24 30 Q20 28 18 32"/><path d="M-2 -3 L2 -3 L0 -1 Z M0 -1 L0 2 M-4 4 Q0 6 0 2 Q0 6 4 4" stroke-width="1.8"/>',
    gx: '<g class="pgx pg-carrot"><path d="M3 6 L26 1 L26 11 Z" fill="var(--amber)" stroke-width="1.6"/><path d="M8 5 L11 7 M14 4 L17 6 M19 8 L22 6" stroke-width="1.2"/><path d="M26 4 L34 -1 M26 6 L35 6 M26 8 L34 12" stroke="var(--green)" stroke-width="2"/></g><g class="pgx pg-crumbs"><circle cx="4" cy="14" r="1.3" fill="var(--amber)" stroke="none"/><circle cx="-3" cy="16" r="1.1" fill="var(--amber)" stroke="none"/><circle cx="7" cy="18" r="1" fill="var(--amber)" stroke="none"/></g>' },
  fox: { label: 'Fox', eye: [8, -15], gag: 'snow', art: '<path d="M-24 -16 L-24 -44 L-10 -28 Q0 -32 10 -28 L24 -44 L24 -16 Q22 4 0 16 Q-22 4 -24 -16 Z"/><path d="M-18 -2 Q-8 -6 0 4 Q8 -6 18 -2" stroke-width="1.8"/><path d="M-12 12 Q-22 48 -4 50 L10 50 Q24 46 14 12"/><path d="M16 42 Q46 48 44 22 Q36 34 22 30"/><path d="M38 30 Q42 26 44 22" stroke-width="1.6"/><circle cx="0" cy="8" r="2" fill="var(--ink)"/>',
    gx: '<g class="pgx pg-snow"><path d="M-62 52 Q-56 30 -44 36 Q-36 26 -26 38 Q-18 36 -14 52 Z" fill="var(--panel)" stroke-width="1.8"/><path d="M-52 44 L-50 42 M-36 34 L-34 33 M-24 46 L-22 44" stroke-width="1.2"/></g><g class="pgx pg-puff"><circle cx="-50" cy="26" r="3" fill="var(--panel)" stroke-width="1.4"/><circle cx="-36" cy="18" r="3.5" fill="var(--panel)" stroke-width="1.4"/><circle cx="-22" cy="26" r="2.6" fill="var(--panel)" stroke-width="1.4"/></g>' },
  owl: { label: 'Owl', eye: [9, -17], gag: 'book', art: '<path d="M-24 -30 L-20 -46 L-10 -36 Q0 -38 10 -36 L20 -46 L24 -30 Q32 10 20 40 Q0 52 -20 40 Q-32 10 -24 -30 Z"/><circle cx="-10" cy="-18" r="8.5"/><circle cx="10" cy="-18" r="8.5"/><path d="M-3 -6 L0 -1 L3 -6"/><path d="M-12 8 Q-9 12 -6 8 M-3 14 Q0 18 3 14 M6 8 Q9 12 12 8 M-8 22 Q-5 26 -2 22 M2 22 Q5 26 8 22" stroke-width="1.6"/><path d="M-26 0 Q-36 16 -24 26 M26 0 Q36 16 24 26"/><path d="M-8 46 L-10 50 M-6 46 L-6 51 M6 46 L6 51 M8 46 L10 50" stroke-width="1.6"/>',
    gx: '<g class="pgx pg-book" stroke-width="1.6"><path d="M0 12 Q-11 8 -22 11 L-22 28 Q-11 25 0 29 Z" fill="var(--panel)"/><path d="M0 12 Q11 8 22 11 L22 28 Q11 25 0 29 Z" fill="var(--panel)"/><path d="M-18 15 L-5 15 M-18 19 L-5 19 M-18 23 L-8 23 M5 15 L18 15 M5 19 L18 19 M5 23 L15 23" stroke-width="1" stroke-opacity=".55"/><path class="pg-page" d="M0 12 Q11 8 22 11 L22 28 Q11 25 0 29 Z" fill="var(--panel)"/></g>' },
  raccoon: { label: 'Raccoon', eye: [13, -15], gag: 'fire', art: '<path d="M16 34 Q40 40 46 20 Q48 10 42 6"/><path d="M22 36 L26 32 M30 36 L33 30 M38 32 L42 26 M43 22 L47 18" stroke-width="2"/><path d="M-18 18 Q0 21 18 18 M-19 27 Q0 30 19 27 M-16 36 Q0 39 16 36" stroke-width="4.5" stroke-linecap="butt" stroke-opacity=".4"/><path d="M-16 8 Q-24 40 -8 44 L10 44 Q24 40 16 8"/><path d="M-26 -16 L-26 -40 L-12 -28 Q0 -32 12 -28 L26 -40 L26 -16 Q28 4 0 10 Q-28 4 -26 -16 Z"/><path d="M-24 -18 Q-14 -24 -4 -18 Q-6 -8 -14 -8 Q-22 -8 -24 -18 Z" fill="var(--ink)" fill-opacity=".15"/><path d="M24 -18 Q14 -24 4 -18 Q6 -8 14 -8 Q22 -8 24 -18 Z" fill="var(--ink)" fill-opacity=".15"/><circle cx="0" cy="-4" r="2.4" fill="var(--ink)"/><path d="M-5 2 Q0 7 5 2"/><path d="M-8 44 L-8 48 M8 44 L8 48" stroke-width="1.8"/>',
    gx: '<g class="pgx pg-match"><path d="M-16 20 L-30 2" stroke-width="2"/><path class="pg-flame" d="M-30 2 Q-36 -6 -31 -12 Q-29 -6 -26 -8 Q-25 -2 -30 2 Z" stroke-width="1.4"/></g>' +
      '<g class="pgx pg-fire"><path d="M-60 48 L-40 45 M-60 45 L-40 48" stroke-width="2"/><g class="pg-flick"><path class="pg-flame" d="M-57 46 Q-60 36 -54 30 Q-54 36 -50 34 Q-51 26 -46 22 Q-46 30 -42 34 Q-40 40 -43 46 Z" stroke-width="1.6"/></g></g>' +
      '<g class="pgx pg-smoke"><path d="M-50 42 Q-56 36 -50 30 Q-44 24 -50 18 M-44 38 Q-48 32 -44 26" stroke-width="1.8" stroke-opacity=".6"/></g>' },
  frog: { label: 'Frog', eye: [15, -23], gag: 'tongue', art: '<path d="M-26 -12 Q-30 -34 -14 -32 Q-6 -30 -6 -20 Q0 -22 6 -20 Q6 -30 14 -32 Q30 -34 26 -12 Q38 14 0 22 Q-38 14 -26 -12 Z"/><path d="M-16 -2 Q0 12 16 -2"/><path d="M-18 18 Q-34 30 -30 42 L-18 42 M-26 42 L-24 46 M-22 42 L-18 46"/><path d="M18 18 Q34 30 30 42 L18 42 M26 42 L24 46 M22 42 L18 46"/><path d="M-10 20 Q0 46 10 20" stroke-width="1.8"/>',
    gx: '<g class="pgx pg-fly"><circle cx="40" cy="-30" r="2.5" fill="var(--ink)"/><path d="M37 -34 Q38 -38 40 -33 M43 -34 Q42 -38 40 -33" stroke-width="1.2"/></g><path class="pgx pg-tongue" d="M0 4 L38 -28" stroke="var(--red)" stroke-width="2.6"/>' },
  penguin: { label: 'Penguin', eye: [7, -18], gag: 'fish', art: '<path d="M0 -44 Q-28 -42 -26 -6 Q-30 32 -18 44 L18 44 Q30 32 26 -6 Q28 -42 0 -44 Z"/><path d="M-16 -20 Q-14 -30 0 -26 Q14 -30 16 -20 Q20 16 0 36 Q-20 16 -16 -20 Z" stroke-width="1.8"/><path d="M-4 -12 L0 -7 L4 -12 Z"/><path d="M-26 -2 Q-40 14 -30 24 M26 -2 Q40 14 30 24"/><path d="M-16 44 Q-14 50 -6 48 M16 44 Q14 50 6 48"/>',
    gx: '<g class="pgx pg-fish"><path d="M0 0 Q7 -6 14 0 Q7 6 0 0 Z M14 0 L20 -5 L20 5 Z" fill="var(--accent)" stroke-width="1.4"/><circle cx="4" cy="-1" r="1" fill="var(--ink)" stroke="none"/></g><g class="pgx pg-splash"><path d="M34 46 L30 38 M40 46 L41 36 M46 46 L50 39" stroke-width="1.6"/></g>' },
  blob: { label: 'Blob', eye: [10, 0], gag: 'bubble', art: '<path d="M-36 40 Q-44 -4 -22 -24 Q0 -40 22 -24 Q44 -4 36 40 Q28 34 22 42 Q14 34 6 42 Q-2 34 -8 42 Q-16 34 -22 42 Q-28 34 -36 40 Z"/><path d="M-2 -32 Q-2 -44 6 -46 M-2 -38 Q-10 -46 -12 -40" stroke-width="1.8"/><path d="M-6 10 Q0 16 6 10"/><path d="M-24 14 Q-20 12 -18 14 M18 14 Q20 12 24 14" stroke-width="1.6"/>',
    gx: '<g class="pgx pg-bubble"><circle cx="0" cy="24" r="13" fill="var(--accent-soft)" fill-opacity=".85" stroke-width="1.6"/><path d="M-6 18 Q-3 15 1 15" stroke-width="1.6" stroke-opacity=".6"/></g><g class="pgx pg-pop"><path d="M-17 24 L-23 24 M17 24 L23 24 M0 7 L0 1 M-12 12 L-16 8 M12 12 L16 8 M-12 36 L-16 40 M12 36 L16 40" stroke-width="1.6"/></g>' },
  dragon: { label: 'Tiny dragon', eye: [8, -14], gag: 'sneeze', art: '<path d="M-18 -26 L-22 -44 L-8 -32 M18 -26 L22 -44 L8 -32"/><path d="M-24 -10 Q-26 -34 0 -34 Q26 -34 24 -10 Q24 10 0 12 Q-24 10 -24 -10 Z"/><path d="M-16 12 Q-22 48 -4 50 L8 50 Q22 46 16 12"/><path d="M-10 22 Q0 26 10 22 M-10 30 Q0 34 10 30 M-8 38 Q0 42 8 38" stroke-width="1.6"/><path d="M-18 20 Q-44 0 -46 22 Q-38 18 -36 28 Q-28 22 -20 30"/><path d="M18 20 Q44 0 46 22 Q38 18 36 28 Q28 22 20 30"/><path d="M14 44 Q36 50 40 34 L44 36 L40 30"/><path d="M-6 -2 Q0 3 6 -2 M2 0 L3 3 L4 0" stroke-width="1.8"/><path d="M-3 -7 L-3 -6 M3 -7 L3 -6" stroke-width="2"/>',
    gx: '<g class="pgx pg-spark"><path class="pg-flame" d="M8 -2 Q18 -10 24 -4 Q20 -2 26 2 Q18 4 8 0 Z" stroke-width="1.4"/><path d="M30 -8 L33 -10 M31 2 L34 4 M28 -3 L32 -3" stroke-width="1.4"/></g>' },
  plant: { label: 'Potted plant', eye: [8, 26], gag: 'sway', plant: true, art: '<g class="pg-leaves"><path d="M0 4 Q-2 -14 0 -30"/><path d="M0 -12 Q-24 -26 -28 -10 Q-12 -2 0 -12"/><path d="M0 -22 Q22 -40 28 -22 Q14 -12 0 -22"/><g class="pg-bloom"><circle cx="0" cy="-36" r="5"/><path d="M0 -41 L0 -45 M5 -36 L9 -36 M-5 -36 L-9 -36 M0 -31 L0 -28" stroke-width="1.6"/></g></g><path d="M-30 4 L30 4 L30 12 L-30 12 Z"/><path d="M-26 12 L-20 48 L20 48 L26 12"/><path d="M-4 33 Q0 37 4 33"/>' },
  sasquatch: { label: 'Sasquatch', eye: [5, -21], gag: 'stomp', art: '<path d="M-18 -30 L-20 -40 L-12 -36 L-8 -48 L-2 -40 L4 -50 L8 -40 L16 -46 L16 -36 L24 -38 L20 -26"/><path d="M-20 -28 Q-26 -8 -20 0 Q-30 4 -26 14 L-22 36 L22 36 L26 14 Q30 4 20 0 Q26 -8 20 -28"/><path d="M-12 -30 Q0 -36 12 -30 Q16 -16 10 -8 Q0 -4 -10 -8 Q-16 -16 -12 -30 Z" stroke-width="1.8"/><path d="M-8 -26 L-2 -25 M8 -26 L2 -25" stroke-width="2"/><path d="M-3 -13 Q0 -10 3 -13"/><path d="M-26 6 Q-38 22 -36 40 L-32 44 L-30 40 L-28 44 L-26 38 Q-28 24 -22 14"/><path d="M26 6 Q38 22 36 40 L32 44 L30 40 L28 44 L26 38 Q28 24 22 14"/><path d="M-12 8 L-14 14 L-10 12 L-10 18 M2 6 L0 12 L4 10 L4 16 M12 14 L10 20 L14 18 M-6 24 L-8 30 L-4 28" stroke-width="1.5"/><path d="M-20 36 L-22 44 Q-34 46 -32 52 L-6 52 L-6 36 M20 36 L22 44 Q34 46 32 52 L6 52 L6 36"/><path d="M-28 52 L-28 49 M-22 52 L-22 49 M28 52 L28 49 M22 52 L22 49" stroke-width="1.5"/>',
    gx: '<g class="pgx pg-dust"><path d="M-40 52 L-48 48 M-38 48 L-44 42 M40 52 L48 48 M38 48 L44 42" stroke-width="1.6"/></g>' },
};
const GAG_MS = { fire: 6200, pounce: 1600, bone: 3600, carrot: 3600, snow: 3400, book: 4400, fish: 3000, bubble: 3400, tongue: 1800, sneeze: 1600, sway: 2400, stomp: 1600 };
const SCALE = { Baby: 0.8, Young: 0.9, Grown: 1 };
const NEED = (k) => (k === 'plant' ? ['Water', 'Sun', 'Rest'] : ['Food', 'Fun', 'Energy']);
const DO = (k) => (k === 'plant' ? ['Water', 'Sun'] : ['Feed', 'Play']);

// the eyes, by mood: open dots, happy ^ ^, or closed when asleep
function eyes(p, mood) {
  const [x, y] = p.eye, at = (sx) => sx * x;
  if (mood === 'asleep') return '<path d="M' + (at(-1) - 4) + ' ' + y + ' Q' + at(-1) + ' ' + (y + 3) + ' ' + (at(-1) + 4) + ' ' + y + ' M' + (at(1) - 4) + ' ' + y + ' Q' + at(1) + ' ' + (y + 3) + ' ' + (at(1) + 4) + ' ' + y + '" stroke-width="2"/>';
  const open = '<g class="pg-eo"><circle cx="' + at(-1) + '" cy="' + y + '" r="2.3" fill="var(--ink)"/><circle cx="' + at(1) + '" cy="' + y + '" r="2.3" fill="var(--ink)"/></g>';
  const happy = '<path class="pg-eh" d="M' + (at(-1) - 4) + ' ' + (y + 1) + ' L' + at(-1) + ' ' + (y - 3) + ' L' + (at(-1) + 4) + ' ' + (y + 1) + ' M' + (at(1) - 4) + ' ' + (y + 1) + ' L' + at(1) + ' ' + (y - 3) + ' L' + (at(1) + 4) + ' ' + (y + 1) + '" stroke-width="2"/>';
  return open + happy;
}
// what's on its mind, in a small bubble over its head: Zzz when asleep or sleepy, a bowl (or a watering can) when hungry, a ball when bored
function bubble(pet) {
  const m = pet.mood, z = '<text class="pg-z" x="30" y="-58">z</text><text class="pg-z pg-z2" x="38" y="-68">Z</text>';
  if (m === 'asleep') return z;
  const inside = m === 'sleepy' ? '<path d="M30 -66 Q34 -63 38 -66" stroke-width="1.6"/><path d="M42 -66 Q46 -63 50 -66" stroke-width="1.6"/>'
    : m === 'hungry' ? (pet.kind === 'plant' ? '<path d="M33 -66 Q40 -76 47 -66 Q40 -62 33 -66 Z M40 -74 L40 -78" stroke-width="1.5"/>' : '<path d="M31 -68 L49 -68 Q48 -60 40 -60 Q32 -60 31 -68 Z" stroke-width="1.5"/><path d="M36 -71 Q40 -74 44 -71" stroke-width="1.3"/>')
      : m === 'bored' ? '<circle cx="40" cy="-67" r="6"/><path d="M34 -67 Q40 -63 46 -67" stroke-width="1.3"/>' : '';
  return inside ? '<g class="pg-bub"><path d="M24 -66 Q24 -80 40 -80 Q56 -80 56 -66 Q56 -54 40 -54 L34 -54 L28 -48 L30 -55 Q24 -58 24 -66 Z" stroke-width="1.6"/>' + inside + '</g>' : '';
}
// one pet drawing. `pet` is the server's view of the pet, or { kind } for the adoption list.
function sprite(pet, size, cls) {
  const p = PETS[pet.kind] || PETS.cat, mood = pet.mood || 'happy';
  return '<svg class="pgs ' + (cls || '') + ' pgag-' + p.gag + (mood === 'asleep' ? ' pg-asleep' : '') + '" width="' + size + '" height="' + size + '" viewBox="-64 -82 128 140" aria-hidden="true" focusable="false">' +
    '<g class="pg-ink" fill="none" stroke="var(--ink)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><ellipse class="pg-shadow" cx="0" cy="54" rx="28" ry="4.5"/>' +
    '<g class="pb"><g class="pg-halo">' + p.art + '</g>' + p.art + eyes(p, mood) + '</g>' + (p.gx || '') +   // the halo: a thick outline in the page's own color, so it stands out over anything
    (pet.name ? bubble(pet) : '') + '<g class="pg-hearts"><path d="M-22 -50 C-28 -56 -25 -61 -22 -57 C-19 -61 -16 -56 -22 -50 Z"/><path d="M20 -58 C14 -64 17 -69 20 -65 C23 -69 26 -64 20 -58 Z"/></g></g></svg>';
}

// ---------- the pet's state, and checking in with the server ----------
const PT = { pet: null, pick: 'cat', loaded: false, timer: 0, gagTimer: 0 };
async function load() { try { const r = await api('GET', '/api/fun/pet'); PT.pet = r.pet; PT.loaded = true; } catch { PT.loaded = true; } return PT.pet; }
async function tick() {
  if (!S.me || S.me.role === 'admin') return stop();
  try { const r = await api('POST', '/api/fun/pet/tick'); const was = JSON.stringify(PT.pet); PT.pet = r.pet; if (JSON.stringify(PT.pet) !== was) redraw(); } catch { /* try again next minute */ }
}
function stop() { clearInterval(PT.timer); PT.timer = 0; roamOff(); }
// start looking after it on any page: check in now and about once a minute, and let it out if it roams
async function boot() {
  if (!S.me || S.me.role === 'admin') return;
  if (!PT.loaded) await load();
  if (!PT.timer) { PT.timer = setInterval(tick, 60e3); tick(); }
  if (!PT.gagTimer) PT.gagTimer = setInterval(cardGag, 20e3);
  syncRoam();
}
// the card is on Home (and not hidden) for this person
const onHome = () => { try { return !!S.me && homeOn(homeLayout(), 'pet'); } catch { return false; } };

// ---------- the Home card ----------
const MOOD = { happy: 'is happy.', ok: 'is doing fine.', hungry: 'is hungry.', bored: 'is bored and wants to play.', sleepy: 'is getting sleepy.', asleep: 'is asleep.' };
const PLANT_MOOD = { hungry: 'is thirsty.', bored: 'wants some sun.' };
function meter(label, v) { return '<div class="ptm"><span>' + label + '</span><div class="ptbar' + (v < 30 ? ' low' : '') + '"><i style="width:' + v + '%"></i></div><span class="num">' + v + '</span></div>'; }
function petCard() {
  const p = PT.pet;
  if (!PT.loaded) return card('Desk pet', '', '<p class="sub">Loading…</p>', 'dfun ptcard');
  if (!p) {
    const pick = Object.entries(PETS).map(([k, x]) => '<button type="button" class="ptpk' + (PT.pick === k ? ' on' : '') + '" data-act="petPick" data-k="' + k + '" aria-pressed="' + (PT.pick === k) + '">' + sprite({ kind: k }, 66) + '<span>' + esc(x.label) + '</span></button>').join('');
    return card('Desk pet', '', '<p class="muted fnsmall">Pick a pet and give it a name. It grows while you’re signed in, pauses while you’re away, and only you ever see it.</p><div class="ptpick">' + pick + '</div>' +
      '<form data-form="petAdopt" class="ptadopt"><input name="name" maxlength="24" placeholder="Name your ' + esc(PETS[PT.pick].label.toLowerCase()) + '" aria-label="Your pet’s name" required><button class="btn primary">Adopt</button></form>', 'dfun ptcard');
  }
  const x = PETS[p.kind] || PETS.cat, [n1, n2, n3] = NEED(p.kind), [d1, d2] = DO(p.kind), sz = Math.round(150 * (SCALE[p.stage] || 1));
  const mood = esc(p.name) + ' ' + ((p.kind === 'plant' && PLANT_MOOD[p.mood]) || MOOD[p.mood] || MOOD.ok);
  const stage = p.roam && onHome() ? '<div class="ptaway">' + sprite({ ...p, mood: 'happy' }, 56, 'ghost') + '<p class="muted fnsmall">Out exploring. Click ' + esc(p.name) + ' on the page to give them a pet.</p><button type="button" class="btn sm" data-act="petAct" data-a="home">Call it home</button></div>'
    : '<button type="button" class="ptstage" data-act="petAct" data-a="pet" title="Pet ' + esc(p.name) + '" aria-label="Pet ' + esc(p.name) + '">' + sprite(p, sz, 'idle') + '</button>';
  const acts = p.asleep ? '<button type="button" class="btn sm" data-act="petAct" data-a="wake">Wake up</button>'
    : '<button type="button" class="btn sm" data-act="petAct" data-a="feed">' + d1 + '</button><button type="button" class="btn sm" data-act="petAct" data-a="play">' + d2 + '</button><button type="button" class="btn sm" data-act="petAct" data-a="pet">Pet</button><button type="button" class="btn sm" data-act="petAct" data-a="sleep">Bedtime</button>';
  const foot = '<div class="ptfoot">' + (p.roam ? '' : '<button type="button" class="linkbtn" data-act="petAct" data-a="roam">Let it roam</button>') + '<button type="button" class="linkbtn" data-act="petRename">Rename</button><button type="button" class="linkbtn" data-act="petRelease">Start over</button></div>';
  return card(esc(p.name), '<span class="muted fnsmall">' + esc(p.stage) + ' ' + esc(x.label.toLowerCase()) + '</span>',
    '<div class="ptwrap">' + stage + '<div class="ptside"><p class="ptmood">' + mood + '</p>' + meter(n1, p.food) + meter(n2, p.fun) + meter(n3, p.energy) + '<div class="ptacts">' + acts + '</div></div></div>' + foot, 'dfun ptcard');
}
function redraw() {
  const el = document.querySelector('.dtile[data-tile="pet"] > section.card'); if (el) el.outerHTML = petCard();
  syncRoam();
}
// in its card, it does its trick now and then
function cardGag() { const s = document.querySelector('.dtile[data-tile="pet"] .ptstage .pgs'); if (s && PT.pet && !PT.pet.asleep) playGag(s); }
function playGag(svg) {
  if (svg.classList.contains('gag')) return;
  const p = PETS[PT.pet && PT.pet.kind] || PETS.cat; svg.classList.add('gag');
  setTimeout(() => svg.classList.remove('gag'), GAG_MS[p.gag] || 1600);
}
function hearts(svg) { if (!svg) return; svg.classList.remove('loved'); void svg.getBoundingClientRect(); svg.classList.add('loved'); setTimeout(() => svg.classList.remove('loved'), 1600); }

const SAY = { feed: (n) => n + ' ate it all up.', play: (n) => n + ' had fun.', sleep: (n) => 'Goodnight, ' + n + '.', wake: (n) => n + ' is up.', home: (n) => n + ' came home.', roam: (n) => n + ' is off exploring.' };
async function act(a, extra) {
  try { PT.pet = (await api('POST', '/api/fun/pet/act', { act: a, ...extra })).pet; } catch (e) { toast(e.message); return; }
  redraw();
  if (a === 'pet') { hearts(document.querySelector('.dtile[data-tile="pet"] .ptstage .pgs')); hearts(RM.svg()); }
  else if (SAY[a]) toast(SAY[a](PT.pet.name));
}
ACT.petPick = (b) => { PT.pick = b.dataset.k; const v = (document.querySelector('.ptadopt input[name=name]') || {}).value || ''; redraw(); const i = document.querySelector('.ptadopt input[name=name]'); if (i) { i.value = v; i.focus(); } };
ACT.petAct = (b) => act(b.dataset.a);
ACT.petRename = () => {
  if (!PT.pet) return;
  modal('<h2>Rename ' + esc(PT.pet.name) + '</h2><form data-form="petRename"><label class="f">Name<input name="name" maxlength="24" value="' + esc(PT.pet.name) + '" required></label><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>');
};
FORM.petRename = async (d) => { PT.pet = (await api('POST', '/api/fun/pet/act', { act: 'rename', name: d.name })).pet; closeModal(); redraw(); };
FORM.petAdopt = async (d) => {
  PT.pet = (await api('POST', '/api/fun/pet', { kind: PT.pick, name: d.name })).pet;
  redraw(); toast('Say hi to ' + PT.pet.name + '!'); boot();
};
ACT.petRelease = async () => {
  if (!PT.pet) return; const name = PT.pet.name;
  try { await api('DELETE', '/api/fun/pet'); } catch (e) { return toast(e.message); }
  PT.pet = null; redraw();
  toast(name + ' went to a good home.', { label: 'Undo', fn: async () => { try { PT.pet = (await api('POST', '/api/fun/pet/restore')).pet; redraw(); toast(name + ' is back.'); } catch (e) { toast(e.message); } } });
};

// ---------- roaming the page ----------
// The pet stands on a "ground": the bottom of the window, or the top edge of a card it hopped onto. It walks, stops for a
// bit, hops to another card (or back down), and plays its trick. Asleep, it walks to the sidebar's corner and naps there.
// It moves with requestAnimationFrame, so it stops on its own while the tab is in the background.
const RM = { el: null, x: 40, y: 0, vy: 0, dir: 1, surf: null, st: 'fall', until: 0, tx: 0, hop: null, last: 0, raf: 0, size: 64,
  svg() { return RM.el && RM.el.querySelector('.pgs'); } };
const SPEED = 46;
function roamOff() { cancelAnimationFrame(RM.raf); RM.raf = 0; if (RM.el) RM.el.remove(); RM.el = null; }
function syncRoam() {
  const want = !!(S.me && PT.pet && PT.pet.roam && onHome());
  if (!want) return roamOff();
  RM.size = Math.round(140 * (SCALE[PT.pet.stage] || 1));
  const html = sprite(PT.pet, RM.size, (RM.st === 'walk' ? 'walk' : 'idle') + (RM.dir < 0 ? ' flip' : ''));
  if (!RM.el) {
    RM.el = document.createElement('div'); RM.el.className = 'ptroam noprint'; document.body.appendChild(RM.el);
    RM.el.addEventListener('click', (e) => { if (e.target.closest('.pgs')) { e.preventDefault(); act('pet'); } });
    RM.x = Math.max(20, innerWidth - 200); RM.y = innerHeight; RM.st = 'idle'; RM.until = performance.now() + 1500;
  }
  if (RM.key !== html) { RM.key = html; RM.el.innerHTML = html; RM.el.title = 'Pet ' + PT.pet.name; }
  if (!RM.raf) { RM.last = performance.now(); RM.raf = requestAnimationFrame(frame); }
}
// the cards it can hop onto: wide enough, with their top edge on screen
function ledges() {
  const out = [];
  for (const c of document.querySelectorAll('#main section.card, #main .card.pad, #main article.card')) {
    const r = c.getBoundingClientRect(); if (r.width > 160 && r.top > 80 && r.top < innerHeight - 120 && r.left >= 0 && r.right <= innerWidth) out.push(c);
  }
  return out;
}
function sideRight() { const s = document.querySelector('nav.side'); const r = s && s.getBoundingClientRect(); return r && r.width && r.right < innerWidth / 2 ? r.right : 0; }
function ground() {
  if (RM.surf) {
    const r = RM.surf.isConnected ? RM.surf.getBoundingClientRect() : null;
    if (r && r.top > 60 && r.top < innerHeight - 40 && r.width > 120) return { y: r.top + 1, min: r.left + 6, max: r.right - RM.size - 6 };
    RM.surf = null; RM.st = 'fall'; RM.vy = 0;
  }
  return { y: innerHeight - 2, min: 4, max: innerWidth - RM.size - 4 };
}
function setClass(st) {
  const s = RM.svg(); if (!s) return;
  s.classList.toggle('walk', st === 'walk' || st === 'hop'); s.classList.toggle('idle', st !== 'walk' && st !== 'hop'); s.classList.toggle('flip', RM.dir < 0);
}
function decide(t) {
  const g = ground(), p = PT.pet;
  if (p.asleep) { const bed = Math.max(g.min, sideRight() + 8); if (RM.surf) return hopTo(null, bed); RM.tx = Math.min(bed, g.max); RM.st = 'walk'; RM.dir = RM.tx < RM.x ? -1 : 1; return; }
  const r = Math.random();
  if (r < 0.42) { RM.tx = g.min + Math.random() * Math.max(0, g.max - g.min); RM.dir = RM.tx < RM.x ? -1 : 1; RM.st = 'walk'; }
  else if (r < 0.66) {
    const L = ledges().filter((c) => c !== RM.surf);
    if (RM.surf && (Math.random() < 0.4 || !L.length)) hopTo(null, RM.x);
    else if (L.length) { const c = L[Math.floor(Math.random() * L.length)], cr = c.getBoundingClientRect(); hopTo(c, cr.left + 10 + Math.random() * Math.max(0, cr.width - RM.size - 20)); }
    else { RM.st = 'idle'; RM.until = t + 2000; }
  } else if (r < 0.86) { const s = RM.svg(); if (s) playGag(s); RM.st = 'idle'; RM.until = t + (GAG_MS[(PETS[p.kind] || PETS.cat).gag] || 1600) + 800; }
  else { RM.st = 'idle'; RM.until = t + 3000 + Math.random() * 5000; }
}
function hopTo(surf, x) {
  const to = surf ? surf.getBoundingClientRect().top + 1 : innerHeight - 2;
  RM.hop = { t0: performance.now(), x0: RM.x, y0: RM.y, x1: x, y1: to, surf, dur: 650 + Math.min(500, Math.abs(to - RM.y)) };
  RM.dir = x < RM.x ? -1 : 1; RM.st = 'hop';
}
function frame(t) {
  RM.raf = 0; if (!RM.el || !PT.pet) return;
  const dt = Math.min(0.05, (t - RM.last) / 1000); RM.last = t;
  if (RM.st === 'hop') {
    const h = RM.hop, k = Math.min(1, (t - h.t0) / h.dur), y1 = h.surf ? h.surf.getBoundingClientRect().top + 1 : innerHeight - 2;
    RM.x = h.x0 + (h.x1 - h.x0) * k; RM.y = h.y0 + (y1 - h.y0) * k - Math.sin(Math.PI * k) * (50 + Math.abs(y1 - h.y0) * 0.25);
    if (k >= 1) { RM.surf = h.surf; RM.y = y1; RM.st = 'idle'; RM.until = t + 1200 + Math.random() * 2000; }
  } else {
    const g = ground();
    if (RM.st === 'fall') { RM.vy += 1600 * dt; RM.y = Math.min(g.y, RM.y + RM.vy * dt); if (RM.y >= g.y) { RM.st = 'idle'; RM.until = t + 1000; } }
    else {
      RM.y = g.y; RM.x = Math.max(g.min, Math.min(g.max, RM.x));
      if (RM.st === 'walk') {
        RM.x += RM.dir * SPEED * dt;
        if ((RM.dir > 0 && RM.x >= RM.tx) || (RM.dir < 0 && RM.x <= RM.tx) || RM.x <= g.min || RM.x >= g.max) { RM.st = PT.pet.asleep ? 'sleep' : 'idle'; RM.until = t + 2000 + Math.random() * 4000; }
      } else if (RM.st === 'sleep') { if (!PT.pet.asleep) { RM.st = 'idle'; RM.until = t + 800; } }
      else if (t >= RM.until) decide(t);
    }
  }
  setClass(RM.st);
  RM.el.classList.toggle('onside', RM.x + RM.size / 2 < sideRight());   // over the dark sidebar it draws in the sidebar's light colors
  RM.el.style.transform = 'translate(' + Math.round(RM.x) + 'px,' + Math.round(RM.y - RM.size) + 'px)';
  RM.raf = requestAnimationFrame(frame);
}
// the card may be taken off Home, or the person may sign out, on any page: check now and then
setInterval(() => { if (PT.pet && PT.pet.roam) syncRoam(); if (!S.me) stop(); }, 3000);

window.CDPET = { boot, load, card: petCard, sprite, PETS };
})();
