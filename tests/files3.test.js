'use strict';
// Files, stage 3: pinned files, Attach from Files links, following folders, recently changed, who opened, storage warnings.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('files extras', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A;
  const up = (c, sp, name, data, qs = '') => c.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent(name) + qs, Buffer.from(data), { 'Content-Type': 'application/octet-stream' });
  await W.tay.put('/api/teams/' + A + '/modules', { files: true });
  const S = (await W.tay.get('/api/files')).json.teams.find((x) => x.team === A).id;
  const hidden = (await W.tay.post('/api/files/space/' + S + '/folder', { name: 'Reviews' })).json.item.id;
  await W.tay.put('/api/files/node/' + hidden + '/access', { view: 'managers' });
  const pub = (await up(W.tay, S, 'Handbook.pdf', '%PDF-1.4 hb')).json.item.id, sec = (await up(W.tay, S, 'review.txt', 'secret', '&parent=' + hidden)).json.item.id;

  await t.test('pinned files: the manager pins; the team sees the ones it can open', async () => {
    assert.strictEqual((await W.lani.post('/api/files/node/' + pub + '/pin', { on: true })).status, 403);
    await W.tay.post('/api/files/node/' + pub + '/pin', { on: true }); await W.tay.post('/api/files/node/' + sec + '/pin', { on: true });
    assert.deepStrictEqual((await W.lani.get('/api/files/pins?team=' + A)).json.pins.map((p) => p.name), ['Handbook.pdf']);
    assert.strictEqual((await W.tay.get('/api/files/pins?team=' + A)).json.pins.length, 2);
    assert.deepStrictEqual((await W.olive.get('/api/files/pins?team=' + A)).json.pins, [], 'not other teams');
  });

  await t.test('Attach from Files: the link survives in team notes, and only opens for people who can see the file', async () => {
    const html = '<p>See <a href="/api/files/node/' + sec + '/download">📎 review.txt</a> and <a href="/api/files/node/x/../../admin">bad</a></p>';
    await W.tay.put('/api/teams/' + A + '/notes/day', { date: '2026-11-02', html, force: true });
    const n = (await W.lani.get('/api/teams/' + A + '/notes')).json.notes.find((x) => x.date === '2026-11-02');
    assert.match(n.html, new RegExp('href="/api/files/node/' + sec + '/download" class="filelink"'));
    assert.ok(!/admin/.test(n.html), 'other addresses are dropped');
    assert.strictEqual((await W.lani.get('/api/files/node/' + sec + '/download')).status, 403);
    const picks = (await W.lani.get('/api/files/pick')).json.items.map((x) => x.name);
    assert.ok(picks.includes('Handbook.pdf') && !picks.includes('review.txt'), picks.join(','));
  });

  await t.test('who opened this: the team’s manager sees it; agents, the director and admins don’t', async () => {
    await W.lani.get('/api/files/node/' + pub + '/download'); await W.lani.get('/api/files/node/' + pub + '/download?inline=1');
    const o = (await W.tay.get('/api/files/node/' + pub + '/opens')).json.opens;
    assert.deepStrictEqual([o[0].name, o[0].times], ['Lani K', 2]);
    for (const c of [W.lani, W.dina, W.admin]) assert.strictEqual((await c.get('/api/files/node/' + pub + '/opens')).status, 403);
    const me = (await W.jake.post('/api/files/me/enable', { on: true })).json.me.id, f = (await up(W.jake, me, 'mine.txt', 'x')).json.item.id;
    assert.strictEqual((await W.jake.get('/api/files/node/' + f + '/opens')).status, 200, 'the owner of My files');
  });

  await t.test('following a folder shows new files from others until it’s opened', async () => {
    const f = (await W.tay.post('/api/files/space/' + S + '/folder', { name: 'Forms' })).json.item.id;
    await W.lani.post('/api/files/node/' + f + '/follow', { on: true });
    await up(W.lani, S, 'own.txt', 'x', '&parent=' + f);
    assert.deepStrictEqual((await W.lani.get('/api/files/updates')).json.followed, [], 'not her own uploads');
    await new Promise((r) => setTimeout(r, 5)); await up(W.tay, S, 'w9.pdf', '%PDF-1.4', '&parent=' + f);
    assert.strictEqual((await W.lani.get('/api/files/updates')).json.followed[0].count, 1);
    await W.lani.get('/api/files/space/' + S + '?folder=' + f);
    assert.deepStrictEqual((await W.lani.get('/api/files/updates')).json.followed, [], 'cleared by opening it');
    assert.strictEqual((await W.lani.post('/api/files/node/' + hidden + '/follow', { on: true })).status, 403, 'not folders she can’t see');
  });

  await t.test('recently changed lists only what someone can see', async () => {
    const mine = (await W.lani.get('/api/files/space/' + S + '/recent')).json.items.map((x) => x.name);
    assert.ok(mine.includes('w9.pdf') && !mine.includes('review.txt'), mine.join(','));
  });

  await t.test('several things download as one zip, with only what someone can see', async () => {
    const all = (await W.tay.get('/api/files/space/' + S)).json.items.map((x) => x.id);
    const z = await W.tay.get('/api/files/zip?ids=' + all.join(','));
    assert.strictEqual(z.headers.get('content-type'), 'application/zip');
    assert.ok(z.text.includes('Reviews/review.txt') && z.text.includes('Handbook.pdf'));
    assert.strictEqual((await W.lani.get('/api/files/zip?ids=' + all.join(','))).status, 403, 'not when one of them is hidden from her');
    const mine = all.filter((id) => id !== hidden);
    const lz = await W.lani.get('/api/files/zip?ids=' + mine.join(','));
    assert.strictEqual(lz.status, 200); assert.ok(!lz.text.includes('review.txt'));
  });

  await t.test('storage warnings at 80%, for the people who can free up space', async () => {
    assert.deepStrictEqual((await W.tay.get('/api/files/updates')).json.warnings, []);
    const used = (await W.tay.get('/api/files')).json.teams[0].used;
    await W.admin.patch('/api/admin/files/space/' + S, { quota: 10 * 1024 ** 2 });
    await up(W.tay, S, 'big.bin', Buffer.alloc(Math.ceil(8.2 * 1024 ** 2) - used));
    const w = (await W.tay.get('/api/files/updates')).json.warnings;
    assert.ok(w.length === 1 && w[0].pct >= 80 && w[0].pct < 95, JSON.stringify(w));
    assert.strictEqual((await W.dina.get('/api/files/updates')).json.warnings.length, 1, 'the director empties the bin too');
    assert.deepStrictEqual((await W.lani.get('/api/files/updates')).json.warnings, [], 'not agents');
  });
});

test('earlier versions can be previewed (for Compare), still sandboxed', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url); await W.tay.put('/api/teams/' + W.teams.A + '/modules', { files: true });
  const S = (await W.tay.get('/api/files')).json.teams[0].id;
  const up = (d) => W.tay.req('POST', '/api/files/space/' + S + '/upload?name=notes.txt', Buffer.from(d), { 'Content-Type': 'application/octet-stream' });
  await up('first'); const id = (await up('second')).json.item.id;
  const v = (await W.tay.get('/api/files/node/' + id + '/versions')).json.versions[0];
  const r = await W.lani.req('GET', '/api/files/node/' + id + '/download?version=' + v.id + '&inline=1');
  assert.strictEqual(r.text, 'first'); assert.match(r.headers.get('content-type'), /^text\/plain/); assert.match(r.headers.get('content-security-policy'), /sandbox/);
  assert.strictEqual((await W.olive.req('GET', '/api/files/node/' + id + '/download?version=' + v.id + '&inline=1')).status, 403, 'still only for people who can see the file');
});
