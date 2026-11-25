'use strict';
// Runs the test suite as if it were each of the coming days (CREWDESK_TEST_DAY, still 10am Chicago), to catch tests
// that only pass on some dates: a month's end, a Monday, the clocks changing, the new year.
//   node scripts/test-year.js                 every day for a year from today (slow: one full run per day)
//   node scripts/test-year.js --step 7        every 7th day, plus the days that tend to break (see EDGES)
//   node scripts/test-year.js --from 2027-02-25 --days 10
//   node scripts/test-year.js --only tests/fun.test.js   just some test files
//   node scripts/test-year.js --step 7 --part 2 --of 8   one share of the days (GitHub runs the shares side by side)
//   node scripts/test-year.js --step 7 --list       just list the days it would run
// Prints each day's result as it goes and the failing tests at the end. Exits 1 if any day failed.
// node --test picks up files named test-*.js; this one is a tool, not a test, so it does nothing when run that way
if (process.env.NODE_TEST_CONTEXT) process.exit(0);
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const from = parse(arg('from', iso(new Date()))), days = +arg('days', 365), step = Math.max(1, +arg('step', 1)), only = arg('only', '');
const list = new Set();
for (let i = 0; i < days; i += step) { const d = new Date(from); d.setDate(d.getDate() + i); list.add(iso(d)); }
if (step > 1) {   // the days that tend to break: around each month's end, the clock changes (U.S.), the new year, a leap day, each weekday once
  const end = new Date(from); end.setDate(end.getDate() + days);
  for (const d = new Date(from); d < end; d.setDate(d.getDate() + 1)) {
    const next = new Date(d); next.setDate(d.getDate() + 1); const prev = new Date(d); prev.setDate(d.getDate() - 1);
    const monthEdge = next.getMonth() !== d.getMonth() || prev.getMonth() !== d.getMonth();
    const sundayNo = d.getDay() === 0 ? Math.ceil(d.getDate() / 7) : 0, clocks = (d.getMonth() === 2 && sundayNo === 2) || (d.getMonth() === 10 && sundayNo === 1), afterClocks = prev.getDay() === 0 && ((prev.getMonth() === 2 && Math.ceil(prev.getDate() / 7) === 2) || (prev.getMonth() === 10 && Math.ceil(prev.getDate() / 7) === 1));
    if (monthEdge || clocks || afterClocks || (d.getMonth() === 1 && d.getDate() >= 28) || (d.getMonth() === 11 && d.getDate() >= 30) || (d.getMonth() === 0 && d.getDate() <= 4)) list.add(iso(d));
  }
  for (let i = 0; i < 7; i++) { const d = new Date(from); d.setDate(d.getDate() + i); list.add(iso(d)); }
}
const part = +arg('part', 1), of = Math.max(1, +arg('of', 1));   // this run's share: every of-th day, starting at part
const all = [...list].sort().filter((_, i) => i % of === part - 1), failed = new Map(), root = path.join(__dirname, '..');
if (process.argv.includes('--list')) { console.log(all.join('\n')); process.exit(0); }
console.log('Running the tests as ' + all.length + ' day' + (all.length === 1 ? '' : 's') + ', ' + all[0] + ' to ' + all[all.length - 1] + '.');
for (const day of all) {
  const t0 = Date.now(), env = { ...process.env, CREWDESK_TEST_DAY: day }; delete env.CREWDESK_CLOCK_OFFSET; delete env.CREWDESK_REAL_CLOCK;
  const r = spawnSync(process.execPath, ['--test', ...(only ? only.split(',') : [])], { cwd: root, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const out = (r.stdout || '') + (r.stderr || ''), fails = [...new Set(out.split('\n').filter((l) => /^\s*✖ /.test(l) && !/failing tests/.test(l)).map((l) => l.trim().replace(/ \(\d[\d.]*ms\)$/, '')))];
  const ok = r.status === 0;
  console.log(day + ' ' + new Date(parse(day)).toLocaleDateString('en-US', { weekday: 'short' }) + '  ' + (ok ? 'ok' : 'FAILED (' + fails.length + ')') + '  ' + Math.round((Date.now() - t0) / 1000) + 's');
  if (!ok) failed.set(day, fails.length ? fails : ['(the run stopped without naming a test)']);
}
if (!failed.size) { console.log('\nEvery day passed.'); process.exit(0); }
console.log('\n' + failed.size + ' day' + (failed.size === 1 ? '' : 's') + ' failed:');
for (const [day, fails] of failed) { console.log('\n' + day + '  (rerun: CREWDESK_TEST_DAY=' + day + ' node --test)'); for (const f of fails) console.log('  ' + f); }
process.exit(1);
