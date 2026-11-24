'use strict';
// Team backups carry Website builds' checklists (the option, each type's steps, each build's ticks) and the schedule's
// change history. A restore never replaces what the team already has, and history comes back only for people on the team.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const monday = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayOf(d); };
const add = (s, n) => { const [y, m, d] = s.split('-').map(Number), x = new Date(y, m - 1, d); x.setDate(x.getDate() + n); return dayOf(x); };

test('team backups: build checklists and the schedule’s change history', async (t) => {
  const s1 = await startServer(), s2 = await startServer(); t.after(() => { s1.stop(); s2.stop(); });
  const W = await seed(s1.url), A = W.teams.A, V = await seed(s2.url), A2 = V.teams.A;
  const builds = '/api/teams/' + A + '/builds', sched = '/api/teams/' + A + '/schedule', mon = monday();
  let file;

  await t.test('the backup has them', async () => {
    assert.equal((await W.dina.put('/api/teams/' + A + '/modules', { builds: true, schedules: true, status: true })).status, 200);
    const typeId = (await W.tay.get(builds + '/settings')).json.types[0].id;
    assert.equal((await W.tay.patch(builds + '/types/' + typeId, { steps: ['Check the forms', 'Test on a phone'] })).status, 200);
    assert.equal((await W.tay.put(builds + '/options', { checklists: true })).status, 200);
    const b = (await W.lani.post(builds, { site: 'example-bakery.com', typeId })).json.id;
    assert.equal((await W.lani.post(builds + '/' + b + '/steps/0', { done: true })).status, 200);
    // a published week, then a change to it, published again
    await W.jake.get('/api/teams/' + A + '/status');
    for (let i = 0; i < 5; i++) await W.tay.put(sched + '/day', { userId: W.ids.lani, day: add(mon, i), start: 480, end: 1020, blocks: [] });
    assert.equal((await W.tay.post(sched + '/publish', { week: mon })).status, 200);
    await W.tay.put(sched + '/day', { userId: W.ids.lani, day: add(mon, 2), start: 540, end: 1080, blocks: [] });
    assert.equal((await W.tay.post(sched + '/publish', { week: mon })).status, 200);

    file = (await W.tay.get('/api/teams/' + A + '/backup?parts=builds')).json;
    assert.equal(file.builds.checklists, true);
    assert.deepEqual(file.builds.types.find((x) => x.steps.length).steps, ['Check the forms', 'Test on a phone']);
    const fb = file.builds.builds.find((x) => x.site_key === 'example-bakery.com');
    assert.deepEqual(fb.steps.map((x) => [x.t, x.done, x.by && x.by.username]), [['Check the forms', true, 'lani'], ['Test on a phone', false, null]]);
    const ch = file.schedules.changes;
    assert.deepEqual(ch.map((x) => x.kind), ['first', 'publish']);
    assert.deepEqual([ch[1].user, ch[1].day, ch[1].before.start, ch[1].after.start, ch[1].by], ['lani', add(mon, 2), 480, 540, 'tay']);
  });

  await t.test('a restore brings them back, once', async () => {
    assert.equal((await V.admin.put('/api/admin/teams/' + A2 + '/modules', { module: 'builds', on: true })).status, 200);
    const send = (dry) => V.tay.req('POST', '/api/teams/' + A2 + '/backup?parts=builds&dry=' + (dry ? 1 : 0), JSON.stringify(file), { 'Content-Type': 'text/plain' });
    assert.equal((await send(false)).status, 200);
    const base = '/api/teams/' + A2 + '/builds', st = (await V.tay.get(base + '/settings')).json;
    assert.equal(st.checklists, true, 'the option, for a team with no build settings yet');
    assert.deepEqual(st.types.find((x) => x.steps.length).steps, ['Check the forms', 'Test on a phone']);
    const id = (await V.lani.get(base)).json.builds.find((x) => x.name === 'example-bakery.com').id;
    const steps = (await V.lani.get(base + '/' + id)).json.steps;
    assert.deepEqual(steps.map((x) => [x.t, x.done, x.by]), [['Check the forms', true, 'Lani K'], ['Test on a phone', false, null]]);
    const h = (await V.tay.get('/api/teams/' + A2 + '/schedule/changes?week=' + mon)).json;
    assert.deepEqual(h.groups.map((g) => g.kind), ['publish', 'first']);
    assert.deepEqual([h.groups[0].by, h.groups[0].items[0].name, h.groups[0].items[0].before.start, h.groups[0].items[0].after.start], ['Tay Rivers', 'Lani K', 480, 540]);
    // again: nothing doubles up
    await send(false);
    assert.equal((await V.tay.get('/api/teams/' + A2 + '/schedule/changes?week=' + mon)).json.groups.length, 2);
  });

  await t.test('a restore never replaces the team’s own steps or settings, and leaves out people who aren’t on the team', async () => {
    const f = JSON.parse(JSON.stringify(file));
    f.builds.types.forEach((x) => { if (x.steps.length) x.steps = ['Something else']; });
    f.builds.checklists = false;
    const wk = add(mon, -7);
    f.schedules.changes.push({ week: wk, at: Date.now() - 864e5, kind: 'publish', by: 'tay', user: 'olive', day: wk, before: null, after: { start: 1, end: 2, off: false, blocks: [] }, plannedBy: 'tay' });
    await V.tay.req('POST', '/api/teams/' + A2 + '/backup?parts=builds&dry=0', JSON.stringify(f), { 'Content-Type': 'text/plain' });
    const st = (await V.tay.get('/api/teams/' + A2 + '/builds/settings')).json;
    assert.equal(st.checklists, true); assert.ok(!JSON.stringify(st.types).includes('Something else'));
    assert.equal((await V.tay.get('/api/teams/' + A2 + '/schedule/changes?week=' + wk)).json.groups.length, 0, 'Olive is on another team');
  });
});
