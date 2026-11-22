'use strict';
// Messages: who can talk to whom (the department; a team without one is its own circle; always on, no switch), direct and group chats, adding/removing/leaving with Undo, pins, 30-day removal, the live stream and catching up.
// Admins and directors never see chats they're not in, and the audit log never holds message text.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// read server-sent events from the stream until `until` returns true (or time runs out)
async function stream(c, url) {
  const ctl = new AbortController(), r = await fetch(url + '/api/messages/stream', { headers: { Cookie: c.cookie }, signal: ctl.signal });
  const events = [], reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = /^event: (.*)$/m.exec(chunk), data = /^data: (.*)$/m.exec(chunk); if (ev && data) events.push({ ev: ev[1], data: JSON.parse(data[1]) }); } } } catch {} })();
  return { status: r.status, type: r.headers.get('content-type'), events, close: () => ctl.abort(), async next(pred, ms = 3000) { const t0 = Date.now(); for (;;) { const e = events.find(pred); if (e) return e; if (Date.now() - t0 > ms) return null; await wait(25); } } };
}

test('messages', async (t) => {
  const srv = await startServer({ MSG_UNDO_MS: '1500' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, B = W.teams.B, id = W.ids;
  // a second department for team B, with its own director
  const c2 = await W.admin.post('/api/admin/users', { name: 'Remy Director', username: 'remy', role: 'director' });
  const remy = await new Client(srv.url).login('remy', c2.json.tempPassword); await remy.post('/api/me/password', { current: c2.json.tempPassword, password: W.PW }); id.remy = c2.json.id;
  const D2 = (await W.admin.post('/api/admin/departments', { name: 'Sales', directorId: id.remy })).json.id;
  await W.admin.patch('/api/teams/' + B, { departmentId: D2 });
  const people = async (c, term) => (await c.get('/api/messages/people?q=' + encodeURIComponent(term))).json;
  const send = (c, conv, body, nonce) => c.post('/api/messages/convs/' + conv + '/messages', { body, nonce });
  const open = async (c, conv) => (await c.get('/api/messages/convs/' + conv)).json;
  const list = async (c) => (await c.get('/api/messages')).json;

  await t.test('always on for everyone on a team, with no switch; never admins', async () => {
    for (const c of [W.lani, W.tay, W.dina, W.olive, W.max, remy]) assert.strictEqual((await list(c)).on, true);
    assert.ok(!(await W.tay.get('/api/teams/' + A + '/modules')).json.modules.some((x) => x.id === 'messages'), 'not a module');
    assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { messages: false })).status, 400);
    assert.strictEqual((await list(W.admin)).on, false, 'never admins');
    assert.strictEqual((await W.admin.get('/api/messages/stream')).status, 403);
    const n = await W.admin.post('/api/admin/users', { name: 'Nova New', username: 'nova', role: 'agent' });
    const nova = await new Client(srv.url).login('nova', n.json.tempPassword); await nova.post('/api/me/password', { current: n.json.tempPassword, password: W.PW });
    assert.strictEqual((await list(nova)).on, false, 'not on a team yet: nobody to message');
  });

  await t.test('the name picker only finds people in your department, and never lists everyone', async () => {
    assert.deepStrictEqual((await people(W.lani, 'j')).people, [], 'two letters at least');
    assert.deepStrictEqual((await people(W.lani, 'ja')).people.map((p) => p.name), ['Jake P']);
    assert.deepStrictEqual((await people(W.lani, 'di')).people.map((p) => p.name), ['Dina Director']);
    assert.deepStrictEqual((await people(W.lani, 'ol')).people, [], 'Olive is in another department');
    assert.deepStrictEqual((await people(W.lani, 'ad')).people, [], 'never admins');
    assert.deepStrictEqual((await people(W.olive, 'la')).people, [], 'different departments');
    assert.deepStrictEqual((await people(W.olive, 'ma')).people.map((p) => p.name), ['Max Manager']);
  });

  await t.test('a Team status dot only for people who can see that team’s board', async () => {
    const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: id.max })).json.id; await W.admin.patch('/api/teams/' + C, { departmentId: W.dept });
    const cc = await W.admin.post('/api/admin/users', { name: 'Cora C', username: 'cora', role: 'agent', teamId: C, createPerson: true });
    const cora = await new Client(srv.url).login('cora', cc.json.tempPassword); await cora.post('/api/me/password', { current: cc.json.tempPassword, password: W.PW });
    await W.tay.put('/api/teams/' + A + '/modules', { status: true });
    const ty = (await W.lani.get('/api/status/me')).json.types.find((x) => x.name === 'Available'); await W.lani.put('/api/status/me', { typeId: ty.id });
    assert.strictEqual((await people(W.jake, 'la')).people[0].status.name, 'Available', 'same team');
    const fromC = (await people(cora, 'la')).people; assert.strictEqual(fromC[0].name, 'Lani K', 'another team in the department can message her');
    assert.strictEqual(fromC[0].status, null, 'but never sees her status');
  });

  let dm;
  await t.test('a direct message, live on the other person’s stream', async () => {
    const s = await stream(W.jake, srv.url); t.after(() => s.close());
    assert.strictEqual(s.status, 200); assert.match(s.type, /text\/event-stream/);
    assert.ok(await s.next((e) => e.ev === 'hello'));
    assert.strictEqual((await W.lani.post('/api/messages/convs', { userIds: [id.olive] })).status, 400, 'not in your department');
    dm = (await W.lani.post('/api/messages/convs', { userIds: [id.jake] })).json.id;
    assert.strictEqual((await W.lani.post('/api/messages/convs', { userIds: [id.jake] })).json.id, dm, 'the same direct message again');
    assert.strictEqual((await W.jake.post('/api/messages/convs', { userIds: [id.lani] })).json.id, dm, 'from either side');
    const r = await send(W.lani, dm, '  Can you take the queue at 2pm?\n', 'n1'); assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.message.body, 'Can you take the queue at 2pm?');
    const e = await s.next((x) => x.ev === 'msg'); assert.ok(e, 'Jake gets it right away');
    assert.strictEqual(e.data.message.body, 'Can you take the queue at 2pm?'); assert.strictEqual(e.data.nonce, 'n1'); assert.strictEqual(e.data.message.mine, false);
    const jl = await list(W.jake); assert.strictEqual(jl.unread, 1); assert.strictEqual(jl.convs[0].name, 'Lani K');
    assert.strictEqual((await W.jake.get('/api/messages/unread')).json.unread, 1);
    await W.jake.post('/api/messages/convs/' + dm + '/read', { id: r.json.message.id });
    assert.strictEqual((await list(W.jake)).unread, 0);
    assert.strictEqual((await send(W.jake, dm, '   ')).status, 400);
    assert.strictEqual((await send(W.jake, dm, 'x'.repeat(4001))).status, 400);
  });

  await t.test('only the people in a chat see it: never directors, other managers or admins', async () => {
    for (const c of [W.dina, W.tay, W.olive, W.admin]) {
      assert.strictEqual((await c.get('/api/messages/convs/' + dm)).status, 403);
      assert.strictEqual((await send(c, dm, 'hi')).status, 403);
      assert.strictEqual((await c.get('/api/messages/convs/' + dm + '/changes?since=0')).status, 403);
    }
    assert.ok(!(await list(W.dina)).convs.some((c) => c.id === dm));
    const log = (await W.admin.get('/api/admin/audit')).text || '';
    assert.ok(!/queue at 2pm/.test(log) && !/msg\./.test(log), 'admins don’t see msg entries');
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(require('node:path').join(srv.dir, 'crewdesk.db'), { readOnly: true });
    const rows = db.prepare("SELECT action, detail FROM audit WHERE action LIKE 'msg.%'").all(); db.close();
    assert.ok(rows.length && rows.every((r) => !/queue|Lani|Jake/.test(r.detail)), 'the log holds the action only, never text or names');
  });

  await t.test('edit and delete your own, with Undo; catching up with changes', async () => {
    const d = await open(W.jake, dm), mine = d.messages.find((m) => m.mine === false), rev0 = d.rev;
    assert.strictEqual((await W.jake.patch('/api/messages/convs/' + dm + '/messages/' + mine.id, { body: 'nope' })).status, 403, 'not yours');
    assert.strictEqual((await W.jake.del('/api/messages/convs/' + dm + '/messages/' + mine.id)).status, 403);
    const own = (await send(W.jake, dm, 'Sure thing')).json.message;
    const ed = await W.jake.patch('/api/messages/convs/' + dm + '/messages/' + own.id, { body: 'Sure thing, 2pm works' }); assert.ok(ed.json.message.edited);
    assert.strictEqual((await W.jake.del('/api/messages/convs/' + dm + '/messages/' + own.id)).status, 200);
    let ch = (await W.lani.get('/api/messages/convs/' + dm + '/changes?since=' + rev0)).json;
    const tomb = ch.messages.find((m) => m.id === own.id); assert.ok(tomb.deleted); assert.strictEqual(tomb.body, '', 'a deleted message carries no text');
    assert.ok(!(await open(W.lani, dm)).messages.some((m) => m.id === own.id));
    assert.strictEqual((await W.jake.post('/api/messages/convs/' + dm + '/messages/' + own.id + '/restore')).status, 200);
    assert.strictEqual((await open(W.lani, dm)).messages.find((m) => m.id === own.id).body, 'Sure thing, 2pm works');
    ch = (await W.lani.get('/api/messages/convs/' + dm + '/changes?since=' + ch.rev)).json;
    assert.deepStrictEqual(ch.messages.map((m) => m.id), [own.id], 'exactly what changed since then');
  });

  let grp;
  await t.test('groups: anyone adds people, only the starter removes, new members only see what comes after', async () => {
    grp = (await W.lani.post('/api/messages/convs', { userIds: [id.jake, id.tay], title: 'Thursday handoff' })).json.id;
    await send(W.lani, grp, 'Before Dina joins');
    assert.strictEqual((await W.jake.post('/api/messages/convs/' + grp + '/members', { userIds: [id.olive] })).status, 400, 'only the department');
    assert.strictEqual((await W.jake.post('/api/messages/convs/' + grp + '/members', { userIds: [id.dina] })).status, 200, 'any member adds people');
    const dd = await open(W.dina, grp);
    assert.ok(!dd.messages.some((m) => m.body === 'Before Dina joins'), 'nothing from before she joined');
    assert.ok(dd.messages.some((m) => m.kind === 'sys' && m.body === 'Jake P added Dina Director'));
    assert.strictEqual(dd.conv.name, 'Thursday handoff');
    assert.strictEqual((await W.jake.del('/api/messages/convs/' + grp + '/members/' + id.tay)).status, 403, 'only the starter removes');
    assert.strictEqual((await W.lani.del('/api/messages/convs/' + grp + '/members/' + id.tay)).status, 200);
    for (const p of ['/api/messages/convs/' + grp, '/api/messages/convs/' + grp + '/changes?since=0']) assert.strictEqual((await W.tay.get(p)).status, 403, 'removed: nothing at all, old messages too');
    assert.strictEqual((await send(W.tay, grp, 'hi')).status, 403);
    assert.ok(!(await list(W.tay)).convs.some((c) => c.id === grp));
    assert.strictEqual((await W.jake.post('/api/messages/convs/' + grp + '/members/' + id.tay + '/restore')).status, 403, 'only the person who removed them undoes it');
    assert.strictEqual((await W.lani.post('/api/messages/convs/' + grp + '/members/' + id.tay + '/restore')).status, 200);
    assert.ok((await open(W.tay, grp)).messages.some((m) => m.body === 'Before Dina joins'), 'Undo puts them back as they were');
    assert.ok(!(await open(W.lani, grp)).messages.some((m) => m.kind === 'sys' && /removed/.test(m.body)), 'and the line goes');
    const big = (await W.admin.post('/api/admin/users', { name: 'Extra One', username: 'extra1', role: 'agent', teamId: A, createPerson: true })).json.id;
    assert.match((await W.lani.post('/api/messages/convs', { userIds: Array(12).fill(0).map((_, i) => big + i) })).json.error, /department|12/);
  });

  await t.test('the starter leaves: the longest-standing member takes over; Undo gives it back', async () => {
    assert.strictEqual((await W.lani.del('/api/messages/convs/' + grp + '/members/' + id.lani)).status, 200);
    let d = await open(W.jake, grp); assert.strictEqual(d.conv.owner, true, 'Jake joined next');
    assert.ok(d.messages.some((m) => m.body === 'Lani K left'));
    assert.strictEqual((await W.lani.get('/api/messages/convs/' + grp)).status, 403);
    assert.strictEqual((await W.lani.post('/api/messages/convs/' + grp + '/members/' + id.lani + '/restore')).status, 200);
    d = await open(W.lani, grp); assert.strictEqual(d.conv.owner, true);
    assert.ok(!d.messages.some((m) => m.kind === 'sys' && /left|can now remove/.test(m.body)));
  });

  await t.test('leaving a direct message hides it until the next message', async () => {
    assert.strictEqual((await W.lani.del('/api/messages/convs/' + dm + '/members/' + id.jake)).status, 400, 'no removing in a direct message');
    await W.lani.del('/api/messages/convs/' + dm + '/members/' + id.lani);
    assert.ok(!(await list(W.lani)).convs.some((c) => c.id === dm));
    await send(W.jake, dm, 'Back to you');
    const l = (await list(W.lani)).convs.find((c) => c.id === dm); assert.ok(l, 'it comes back');
    assert.ok((await open(W.lani, dm)).messages.some((m) => m.body === 'Sure thing, 2pm works'), 'with its history');
  });

  await t.test('pins: anyone in the chat pins; up to 50', async () => {
    const keep = (await send(W.jake, grp, 'Keep this: the escalation number')).json.message;
    assert.strictEqual((await W.tay.put('/api/messages/convs/' + grp + '/messages/' + keep.id + '/pin', { pinned: true })).status, 200);
    const p = (await open(W.dina, grp)).pins; assert.strictEqual(p.length, 1); assert.strictEqual(p[0].pinned.by, 'Tay Rivers');
    assert.strictEqual((await W.olive.put('/api/messages/convs/' + grp + '/messages/' + keep.id + '/pin', { pinned: true })).status, 403);
    for (let i = 0; i < 49; i++) { const m = (await send(W.jake, grp, 'pin ' + i)).json.message; await W.jake.put('/api/messages/convs/' + grp + '/messages/' + m.id + '/pin', { pinned: true }); }
    const extra = (await send(W.jake, grp, 'one too many')).json.message;
    assert.match((await W.jake.put('/api/messages/convs/' + grp + '/messages/' + extra.id + '/pin', { pinned: true })).json.error, /50/);
  });

  await t.test('Undo has a time limit, and a chat nobody is in goes', async () => {
    const g = (await W.jake.post('/api/messages/convs', { userIds: [id.lani, id.tay] })).json.id;
    for (const [c, u] of [[W.jake, id.jake], [W.lani, id.lani], [W.tay, id.tay]]) await c.del('/api/messages/convs/' + g + '/members/' + u);
    await wait(2500);
    assert.match((await W.tay.post('/api/messages/convs/' + g + '/members/' + id.tay + '/restore')).json.error || '', /too late|isn’t here|access/);
  });

});

