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
