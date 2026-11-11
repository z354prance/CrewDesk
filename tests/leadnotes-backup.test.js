'use strict';
// Leadership notes ride along in the director's department backup, pictures included, and restore for the leaders only.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const upload = (c, p, text) => c.req('POST', p, text, { 'Content-Type': 'text/plain; charset=utf-8' });

test('leadership notes in the department backup', async (t) => {
  const s1 = await startServer(), s2 = await startServer(); t.after(() => { s1.stop(); s2.stop(); });
  const A = await seed(s1.url), B = await seed(s2.url);
  const pic = (await A.tay.post('/api/leadnotes/' + A.dept + '/images', { data: PNG })).json.url;
  await A.dina.put('/api/leadnotes/' + A.dept + '/notes/day', { date: '2026-10-26', html: '<p>Budget talk</p><p><img src="' + pic + '" alt=""></p>', force: true });
  await A.dina.put('/api/departments/' + A.dept + '/notes/day', { date: '2026-10-26', html: '<p>All-hands</p>', force: true });

  const text = (await A.dina.get('/api/departments/' + A.dept + '/backup')).text, file = JSON.parse(text);
  assert.deepStrictEqual(file.leadNotes.map((n) => n.date), ['2026-10-26']);
  assert.match(file.leadNotes[0].html, /crewdesk-picture:p\d+/, 'the picture is packed into the file');
  assert.ok(!JSON.parse((await A.dina.get('/api/departments/' + A.dept + '/backup?parts=attendance')).text).leadNotes, 'only with notes');

  // a restore: counted first, then added; the leaders on the other CrewDesk read it, agents don't
  const dry = (await upload(B.dina, '/api/departments/' + B.dept + '/backup?dry=1', text)).json;
  assert.strictEqual(dry.leadNotes.add, 1);
  const skipLead = (await upload(B.dina, '/api/departments/' + B.dept + '/backup?dry=0&lead=0', text)).json;
  assert.strictEqual((await B.tay.get('/api/leadnotes/' + B.dept + '/notes')).json.notes.length, 0, 'lead=0 leaves them out');
  assert.strictEqual(skipLead.deptNotes.add, 1);
  const r = (await upload(B.dina, '/api/departments/' + B.dept + '/backup?dry=0', text)).json;
  assert.strictEqual(r.leadNotes.add, 1);
  const n = (await B.tay.get('/api/leadnotes/' + B.dept + '/notes')).json.notes[0];
  assert.match(n.html, /Budget talk/);
  const src = /src="([^"]+)"/.exec(n.html)[1];
  assert.match(src, new RegExp('^/api/leadnotes/' + B.dept + '/images/\\d+$'));
  assert.strictEqual((await B.tay.get(src)).status, 200);
  assert.strictEqual((await B.lani.get(src)).status, 403);
  assert.strictEqual((await B.lani.get('/api/leadnotes/' + B.dept + '/notes')).status, 403);
  // again: nothing doubles
  assert.strictEqual((await upload(B.dina, '/api/departments/' + B.dept + '/backup?dry=0', text)).json.leadNotes.skip, 1);
});
