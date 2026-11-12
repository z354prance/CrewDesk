'use strict';
// Checks that catch drift between parts of the front end: icon names, and the menu paths the User guide tells people to click.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'server', 'public');
const read = (f) => fs.readFileSync(path.join(pub, f), 'utf8');
const scripts = fs.readdirSync(pub).filter((f) => f.endsWith('.js'));
const APP = read('app.js');

// the keys of ICONS in app.js
const block = APP.match(/\nconst ICONS = \{\n([\s\S]*?)\n\};/);
const ICONS = new Set(block ? [...block[1].matchAll(/^\s*'?([A-Za-z0-9_]+)'?\s*:/gm)].map((m) => m[1]) : []);

test('every icon the front end asks for exists in ICONS', () => {
  assert.ok(ICONS.size > 40, 'found the ICONS list');
  const missing = [];
  for (const f of scripts) {
    const src = read(f);
    for (const m of src.matchAll(/\b(?:ic|icon)\(\s*'([A-Za-z0-9_]+)'/g)) if (!ICONS.has(m[1])) missing.push(f + ': ' + m[1]);
  }
  // icon names kept in lookup tables
  const table = (name) => { const m = APP.match(new RegExp('const ' + name + ' = \\{([^}]*)\\}')); return m ? [...m[1].matchAll(/:\s*'([A-Za-z0-9_]+)'/g)].map((x) => x[1]) : []; };
  for (const n of [...table('TITLE_ICON'), ...table('SR_ICON')]) if (!ICONS.has(n)) missing.push('app.js table: ' + n);
  const home = read('app-home.js').match(/const HOME_CARDS = \{([\s\S]*?)\n\};/);
  assert.ok(home, 'found HOME_CARDS');
  for (const m of home[1].matchAll(/,\s*'([A-Za-z0-9_]+)'\]/g)) if (!ICONS.has(m[1])) missing.push('HOME_CARDS: ' + m[1]);
  assert.deepStrictEqual(missing, []);
});

test('every icon in ICONS is used somewhere', () => {
  const rest = scripts.map(read).join('\n').replace(block[0], '');
  const unused = [...ICONS].filter((k) => !rest.includes("'" + k + "'"));
  assert.deepStrictEqual(unused, [], 'remove icons nothing uses, or use them');
});

// "Click **Team overview › Actions ▾ › Import**": each step of a path in the guide's topics must be a name the app shows.
// (News lines are a record of what changed at the time, so old names stay there.)
test('menu paths in the User guide match names in the app', () => {
  const box = { window: {} }; vm.runInNewContext(read('guide.js'), box);
  const G = box.window.CREWDESK_GUIDE;
  const ui = scripts.filter((f) => f !== 'guide.js').map(read).concat(read('index.html')).join('\n').replace(/&amp;/g, '&').replace(/\\u2019/g, '’');
  const shows = (x) => [x, x.replace(/’/g, "'"), x.replace(/\s*▾$/, '')].some((y) => ui.includes(y));
  const missing = [];
  for (const t of G.topics) for (const s of [t.intro, ...t.steps, ...(t.tips || [])]) {
    const parts = s.split('**'), steps = [];   // odd parts are bold
    for (let i = 1; i < parts.length; i += 2) {
      const chained = parts[i].includes('›') || (i + 2 < parts.length && /^\s*›\s*$/.test(parts[i + 1])) || (i >= 2 && /^\s*›\s*$/.test(parts[i - 1]));
      if (chained) steps.push(...parts[i].split('›').map((p) => p.trim()).filter(Boolean));
    }
    for (const x of steps) if (!shows(x)) missing.push(t.id + ': ' + x);
  }
  assert.deepStrictEqual(missing, []);
});

// an open tab picks up settings other people change (Dev, the Feedback button, modules): the sidebar is rebuilt from
// fresh data when you come back to the tab and every few minutes, without redrawing the page
test('open tabs re-read the account and the sidebar', () => {
  const notes = read('app-notes.js');
  assert.match(notes, /async function syncSession\(/);
  assert.match(notes, /visibilitychange[^\n]*syncSession\(\)/);
  assert.match(notes, /setInterval\(\(\) => \{[^\n]*syncSession\(\)/);
  assert.match(APP, /function sideHtml\(active\)/, 'the sidebar can be drawn on its own');
  assert.match(read('app.css'), /\.wbtabs\{[^}]*overflow-y:hidden/, 'tab bars never show a vertical scroll bar');
});

// every note importer takes OpenDocument (.odt) as well as Word, and reads it through the same zip reader
test('importers accept .odt', () => {
  const ni = read('noteimport.js');
  assert.match(ni, /async function niOdt\(/);
  assert.match(ni, /async function niZipDoc\(/);
  const accepts = [...ni.matchAll(/accept="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(accepts.length >= 2);
  for (const a of accepts) assert.ok(a.includes('.odt') && a.includes('.docx'), a);
  assert.ok(!/niDocx\(buf\)\)\.blocks/.test(ni), 'files are read through niZipDoc, so .odt works everywhere');
  assert.match(read('files.js'), /\\\.\(docx\|odt\)\$/, 'Files previews .odt');
});

// ACT/FORM/CHANGE handlers share one object across the front end's scripts: a second `ACT.name =` in another file silently
// replaces the first (Home's Whole day toggle once stopped working that way). Wrapping on purpose (`const out = ACT.logout;
// ACT.logout = ...`) is fine.
test('no two scripts define the same click, form or change handler', () => {
  const by = new Map();
  for (const f of scripts) {
    const src = read(f);
    for (const m of src.matchAll(/(?<![\w.])(ACT|FORM|CHANGE)\.(\w+)\s*=(?!=)/g)) {
      const k = m[1] + '.' + m[2], wraps = new RegExp('=\\s*' + m[1] + '\\.' + m[2] + '\\s*;').test(src);
      if (!by.has(k)) by.set(k, []);
      if (!wraps) by.get(k).push(f);
    }
  }
  const dup = [...by].filter(([, fs]) => new Set(fs).size > 1).map(([k, fs]) => k + ': ' + [...new Set(fs)].join(', '));
  assert.deepStrictEqual(dup, []);
});
