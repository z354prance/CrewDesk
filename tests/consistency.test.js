'use strict';
// Look-and-feel rules that are easy to break by accident: the same icon, button and format everywhere.
// Static checks over the front end's source; no server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./helpers');

const PUB = path.join(ROOT, 'server/public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
// every front-end script except the user guide and the built-in word lists (their text is content, not interface)
const UI = fs.readdirSync(PUB).filter((f) => f.endsWith('.js') && !['guide.js', 'fun-data.js'].includes(f));
const hits = (re, skip = () => false) => UI.flatMap((f) => read(f).split('\n').map((l, i) => (re.test(l) && !skip(l) ? f + ':' + (i + 1) : null)).filter(Boolean));

test('icons come from ICONS, not typed characters (close, play, arrows, view switch, more)', () => {
  const app = read('app.js');
  for (const n of ['close', 'plus', 'play', 'chevup', 'chevdown', 'check', 'list', 'grid', 'more', 'arrowup', 'arrowdown']) assert.ok(new RegExp('^\\s+' + n + ': \'', 'm').test(app), 'ICONS has ' + n);
  // a glyph only inside a code comment is fine
  assert.deepStrictEqual(hits(/[✕▶▲▼☰▦⋯✓]/, (l) => /^\s*\/\//.test(l)), []);
});

test('no browser pop-ups: prompt() and confirm() are replaced by CrewDesk boxes', () => {
  assert.deepStrictEqual(hits(/(^|[^.\w])(prompt|confirm|alert)\(/, (l) => /^\s*\/\//.test(l)), []);
  assert.ok(/function askText\(/.test(read('app.js')));
});

test('times and dates use the shared helpers, not the device locale', () => {
  assert.deepStrictEqual(hits(/toLocaleTimeString|toLocaleDateString\('en-US'|toLocaleString\('en-US', \{[^}]*(hour|weekday|month)/), []);
  assert.deepStrictEqual(hits(/\b\d{1,2}:\d{2} ?(AM|PM)\b/), [], 'times read like 9am, never 9:00 AM');
  const src = read('app.js'); assert.ok(/const timeOf = /.test(src) && /const monDay = /.test(src));
});

test('buttons: one order of classes, Cancel never submits, deletes read as deletes', () => {
  assert.deepStrictEqual(hits(/class="btn (primary|danger) sm"/), [], 'write "btn sm primary" / "btn sm danger"');
  assert.deepStrictEqual(hits(/<button(?![^>]*type=)[^>]*>Cancel<\/button>/), [], 'Cancel is type="button"');
  // a Delete / Remove button is red (danger), except the icon-only ones in lists (ibtn del)
  assert.deepStrictEqual(hits(/<button(?![^>]*(danger|ibtn|solid))[^>]*data-act="[A-Za-z]*(Del|Delete|Remove)"[^>]*>(Delete|Remove)/), []);
  assert.ok(/\.linkbtn\.danger\{/.test(read('app.css')));
});

test('empty pages use emptyBlock (the soft drawing), not a bare .empty line', () => {
  assert.ok(/const emptyBlock = /.test(read('app.js')));
  assert.deepStrictEqual(hits(/<div class="empty"/), [], 'a whole card or page that is empty uses emptyBlock(icon, html); small "none" lines inside a list may use <p class="empty">');
});

test('status colors come from tokens, and the type and radius scales stay small', () => {
  const css = read('app.css');
  for (const t of ['--ok-bg', '--ok-fg', '--ok-line', '--bad-bg', '--warn-bg', '--hot-bg', '--amber']) assert.ok(css.includes(t + ':'), t + ' is defined');
  assert.ok(!/\.pill\.ok\{[^}]*#[0-9A-Fa-f]{3,6}/.test(css) && !/\.lv0\{[^}]*#[0-9A-Fa-f]{3,6}/.test(css), 'pills and levels use the tokens');
  const sizes = new Set([...css.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => m[1]));
  const half = [...sizes].filter((s) => /\.5$/.test(s));
  assert.deepStrictEqual(half, ['9.5'], 'no half-pixel type sizes (except the one tiny badge)');
  const radii = new Set([...css.matchAll(/border-radius:\s*(\d+)px(?=[;}!])/g)].map((m) => m[1]));
  for (const r of ['3', '7', '9', '99', '999']) assert.ok(!radii.has(r), r + 'px radius is on the scale (var(--r-*))');
  assert.deepStrictEqual(hits(/font-size:1[1-4]\.5px|font-size:12\.5px/), [], 'inline sizes use whole pixels');
});

test('inline spacing steps are 4, 8, 12, 16 or 20', () => {
  const odd = hits(/margin-(top|bottom):(3|6|10|14)px/);
  assert.deepStrictEqual(odd, []);
});
