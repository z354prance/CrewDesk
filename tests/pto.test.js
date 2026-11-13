'use strict';
// PTO limits and the department time-off calendar (decided Nov 13): a heads-up, never a block. Only Pre-planned time off
// counts; a limit is people (8 hours each); the team limit counts only while Schedules is on.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayN = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

test('PTO limits and Department time off', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, B = W.teams.B, D = W.dept, d5 = dayN(5), d6 = dayN(6);
  await W.admin.patch('/api/teams/' + B, { departmentId: D });   // Team B joins the department too
  const log = (c, pid, date, hours, cat = 'planned', note = '') => c.post('/api/people/' + pid + '/entries', { date, hours, cat, type: cat === 'planned' ? 'PTO' : 'Sick', note });
  const lim = (c, scope, id, people) => c.put('/api/pto/limits', { scope, id, people });

  await t.test('who sets a limit: the team’s manager for a team; the director or a manager in the department for it', async () => {
    for (const c of [W.lani, W.max, W.dina, W.admin]) assert.strictEqual((await lim(c, 'team', A, 1)).status, 403);
    assert.strictEqual((await lim(W.tay, 'team', A, 1)).status, 200);
    for (const c of [W.lani, W.olive, W.admin]) assert.strictEqual((await lim(c, 'dept', D, 2)).status, 403);
    assert.strictEqual((await lim(W.max, 'dept', D, 3)).status, 200, 'a manager who owns a team in it');
    assert.strictEqual((await lim(W.dina, 'dept', D, 2)).status, 200, 'the director');
    assert.strictEqual((await lim(W.tay, 'team', A, 1.3)).status, 400);
  });

  await t.test('only Pre-planned time off counts; the team limit only while Schedules is on', async () => {
    await log(W.tay, W.ids.laniPerson, d5, 8);
    await log(W.tay, W.ids.jakePerson, d5, 8, 'absent', 'private reason');   // sick: never counted or shown
    let r = (await W.lani.get('/api/people/' + W.ids.laniPerson + '/pto-days?from=' + d5 + '&to=' + d6)).json;
    assert.deepStrictEqual(r.limits, { team: false, dept: true }, 'no Schedules yet: the team limit doesn’t count');
    assert.deepStrictEqual(r.days[d5], { left: 8, which: 'dept' }, '2 people = 16 hours, 8 used');
    await W.tay.put('/api/teams/' + A + '/modules', { schedules: true });
    r = (await W.lani.get('/api/people/' + W.ids.laniPerson + '/pto-days?from=' + d5 + '&to=' + d6)).json;
    assert.deepStrictEqual(r.days[d5], { left: 0, which: 'team' }, 'the team limit (1 person) is full');
    assert.ok(!JSON.stringify(r).includes('Lani') && !JSON.stringify(r).includes('Jake'), 'no names for agents');
    assert.strictEqual((await W.olive.get('/api/people/' + W.ids.laniPerson + '/pto-days?from=' + d5 + '&to=' + d6)).status, 403);
  });

  await t.test('never a block; over a limit shows under Needs your attention', async () => {
    assert.strictEqual((await log(W.jake, W.ids.jakePerson, d5, 8)).status, 200, 'still logged');
    await log(W.max, W.ids.olivePerson, d5, 4);
    const tay = (await W.tay.get('/api/pto/over')).json.over;
    assert.deepStrictEqual(tay.map((x) => [x.date, x.scope, x.used, x.cap]), [[d5, 'dept', 20, 16], [d5, 'team', 16, 8]]);
    const max = (await W.max.get('/api/pto/over')).json.over; assert.deepStrictEqual(max.map((x) => x.scope), ['dept'], 'Team B has no team limit');
    assert.deepStrictEqual((await W.dina.get('/api/pto/over')).json.over.map((x) => x.scope), ['dept', 'team'], 'the director sees both');
    assert.deepStrictEqual((await W.lani.get('/api/pto/over')).json.over, [], 'never agents');
  });

  await t.test('Calendar › Department time off: names, teams and hours for managers in the department and the director', async () => {
    const c = (await W.max.get('/api/pto/dept?from=' + d5 + '&to=' + d6)).json.depts[0];
    assert.strictEqual(c.name, 'Support'); assert.strictEqual(c.people, 2); assert.strictEqual(c.canSet, true);
    assert.deepStrictEqual(c.days[d5].people.map((p) => [p.name, p.team, p.hours]), [['Lani K', 'Team A', 8], ['Jake P', 'Team A', 8], ['Olive O', 'Team B', 4]].sort((a, b) => (a[1] + a[0]).localeCompare(b[1] + b[0])));
    assert.strictEqual(c.days[d5].hours, 20);
    const txt = JSON.stringify((await W.dina.get('/api/pto/dept?from=' + d5 + '&to=' + d6)).json);
    assert.ok(txt.includes('Olive O') && !txt.includes('private reason') && !txt.includes('Sick'), 'only Pre-planned, never notes or other categories');
    for (const who of ['lani', 'olive', 'admin']) assert.deepStrictEqual((await W[who].get('/api/pto/dept?from=' + d5 + '&to=' + d6)).json.depts, [], who);
  });

  await t.test('the schedule grid gets the team’s and department’s days', async () => {
    const g = (await W.tay.get('/api/teams/' + A + '/pto?from=' + d5 + '&to=' + d6)).json;
    assert.strictEqual(g.team.people, 1); assert.strictEqual(g.team.days[d5], 16); assert.strictEqual(g.dept.days[d5], 20); assert.strictEqual(g.team.canSet, true);
    assert.strictEqual((await W.lani.get('/api/teams/' + A + '/pto?from=' + d5 + '&to=' + d6)).status, 403);
    assert.strictEqual((await W.admin.get('/api/teams/' + A + '/pto?from=' + d5 + '&to=' + d6)).status, 403);
    assert.strictEqual((await lim(W.tay, 'team', A, 0)).json.people, null, '0 removes it');
    assert.strictEqual((await W.tay.get('/api/teams/' + A + '/pto?from=' + d5 + '&to=' + d6)).json.team.people, null);
  });
});
