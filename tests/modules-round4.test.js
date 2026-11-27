'use strict';
// Modules, Nov 22:
//  - Bulletin: must-read announcements (the poster sees who hasn't; Home lists them for whoever hasn't), posts that go up
//    later (only their writer sees them until then), and an archive of ended announcements
//  - Messages sent later: only the writer sees them waiting; they go out at their time, as the writer
//  - Website builds: a checklist per build type, an option the manager turns on; Complete waits for every step
//  - Crosstrain Matrix: a training plan (trainer and target date) on In training; leads only
//  - Outage board: a summary of a finished outage, an option; for the department's leads only
//  - Search everything looks inside Word, text and Markdown files, only among files the person can open
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path'), { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

// a minimal Word file: a zip holding word/document.xml (stored, not compressed)
function docx(text) {
  const zlib = require('node:zlib'), name = Buffer.from('word/document.xml'), body = Buffer.from('<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>' + text + '</w:t></w:r></w:p></w:body></w:document>');
  const crc = zlib.crc32(body) >>> 0, lh = Buffer.alloc(30), ch = Buffer.alloc(46), end = Buffer.alloc(22);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(body.length, 22); lh.writeUInt16LE(name.length, 26);
  ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(body.length, 24); ch.writeUInt16LE(name.length, 28);
  const cdOff = lh.length + name.length + body.length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(ch.length + name.length, 12); end.writeUInt32LE(cdOff, 16);
  return Buffer.concat([lh, name, body, ch, name, end]);
}
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };

