'use strict';
// The company's weekly Time Off Requests CSV: read in the browser, one agent's rows turned into entries.
process.env.TZ = 'America/Chicago';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../server/public/companyimport.js');

const HEAD = 'pay_period_id,week_begin,emp_name,dept_desc,supervisor_primary,group_nm,absent,date_requested,hours_requested,earning,time_added,time_of_request,time_of_request_formatted,non_approved_time,supervisor_secondary';
const row = (name, kind, date, hours, earning, notice) => ['2026-10-11_to_2026-10-24', '2026-10-11T00:00:00Z', name, 'Support', 'Sam Lead', 'CSR', kind, date, hours, earning, '2026-10-20T11:34:00Z', '2026-10-16T17:37:00Z', '2026-10-16T00:00:00Z', notice, 'Pat Lead'].join(',');

test('reads the company file and keeps each agent apart', () => {
  const csv = [HEAD, row('Lani Kahale', 'Absent', '2026-10-16T17:30:00Z', '2.9100000858306885', 'Paid Time Off Hourly', 0), row('Lani Kahale', 'Scheduled', '2026-10-01T12:00:00Z', 8, 'Paid Time Off Hourly', 22),
    row('"Park, Jake"', 'Scheduled', '2026-10-02T12:00:00Z', 8, 'Birthday', 5), row('Lani Kahale', 'Scheduled', '2026-11-26T12:00:00Z', 8, 'Holiday', 30), row('Lani Kahale', 'Maybe', 'nope', 8, 'x', 0)].join('\r\n');
  const r = C.read(csv);
  assert.deepStrictEqual(r.names, ['Lani Kahale', 'Park, Jake']); assert.strictEqual(r.bad, 1);
  const lani = r.list.filter((x) => x.key === C.normName('lani kahale'));
  assert.strictEqual(lani.length, 3);
  assert.deepStrictEqual([lani[0].date, lani[0].hours, lani[0].notice], ['2026-10-16', 2.91, 0], 'hours rounded; the UTC time is the local day');
  assert.deepStrictEqual(C.entryFor(lani[0]), { cat: 'absent', type: 'UPTO' });
  assert.deepStrictEqual(C.entryFor(lani[1]), { cat: 'planned', type: 'PTO' });
  assert.strictEqual(C.entryFor(lani[2]).cat, 'skip', 'holidays aren’t tracked');
  const jake = r.list.find((x) => x.key === C.normName('Jake Park')); assert.ok(jake, '“Last, First” matches “First Last”');
  assert.deepStrictEqual(C.entryFor(jake), { cat: 'planned', type: 'Birthday' });
});

test('says what’s wrong with other files', () => {
  assert.throws(() => C.read('Date,Hours\n2026-01-01,8'), /Time Off Requests file/);
  assert.throws(() => C.read(''), /empty/);
  assert.throws(() => C.read(HEAD + '\n' + row('X', 'Nope', 'bad', 0, '', 0)), /No time off rows/);
  assert.strictEqual(C.localDay('2026-07-01T03:00:00Z'), '2026-06-30', 'early-morning UTC is the evening before here');
});

test('a whole team: names matched to the roster, sure or to check', () => {
  const team = [{ id: 1, name: 'Lani Kahale' }, { id: 2, name: 'Jake Park' }, { id: 3, name: 'Annie' }, { id: 4, name: 'Bo Lee' }, { id: 5, name: 'Bo Leeds' }, { id: 6, name: 'Chris' }, { id: 7, name: 'Christina Ray' }];
  const m = C.match(['Kahale, Lani', 'Park, Jacob', 'Smith, Ann', 'Lee, Bo', 'Jones, Chris', 'Nobody, Here'], team);
  assert.deepStrictEqual(m['Kahale, Lani'], { id: 1, sure: true }, '“Last, First” is the same person');
  assert.deepStrictEqual(m['Lee, Bo'], { id: 4, sure: true }, 'Bo Leeds isn’t Bo Lee');
  assert.deepStrictEqual(m['Park, Jacob'], { id: 2, sure: false }, 'same last name and first initial: suggested, to check');
  assert.deepStrictEqual(m['Smith, Ann'], { id: 3, sure: false }, 'a first-name-only sign-up is suggested');
  assert.deepStrictEqual(m['Jones, Chris'], { id: 6, sure: false });
  assert.deepStrictEqual(m['Nobody, Here'], { id: null, sure: false }, 'no match: left for the manager');
  assert.strictEqual(C.match(['Lee, Bob'], [{ id: 4, name: 'Bo Lee' }, { id: 8, name: 'Bob Lee' }])['Lee, Bob'].id, 8);
  assert.strictEqual(C.match(['Lee, Bobby'], [{ id: 4, name: 'Bo Lee' }, { id: 8, name: 'Bob Lee' }])['Lee, Bobby'].id, null, 'two people fit: no guess');
});

test('a row against what’s already there: skipped, compared or new', () => {
  const have = [{ id: 9, date: '2026-10-16', hours: 8, cat: 'absent', type: 'Sick' }, { id: 10, date: '2026-10-20', hours: 4, cat: 'planned', type: 'PTO' }];
  assert.strictEqual(C.compare({ date: '2026-10-16', hours: 8, cat: 'absent' }, have).state, 'dupe', 'same day, category and hours: already entered');
  const c = C.compare({ date: '2026-10-20', hours: 8, cat: 'planned' }, have); assert.strictEqual(c.state, 'check', 'different hours that day: compare');
  assert.deepStrictEqual(c.day.map((e) => e.id), [10]);
  assert.strictEqual(C.compare({ date: '2026-10-16', hours: 8, cat: 'planned' }, have).state, 'check', 'a different category that day: compare');
  assert.strictEqual(C.compare({ date: '2026-10-21', hours: 8, cat: 'planned' }, have).state, 'new');
});
