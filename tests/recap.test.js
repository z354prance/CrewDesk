'use strict';
// Your year in CrewDesk: each person's own look back, shown in January only, once, only to them, built only from their own
// activity in the year that just ended. These servers run with their clocks set to Jan 10 and Feb 2 of next year.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

// 10am Chicago on a day of next year (January and February are UTC-6 there)
const year = +new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }).slice(0, 4);
const real = Date.now() - (+process.env.CREWDESK_CLOCK_OFFSET || 0);
const clockFor = (m, d) => ({ CREWDESK_CLOCK_OFFSET: String(Date.UTC(year + 1, m - 1, d, 16) - real) });
const inYear = (m, d, h = 12) => Date.UTC(year, m - 1, d, h + 6);   // a moment this year, in Chicago
const ymd = (m, d) => year + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');

async function world(env) {
  const srv = await startServer(env), W = await seed(srv.url);
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  sql('UPDATE users SET created_at=?', Date.UTC(year - 1, 5, 1));   // everyone was here all year
  return { srv, W, I: W.ids, sql };
}

test('Your year in CrewDesk', async (t) => {
  const { srv, W, I, sql } = await world(clockFor(1, 10)); t.after(() => srv.stop());
  const A = W.teams.A;
  // the agent's year: cards, Bulletin, badges, puzzles, planner, files, builds, goals, an anniversary
  const card = (to, by, on) => sql("INSERT INTO cards(recipient_id,occasion,cover,deliver_on,created_by,created_at,updated_at) VALUES(?,'birthday','c1',?,?,?,?) RETURNING id", to, on, by, inYear(3, 1), inYear(3, 1))[0].id;
  const c1 = card(I.lani, I.tay, ymd(3, 4)), c2 = card(I.lani, I.jake, ymd(9, 9)), cOld = card(I.lani, I.tay, (year - 1) + '-12-30');
  for (const [c, u] of [[c1, I.tay], [c1, I.jake], [c2, I.tay], [c2, I.olive], [cOld, I.max]]) sql('INSERT INTO card_signs(card_id,user_id,created_at,updated_at) VALUES(?,?,?,?)', c, u, inYear(3, 2), inYear(3, 2));
  const cj = card(I.jake, I.tay, ymd(5, 1)); sql('INSERT INTO card_signs(card_id,user_id,created_at,updated_at) VALUES(?,?,?,?)', cj, I.lani, inYear(4, 30), inYear(4, 30));
  for (let i = 0; i < 4; i++) { const p = sql("INSERT INTO bl_posts(kind,scope,title,created_by,created_at) VALUES('note','all','News',?,?) RETURNING id", I.dina, inYear(2, 1))[0].id; sql('INSERT INTO bl_reads(post_id,user_id,at) VALUES(?,?,?)', p, I.lani, inYear(2, 2 + i)); }
  sql('INSERT INTO fun_badges(user_id,key,at) VALUES(?,?,?),(?,?,?)', I.lani, 'tdays-1', inYear(2, 1), I.lani, 'psolved-5', inYear(6, 1));
  for (const d of [10, 11, 12, 14]) sql("INSERT INTO fun_sudoku(user_id,day,grid,solved,at) VALUES(?,?,'x',1,?)", I.lani, ymd(7, d), inYear(7, d));
  sql('INSERT INTO cal_events(user_id,title,date,created_at,updated_at) VALUES(?,?,?,?,?)', I.lani, 'Dentist', ymd(8, 1), inYear(7, 1), inYear(7, 1));
  sql('INSERT INTO notes(user_id,title,created_at,updated_at) VALUES(?,?,?,?)', I.lani, 'Ideas', inYear(7, 2), inYear(7, 2));
  for (const [m, d] of [[8, 3], [8, 9], [8, 20], [2, 2]]) sql("INSERT INTO wb_builds(team_id,site,site_key,agent_id,status,created_at,completed_at,updated_at) VALUES(?,'example.test','example.test',?,'done',?,?,?)", A, I.lani, inYear(m, 1), inYear(m, d), inYear(m, d));
  sql("INSERT INTO wb_builds(team_id,site,site_key,agent_id,status,created_at,completed_at,updated_at) VALUES(?,'b.test','b.test',?,'done',?,?,?)", A, I.jake, inYear(8, 1), inYear(8, 2), inYear(8, 2));
  const th = sql('INSERT INTO oneone_threads(manager_id,agent_id,created_at) VALUES(?,?,?) RETURNING id', I.tay, I.lani, inYear(1, 6))[0].id;
  sql("INSERT INTO oneone_goals(thread_id,title,due,state,created_by,created_at,ended_at) VALUES(?,'Finish the billing course',?,'done',?,?,?),(?,'Lead a huddle',?,'dropped',?,?,?)", th, ymd(4, 1), I.tay, inYear(1, 7), inYear(3, 18), th, ymd(4, 1), I.tay, inYear(1, 7), inYear(3, 20));
  for (const d of [1, 8, 15]) sql("INSERT INTO oneone_entries(thread_id,date,html,text,created_by,created_at,updated_at) VALUES(?,?,'<p>x</p>','x',?,?,?)", th, ymd(2, d), I.tay, inYear(2, d), inYear(2, d));
  sql('INSERT INTO work_starts(user_id,day,set_at) VALUES(?,?,?)', I.lani, (year - 2) + '-03-02', inYear(1, 5));
  sql('INSERT INTO team_notes(team_id,date,html,text,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', A, ymd(6, 1), '<p>x</p>', 'x', I.tay, inYear(6, 1), inYear(6, 1));
  sql('UPDATE teams SET created_at=?', Date.UTC(year - 1, 5, 1));   // the teams were there all year
  sql('UPDATE people SET created_at=? WHERE id=?', inYear(4, 2), I.jakePerson);   // Jake joined Team A in April

  await t.test('an agent gets their own year, with only what isn’t zero', async () => {
    const r = (await W.lani.get('/api/recap')).json;
    assert.equal(r.show, true); assert.equal(r.year, year); assert.equal(r.next, year + 1); assert.equal(r.first, false); assert.equal(r.name, 'Lani');
    assert.deepEqual([r.hero.n, r.hero.label, r.hero.sub], ['2', 'cards came your way', 'Signed by 3 people.'], 'only cards delivered in the year; the headline is the first big moment');
    const tile = (l) => r.tiles.find((x) => x.label === l);
    assert.deepEqual([tile('Website builds finished').n, tile('Website builds finished').sub], ['4', 'Your busiest month was August'], 'only their own builds');
    assert.equal(tile('Bulletin posts read').n, '4');
    assert.deepEqual([tile('Card you signed').n], ['1']);
    assert.deepEqual([tile('Badges earned').n, tile('Badges earned').sub], ['2', 'Newest: Wordsmith']);
    assert.deepEqual([tile('Best Sudoku streak').n], ['3 days']);
    assert.deepEqual([tile('Calendar event').n, tile('Calendar event').sub], ['1', 'And one note in your planner']);
    assert.ok(r.tiles.length <= 6);
    assert.deepEqual(r.goals, [{ title: 'Finish the billing course', day: ymd(3, 18) }], 'reached goals only, not dropped ones');
    assert.deepEqual(r.lines.map((l) => l.text), ['2 years at the company', 'On Team A all year']);
    const txt = JSON.stringify(r);
    for (const no of ['Tay', 'Jake', 'Olive', 'attendance', 'CARE', 'status']) assert.ok(!txt.includes(no), 'no other names, nothing about ' + no);
  });

  await t.test('a manager’s year: 1x1s held, notes, cards started, people welcomed, goals reached', async () => {
    // an earlier manager's session and goal in the same thread (the agent moved over): not counted for Tay
    sql("INSERT INTO oneone_entries(thread_id,date,html,text,created_by,created_at,updated_at) VALUES(?,?,'<p>x</p>','x',?,?,?)", th, ymd(1, 20), I.max, inYear(1, 20), inYear(1, 20));
    sql("INSERT INTO oneone_goals(thread_id,title,due,state,created_by,created_at,ended_at) VALUES(?,'Earlier goal',?,'done',?,?,?)", th, ymd(1, 25), I.max, inYear(1, 7), inYear(1, 25));
    const r = (await W.tay.get('/api/recap')).json;
    assert.deepEqual([r.hero.n, r.hero.label, r.hero.sub], ['3', '1x1 sessions held', 'With one person.']);
    const labels = r.tiles.map((x) => x.label + ':' + x.n);
    assert.ok(labels.includes('Team note written:1'), labels);
    assert.ok(labels.includes('Cards started for the team:3'), labels);
    assert.ok(labels.includes('Goal reached:1'), labels);
    assert.ok(labels.includes('Person welcomed:1'), labels);
    assert.equal(r.tiles.find((x) => x.label === 'Person welcomed').sub, 'To Team A');
    assert.deepEqual(r.lines.map((l) => l.text), ['Ran Team A all year']);
    sql('UPDATE teams SET created_at=? WHERE id=?', Date.UTC(year + 1, 0, 3), W.teams.B);
    assert.ok(!JSON.stringify((await W.max.get('/api/recap')).json).includes('Team B'), 'a team started after the year ended isn’t in it');
    assert.equal(r.goals.length, 0, 'goal titles are only on the agent’s own card');
  });

  await t.test('never for admins; nothing for someone with nothing to show', async () => {
    assert.equal((await W.admin.get('/api/recap')).json.show, false);
    assert.equal((await W.admin.post('/api/recap/seen', { year })).status, 403);
    const o = (await W.dina.get('/api/recap')).json; assert.equal(o.show, false, 'nothing to celebrate yet: ' + JSON.stringify(o));
  });

  await t.test('closing it is for good, on every computer', async () => {
    assert.equal((await W.lani.post('/api/recap/seen', { year })).status, 200);
    assert.equal((await W.lani.get('/api/recap')).json.show, false);
    assert.equal((await W.tay.get('/api/recap')).json.show, true, 'only for the person who closed it');
    assert.equal(sql('SELECT COUNT(*) n FROM audit WHERE action LIKE ?', 'recap%')[0].n, 0, 'nothing in the activity log');
  });

  await t.test('someone new gets their first weeks; someone who joined after the year ended gets nothing', async () => {
    sql('UPDATE users SET created_at=? WHERE id=?', inYear(12, 10), I.jake);
    const r = (await W.jake.get('/api/recap')).json;
    assert.equal(r.show, true); assert.equal(r.first, true);
    assert.equal(r.tiles.find((x) => x.label === 'Website builds finished').n, '1');
    sql('UPDATE users SET created_at=? WHERE id=?', Date.UTC(year + 1, 0, 2, 18), I.jake);
    assert.equal((await W.jake.get('/api/recap')).json.show, false);
  });
});

test('Your year in CrewDesk is only offered in January', async (t) => {
  const { srv, W, I, sql } = await world(clockFor(2, 2)); t.after(() => srv.stop());
  const c = sql("INSERT INTO cards(recipient_id,occasion,cover,deliver_on,created_by,created_at,updated_at) VALUES(?,'birthday','c1',?,?,?,?) RETURNING id", I.lani, ymd(3, 4), I.tay, inYear(3, 1), inYear(3, 1))[0].id;
  sql('INSERT INTO card_signs(card_id,user_id,created_at,updated_at) VALUES(?,?,?,?)', c, I.tay, inYear(3, 2), inYear(3, 2));
  assert.equal((await W.lani.get('/api/recap')).json.show, false);
});
