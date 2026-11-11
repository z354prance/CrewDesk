'use strict';
// Replies to feedback: admins answer the person who sent it, who can answer back until an admin marks it done.
// Nobody else sees the conversation, and the audit log never holds its text.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('feedback replies: admin ↔ the person who sent it, and nobody else', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  await W.admin.patch('/api/admin/settings', { feedback: true });
  const id = (await W.lani.post('/api/feedback', { text: 'The grid jumps when I scroll' })).json.id;
  const other = (await W.jake.post('/api/feedback', { text: 'Something else' })).json.id;
  const R = '/api/feedback/' + id + '/replies';

  // nothing new to start with
  assert.strictEqual((await W.lani.get('/api/me')).json.user.fbNew, 0);
  assert.deepStrictEqual((await W.lani.get('/api/feedback/mine')).json.items.map((x) => [x.text, x.replies.length]), [['The grid jumps when I scroll', 0]]);

  // the admin replies; the person sees it as new
  assert.match((await W.admin.post(R, { text: '  ' })).json.error, /Write a reply/);
  let r = await W.admin.post(R, { text: 'Which browser are you using?' });
  assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.replies.length, 1);
  assert.strictEqual((await W.lani.get('/api/me')).json.user.fbNew, 1);
  assert.strictEqual((await W.lani.get('/api/feedback/new')).json.n, 1);
  let mine = (await W.lani.get('/api/feedback/mine')).json.items[0];
  assert.strictEqual(mine.newReply, true); assert.strictEqual(mine.replies[0].text, 'Which browser are you using?'); assert.strictEqual(mine.replies[0].admin, true);
  assert.strictEqual((await W.lani.post('/api/feedback/' + id + '/seen')).json.n, 0, 'reading it clears the count');
  assert.strictEqual((await W.lani.get('/api/feedback/mine')).json.items[0].newReply, false);

  // the person answers back; admins see a new reply
  r = await W.lani.post(R, { text: 'Chrome, on the big monitor' }); assert.strictEqual(r.status, 200, r.text);
  let a = (await W.admin.get('/api/admin/feedback')).json.items.find((x) => x.id === id);
  assert.strictEqual(a.newReply, true); assert.deepStrictEqual(a.replies.map((x) => x.admin), [true, false]);
  await W.admin.post('/api/admin/feedback/' + id + '/seen');
  assert.strictEqual((await W.admin.get('/api/admin/feedback')).json.items.find((x) => x.id === id).newReply, false);

  // nobody else: not another agent, not managers or directors, not the person's own other feedback route
  for (const c of [W.jake, W.tay, W.dina, W.olive]) {
    assert.strictEqual((await c.post(R, { text: 'butting in' })).status, 404);
    assert.strictEqual((await c.post('/api/feedback/' + id + '/seen')).status, 404);
    assert.ok(!(await c.get('/api/feedback/mine')).json.items.some((x) => x.id === id));
    assert.strictEqual((await c.post('/api/admin/feedback/' + id + '/seen')).status, 403);
  }
  assert.strictEqual((await W.lani.post('/api/feedback/' + other + '/replies', { text: 'x' })).status, 404, 'not someone else’s');

  // an admin can reply and mark it done at once; then the person can't answer, until an admin writes again
  r = await W.admin.post(R, { text: 'Fixed in the next update.', done: true });
  assert.ok(r.json.doneAt);
  assert.ok((await W.lani.get('/api/feedback/mine')).json.items[0].doneAt);
  assert.match((await W.lani.post(R, { text: 'Thanks!' })).json.error, /marked this done/);
  await W.admin.post(R, { text: 'One more question, actually.' });
  assert.strictEqual((await W.lani.post(R, { text: 'Sure' })).status, 200, 'an admin’s new reply opens it again');

  // replies still work with the button off, so people can read them
  await W.admin.patch('/api/admin/settings', { feedback: false });
  assert.strictEqual((await W.lani.get('/api/feedback/mine')).json.items[0].replies.length, 5);

  // the audit log has the action, never the text
  const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json);
  assert.ok(/feedback\.replied/.test(log));
  assert.ok(!/browser|monitor|next update|question/i.test(log), 'no reply text in the log');

  // deleting the feedback takes the conversation with it (after the Undo)
  await W.admin.del('/api/admin/feedback/' + id);
  assert.strictEqual((await W.lani.post(R, { text: 'hello?' })).status, 404);
  assert.ok(!(await W.lani.get('/api/feedback/mine')).json.items.some((x) => x.id === id));
});
