'use strict';
// Feedback updates live: a small "feedback changed" event (an id, never text) reaches the admins and the person who
// sent it, over Messages' stream or, for people without Messages (admins), the /api/live stream. Nobody else gets it.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function stream(c, url, path) {
  const ctl = new AbortController(), r = await fetch(url + path, { headers: { Cookie: c.cookie }, signal: ctl.signal });
  const events = [], reader = r.body ? r.body.getReader() : null, dec = new TextDecoder(); let buf = '';
  if (reader) (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = /^event: (.*)$/m.exec(chunk), data = /^data: (.*)$/m.exec(chunk); if (ev && data) events.push({ ev: ev[1], data: JSON.parse(data[1]) }); } } } catch {} })();
  return { status: r.status, events, close: () => ctl.abort(), fb: () => events.filter((e) => e.ev === 'feedback') };
}

test('feedback live events', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  await W.admin.patch('/api/admin/settings', { feedback: true });

  const admin = await stream(W.admin, srv.url, '/api/live'); t.after(() => admin.close());
  assert.strictEqual(admin.status, 200, 'admins get the small live stream');
  assert.strictEqual((await stream(W.admin, srv.url, '/api/messages/stream')).status, 403, 'but still not Messages');
  const lani = await stream(W.lani, srv.url, '/api/messages/stream'); t.after(() => lani.close());
  const jake = await stream(W.jake, srv.url, '/api/messages/stream'); t.after(() => jake.close());
  const tay = await stream(W.tay, srv.url, '/api/live'); t.after(() => tay.close());
  await wait(300);

  const id = (await W.lani.post('/api/feedback', { text: 'Secret words about the grid' })).json.id;
  await wait(300);
  assert.strictEqual(admin.fb().length, 1, 'new feedback reaches the admins');
  assert.strictEqual(lani.fb().length + jake.fb().length + tay.fb().length, 0);

  await W.admin.post('/api/feedback/' + id + '/replies', { text: 'Thanks' }); await wait(300);
  assert.strictEqual(lani.fb().length, 1, 'a reply reaches the person who sent it');
  assert.deepStrictEqual(lani.fb()[0].data, { id });
  assert.strictEqual(admin.fb().length, 2);
  await W.lani.post('/api/feedback/' + id + '/replies', { text: 'Back to you' }); await wait(300);
  assert.strictEqual(admin.fb().length, 3, 'and the answer reaches the admins');
  await W.admin.patch('/api/admin/feedback/' + id, { done: true }); await wait(300);
  assert.strictEqual(lani.fb().length, 3);

  assert.strictEqual(jake.fb().length + tay.fb().length, 0, 'nobody else hears about it');
  const all = JSON.stringify([admin.events, lani.events]);
  assert.ok(!/Secret|Thanks|Back to you/.test(all), 'events never carry text');
  assert.strictEqual((await stream({ cookie: '' }, srv.url, '/api/live')).status, 401, 'signed-out: no stream');
});
