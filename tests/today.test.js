'use strict';
// Today for managers and directors: Right now, History and Settings on one page (Team status stays the agents' page).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'server', 'public', f), 'utf8');

test('leads reach status history and settings through Today; agents’ Today is the Team status page', () => {
  const main = pub('app-main.js'), at = main.indexOf('m(/^#\\/today'), src = at < 0 ? '' : main.slice(at + 2, main.indexOf('$/', at) + 2);
  assert.ok(src, 'Today has a route'); const re = new Function('return ' + src)();
  assert.deepEqual([...'#/today/3/history'.match(re)].slice(1), ['3', 'history']);
  assert.deepEqual([...'#/today/3/settings'.match(re)].slice(1), ['3', 'settings']);
  assert.deepEqual([...'#/today/3/wall'.match(re)].slice(1), ['3', 'wall']);
  assert.ok(pub('status.js').includes("if (lead && window.CDSCHED) { location.replace('#/today/'"), 'Team status sends leads to Today');
  assert.ok(pub('app-notes.js').includes("(N.status && N.status.length ? a('#/today', 'Today', 'today', 'activity') : '')"), 'one Today link for leads and agents');
  assert.ok(pub('schedules.js').includes("if (!ts.length && (S.nav.status || []).length) { location.replace('#/status'); return; }"), 'an agent’s Today opens their team’s status');
  const sch = pub('schedules.js');
  assert.ok(sch.includes("data-act=\"tdView\" data-v=\"cards\"") && sch.includes('window.CDSTATUS.boardHtml(st)'), 'a Cards / Table switch on Right now');
  assert.ok(sch.includes("' the ' + r.brk.lim + ' min limit'") && sch.includes("since ' + hm(wallZ(mz, r.p.since).min)"), 'the table says how long and how far over');
});
