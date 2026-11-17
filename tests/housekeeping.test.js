'use strict';
// Housekeeping batch C: repeating team reminders, work start dates and Celebrations, note templates.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');
const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const dow = (d) => new Date(d + 'T12:00:00Z').getUTCDay();

test('team reminders can repeat', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), base = '/api/teams/' + W.teams.A;
  const today = day(0), other = 'w' + ((dow(today) + 1) % 7);
  assert.equal((await W.tay.post(base + '/reminders', { html: 'Every day', repeat: 'w' + dow(today) })).status, 200, 'no end date needed when it repeats');
  assert.equal((await W.tay.post(base + '/reminders', { html: 'Tomorrow only', repeat: other })).status, 200);
  assert.equal((await W.tay.post(base + '/reminders', { html: 'Once', until: day(2) })).status, 200);
  assert.equal((await W.tay.post(base + '/reminders', { html: 'Bad', repeat: 'monthly' })).status, 400);
  assert.equal((await W.tay.post(base + '/reminders', { html: 'No end', until: '' })).status, 400, 'a one-off still needs a date');
  const home = (await W.lani.get('/api/home-extra')).json.reminders.map((r) => r.html.replace(/<[^>]+>/g, ''));
  assert.ok(home.includes('Every day') && home.includes('Once') && !home.includes('Tomorrow only'), 'Home shows only today’s');
  const forAgent = (await W.lani.get(base + '/notes')).json.reminders.map((r) => r.html.replace(/<[^>]+>/g, ''));
  assert.ok(!forAgent.includes('Tomorrow only'), 'agents see today’s');
  const forMgr = (await W.tay.get(base + '/notes')).json.reminders;
  const tm = forMgr.find((r) => r.html.includes('Tomorrow only')); assert.ok(tm && tm.today === false && tm.until === null, 'the manager sees every one, marked not today');
});

test('work start dates, Celebrations and their privacy', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { ids } = W;
  await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: W.dept });
  const ann = day(5).slice(5) === '02-29' ? day(4) : day(5), started = (+ann.slice(0, 4) - 3) + ann.slice(4);   // three years before the day it comes up (the year of that day, not of today: late December)
  assert.equal((await W.tay.put('/api/cards/started/' + ids.jake, { started })).status, 200);
  assert.equal((await W.tay.put('/api/cards/started/' + ids.jake, { started: day(3) })).status, 400, 'not in the future');
  assert.equal((await W.lani.put('/api/cards/started/' + ids.jake, { started })).status, 403, 'agents don’t set them');
  assert.equal((await W.jake.put('/api/cards/started/' + ids.jake, { started })).status, 403, 'not your own');
  assert.equal((await W.max.put('/api/cards/started/' + ids.jake, { started })).status, 403, 'not another team’s');
  const soon = (await W.tay.get('/api/cards')).json.soon;
  assert.deepEqual(soon.map((x) => [x.id, x.kind, x.years]), [[ids.jake, 'anniversary', 3]]);
  assert.equal((await W.tay.get('/api/cards/people')).json.people.find((p) => p.id === ids.jake).started, started);
  // a manager's birthday is only in Celebrations for their director, not for other managers
  await W.dina.put('/api/cards/birthdays/' + ids.max, { birthday: day(4).slice(5) });
  assert.ok((await W.dina.get('/api/cards')).json.soon.some((x) => x.id === ids.max), 'the director sees it');
  assert.ok(!(await W.tay.get('/api/cards')).json.soon.some((x) => x.id === ids.max), 'another manager doesn’t');
  assert.equal((await W.admin.put('/api/cards/started/' + ids.jake, { started })).status, 403);
});

test('note templates', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const id = (await W.lani.post('/api/notes', { title: 'Call checklist', body: '- [ ] Greet' })).json.note.id;
  assert.equal((await W.lani.patch('/api/notes/' + id, { template: true })).json.note.template, 1);
  assert.equal((await W.jake.patch('/api/notes/' + id, { template: false })).status, 403);
  const base = '/api/teams/' + W.teams.A + '/shared-notes';
  await W.tay.put('/api/teams/' + W.teams.A + '/modules', { sharednotes: true });
  const sid = (await W.tay.post(base, { title: 'Escalation write-up', body: 'x' })).json.id;
  assert.equal((await W.lani.patch(base + '/' + sid, { template: true })).status, 403, 'readers don’t make team templates');
  assert.equal((await W.tay.patch(base + '/' + sid, { template: true })).status, 200);
  assert.equal((await W.lani.get(base)).json.notes.find((n) => n.id === sid).template, true);
});
