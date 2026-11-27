'use strict';
// Code checks that need no server: every file parses, no duplicate names across the app*.js files, cache tags agree.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT } = require('./helpers');

const APP = fs.readdirSync(path.join(ROOT, 'server/public')).filter((f) => /^app(-[a-z]+)?\.js$/.test(f)).map((f) => 'server/public/' + f);   // the front end, split by area
const files = ['server/backup-integrity.js', 'server/server.js', 'server/teamnotes.js', 'server/dav.js', 'server/secretkey.js', 'server/sso.js', 'server/teamdata.js', 'server/modules.js', 'server/files.js', 'server/filestore.js', 'server/sidecars.js', 'server/snapshot.js', 'helper/snapshot/server.js', 'server/public/noteimport.js', 'server/public/companyimport.js', 'server/public/theme.js', 'server/public/guide.js', 'server/public/files.js', 'server/public/builds.js', 'server/builds.js', 'server/recover-admin.js', 'server/status.js', 'server/public/status.js', 'server/schedules.js', 'server/public/schedules.js', 'server/health.js', 'server/offsite.js', 'server/messages.js', 'server/public/messages.js', 'server/cards.js', 'server/public/cards.js'].concat(APP);

test('every JavaScript file parses', () => {
  for (const f of files) {
    const r = spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, f + ':\n' + r.stderr);
  }
});

// The app*.js files share one set of names (classic scripts, no wrapper). A second top-level function with the same name
// silently replaces the first, in any of them; a repeated const would stop the page loading.
test('the app*.js files have no duplicate top-level names between them', () => {
  const seen = new Map(), dups = [];
  for (const f of APP) fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((line, i) => {
    const m = line.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/) || line.match(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/);
    if (!m) return;
    const at = path.basename(f) + ':' + (i + 1);
    if (seen.has(m[1])) dups.push(m[1] + ' (' + seen.get(m[1]) + ' and ' + at + ')'); else seen.set(m[1], at);
  });
  assert.deepStrictEqual(dups, []);
});

test('index.html loads every app*.js file, app.js first and app-main.js last', () => {
  const html = fs.readFileSync(path.join(ROOT, 'server/public/index.html'), 'utf8');
  const order = [...html.matchAll(/src="\/(app(?:-[a-z]+)?\.js)\?/g)].map((m) => m[1]);
  assert.deepStrictEqual(order.slice().sort(), APP.map((f) => path.basename(f)).sort(), 'every file is loaded, once');
  assert.strictEqual(order[0], 'app.js'); assert.strictEqual(order[order.length - 1], 'app-main.js');
  for (const f of APP) { const src = fs.readFileSync(path.join(ROOT, f), 'utf8'); assert.ok(src.startsWith("'use strict';"), f + ' is strict'); assert.ok(!/^\(\(\) => \{$/m.test(src.split('\n').slice(0, 5).join('\n')), f + ' has no wrapper'); }
});

test('index.html loads every script with the same ?v= version', () => {
  const html = fs.readFileSync(path.join(ROOT, 'server/public/index.html'), 'utf8');
  const versions = new Set([...html.matchAll(/\?v=(\d+)/g)].map((m) => m[1]));
  assert.strictEqual(versions.size, 1, 'found versions: ' + [...versions].join(', '));
});

test('no inline scripts or outside resources in index.html (the security policy would block them)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'server/public/index.html'), 'utf8');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'inline <script> found');
  assert.ok(!/(src|href)="https?:\/\//i.test(html), 'outside URL found');
});

// Home's Edit layout › Make half width only shows once Home has two columns; keep that within reach of laptop screens
test('Home switches to two columns at a laptop-friendly width', () => {
  const css = fs.readFileSync(path.join(ROOT, 'server/public/app.css'), 'utf8');
  const m = css.match(/@container \(min-width:(\d+)px\)\{\.dtiles\{grid-template-columns:repeat\(2/);
  assert.ok(m, 'the two-column Home rule is there'); assert.ok(+m[1] <= 900, 'two columns from ' + m[1] + 'px');
});

test('alert sounds: the browser and the server know the same ones, and each one plays', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../server/public/app-planner.js'), 'utf8');
  const names = JSON.parse(src.match(/const SOUND_NAMES = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
  assert.deepStrictEqual(names, require('../server/sounds.js'), 'SOUND_NAMES in app-planner.js matches server/sounds.js');
  for (const n of names.filter((x) => x !== 'none')) assert.ok(src.includes("case '" + n + "':"), 'playSound() has a sound for ' + n);
});
