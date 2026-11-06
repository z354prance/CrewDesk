'use strict';
// The Feedback button: an admin turns it on; anyone signed in sends a description and a screenshot; only admins read them.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';   // a 1x1 PNG
const SECRET = 'The schedule grid jumps when I scroll';

test('feedback: off until an admin turns it on, sent by anyone, read only by admins', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);

  // off by default: no button, nothing can be sent
  assert.strictEqual((await W.lani.get('/api/me')).json.user.feedback, false);
  assert.strictEqual((await W.lani.post('/api/feedback', { text: 'hello' })).status, 403);
  assert.strictEqual((await W.admin.get('/api/admin/settings')).json.feedback, false);

  // only admins switch it
  for (const who of ['lani', 'tay', 'dina']) assert.strictEqual((await W[who].patch('/api/admin/settings', { feedback: true })).status, 403, who);
  assert.strictEqual((await W.admin.patch('/api/admin/settings', { feedback: true })).json.feedback, true);
  for (const who of ['lani', 'tay', 'dina', 'admin']) assert.strictEqual((await W[who].get('/api/me')).json.user.feedback, true, who + ' sees the button');
  assert.strictEqual((await W.admin.get('/api/admin/settings')).json.signup, true, 'self sign-up untouched');

  // sending: a description is needed; screenshots are checked by their bytes
  assert.strictEqual((await W.lani.post('/api/feedback', { text: '   ' })).status, 400);
  assert.strictEqual((await W.lani.post('/api/feedback', { text: 'x'.repeat(4001) })).status, 400);
  assert.strictEqual((await W.lani.post('/api/feedback', { text: 'hi', shot: 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64') })).status, 400);
  assert.strictEqual((await W.lani.post('/api/feedback', { text: 'hi', shot: 'data:text/html;base64,PGI+' })).status, 400);
  assert.strictEqual((await new Client(srv.url).post('/api/feedback', { text: 'hi' })).status, 401, 'signed-in people only');
  const sent = await W.lani.post('/api/feedback', { text: SECRET, shot: 'data:image/png;base64,' + PNG, page: 'Schedule · #/schedules/1', agent: 'Test browser' });
  assert.strictEqual(sent.status, 200); const id = sent.json.id;
  assert.strictEqual((await W.tay.post('/api/feedback', { text: 'Managers can send too' })).status, 200);

  // nobody but admins reads it, or its screenshot, or changes it
  for (const who of ['lani', 'jake', 'tay', 'dina']) {
    assert.strictEqual((await W[who].get('/api/admin/feedback')).status, 403, who);
    assert.strictEqual((await W[who].get('/api/admin/feedback/' + id + '/shot')).status, 403, who + ' screenshot');
    assert.strictEqual((await W[who].patch('/api/admin/feedback/' + id, { done: true })).status, 403, who + ' done');
    assert.strictEqual((await W[who].del('/api/admin/feedback/' + id)).status, 403, who + ' delete');
  }

  // admins: newest first, with who, page and screenshot
  let F = (await W.admin.get('/api/admin/feedback')).json;
  assert.strictEqual(F.on, true);
  assert.deepStrictEqual(F.items.map((x) => x.name), ['Tay Rivers', 'Lani K']);
  const it = F.items.find((x) => x.id === id);
  assert.strictEqual(it.text, SECRET); assert.strictEqual(it.page, 'Schedule · #/schedules/1'); assert.strictEqual(it.shot, true); assert.strictEqual(it.role, 'agent'); assert.strictEqual(it.doneAt, null);
  const img = await W.admin.get('/api/admin/feedback/' + id + '/shot');
  assert.strictEqual(img.status, 200); assert.strictEqual(img.headers.get('content-type'), 'image/png'); assert.match(img.headers.get('content-security-policy'), /sandbox/);
  assert.strictEqual((await W.admin.get('/api/admin/feedback/' + F.items[0].id + '/shot')).status, 404, 'no screenshot sent');

  // the activity log names the action, never the text
  const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json.history);
  assert.match(log, /feedback\.sent/); assert.ok(!log.includes(SECRET));

  // done and back, delete and Undo
  assert.strictEqual((await W.admin.patch('/api/admin/feedback/' + id, { done: true })).status, 200);
  assert.ok((await W.admin.get('/api/admin/feedback')).json.items.find((x) => x.id === id).doneAt);
  await W.admin.patch('/api/admin/feedback/' + id, { done: false });
  assert.strictEqual((await W.admin.get('/api/admin/feedback')).json.items.find((x) => x.id === id).doneAt, null);
  assert.strictEqual((await W.admin.del('/api/admin/feedback/' + id)).status, 200);
  assert.ok(!(await W.admin.get('/api/admin/feedback')).json.items.some((x) => x.id === id));
  assert.strictEqual((await W.admin.get('/api/admin/feedback/' + id + '/shot')).status, 404, 'a deleted one’s screenshot is gone too');
  assert.strictEqual((await W.admin.post('/api/admin/feedback/' + id + '/restore')).status, 200);
  assert.ok((await W.admin.get('/api/admin/feedback')).json.items.some((x) => x.id === id), 'Undo brings it back');
  assert.strictEqual((await W.admin.patch('/api/admin/feedback/999999', { done: true })).status, 404);

  // turning it off hides the button and keeps what was sent
  await W.admin.patch('/api/admin/settings', { feedback: false });
  assert.strictEqual((await W.lani.get('/api/me')).json.user.feedback, false);
  assert.strictEqual((await W.lani.post('/api/feedback', { text: 'again' })).status, 403);
  F = (await W.admin.get('/api/admin/feedback')).json;
  assert.strictEqual(F.on, false); assert.strictEqual(F.items.length, 2);
});
