'use strict';
// A call recording attached to a 1x1 (Nov 18): the manager uploads it into the day's notes and it plays for exactly the
// people who can read that 1x1.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, day } = require('./helpers');

test('call recordings in a 1x1', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids;
  const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id, other = (await W.tay.post('/api/oneones', { agentId: I.lani })).json.id;
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.from([36, 8, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(2100, 7)]);
  const send = (c, id, buf) => fetch(srv.url + '/api/oneones/' + id + '/audio', { method: 'POST', headers: { cookie: c.cookie, 'X-Requested-With': 'AbsenceTracker', 'Content-Type': 'application/octet-stream' }, body: buf });
  const play = (c, url, range) => fetch(srv.url + url, { headers: { cookie: c.cookie, ...(range ? { range } : {}) } });

  for (const [who, c] of [['the agent', W.jake], ['another agent', W.lani], ['the director', W.dina], ['another manager', W.max], ['an admin', W.admin]]) assert.equal((await send(c, th, wav)).status, 403, who + ' can’t attach');
  assert.equal((await send(W.tay, th, Buffer.from('%PDF-1.4 not audio at all'))).status, 400, 'audio only');
  const up = await send(W.tay, th, wav); assert.equal(up.status, 200); const url = (await up.json()).url; assert.match(url, new RegExp('^/api/oneones/' + th + '/audio/\\d+$'));

  // in the day's notes: this 1x1's own recording stays, anything else is dropped
  const html = '<p>Listen from 2:10</p><p><audio controls src="' + url + '" onplay="x()"></audio></p><p><audio src="/api/oneones/' + other + '/audio/1"></audio><audio src="https://example.test/a.mp3"></audio></p>';
  assert.equal((await W.tay.put('/api/oneones/' + th + '/day', { date: day(0), html, version: 0 })).status, 200);
  const got = (await W.jake.get('/api/oneones/' + th)).json.entries[0].html;
  assert.ok(got.includes('<audio controls controlslist="nodownload" preload="none" src="' + url + '"></audio>'), got); assert.equal((got.match(/<audio/g) || []).length, 1, got); assert.ok(!/onplay|example\.test/.test(got));
  // and never in team notes
  await W.tay.put('/api/teams/' + W.teams.A + '/notes/day', { date: day(0), html: '<p>Hi</p><audio controls src="' + url + '"></audio>', version: 0 });
  assert.ok(!/<audio/.test(JSON.stringify((await W.lani.get('/api/teams/' + W.teams.A + '/notes')).json)));

  // who can play it: the people in the 1x1 and the director; nobody else, never an admin
  for (const [who, c] of [['the agent', W.jake], ['the manager', W.tay], ['the director', W.dina]]) { const r = await play(c, url); assert.equal(r.status, 200, who); assert.equal(r.headers.get('content-type'), 'audio/wav'); assert.equal((await r.arrayBuffer()).byteLength, wav.length); }
  for (const [who, c] of [['another agent', W.lani], ['another manager', W.max], ['an admin', W.admin]]) assert.equal((await play(c, url)).status, 403, who);
  assert.equal((await play(W.lani, url.replace('/' + th + '/', '/' + other + '/'))).status, 404, 'not through another 1x1 either');
  // kept 90 days from the upload, then removed; the notes stay
  const { DatabaseSync } = require('node:sqlite'), path = require('node:path'), TN = () => { const d = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); return d; };
  const aid = +url.split('/').pop(), sweep = async () => assert.equal((await W.admin.post('/api/admin/storage/cleanup')).status, 200);
  { const d = TN(); d.prepare('UPDATE note_images SET created_at=created_at-? WHERE id=?').run(89 * 86400e3, aid); d.close(); } await sweep(); assert.equal((await play(W.jake, url)).status, 200, '89 days: still there');
  const ver = (await W.jake.get('/api/oneones/' + th)).json.entries[0].version;
  const part = await play(W.jake, url, 'bytes=10-19'); assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), 'bytes 10-19/' + wav.length); assert.equal((await part.arrayBuffer()).byteLength, 10);
  { const d = TN(); d.prepare('UPDATE note_images SET created_at=created_at-? WHERE id=?').run(2 * 86400e3, aid); d.close(); } await sweep();
  assert.equal((await play(W.jake, url)).status, 404, 'past 90 days: gone');
  const e = (await W.jake.get('/api/oneones/' + th)).json.entries[0];
  assert.ok(!/<audio/.test(e.html) && e.html.includes('Call recording removed after 90 days.') && e.html.includes('Listen from 2:10'), e.html); assert.equal(e.version, ver, 'not flagged as new');
});

test('pictures in notes keep a size set in the editor; the header picture has a size', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A;
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const url = (await W.tay.post(base + '/images', { data: png })).json.url; assert.ok(url);
  const html = '<p>x</p><img src="' + url + '" style="width: 50%; position:fixed; height:900px" class="sel" onclick="x()"><img src="' + url + '" style="width:5%"><img src="' + url + '" style="width:100%"><img src="' + url + '" style="width:400px">';
  assert.equal((await W.tay.put(base + '/notes/day', { date: day(0), html, version: 0 })).status, 200);
  const got = JSON.stringify((await W.lani.get(base + '/notes')).json);
  assert.equal((got.match(/style=\\"width:50%\\"/g) || []).length, 1, got); assert.equal((got.match(/<img/g) || []).length, 4); assert.ok(!/position|900px|onclick|sel|width:5%|400px|width:100%/.test(got), got);
  // the header picture's height: whoever manages the notes; 60 to 600 pixels, or automatic
  assert.equal((await W.lani.put(base + '/board', { logoH: 200 })).status, 403);
  assert.equal((await W.lani.get(base + '/notes')).json.board.logoH, null);
  await W.tay.put(base + '/board', { logoH: 200 }); assert.equal((await W.lani.get(base + '/notes')).json.board.logoH, 200);
  await W.tay.put(base + '/board', { blurb: '<p>Hi</p>' }); assert.equal((await W.lani.get(base + '/notes')).json.board.logoH, 200, 'other header changes leave it');
  await W.tay.put(base + '/board', { logoH: 5000 }); assert.equal((await W.lani.get(base + '/notes')).json.board.logoH, null, 'out of range goes back to automatic');
  await W.tay.put(base + '/board', { logoH: 300 }); await W.tay.put(base + '/board', { logoH: null }); assert.equal((await W.lani.get(base + '/notes')).json.board.logoH, null);
  await W.dina.put('/api/departments/' + W.dept + '/board', { logoH: 160 }); assert.equal((await W.tay.get('/api/departments/' + W.dept + '/notes')).json.board.logoH, 160);
});
