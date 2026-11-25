'use strict';
// Messages can be turned off for the whole site by an admin (Users & roles › Sign-in options). Off: nobody can open,
// send or search it; nothing is deleted; messages set to send later wait (none is sent or dropped) and go out once it's
// back on. Bulletin and Cards, which use the same department circles, keep working.
const test = require('node:test'), assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite'), path = require('node:path');
const { startServer, seed } = require('./helpers');

test('an admin can turn Messages off for everyone', async (t) => {
  const srv = await startServer({ MSG_UNDO_MS: '2000' }); t.after(() => srv.stop());   // the clean-up (which sends what's due) then runs every half second
  const W = await seed(srv.url), NOW = Date.now();
  const withDb = (fn) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return fn(db); } finally { db.close(); } };
  const sql = (s, ...a) => withDb((db) => db.prepare(s).run(...a));
  const c = (await W.lani.post('/api/messages/convs', { userIds: [W.ids.jake] })).json.id, C = '/api/messages/convs/' + c;
  assert.equal((await W.lani.post(C + '/messages', { body: 'Swap the 2pm break with me?' })).status, 200);
  const later = (await W.lani.post(C + '/later', { body: 'Coverage plan is in Files.', at: NOW + 3600e3 })).json.later[0];

  // only admins can switch it
  for (const who of ['tay', 'dina', 'lani']) assert.equal((await W[who].patch('/api/admin/settings', { messages: false })).status, 403, who);
  assert.equal((await W.admin.get('/api/admin/settings')).json.messages, true, 'on to start');
  assert.equal((await W.admin.patch('/api/admin/settings', { messages: false })).json.messages, false);

  // off: nobody can open, send or search it
  const u = (await W.lani.get('/api/messages/unread')).json; assert.equal(u.on, false); assert.equal(u.off, true);
  const l = (await W.jake.get('/api/messages')).json; assert.equal(l.on, false); assert.deepEqual(l.convs, []);
  const open = await W.lani.get(C); assert.equal(open.status, 403); assert.match(open.text, /turned off/);
  assert.equal((await W.lani.post(C + '/messages', { body: 'Hello?' })).status, 403);
  assert.equal((await W.tay.post('/api/messages/convs', { userIds: [W.ids.lani] })).status, 403);
  const found = (await W.lani.get('/api/search?q=' + encodeURIComponent('2pm break'))).json;
  assert.ok(!JSON.stringify(found).includes('Swap the 2pm break'), 'not in search');
  // a send-later message whose time comes while it's off waits; it isn't sent or dropped
  sql('UPDATE msg_later SET send_at=? WHERE id=?', NOW - 1000, later.id);
  await new Promise((r) => setTimeout(r, 1500));   // a few clean-up runs while it's off
  assert.equal(withDb((db) => db.prepare('SELECT COUNT(*) n FROM msg_later WHERE id=?').get(later.id).n), 1, 'still waiting');
  // the rest of the department features still work
  assert.equal((await W.lani.get('/api/bulletin')).status, 200);

  // back on: the chat is there, and the waiting message goes out as the writer
  assert.equal((await W.admin.patch('/api/admin/settings', { messages: true })).json.messages, true);
  const back = (await W.jake.get(C)).json.messages;
  assert.ok(back.some((x) => x.body === 'Swap the 2pm break with me?'), 'nothing was deleted');
  await W.lani.get(C);   // opening the chat sends what's due
  const sent = (await W.jake.get(C)).json.messages.find((x) => x.body === 'Coverage plan is in Files.');
  assert.ok(sent, 'it went out once Messages was back on'); assert.equal(sent.by.id, W.ids.lani);
  assert.equal((await W.lani.get('/api/messages/unread')).json.on, true);
});
