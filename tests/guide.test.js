'use strict';
// The User guide's text (server/public/guide.js): well-formed topics, and every "?" link on a page points at one that exists.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'server', 'public');
const box = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(pub, 'guide.js'), 'utf8'), box);
const G = box.window.CREWDESK_GUIDE, ROLES = ['agent', 'manager', 'director', 'admin'], NEEDS = ['dept', 'sso', 'signup', 'module:sharednotes', 'module:builds', 'module:status', 'module:schedules', 'module:metrics', 'module:mymetrics', 'module:messages', 'module:outage', 'module:commitments', 'module:tasks', 'feedback'];
const ids = new Set(G.topics.map((t) => t.id));

test('every topic is well formed', () => {
  assert.strictEqual(ids.size, G.topics.length, 'ids are unique');
  for (const t of G.topics) {
    assert.match(t.id, /^[a-z0-9-]+$/, t.id);
    assert.ok(G.areas.includes(t.area), t.id + ': area ' + t.area);
    assert.ok(t.roles.length && t.roles.every((r) => ROLES.includes(r)), t.id + ': roles');
    assert.ok((t.needs || []).every((n) => NEEDS.includes(n)), t.id + ': needs');
    assert.ok(t.title && t.intro && t.steps.length, t.id + ': title, intro and steps');
  }
  for (const n of G.news) assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(n.date) && n.roles.every((r) => ROLES.includes(r)) && n.text, 'news ' + n.text);
});

test('every role has a guide, and links inside it go somewhere', () => {
  for (const r of ROLES) assert.ok(G.topics.filter((t) => t.roles.includes(r) && !t.needs).length >= 5, r);
  const all = JSON.stringify(G.topics) + JSON.stringify(G.news);
  for (const m of all.matchAll(/\(#\/guide\/([a-z0-9-]+)\)/g)) assert.ok(ids.has(m[1]), 'link to ' + m[1]);
});

test('admins’ topics never describe team data as theirs', () => {
  for (const t of G.topics.filter((x) => x.roles.includes('admin') && x.area !== 'Running CrewDesk'))
    assert.ok(!['Attendance', 'Team notes', 'Department notes', '1x1s'].includes(t.area), t.id);
});

test('the "?" links on pages point at topics that exist', () => {
  const app = fs.readdirSync(pub).filter((f) => /^app(-[a-z]+)?\.js$/.test(f)).concat('files.js').map((f) => fs.readFileSync(path.join(pub, f), 'utf8')).join('\n');   // the front end's app*.js files
  const used = [...app.matchAll(/helpLink\(((?:[^()]|\([^()]*\))*)\)/g)].flatMap((m) => [...m[1].matchAll(/'([a-z0-9-]+)'/g)].map((x) => x[1]));
  assert.ok(used.length > 15, 'found the links');
  for (const id of used) assert.ok(ids.has(id), id);
});