test('messages older than 30 days are removed unless pinned', async (t) => {
  const srv = await startServer({ MSG_KEEP_MS: '2000' }); t.after(() => srv.stop());   // the test's "30 days"
  const W = await seed(srv.url);
  const dm = (await W.lani.post('/api/messages/convs', { userIds: [W.ids.jake] })).json.id, send = (b) => W.lani.post('/api/messages/convs/' + dm + '/messages', { body: b });
  const keep = (await send('Keep this: the escalation number')).json.message, gone = (await send('Old news')).json.message;
  await W.jake.put('/api/messages/convs/' + dm + '/messages/' + keep.id + '/pin', { pinned: true });
  await wait(3200);   // past it, and a sweep
  const d = (await W.jake.get('/api/messages/convs/' + dm)).json;
  assert.ok(d.messages.some((m) => m.id === keep.id), 'the pinned one stays');
  assert.ok(!d.messages.some((m) => m.id === gone.id), 'the rest goes');
  const r = await W.jake.put('/api/messages/convs/' + dm + '/messages/' + keep.id + '/pin', { pinned: false }); assert.strictEqual(r.json.old, true, 'the page warns it’ll be removed');
  await wait(1200);
  assert.ok(!(await W.jake.get('/api/messages/convs/' + dm)).json.messages.some((m) => m.id === keep.id), 'unpinned: removed on the next sweep');
});

