'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const basics = fs.readFileSync(path.join(__dirname, '../server/public/app.js'), 'utf8');
const screen = fs.readFileSync(path.join(__dirname, '../server/public/app-attendance.js'), 'utf8');
function breakdown(settings = {}, trueMetric = false, who) {
  const end = new Date(2026, 10, 5), holidays = settings.weeks === 0 ? [] : [{ name: '<Holiday>', date: new Date(2026, 8, 7), hours: 8 }];
  const ctx = vm.createContext({ DEFAULTS: { weeks: 4, days: 5, hours: 8, months: 6 }, todayD: () => end, edate: (d, m) => new Date(d.getFullYear(), d.getMonth() + m, d.getDate()), holidaysBetween: () => holidays, parse: (x) => { const q = x.split('-'); return new Date(+q[0], +q[1] - 1, +q[2]); }, iso: (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), fallOff: () => new Date(2027, 0, 1), ic: () => '', esc: (v) => String(v).replace(/</g, '&lt;').replace(/>/g, '&gt;'), fmt: (d) => typeof d === 'string' ? d : d.toLocaleDateString('en-US'), hrs: (v) => String(v), pct: (v) => (v * 100).toFixed(2) + '%', lv: () => 0, parse: (x) => new Date(x + 'T12:00:00'), nice: (d) => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()] + ', ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()] + ' ' + d.getDate() });
  vm.runInContext(basics.slice(basics.indexOf('function calc('), basics.indexOf('// When will')), ctx);
  vm.runInContext(screen.slice(screen.indexOf('function projSection('), screen.indexOf('ACT.attendanceBreakdown')), ctx);
  const c = ctx.calc(settings, [{ date: '2026-05-04', cat: 'absent', hours: 24 }, { date: '2026-05-05', cat: 'absent', hours: 8 }, { date: '2026-11-05', cat: 'absent', hours: 8 }, { date: '2026-11-06', cat: 'planned', hours: 8 }]);
  return { c, html: ctx.attendanceBreakdown(c, trueMetric, who) };
}
test('reported breakdown matches the calculation; an entry dated ahead only counts in Projected', () => {
  const { c, html } = breakdown(); assert.equal(c.active.length, 2); assert.equal(c.scheduled, 152);
  assert.equal(c.pto, 0); assert.equal(c.future.length, 1);
  assert.match(html, /Scheduled − pre-planned<\/span><span class="v">152 hrs/); assert.match(html, /<span class="v">10.53%/, 'the Absent % leaves the Nov 6 entry out');
  // Projected is worked out as of Nov 6 (the last entry dated ahead): the window is then May 6 to Nov 6, so May 5 drops off
  assert.equal(c.proj.end.getDate(), 6); assert.equal(c.proj.missed, 8); assert.equal(c.proj.pto, 8); assert.ok(Math.abs(c.proj.rv - 8 / 144) < 1e-9);
  assert.match(html, /Projected for Fri, Nov 6: <span class="badge lv\d">5.56%/); assert.match(html, /The window then is Wed, May 6 to Fri, Nov 6/);
  assert.match(html, /By then 1 entry counted today drops off: Tue, May 5/);
  assert.ok(!breakdown({}, false, 'Sam Lee').html.includes('Projected'), 'only the agent sees Projected: not a manager or director looking at the record');
  assert.match(html, /don’t count yet/);
  assert.ok(!html.includes('2026-05-04')); assert.match(html, /&lt;Holiday&gt;/); assert.match(html, /not from published shifts/);
});
test('true metric keeps pre-planned time in its denominator', () => {
  const { html } = breakdown({}, true); assert.match(html, /Scheduled<\/span><span class="v">152 hrs/); assert.match(html, /<span class="v">10.53%/); assert.match(html, /not taken out/);
});
test('an old "count future-dated entries" setting is ignored: the Absent % never counts them', () => {
  const { c } = breakdown({ includeFuture: true }); assert.equal(c.active.length, 2); assert.equal(c.pto, 0); assert.ok(c.proj);
});
test('with nothing dated ahead, there is no Projected section and it equals the Absent %', () => {
  const end = new Date(2026, 10, 5), ctx = vm.createContext({ DEFAULTS: { weeks: 4, days: 5, hours: 8, months: 6 }, todayD: () => end, edate: (d, m) => new Date(d.getFullYear(), d.getMonth() + m, d.getDate()), holidaysBetween: () => [], parse: () => null, iso: (d) => d.toISOString().slice(0, 10), fallOff: (d) => new Date(9e12) });
  vm.runInContext(basics.slice(basics.indexOf('function calc('), basics.indexOf('// When will')), ctx);
  const c = ctx.calc({}, [{ date: '2026-10-01', cat: 'absent', hours: 8 }, { date: '2026-10-02', cat: 'planned', hours: 8 }]);
  assert.equal(c.future.length, 0); assert.equal(c.proj, null); assert.ok(Math.abs(c.rv - 8 / 152) < 1e-9);
});
test('a nonpositive denominator explains why it shows zero', () => {
  const { html } = breakdown({ weeks: 0 }); assert.match(html, /no scheduled hours left to divide by/);
});
test('the breakdown names the person a manager is looking at, and escapes it', () => {
  assert.match(breakdown().html, /How your attendance/);
  assert.match(breakdown({}, false, 'Sam <Lee>').html, /How Sam &lt;Lee&gt;’s attendance/);
  assert.match(breakdown().html, /Tue, May 5 to Thu, Nov 5/);
});
