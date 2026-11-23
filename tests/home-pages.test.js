'use strict';
// Home as pages (Edit layout › Pages): what's saved for each person, and what the server keeps of it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const { startServer, seed } = require('./helpers');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'server', 'public', f), 'utf8');

test('Home pages', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const save = async (home) => (await W.lani.put('/api/me/prefs', { home })).json.prefs.home;

  await t.test('one long page unless someone picks Pages; Home is always one of the pages', async () => {
    const h = await save({ order: ['bulletin'] });
    assert.strictEqual(h.mode, 'scroll'); assert.deepStrictEqual(h.pages, [{ id: 'home' }]); assert.deepStrictEqual(h.on, {});
    const p = await save({ mode: 'pages', pages: [{ id: 'pab', name: 'Me' }], on: { myatt: 'pab' } });
    assert.deepStrictEqual(p.pages, [{ id: 'home' }, { id: 'pab', name: 'Me' }], 'Home put back when it was left out');
  });

  await t.test('pages on either side of Home, in the order given', async () => {
    const h = await save({ mode: 'pages', pages: [{ id: 'pl1', name: '  Me  ' }, { id: 'home', name: 'ignored' }, { id: 'pr1', name: 'Team' }, { id: 'pr2', name: 'Planner' }], on: { myatt: 'pl1', bulletin: 'pr1', lists: 'pr2', status: 'home' } });
    assert.strictEqual(h.mode, 'pages');
    assert.deepStrictEqual(h.pages, [{ id: 'pl1', name: 'Me' }, { id: 'home' }, { id: 'pr1', name: 'Team' }, { id: 'pr2', name: 'Planner' }], 'names trimmed; Home has no name');
    assert.deepStrictEqual(h.on, { myatt: 'pl1', bulletin: 'pr1', lists: 'pr2' }, 'Home is where a card is when it has no entry');
  });

  await t.test('what the server drops', async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: 'p' + i, name: 'Page ' + i }));
    const h = await save({ mode: 'pages', pages: [{ id: 'home' }, { id: 'pa', name: 'x'.repeat(60) }, { id: 'pa', name: 'Twice' }, { id: 'BAD id', name: 'Bad' }, { id: 'pb', name: '' }, ...many], on: { bulletin: 'gone', myatt: 'pa', 'Bad Key': 'pa' } });
    assert.strictEqual(h.pages.length, 12, 'up to 12 pages');
    assert.strictEqual(h.pages[1].name.length, 24, 'names up to 24 characters');
    assert.ok(!h.pages.some((x) => x.id === 'BAD id') && h.pages.filter((x) => x.id === 'pa').length === 1, 'bad and repeated ids dropped');
    assert.strictEqual(h.pages.find((x) => x.id === 'pb').name, 'Page', 'a page needs a name');
    assert.deepStrictEqual(h.on, { myatt: 'pa' }, 'cards on a page that isn’t there go back to Home');
  });

  await t.test('the page you land on, and turning pages', () => {
    const home = pub('app-home.js');
    assert.match(home, /if \(S\.active !== 'home'\) S\.homePage = 'home';/, 'coming to Home opens Home itself');
    assert.match(home, /x\.top \? 'home' : pageOf\(L, x\.k\)/, 'the Outage board, while something is out, stays on Home');
    assert.match(home, /'ArrowLeft', 'ArrowRight'/); assert.match(home, /e\.target\.closest\('input,textarea,select,\[contenteditable="true"\],\.modal'\)/, 'not while typing');
    assert.match(home, /aria-label="Home" title="Home">' \+ ic\('home'\)/, 'Home is the house');
    assert.match(home, /data-act="pageAdd" data-side="' \+ side/, 'a page can be added on either side');
  });
});
