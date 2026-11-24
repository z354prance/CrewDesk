'use strict';
// Account › Personalization: each person's color scheme, theme, text size and colorblind colors, and the company theme.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, seed, Client } = require('./helpers');

test('personalization', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);

  await t.test('starts at System, the company theme, standard text, no colorblind colors', async () => {
    assert.deepStrictEqual((await W.lani.get('/api/me')).json.user.prefs, { home: null, att: null, density: null, nav: null, tz: null, devTz: null, scheme: null, palette: null, size: 100, cb: false });
    assert.ok(!('palette' in (await new Client(srv.url).get('/api/setup')).json), 'there is no company theme');
  });

  await t.test('each person saves their own, and it comes back on the next sign-in', async () => {
    const r = await W.lani.put('/api/me/prefs', { scheme: 'dark', palette: 'iris', size: 110, cb: true });
    assert.strictEqual(r.status, 200, r.text);
    const again = await new Client(srv.url).login('lani', W.PW);
    assert.deepStrictEqual((await again.get('/api/me')).json.user.prefs, { home: null, att: null, density: null, nav: null, tz: null, devTz: null, scheme: 'dark', palette: 'iris', size: 110, cb: true });
    assert.deepStrictEqual((await W.jake.get('/api/me')).json.user.prefs.palette, null, 'not anyone else’s');
    await W.lani.put('/api/me/prefs', { size: 125 });
    assert.strictEqual((await W.lani.get('/api/me')).json.user.prefs.palette, 'iris', 'a change keeps the rest');
  });

  await t.test('only choices from the lists are accepted', async () => {
    for (const b of [{ scheme: 'neon' }, { palette: 'rainbow' }, { size: 300 }, { palette: '<script>' }]) assert.strictEqual((await W.lani.put('/api/me/prefs', b)).status, 400, JSON.stringify(b));
  });

  await t.test('everyone starts on CrewDesk; there is no company theme to change it', async () => {
    await W.admin.patch('/api/admin/settings', { palette: 'grove' });
    assert.strictEqual((await W.jake.get('/api/me')).json.user.prefs.palette, null);
  });
});

test('the theme list is the same in the server, the page and the stylesheet', () => {
  const pub = path.join(__dirname, '..', 'server', 'public');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
  const app = fs.readdirSync(pub).filter((f) => /^app(-[a-z]+)?\.js$/.test(f)).map((f) => fs.readFileSync(path.join(pub, f), 'utf8')).join('\n'), css = fs.readFileSync(path.join(pub, 'app.css'), 'utf8');
  const ids = JSON.parse(server.match(/const PALETTES = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
  const appIds = [...app.match(/const PALETTES = \[([\s\S]*?)\];\n/)[1].matchAll(/\['([a-z]+)'/g)].map((m) => m[1]);
  assert.deepStrictEqual(appIds, ids);
  assert.ok(ids.length >= 6 && ids.length <= 12);
  for (const id of ids.slice(1)) {
    assert.ok(css.includes(':root[data-palette=' + id + ']{'), id + ' light');
    assert.ok(css.includes(':root[data-palette=' + id + '][data-theme=dark]{'), id + ' dark');
  }
});

test('the CrewDesk logo keeps its own colors in every theme', () => {
  const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'server', 'public', f), 'utf8');
  const app = pub('app.js'), css = pub('app.css');
  const logoFn = app.slice(app.indexOf('const logo = '), app.indexOf('const phoneBar'));
  assert.ok(logoFn.includes('var(--logo1)') && logoFn.includes('var(--logo2)'), 'the ring uses the logo colors');
  assert.ok(!/--brand[12]/.test(logoFn), 'and not the theme’s');
  assert.equal((css.match(/--logo1:/g) || []).length, 1, 'set once, never by a theme');
});
