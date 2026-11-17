'use strict';
// The mini sudoku break card's grids: 6×6, boxes 2 rows by 3 columns, digits 1 to 6. One grid a day, the same for everyone,
// made from the date alone (no stored list): a shuffled solved grid, then cells taken away while it still has one solution.
// A grid is a 36-character string, row by row, '0' for an empty cell.
const N = 6, BR = 2, BC = 3;
const rng = (seed) => { let s = seed >>> 0 || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const shuffle = (a, r) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const dayNum = (d) => Math.floor(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5);
const fits = (g, i, v) => {
  const r = Math.floor(i / N), c = i % N, br = r - (r % BR), bc = c - (c % BC);
  for (let k = 0; k < N; k++) { if (g[r * N + k] === v || g[k * N + c] === v) return false; }
  for (let y = br; y < br + BR; y++) for (let x = bc; x < bc + BC; x++) if (g[y * N + x] === v) return false;
  return true;
};
// how many ways the grid can be finished, stopping at `cap`
function count(g, cap) {
  const i = g.indexOf(0); if (i < 0) return 1; let n = 0;
  for (let v = 1; v <= N && n < cap; v++) if (fits(g, i, v)) { g[i] = v; n += count(g, cap - n); g[i] = 0; }
  return n;
}
function solved(r) {
  // a known solved grid, then moves that keep it solved: digits renamed, rows within a band, the bands, columns within a stack, the stacks
  const base = (y, x) => ((BC * (y % BR) + Math.floor(y / BR) + x) % N) + 1;
  const digits = shuffle([1, 2, 3, 4, 5, 6], r);
  const rows = [].concat(...shuffle([0, 1, 2], r).map((b) => shuffle([0, 1], r).map((k) => b * BR + k)));
  const cols = [].concat(...shuffle([0, 1], r).map((s) => shuffle([0, 1, 2], r).map((k) => s * BC + k)));
  const g = []; for (const y of rows) for (const x of cols) g.push(digits[base(y, x) - 1]);
  return g;
}
const cache = new Map();
function ofDay(d) {
  if (cache.has(d)) return cache.get(d);
  const r = rng(dayNum(d) * 2654435761 + 97), full = solved(r), g = full.slice();
  for (const i of shuffle(Array.from({ length: N * N }, (_, k) => k), r)) {   // take cells away while there's still only one answer
    if (g.filter(Boolean).length <= 14) break;
    const was = g[i]; g[i] = 0; if (count(g.slice(), 2) !== 1) g[i] = was;
  }
  const out = { given: g.join(''), solution: full.join('') };
  if (cache.size > 8) cache.clear(); cache.set(d, out); return out;
}
// what someone has filled in: 36 digits 0 to 6, with the given cells left as they are
const clean = (given, grid) => (typeof grid === 'string' && /^[0-6]{36}$/.test(grid) && [...given].every((ch, i) => ch === '0' || grid[i] === ch) ? grid : null);
module.exports = { ofDay, clean, rng, shuffle, dayNum, _test: { count, fits } };
