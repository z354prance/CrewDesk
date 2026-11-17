'use strict';
// Team notes: the team reads, the manager writes, and what's saved is always sanitized.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, day } = require('./helpers');
const D1 = day(-20), D2 = day(-19);   // recent enough to count as unread, whenever the tests run

test('team notes', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { A } = W.teams;
  const put = (who, html, date = D1) => W[who].put('/api/teams/' + A + '/notes/day', { date, html, force: true });

  await t.test('the manager writes; teammates read; other teams and admins cannot', async () => {
    assert.strictEqual((await put('tay', '<p>Huddle at 9</p>')).status, 200);
    assert.strictEqual((await W.lani.get('/api/teams/' + A + '/notes')).json.notes.length, 1);
    assert.strictEqual((await put('lani', '<p>x</p>')).status, 403);
    assert.strictEqual((await W.olive.get('/api/teams/' + A + '/notes')).status, 403);
    assert.strictEqual((await W.admin.get('/api/teams/' + A + '/notes')).status, 403);
  });

  await t.test('the sanitizer keeps formatting, tables and charts, and drops anything active', async () => {
    await put('tay', '<p onclick="x()">Hi <b>there</b></p><script>alert(1)</script><img src="https://evil.example/x.png" onerror="y()">' +
      '<table class="chart-bar evil"><tr><th colspan="2" onmouseover="z">Week</th></tr><tr><td>Oct 5</td><td>91%</td></tr></table><a href="javascript:alert(1)">bad</a><a href="https://example.com">ok</a>', D2);
    const html = (await W.tay.get('/api/teams/' + A + '/notes')).json.notes.find((n) => n.date === D2).html;
    assert.ok(!/script|onclick|onerror|onmouseover|javascript:|evil\.example/i.test(html), html);
    assert.ok(html.includes('<b>there</b>'));
    assert.ok(html.includes('<table class="chart-bar">'));
    assert.ok(html.includes('colspan="2"'));
    assert.ok(html.includes('href="https://example.com"'));
  });

  await t.test('a director’s team list says who runs each team, what’s new and how this week is going', async () => {
    const r = (await W.dina.get('/api/team-notes')).json, a = r.teams.find((x) => x.id === A);
    assert.deepStrictEqual([a.name, a.owner, a.department], ['Team A', 'Tay Rivers', 'Support']);
    assert.ok(a.unread.count >= 1, 'notes Dina hasn’t read');
    assert.strictEqual(typeof a.week, 'number'); assert.ok(a.last);
    assert.ok(!(await W.dina.get('/api/team-notes')).json.teams.some((x) => x.id === W.teams.B), 'only her department');
  });

  await t.test('seen-by counts the team, not the author', async () => {
    const n = (await W.tay.get('/api/teams/' + A + '/notes')).json.notes[0];
    await W.lani.post('/api/teams/' + A + '/notes/seen', { notes: [{ id: n.id, version: n.version }], ids: [n.id] });
    const again = (await W.tay.get('/api/teams/' + A + '/notes')).json.notes.find((x) => x.id === n.id);
    assert.strictEqual(again.seenCount, 1);
  });
});
