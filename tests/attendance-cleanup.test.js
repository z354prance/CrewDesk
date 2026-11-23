'use strict';
// Attendance clean-up: no Paycom import, record and Team overview actions under one Actions menu (each item only
// for whoever could use it before), the page is called Team overview, and module switches live only in Team overview › Actions › Modules.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'server', 'public');
const read = (f) => fs.readFileSync(path.join(pub, f), 'utf8');
// pull one top-level function out of a front-end file and run it with small stand-ins for the shared helpers
const fnFrom = (file, name) => {
  const src = read(file), at = src.indexOf('\nfunction ' + name + '('); assert.ok(at > 0, name + ' exists');
  const end = src.indexOf('\n}\n', at);
  const box = { dropMenu: (label, items) => '<menu label="' + label + '">' + items + '</menu>', esc: (x) => String(x), ic: () => '', isDir: () => false };
  vm.runInNewContext(src.slice(at, end + 2) + '\nthis.f = ' + name + ';', box);
  return box.f;
};
const acts = (html) => [...html.matchAll(/data-act="([a-zA-Z]+)"|href="#\/(report)\//g)].map((m) => m[1] || m[2]);

test('nothing in the app mentions Paycom any more', () => {
  assert.ok(!fs.existsSync(path.join(pub, 'paycom.js')), 'paycom.js is gone');
  for (const f of fs.readdirSync(pub).filter((x) => /\.(js|html|css)$/.test(x) && x !== 'guide.js')) assert.ok(!/paycom/i.test(read(f)), f);
  const box = { window: {} }; vm.runInNewContext(read('guide.js'), box);
  assert.ok(!/paycom/i.test(JSON.stringify(box.window.CREWDESK_GUIDE.topics)), 'the guide’s topics (the news line says it’s gone)');
});

test('a record’s actions sit under one Actions menu, with the same items as before', () => {
  const recMore = fnFrom('app-attendance.js', 'recMore');
  const agentOwn = recMore({ canEdit: true, canManage: false, own: true, canResetPassword: false, name: 'Pat Example', userId: 4 });
  assert.match(agentOwn, /label="Actions"/);
  assert.deepStrictEqual(acts(agentOwn), ['importMine', 'exportCsv', 'print'], 'an agent on their own record');
  const lead = recMore({ canEdit: true, canManage: true, own: false, canResetPassword: true, name: 'Pat Example', userId: 4 });
  assert.deepStrictEqual(acts(lead), ['importMine', 'coImport', 'cardStart', 'exportCsv', 'print', 'tmpPw'], 'a manager on an agent’s record (Start a card is checked again by the server)');
  const viewOnly = recMore({ canEdit: false, canManage: false, own: false, canResetPassword: false, name: 'Pat Example', userId: 4 });
  assert.deepStrictEqual(acts(viewOnly), ['exportCsv', 'print'], 'a view-only share');
  const src = read('app-attendance.js');
  assert.ok(!/>More /.test(src) && !src.includes('ACT.recMore'), 'no More menu left on records');
  assert.ok(src.includes("'<div class=\"row noprint\">' + recMore(person) + '</div></header>'"), 'agents get the menu on their own record');
});

test('Team overview: Add person stays, the rest go under Actions by the same permission checks', () => {
  const teamActions = fnFrom('app-attendance.js', 'teamActions');
  const t = (level) => ({ id: 7, level });
  assert.deepStrictEqual(acts(teamActions(t('owner'), true)), ['report', 'teamShare', 'teamModules', 'importTeam'], 'the team’s manager');
  assert.deepStrictEqual(acts(teamActions(t('director'), true)), ['report', 'teamShare', 'teamModules', 'importTeam'], 'the director');
  assert.deepStrictEqual(acts(teamActions(t('edit'), true)), ['report', 'importTeam'], 'a full-cover share');
  assert.deepStrictEqual(acts(teamActions(t('view'), false)), ['report'], 'a view-only share');
  const src = read('app-attendance.js');
  assert.ok(!src.includes('<button class="btn" data-act="teamShare"') && !src.includes('<button class="btn" data-act="importTeam"') && !src.includes('<button class="btn" data-act="teamModules"'), 'no loose buttons left');
  assert.ok(src.includes('data-act="addPerson"'), 'Add person is still a button');
});

test('the page is called Team overview, and module switches live only in Team overview › Actions › Modules', () => {
  for (const f of ['app.js', 'app-attendance.js', 'app-home.js', 'app-notes.js']) assert.ok(!read(f).includes('Team attendance'), f);
  const notes = read('app-notes.js'), nav = notes.slice(notes.indexOf('const navNotesLinks'), notes.indexOf('// ---------- team notes page'));
  assert.ok(nav.includes("'Team overview'") && !nav.includes('#/modules'), 'sidebar');
  const app = read('app.js');
  assert.match(app, /if \(isMgr\(\)\) L\.push\([^\n]*go\('Team modules', '#\/modules'/, 'search shortcut for managers and directors');
  const main = read('app-main.js');
  assert.ok(!/function viewModules/.test(main), 'no separate modules page any more');
  assert.match(main, /isMgr\(\) && \(r = m\(\/\^#\\\/modules/, '#/modules opens the team’s Modules window, for managers and directors only');
  assert.match(main, /ACT\.teamModules\(\{ dataset: \{ team: t \} \}\)/, 'from Team overview');
  assert.match(read('app-home.js'), /t: 'Turn on the modules your team uses'[^}]*href: '#\/modules\/' \+ t\.id/, 'Getting set up opens that team’s window');
  assert.ok(!read('app-attendance.js').includes('Every team’s modules'), 'the director’s menu lists each team instead');
});
