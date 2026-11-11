'use strict';
// Team status, live: a status change is announced over the Messages stream to the people who might be looking at that team's
// board (its department). Only the team's id goes out; other circles and admins hear nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');

// open a client's event stream and collect the 'status' events it hears
function listen(url, client) {
  const ac = new AbortController(), heard = [];
  const done = fetch(url + '/api/messages/stream', { headers: { Cookie: client.cookie }, signal: ac.signal }).then(async (r) => {
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) { const { value, done: end } = await rd.read(); if (end) break; buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = (chunk.match(/^event: (.*)$/m) || [])[1], data = (chunk.match(/^data: (.*)$/m) || [])[1]; if (ev === 'status') heard.push(JSON.parse(data)); } }
  }).catch(() => {});
  return { heard, stop: () => { ac.abort(); return done; } };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('status changes reach the team’s department live, and only its team id', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A;
  await W.tay.put('/api/teams/' + A + '/modules', { status: true });
  const tay = listen(srv.url, W.tay), dina = listen(srv.url, W.dina), olive = listen(srv.url, W.olive);
  await wait(300);
  const me = (await W.lani.get('/api/status/me')).json, t2 = me.types.find((x) => x.id !== me.current.id);
  assert.equal((await W.lani.put('/api/status/me', { typeId: t2.id })).status, 200);
  await wait(800);
  assert.ok(tay.heard.some((e) => e.team === A), 'the manager hears it');
  assert.ok(dina.heard.some((e) => e.team === A), 'the director hears it');
  assert.equal(olive.heard.length, 0, 'another team outside the department doesn’t');
  assert.deepEqual(Object.keys(tay.heard[0]), ['team'], 'nothing but the team id');
  await Promise.all([tay.stop(), dina.stop(), olive.stop()]);
});
