'use strict';
// Code checks that need no server: every file parses, no duplicate names in app.js, cache tags agree.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT } = require('./helpers');

const files = ['server/server.js', 'server/teamnotes.js', 'server/dav.js', 'server/extcal.js', 'server/sso.js', 'server/teamdata.js', 'server/modules.js', 'server/files.js', 'server/filestore.js', 'server/sidecars.js', 'server/snapshot.js', 'helper/snapshot/server.js', 'server/public/app.js', 'server/public/noteimport.js', 'server/public/paycom.js', 'server/public/theme.js', 'server/public/guide.js', 'server/public/files.js'];

test('every JavaScript file parses', () => {
  for (const f of files) {
    const r = spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, f + ':\n' + r.stderr);
  }
});

test('app.js has no duplicate top-level names (a second one silently replaces the first)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server/public/app.js'), 'utf8'), seen = new Map(), dups = [];
  src.split('\n').forEach((line, i) => {
    const m = line.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/) || line.match(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/);
    if (!m) return;
    if (seen.has(m[1])) dups.push(m[1] + ' (lines ' + seen.get(m[1]) + ' and ' + (i + 1) + ')'); else seen.set(m[1], i + 1);
  });
  assert.deepStrictEqual(dups, []);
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
