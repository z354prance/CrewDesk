'use strict';
// Home cards: which cards each role can have on Home and in Add a card, and how a saved layout is read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { startServer, seed } = require('./helpers');
const src = fs.readFileSync(path.join(__dirname, '../server/public/app-home.js'), 'utf8');
const ctx = vm.createContext({ S: { me: null } });
vm.runInContext(src.slice(src.indexOf('const HOME_CARDS = {'), src.indexOf('const GAL_GROUPS')) + ';this.H={HOME_CARDS,cardAllowed,homeLayout,homePlan,HOME_OFF};', ctx);
const H = ctx.H, every = Object.keys(H.HOME_CARDS).map((k) => ({ k, label: k, html: '<p>x</p>' }));
const plan = (role, home) => { ctx.S.me = { role, prefs: { home: home || null } }; return H.homePlan(every, H.homeLayout(), role); };
const keys = (xs) => xs.map((x) => x.k).sort();

test('each role only gets its own cards, on Home and in Add a card', () => {
  const team = ['coverage', 'teamcards', 'timeoff', 'managers', 'week', 'setup'], admin = ['accounts', 'adteams', 'adstorage', 'adactivity', 'adfeedback'];
  const ag = plan('agent');
  for (const k of [...team, ...admin]) assert.ok(!ag.gallery.some((x) => x.k === k), 'agents never get ' + k);
  assert.ok(['teamtoday', 'status', 'myatt', 'catchup', 'weekahead'].every((k) => ag.gallery.some((x) => x.k === k)));
  const ad = plan('admin');
  assert.deepEqual(keys(ad.gallery), ['accounts', 'adactivity', 'adfeedback', 'adstorage', 'adteams', 'attention', 'pins', 'timers', 'upnext'], 'admins: admin cards and their own planner cards only');
  const mg = plan('manager'), dr = plan('director');
  assert.ok(!mg.gallery.some((x) => x.k === 'managers') && mg.gallery.some((x) => x.k === 'setup'));
  assert.ok(dr.gallery.some((x) => x.k === 'managers') && !dr.gallery.some((x) => x.k === 'setup'));
  for (const r of [mg, dr]) assert.ok(['coverage', 'teamcards', 'timeoff', 'teamtoday'].every((k) => r.gallery.some((x) => x.k === k)));
  assert.ok(!mg.gallery.some((x) => admin.includes(x.k)) && !dr.gallery.some((x) => admin.includes(x.k)));
  assert.equal(H.cardAllowed('nope', 'agent'), false);
});

test('new cards wait in Add a card; removed cards go back there', () => {
  const p = plan('agent');
  for (const k of H.HOME_OFF) { assert.ok(!p.shown.some((x) => x.k === k), k + ' starts off Home'); assert.equal(p.gallery.find((x) => x.k === k).on, false); }
  const q = plan('agent', { added: ['weekahead'], hidden: ['myatt'] });
  assert.ok(q.shown.some((x) => x.k === 'weekahead') && !q.shown.some((x) => x.k === 'myatt'));
  assert.equal(q.gallery.find((x) => x.k === 'myatt').on, false);
  const r = plan('agent', { order: ['pins', 'attention'] });
  assert.deepEqual(r.shown.slice(0, 2).map((x) => x.k), ['pins', 'attention'], 'saved order first');
});

test('layouts saved before the split still apply to the new cards', () => {
  const m = plan('manager', { hidden: ['team'], order: ['me', 'team'] });
  for (const k of ['coverage', 'teamcards', 'timeoff']) assert.ok(!m.shown.some((x) => x.k === k), 'old hidden My team hides ' + k);
  assert.deepEqual(m.shown.slice(0, 4).map((x) => x.k), ['myatt', 'timehol', 'myshout', 'pins'], 'old Me keeps its place');
  const a = plan('admin', { hidden: ['admin'] });
  assert.ok(!a.shown.some((x) => ['accounts', 'adteams', 'adstorage', 'adactivity'].includes(x.k)), 'old hidden Admin hides the four cards it was');
  assert.ok(a.shown.some((x) => x.k === 'adfeedback'), 'the newer Feedback card still shows');
});

test('cards someone added are kept on their account', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const r = await W.lani.put('/api/me/prefs', { home: { order: ['pins'], hidden: ['myatt'], added: ['weekahead', 'Bad Key', 'catchup'] } });
  assert.deepEqual(r.json.prefs.home, { order: ['pins'], hidden: ['myatt'], half: [], full: [], added: ['weekahead', 'catchup'], short: [], tall: [] });
  assert.deepEqual((await W.lani.get('/api/me')).json.user.prefs.home.added, ['weekahead', 'catchup']);
});