test('team channels follow the team; @mentions have their own count', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, id = W.ids;
  const list = async (c) => (await c.get('/api/messages')).json, chan = async (c) => (await list(c)).convs.find((x) => x.kind === 'team' && x.team === A);
  const send = (c, conv, body) => c.post('/api/messages/convs/' + conv + '/messages', { body });

  let ch;
  await t.test('every team has one; its agents, manager and director are in it', async () => {
    ch = await chan(W.lani); assert.ok(ch, 'Lani sees Team A’s channel'); assert.strictEqual(ch.name, 'Team A');
    assert.deepStrictEqual(ch.members.map((p) => p.name).sort(), ['Dina Director', 'Jake P', 'Lani K', 'Tay Rivers']);
    for (const c of [W.jake, W.tay, W.dina]) assert.strictEqual((await chan(c)).id, ch.id);
    for (const c of [W.olive, W.max]) { assert.ok(!(await chan(c)), 'not other teams'); assert.strictEqual((await c.get('/api/messages/convs/' + ch.id)).status, 403); }
    assert.strictEqual((await W.admin.get('/api/messages/convs/' + ch.id)).status, 403, 'never admins');
    assert.ok((await list(W.olive)).convs.some((x) => x.kind === 'team' && x.team === W.teams.B), 'Team B has its own');
  });

  await t.test('nobody adds, removes, leaves or renames; only the manager and director pin', async () => {
    const base = '/api/messages/convs/' + ch.id;
    assert.strictEqual((await W.tay.post(base + '/members', { userIds: [id.olive] })).status, 400);
    assert.strictEqual((await W.tay.del(base + '/members/' + id.jake)).status, 400);
    assert.strictEqual((await W.lani.del(base + '/members/' + id.lani)).status, 400);
    assert.strictEqual((await W.tay.patch(base, { title: 'x' })).status, 400);
    const m = (await send(W.lani, ch.id, 'Morning, team')).json.message;
    assert.strictEqual((await W.lani.put(base + '/messages/' + m.id + '/pin', { pinned: true })).status, 403);
    assert.strictEqual((await W.tay.put(base + '/messages/' + m.id + '/pin', { pinned: true })).status, 200);
    assert.strictEqual((await W.dina.put(base + '/messages/' + m.id + '/pin', { pinned: false })).status, 200);
    assert.strictEqual((await chan(W.lani)).canPin, false); assert.strictEqual((await chan(W.tay)).canPin, true);
  });

  await t.test('moving to another team moves you between channels, right away', async () => {
    await send(W.tay, ch.id, 'Before Olive joins');
    assert.strictEqual((await W.admin.post('/api/people/' + id.olivePerson + '/move', { teamId: A })).status, 200);
    const oc = await chan(W.olive); assert.strictEqual(oc.id, ch.id, 'Olive is in Team A’s channel now');
    const d = (await W.olive.get('/api/messages/convs/' + ch.id)).json;
    assert.ok(!d.messages.some((m) => m.body === 'Before Olive joins'), 'only what comes after she joined');
    assert.ok(!(await list(W.olive)).convs.some((x) => x.team === W.teams.B), 'and out of Team B’s');
    assert.strictEqual((await W.admin.post('/api/people/' + id.laniPerson + '/move', { teamId: null })).status, 200);
    assert.strictEqual((await W.lani.get('/api/messages/convs/' + ch.id)).status, 403, 'off the team: out of the channel');
  });

  await t.test('@mentions: full name, or first name when it’s unique; counted until read', async () => {
    const m1 = (await send(W.tay, ch.id, 'Thanks @Jake P for the queue, and @olive too. Email jake@example.com.')).json.message;
    assert.deepStrictEqual(m1.mentions.map((x) => x.token).sort(), ['@Jake P', '@Olive']);
    let l = await list(W.jake); assert.strictEqual(l.mentions, 1); assert.strictEqual(l.convs.find((x) => x.id === ch.id).mentions, 1);
    assert.strictEqual((await W.jake.get('/api/messages/unread')).json.mentions, 1);
    assert.strictEqual((await list(W.dina)).mentions, 0);
    assert.deepStrictEqual((await send(W.tay, ch.id, '@Lani are you there?')).json.message.mentions, [], 'Lani isn’t in the channel any more');
    assert.deepStrictEqual((await send(W.tay, ch.id, 'cc @tay')).json.message.mentions, [], 'never yourself');
    await W.jake.post('/api/messages/convs/' + ch.id + '/read', { id: m1.id + 10 });
    assert.strictEqual((await list(W.jake)).mentions, 0);
    // editing a message changes who's mentioned
    const m2 = (await send(W.jake, ch.id, 'Can someone help?')).json.message;
    const e = await W.jake.patch('/api/messages/convs/' + ch.id + '/messages/' + m2.id, { body: 'Can someone help? @Dina' });
    assert.deepStrictEqual(e.json.message.mentions.map((x) => x.id), [id.dina]);
    assert.strictEqual((await list(W.dina)).mentions, 1);
    await W.jake.del('/api/messages/convs/' + ch.id + '/messages/' + m2.id);
    assert.strictEqual((await list(W.dina)).mentions, 0, 'a deleted message stops counting');
  });

  await t.test('mentions work in direct messages and groups too', async () => {
    const dm = (await W.jake.post('/api/messages/convs', { userIds: [id.tay] })).json.id;
    await send(W.jake, dm, 'hey @Tay');
    assert.strictEqual((await list(W.tay)).mentions, 1);
  });
});