test('modules: bulletin, send later, build checklists, training plans, outage summaries', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept;
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).run(...a); } finally { db.close(); } };
  const NOW = Date.now();

  await t.test('bulletin: must read, post later, the archive', async () => {
    const m = await W.tay.post('/api/bulletin', { kind: 'announce', scope: 't' + A, title: 'New refund rules', body: 'Read before your shift.', must: true });
    assert.equal(m.status, 200, m.text);
    assert.deepEqual((await W.jake.get('/api/bulletin/mustread')).json.posts.map((p) => p.title), ['New refund rules']);
    assert.deepEqual((await W.tay.get('/api/bulletin/mustread')).json.posts, [], 'not for the person who posted it');
    assert.deepEqual((await W.olive.get('/api/bulletin/mustread')).json.posts, [], 'not for another team');
    assert.equal((await W.admin.get('/api/bulletin/mustread')).status, 403);
    let mine = (await W.tay.get('/api/bulletin')).json.posts.find((p) => p.id === m.json.id);
    assert.equal(mine.must, true); assert.equal(mine.notRead, mine.readBy.length, 'nobody has read it yet');
    assert.equal((await W.jake.post('/api/bulletin/' + m.json.id + '/read')).status, 200);
    assert.deepEqual((await W.jake.get('/api/bulletin/mustread')).json.posts, []);
    mine = (await W.tay.get('/api/bulletin')).json.posts.find((p) => p.id === m.json.id); assert.equal(mine.notRead, mine.readBy.length - 1);
    assert.ok(!('notRead' in (await W.jake.get('/api/bulletin')).json.posts.find((p) => p.id === m.json.id)), 'agents don’t see who hasn’t read it');

    // later: only the writer sees it until its time
    assert.equal((await W.tay.post('/api/bulletin', { kind: 'announce', scope: 't' + A, title: 'Too soon', later: NOW + 10e3 })).status, 400);
    const l = await W.tay.post('/api/bulletin', { kind: 'poll', scope: 't' + A, title: 'Team lunch?', options: ['Tacos', 'Pizza'], later: NOW + 2 * 3600e3 });
    assert.equal(l.status, 200, l.text);
    assert.ok((await W.tay.get('/api/bulletin')).json.posts.find((p) => p.id === l.json.id).later, 'the writer sees it waiting');
    assert.ok(!(await W.jake.get('/api/bulletin')).json.posts.some((p) => p.id === l.json.id), 'nobody else does');
    assert.equal((await W.jake.put('/api/bulletin/' + l.json.id + '/vote', { choice: 0 })).status, 404);
    assert.equal((await W.dina.get('/api/bulletin')).json.posts.some((p) => p.id === l.json.id), false, 'not the director either');
    sql('UPDATE bl_posts SET publish_at=? WHERE id=?', NOW - 60e3, l.json.id);   // its time comes
    assert.ok((await W.jake.get('/api/bulletin')).json.posts.some((p) => p.id === l.json.id));
    assert.equal((await W.jake.put('/api/bulletin/' + l.json.id + '/vote', { choice: 0 })).status, 200);

    // the archive: an announcement past its end date
    const e = (await W.tay.post('/api/bulletin', { kind: 'announce', scope: 't' + A, title: 'Holiday hours', until: day(0) })).json.id;
    sql('UPDATE bl_posts SET until=? WHERE id=?', day(-3), e);
    assert.ok(!(await W.jake.get('/api/bulletin')).json.posts.some((p) => p.id === e), 'gone from the board');
    assert.deepEqual((await W.jake.get('/api/bulletin/archive')).json.posts.map((p) => p.title), ['Holiday hours']);
    assert.deepEqual((await W.olive.get('/api/bulletin/archive')).json.posts, [], 'another team’s archive is theirs');
    assert.equal((await W.admin.get('/api/bulletin/archive')).status, 403);
  });

  await t.test('messages sent later', async () => {
    const c = (await W.lani.post('/api/messages/convs', { userIds: [W.ids.jake] })).json.id, L = '/api/messages/convs/' + c + '/later';
    assert.equal((await W.lani.post(L, { body: 'Hi', at: NOW + 5e3 })).status, 400, 'at least a minute ahead');
    assert.equal((await W.lani.post(L, { body: 'Hi', at: NOW + 40 * 864e5 })).status, 400, 'within 30 days');
    const r = await W.lani.post(L, { body: 'Morning! Coverage swap is on.', at: NOW + 3600e3 }); assert.equal(r.status, 200, r.text);
    assert.equal(r.json.later.length, 1);
    assert.deepEqual((await W.jake.get(L)).json.later, [], 'only the writer sees it waiting');
    assert.ok(!(await W.jake.get('/api/messages/convs/' + c)).json.messages.some((x) => x.body === 'Morning! Coverage swap is on.'));
    assert.equal((await W.olive.get(L)).status, 403);
    assert.equal((await W.jake.del('/api/messages/later/' + r.json.later[0].id)).status, 404, 'only the writer cancels');
    sql('UPDATE msg_later SET send_at=? WHERE id=?', NOW - 1000, r.json.later[0].id);   // its time comes
    const got = (await W.jake.get('/api/messages/convs/' + c)).json.messages.find((x) => x.body === 'Morning! Coverage swap is on.');
    assert.ok(got, 'it went out'); assert.equal(got.by.id, W.ids.lani, 'as the writer');
    assert.deepEqual((await W.lani.get(L)).json.later, []);
    // cancel gives the text back
    const r2 = await W.lani.post(L, { body: 'Never mind', at: NOW + 7200e3 }), x = await W.lani.del('/api/messages/later/' + r2.json.later[0].id);
    assert.equal(x.json.body, 'Never mind'); assert.deepEqual(x.json.later, []);
  });

  await t.test('website builds: a checklist per type, when the manager turns it on', async () => {
    assert.equal((await W.dina.put('/api/teams/' + A + '/modules', { builds: true })).status, 200);
    const base = '/api/teams/' + A + '/builds', st = (await W.tay.get(base + '/settings')).json, typeId = st.types[0].id;
    assert.equal(st.checklists, false);
    assert.equal((await W.tay.patch(base + '/types/' + typeId, { steps: ['Check the forms', 'Test on a phone', 'Check the forms'] })).status, 400, 'each step worded once');
    assert.equal((await W.tay.patch(base + '/types/' + typeId, { steps: ['Check the forms', 'Test on a phone'] })).status, 200);
    for (const who of ['lani', 'dina']) assert.equal((await W[who].put(base + '/options', { checklists: true })).status, 403, who);
    const b = (await W.lani.post(base, { site: 'acme.com', typeId })).json.id, B = base + '/' + b;
    assert.equal((await W.lani.get(B)).json.steps, null, 'off: no checklist');
    assert.equal((await W.tay.put(base + '/options', { checklists: true })).status, 200);
    assert.equal((await W.tay.get(base + '/settings')).json.requireZip, false, 'the other option is left alone');
    assert.deepEqual((await W.lani.get(B)).json.steps.map((s) => [s.t, s.done]), [['Check the forms', false], ['Test on a phone', false]]);
    assert.match((await W.lani.post(B + '/complete')).json.error, /2 left/);
    assert.equal((await W.jake.post(B + '/steps/0', { done: true })).status, 403, 'another agent can’t');
    assert.equal((await W.lani.post(B + '/steps/0', { done: true })).status, 200);
    assert.equal((await W.tay.post(B + '/steps/1', { done: true })).status, 200, 'the manager can, while it’s in progress');
    assert.equal((await W.lani.post(B + '/steps/5', { done: true })).status, 400);
    assert.equal((await W.lani.post(B + '/complete')).status, 200);
  });

  await t.test('crosstrain: a training plan on In training, for the leads', async () => {
    const sk = (await W.tay.post('/api/crosstrain/' + D + '/skills', { name: 'Billing' })).json.id, P = '/api/crosstrain/skills/' + sk + '/people/' + W.ids.jakePerson;
    assert.match((await W.tay.put(P + '/plan', { trainer: W.ids.laniPerson, due: day(14) })).json.error, /In training first/);
    assert.equal((await W.tay.put(P, { level: 1 })).status, 200);
    for (const who of ['lani', 'jake', 'admin', 'max']) assert.ok([403, 404].includes((await W[who].put(P + '/plan', { due: day(14) })).status), who);
    assert.equal((await W.tay.put(P + '/plan', { trainer: W.ids.olivePerson, due: day(14) })).status, 400, 'a trainer from the department');
    const r = await W.tay.put(P + '/plan', { trainer: W.ids.laniPerson, due: day(-2) }); assert.equal(r.status, 200, r.text);
    assert.equal(r.json.level.plan.trainer, 'Lani K'); assert.equal(r.json.level.plan.overdue, true, 'past its target date');
    const lv = (await W.dina.get('/api/crosstrain')).json.depts[0].teams.find((x) => x.id === A).people.find((p) => p.id === W.ids.jakePerson).levels[sk];
    assert.equal(lv.plan.due, day(-2), 'the director sees it');
    // a shadow with the Crosstrain part sees levels but never plans
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + W.ids.lani, { on: true, mods: { crosstrain: { level: 'write' } } })).status, 200);
    const sh = (await W.lani.get('/api/crosstrain')).json.depts[0].teams[0].people.find((p) => p.id === W.ids.jakePerson).levels[sk];
    assert.equal(sh.level, 1); assert.ok(!('plan' in sh));
    assert.equal((await W.tay.put(P, { level: 2 })).status, 200);
    assert.equal((await W.tay.put(P, { level: 1 })).status, 200);
    assert.ok(!('plan' in (await W.tay.get('/api/crosstrain')).json.depts[0].teams.find((x) => x.id === A).people.find((p) => p.id === W.ids.jakePerson).levels[sk]), 'Trained ends the plan');
  });

  await t.test('bulletin: a knowledge check on a must-read', async () => {
    const post = (b) => W.tay.post('/api/bulletin', { kind: 'announce', scope: 't' + A, title: 'Chargebacks', body: 'How we handle them now.', must: true, ...b });
    const Q = [{ q: 'Who gets chargebacks?', options: ['Billing desk', 'Tier 1', 'Nobody'], correct: 0 }, { q: 'How fast?', options: ['Same day', 'Within 3 days'], correct: 1 }];
    assert.equal((await post({ quiz: [Q[0], Q[0], Q[0], Q[0]] })).status, 400, 'up to 3');
    assert.equal((await post({ quiz: [{ q: 'Only one?', options: ['Yes'], correct: 0 }] })).status, 400, '2 to 4 answers');
    assert.equal((await post({ quiz: [{ q: 'Which?', options: ['A', 'B'], correct: 2 }] })).status, 400, 'a right answer that exists');
    const plain = await W.tay.post('/api/bulletin', { kind: 'announce', scope: 't' + A, title: 'Not a must-read', quiz: Q });
    assert.ok(!('quiz' in (await W.jake.get('/api/bulletin')).json.posts.find((p) => p.id === plain.json.id)), 'only on a must-read');
    const m = await post({ quiz: Q }); assert.equal(m.status, 200, m.text); const id = m.json.id, url = '/api/bulletin/' + id;
    const seen = (await W.jake.get('/api/bulletin')).json.posts.find((p) => p.id === id);
    assert.deepEqual(seen.quiz, Q.map((x) => ({ q: x.q, options: x.options }))); assert.ok(!JSON.stringify(seen).includes('correct') && !('quizAnswers' in seen) && !('quizStats' in seen), 'never the answers');
    assert.match((await W.jake.post(url + '/read')).json.error, /Answer the questions/);
    assert.equal((await W.jake.post(url + '/answer', { answers: [0] })).status, 400, 'every question');
    assert.deepEqual((await W.jake.post(url + '/answer', { answers: [0, 0] })).json, { passed: false, wrong: [1] });
    assert.ok((await W.jake.get('/api/bulletin/mustread')).json.posts.some((p) => p.id === id), 'still to do');
    assert.deepEqual((await W.jake.post(url + '/answer', { answers: [0, 1] })).json, { passed: true, wrong: [] });
    assert.ok(!(await W.jake.get('/api/bulletin/mustread')).json.posts.some((p) => p.id === id)); assert.equal((await W.jake.get('/api/bulletin')).json.posts.find((p) => p.id === id).read, true);
    assert.equal((await W.lani.post(url + '/answer', { answers: [0, 1] })).json.passed, true);
    assert.equal((await W.olive.post(url + '/answer', { answers: [0, 1] })).status, 404, 'not another team');
    assert.equal((await W.tay.post(url + '/answer', { answers: [0, 1] })).status, 403, 'not the poster');
    const lead = (await W.tay.get('/api/bulletin')).json.posts.find((p) => p.id === id);
    assert.deepEqual(lead.quizStats, [{ right: 2, of: 2 }, { right: 1, of: 2 }], 'first tries'); assert.deepEqual(lead.quizAnswers, [0, 1]);
    assert.match((await W.tay.patch(url, { quiz: [Q[0]] })).json.error, /can’t change/);
    assert.equal((await W.tay.patch(url, { title: 'Chargebacks (updated)' })).status, 200, 'the rest can');
  });

  await t.test('search looks inside Word, PDF, text and Markdown files, only ones you can open', async () => {
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { files: true })).status, 200);
    const S = (await W.tay.get('/api/files')).json.teams.find((x) => x.team === A).id;
    const up = (c, sp, name, data) => c.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent(name), Buffer.from(data), { 'Content-Type': 'application/octet-stream' });
    assert.equal((await up(W.tay, S, 'Refunds.docx', docx('Refunds over two hundred need a lead &amp; a ticket number'))).status, 200);
    assert.equal((await up(W.tay, S, 'Phones.md', '# Phone tree\nPress 4 for the escalation queue.')).status, 200);
    const body = 'BT /F1 12 Tf 72 720 Td (Chargebacks go to the billing desk.) Tj ET';   // a PDF with plain text (server/pdftext.js)
    const pdfFile = '%PDF-1.4\n1 0 obj\n<< /Type /Page /Resources << /Font << /F1 2 0 R >> >> /Contents 3 0 R >>\nendobj\n2 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n3 0 obj\n<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n';
    assert.equal((await up(W.tay, S, 'Billing.pdf', pdfFile)).status, 200);
    const mine = (await W.olive.get('/api/files')).json;   // Olive's own My files: nobody else's
    const OS = mine.me && mine.me.id; if (OS) assert.equal((await up(W.olive, OS, 'Private.txt', 'escalation plan for Team B only')).status, 200);
    const find = async (c, term) => { for (let i = 0; i < 40; i++) { const g = (await c.get('/api/search?q=' + encodeURIComponent(term))).json.groups.find((x) => x.kind === 'fileText'); if (g) return g.items; await new Promise((r) => setTimeout(r, 100)); } return []; };
    const r = await find(W.jake, 'ticket number'); assert.deepEqual(r.map((x) => x.name), ['Refunds.docx']); assert.match(r[0].snippet, /lead & a ticket number/);
    assert.deepEqual((await find(W.jake, 'escalation')).map((x) => x.name), ['Phones.md'], 'not Olive’s private file');
    assert.deepEqual((await find(W.jake, 'billing desk')).map((x) => x.name), ['Billing.pdf'], 'PDFs too');
    assert.deepEqual((await find(W.olive, 'ticket number')), [], 'not another team’s files');
    const ad = (await W.admin.get('/api/search?q=escalation')).json.groups || []; assert.ok(!ad.some((x) => x.kind === 'fileText'), 'never admins');
  });

  await t.test('outage board: summaries of finished outages, for the leads', async () => {
    const base = '/api/outage/' + D;
    assert.equal((await W.tay.put(base + '/module', { on: true })).status, 200);
    const s = (await W.tay.post(base + '/services', { name: 'Hosting' })).json.service.id;
    assert.equal((await W.tay.post('/api/outage/services/' + s + '/set', { state: 'down', what: 'Sites are slow to load.' })).status, 200);
    assert.equal((await W.tay.post('/api/outage/services/' + s + '/set', { state: 'up', what: 'All back.' })).status, 200);
    const inc = (await W.tay.get(base)).json.history[0].id, S = '/api/outage/incidents/' + inc + '/summary';
    assert.equal((await W.tay.get(S)).status, 403, 'off by default');
    assert.equal((await W.jake.put(base + '/settings', { summaries: true })).status, 403);
    assert.equal((await W.tay.put(base + '/settings', { summaries: true })).status, 200);
    const r = await W.dina.get(S); assert.equal(r.status, 200, r.text);
    assert.equal(r.json.service, 'Hosting'); assert.equal(r.json.state, 'down'); assert.ok(r.json.updates.length >= 2);
    for (const who of ['jake', 'lani', 'olive', 'admin']) assert.ok([403, 404].includes((await W[who].get(S)).status), who);
    assert.equal((await W.jake.get(base)).json.summaries, undefined, 'agents aren’t told about it');
  });
});
