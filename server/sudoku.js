'use strict';
// The sudoku break card's grids: classic 9×9, boxes of 3×3, digits 1 to 9. One grid a day, the same for everyone, made
// from the date alone (no stored list): a shuffled solved grid, then cells taken away while it still has one solution.
// A grid is an 81-character string, row by row, '0' for an empty cell.
const N = 9, B = 3, CELLS = N * N, GIVENS = 32;   // stop taking cells away at 32 left: a friendly level for a break
const rng = (seed) => { let s = seed >>> 0 || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const shuffle = (a, r) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const dayNum = (d) => Math.floor(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5);
const boxOf = (i) => Math.floor(Math.floor(i / N) / B) * B + Math.floor((i % N) / B);
const fits = (g, i, v) => {
  const r = Math.floor(i / N), c = i % N, bx = boxOf(i);
  for (let k = 0; k < CELLS; k++) if (k !== i && g[k] === v && (Math.floor(k / N) === r || k % N === c || boxOf(k) === bx)) return false;
  return true;
};
// how many ways the grid can be finished, stopping at `cap`. Bit masks of the digits used in each row, column and box,
// always trying the empty cell with the fewest choices first, so a 9×9 check takes a few milliseconds.
function count(g, cap) {
  const row = new Array(N).fill(0), col = new Array(N).fill(0), box = new Array(N).fill(0), empty = [];
  for (let i = 0; i < CELLS; i++) {
    const v = g[i]; if (!v) { empty.push(i); continue; }
    const bit = 1 << v, r = Math.floor(i / N), c = i % N, b = boxOf(i);
    if ((row[r] | col[c] | box[b]) & bit) return 0;   // a clash: no way to finish it
    row[r] |= bit; col[c] |= bit; box[b] |= bit;
  }
  let found = 0;
  const go = (left) => {
    if (!left) { found++; return; }
    let best = -1, bestFree = 0, bestN = 10;
    for (let k = 0; k < left; k++) {
      const i = empty[k], free = ~(row[Math.floor(i / N)] | col[i % N] | box[boxOf(i)]) & 0x3fe;
      let n = 0; for (let f = free; f; f &= f - 1) n++;
      if (n < bestN) { best = k; bestFree = free; bestN = n; if (n <= 1) break; }
    }
    if (!bestN) return;
    const i = empty[best]; empty[best] = empty[left - 1]; empty[left - 1] = i;
    const r = Math.floor(i / N), c = i % N, b = boxOf(i);
    for (let v = 1; v <= N && found < cap; v++) {
      const bit = 1 << v; if (!(bestFree & bit)) continue;
      row[r] |= bit; col[c] |= bit; box[b] |= bit;
      go(left - 1);
      row[r] &= ~bit; col[c] &= ~bit; box[b] &= ~bit;
    }
    empty[left - 1] = empty[best]; empty[best] = i;
  };
  go(empty.length);
  return found;
}
function solved(r) {
  // a known solved grid, then moves that keep it solved: digits renamed, rows within a band, the bands, columns within a stack, the stacks
  const base = (y, x) => ((B * (y % B) + Math.floor(y / B) + x) % N) + 1;
  const digits = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], r);
  const rows = [].concat(...shuffle([0, 1, 2], r).map((b) => shuffle([0, 1, 2], r).map((k) => b * B + k)));
  const cols = [].concat(...shuffle([0, 1, 2], r).map((s) => shuffle([0, 1, 2], r).map((k) => s * B + k)));
  const g = []; for (const y of rows) for (const x of cols) g.push(digits[base(y, x) - 1]);
  return g;
}
const cache = new Map();
function ofDay(d) {
  if (cache.has(d)) return cache.get(d);
  const r = rng(dayNum(d) * 2654435761 + 97), full = solved(r), g = full.slice();
  for (const i of shuffle(Array.from({ length: CELLS }, (_, k) => k), r)) {   // take cells away while there's still only one answer
    if (g.filter(Boolean).length <= GIVENS) break;
    const was = g[i]; g[i] = 0; if (count(g, 2) !== 1) g[i] = was;
  }
  const out = { given: g.join(''), solution: full.join('') };
  if (cache.size > 8) cache.clear(); cache.set(d, out); return out;
}
// what someone has filled in: 81 digits 0 to 9, with the given cells left as they are
const clean = (given, grid) => (typeof grid === 'string' && grid.length === CELLS && /^[0-9]+$/.test(grid) && [...given].every((ch, i) => ch === '0' || grid[i] === ch) ? grid : null);
module.exports = { ofDay, clean, rng, shuffle, dayNum, CELLS, _test: { count, fits } };