test('reactions, muting, search and files from Files', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, id = W.ids;
  const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: id.max })).json.id; await W.admin.patch('/api/teams/' + C, { departmentId: W.dept });
  const cc = await W.admin.post('/api/admin/users', { name: 'Cora C', username: 'cora', role: 'agent', teamId: C, createPerson: true });
  const cora = await new Client(srv.url).login('cora', cc.json.tempPassword); await cora.post('/api/me/password', { current: cc.json.tempPassword, password: W.PW });
  const list = async (c) => (await c.get('/api/messages')).json, send = (c, conv, body, files) => c.post('/api/messages/convs/' + conv + '/messages', { body, files });
  const g = (await W.tay.post('/api/messages/convs', { userIds: [id.lani, cc.json.id] })).json.id;

  await t.test('icon reactions: on and off again, with who reacted', async () => {
    const m = (await send(W.tay, g, 'Queue is clear!')).json.message, url = '/api/messages/convs/' + g + '/messages/' + m.id + '/react';
    assert.strictEqual((await W.lani.put(url, { kind: 'rocket' })).status, 400, 'only the set icons');
    assert.strictEqual((await W.olive.put(url, { kind: 'like' })).status, 403);
    await W.lani.put(url, { kind: 'like' }); const r = (await cora.put(url, { kind: 'like' })).json.message;
    assert.deepStrictEqual(r.reactions, [{ kind: 'like', count: 2, mine: true, names: ['Lani K', 'Cora C'] }]);
    const again = (await W.lani.put(url, { kind: 'like' })).json.message; assert.strictEqual(again.reactions[0].count, 1, 'again takes it off');
  });

  await t.test('muting: no unread count, but an @mention still shows', async () => {
    await W.lani.put('/api/messages/convs/' + g + '/mute', { muted: true });
    await send(W.tay, g, 'Something minor');
    let l = await list(W.lani); assert.strictEqual(l.convs.find((c) => c.id === g).muted, true);
    assert.strictEqual(l.unread, 0, 'not in the total'); assert.ok(l.convs.find((c) => c.id === g).unread >= 1, 'still on the chat itself');
    assert.strictEqual((await W.lani.get('/api/messages/unread')).json.unread, 0);
    await send(W.tay, g, '@Lani this one matters');
    assert.strictEqual((await list(W.lani)).mentions, 1);
    await W.lani.put('/api/messages/convs/' + g + '/mute', { muted: false });
    assert.ok((await list(W.lani)).unread >= 2);
  });

  await t.test('search finds messages only in your own chats', async () => {
    const dm = (await W.jake.post('/api/messages/convs', { userIds: [id.tay] })).json.id;
    await send(W.jake, dm, 'The zebra account needs a callback');
    const s = async (c) => ((await c.get('/api/search?q=zebra')).json.groups.find((x) => x.kind === 'messages') || { items: [] }).items;
    assert.strictEqual((await s(W.tay))[0].where, 'Jake P'); assert.strictEqual((await s(W.jake))[0].conv, dm);
    for (const c of [W.lani, W.dina, W.admin, cora]) assert.deepStrictEqual(await s(c), [], 'not in the chat');
    await W.tay.post('/api/messages/convs/' + g + '/members', { userIds: [id.jake] });
    assert.ok(!(await s(W.jake)).some((x) => x.conv === g), 'nothing from before you joined');
  });

  await t.test('files from Files: only yours to attach, and named only for people who can open them', async () => {
    await W.tay.put('/api/teams/' + A + '/modules', { files: true });
    const sp = (await W.tay.get('/api/files')).json.teams.find((x) => x.team === A).id;
    const f = (await W.tay.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent('Escalations.txt'), Buffer.from('steps'), { 'Content-Type': 'application/octet-stream' })).json;
    const fid = (f.item || f).id; assert.ok(fid, 'uploaded');
    assert.strictEqual((await send(cora, g, 'mine?', [fid])).status, 400, 'Cora can’t open it, so she can’t attach it');
    const m = (await send(W.tay, g, '', [fid])).json.message; assert.strictEqual(m.files[0].name, 'Escalations.txt', 'a file on its own is fine');
    const seen = async (c) => (await c.get('/api/messages/convs/' + g)).json.messages.find((x) => x.id === m.id).files[0];
    assert.strictEqual((await seen(W.lani)).name, 'Escalations.txt', 'Team A sees its name');
    assert.deepStrictEqual(await seen(cora), { id: fid, hidden: true }, 'another team doesn’t, not even the name');
    assert.strictEqual((await cora.get('/api/files/node/' + fid + '/download')).status, 403);
    assert.strictEqual((await send(W.tay, g, 'too many', [fid, fid + 1, fid + 2, fid + 3, fid + 4, fid + 5])).status, 400);
  });
});
