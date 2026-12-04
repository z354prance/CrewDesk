'use strict';
// Website builds: who turns it on, who sees what (in progress private, completed for the team, never other teams or admins),
// the clock and working hours, hand-offs and reassigns, the manager's timeline fixes, zips in Files, snapshots, search.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { startServer, seed } = require('./helpers');

// a stand-in for the snapshot helper: answers with a tiny JPEG
const JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
function fakeHelper() {
  const srv = http.createServer((req, res) => { if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true,"chrome":true}'); } req.resume(); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'image/jpeg', 'X-Title': 'Done' }); res.end(JPEG); }); });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port, close: () => srv.close() })));
}
const until = async (fn, ms = 5000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 100)); } };
const H = 3600e3;

test('website builds', async (t) => {
  const helper = await fakeHelper();
  const srv = await startServer({ SNAPSHOT_URL: helper.url }); t.after(() => { srv.stop(); helper.close(); });
  const W = await seed(srv.url), A = W.teams.A, B = W.teams.B, base = '/api/teams/' + A + '/builds';
  let b1, typeId;

  await t.test('an admin or the director turns it on, not the manager', async () => {
    assert.strictEqual((await W.lani.get(base)).status, 403);
    const m = (await W.tay.get('/api/teams/' + A + '/modules')).json.modules.find((x) => x.id === 'builds');
    assert.ok(m && m.locked && !m.on, 'the manager sees it locked');
    assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { builds: true })).status, 403);
    assert.strictEqual((await W.dina.put('/api/teams/' + A + '/modules', { builds: true })).status, 200);
    await W.dina.put('/api/teams/' + A + '/modules', { builds: false });
    assert.strictEqual((await W.tay.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: true })).status, 403);
    assert.strictEqual((await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: true })).status, 200);
    assert.strictEqual((await W.admin.get('/api/admin/teams/' + A + '/modules')).json.modules.find((m) => m.id === 'builds').on, true);
    // admins switch the team's other modules in Teams & access too, never Department files, and never what's needed
    const am = (await W.admin.get('/api/admin/teams/' + A + '/modules')).json.modules;
    assert.ok(am.some((m) => m.id === 'sharednotes') && !am.some((m) => m.id === 'deptfiles'));
    assert.ok(am.find((m) => m.id === 'files').locked, 'Files stays on while Website builds is');
    assert.strictEqual((await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'files', on: false })).status, 400);
    assert.strictEqual((await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'deptfiles', on: true })).status, 400);
    assert.strictEqual((await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'sharednotes', on: true })).status, 200);
    assert.ok((await W.tay.get('/api/teams/' + A + '/modules')).json.modules.find((m) => m.id === 'sharednotes').on, 'the manager sees it on');
    await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'sharednotes', on: false });
    assert.deepStrictEqual((await W.lani.get('/api/builds')).json.teams.map((x) => x.role), ['agent']);
    assert.deepStrictEqual((await W.olive.get('/api/builds')).json.teams, []);
  });

  await t.test('agents come from the team; the type list starts with the manager’s six', async () => {
    const r = (await W.lani.get(base)).json;
    assert.deepStrictEqual(r.types.map((x) => x.name), ['Paid Build', 'Starter Build', 'Paid Build Revisions', 'CARE Plan Edits', 'Courtesy Build', 'Courtesy Edits']);
    assert.deepStrictEqual(r.agents.map((a) => a.name), ['Jake P', 'Lani K']);
    typeId = r.types[0].id;
    for (const c of [W.admin, W.olive, W.max]) assert.strictEqual((await c.get(base)).status, 403);
  });

  await t.test('a build is a site link, a type and a note: no title', async () => {
    assert.match((await W.lani.post(base, { site: 'not a site', typeId })).json.error, /web address/);
    assert.match((await W.lani.post(base, { site: 'acme.com' })).json.error, /type/);
    assert.strictEqual((await W.tay.post(base, { site: 'acme.com', typeId })).status, 403, 'agents start builds');
    const r = await W.lani.post(base, { site: 'https://www.Acme-Plumbing.com/', typeId, note: 'Homepage plus 4 pages' }); assert.strictEqual(r.status, 200, r.text);
    b1 = r.json.id;
    const d = (await W.lani.get(base + '/' + b1)).json;
    assert.strictEqual(d.name, 'acme-plumbing.com'); assert.strictEqual(d.running, true); assert.strictEqual(d.type.name, 'Paid Build');
  });

  await t.test('in progress: only its agent, the manager and the director', async () => {
    assert.strictEqual((await W.jake.get(base + '/' + b1)).status, 403);
    assert.strictEqual((await W.jake.get(base)).json.builds.length, 0);
    assert.strictEqual((await W.tay.get(base)).json.builds.length, 1);
    assert.strictEqual((await W.dina.get(base + '/' + b1)).status, 200);
    assert.strictEqual((await W.dina.post(base + '/' + b1 + '/pause')).status, 403, 'directors read only');
    assert.strictEqual((await W.admin.get(base + '/' + b1)).status, 403);
    assert.strictEqual((await W.jake.get('/api/search?q=acme')).json.groups.length, 0, 'not in search either');
  });

  await t.test('pause and resume', async () => {
    assert.strictEqual((await W.lani.post(base + '/' + b1 + '/pause')).status, 200);
    assert.match((await W.lani.post(base + '/' + b1 + '/pause')).json.error, /already paused/);
    assert.strictEqual((await W.lani.get(base + '/' + b1)).json.running, false);
    assert.strictEqual((await W.lani.post(base + '/' + b1 + '/resume')).status, 200);
  });

  let BK = 3 * H;
  await t.test('working time counts only working hours', async () => {
    const all = Array(7).fill([0, 1440]);
    assert.strictEqual((await W.lani.put(base + '/hours', { userId: 0, days: all })).status, 403);
    assert.strictEqual((await W.tay.put(base + '/hours', { userId: 0, days: all })).status, 200);
    const d = (await W.tay.get(base + '/' + b1)).json, start = d.timeline.find((e) => e.kind === 'start');
    // the manager moves the start back 3 hours (less just after midnight: new hours count from today); about that much has run
    const mid = new Date(); mid.setHours(0, 0, 0, 0); BK = Math.min(3 * H, Date.now() - mid.getTime() - 5 * 60e3);
    assert.strictEqual((await W.tay.patch(base + '/' + b1 + '/timeline/' + start.id, { at: start.at - BK })).status, 200);
    let x = (await W.tay.get(base + '/' + b1)).json; assert.ok(Math.abs(x.workMs - BK) < 5 * 60e3, String(x.workMs));
    assert.ok(x.timeline.find((e) => e.kind === 'start').edited, 'the edit is marked');
    assert.ok((await W.lani.get(base + '/' + b1)).json.timeline.find((e) => e.kind === 'start').edited, 'and the agent sees it');
    // a schedule with no working hours at all: no time counts
    await W.tay.put(base + '/hours', { userId: W.ids.lani, days: Array(7).fill(null) });
    x = (await W.tay.get(base + '/' + b1)).json; assert.strictEqual(x.workMs, 0);
    await W.tay.put(base + '/hours', { userId: W.ids.lani, days: null });   // back to the team's
    x = (await W.tay.get(base + '/' + b1)).json; assert.ok(x.workMs > BK * 2 / 3);
    // the manager adds a forgotten pause: a third of it off
    const s = x.timeline.find((e) => e.kind === 'start').at;
    assert.strictEqual((await W.tay.post(base + '/' + b1 + '/timeline', { pauseAt: s + BK / 3, resumeAt: s + 2 * BK / 3 })).status, 200);
    x = (await W.tay.get(base + '/' + b1)).json; assert.ok(Math.abs(x.workMs - 2 * BK / 3) < 5 * 60e3, String(x.workMs));
    // out of order is refused; agents can't fix times; undo puts it back
    assert.match((await W.tay.post(base + '/' + b1 + '/timeline', { pauseAt: s + BK / 2 })).json.error, /out of order/);
    const added = x.timeline.find((e) => e.added && e.kind === 'pause');
    assert.strictEqual((await W.lani.post(base + '/' + b1 + '/timeline/' + added.id + '/undo')).status, 403);
    assert.strictEqual((await W.tay.post(base + '/' + b1 + '/timeline/' + added.id + '/undo')).status, 200, 'its resume goes with it');
    x = (await W.tay.get(base + '/' + b1)).json; assert.ok(Math.abs(x.workMs - BK) < 5 * 60e3);
  });

  await t.test('a hand-off: the first agent loses it, the new one gets a note on Home', async () => {
    assert.match((await W.lani.post(base + '/' + b1 + '/handoff', { toId: W.ids.jake })).json.error, /why/);
    assert.match((await W.lani.post(base + '/' + b1 + '/handoff', { toId: W.ids.olive, reason: 'out sick' })).json.error, /agent on this team/);
    assert.strictEqual((await W.lani.post(base + '/' + b1 + '/handoff', { toId: W.ids.jake, reason: 'out sick tomorrow' })).status, 200);
    assert.strictEqual((await W.lani.get(base + '/' + b1)).status, 403);
    const d = (await W.jake.get(base + '/' + b1)).json; assert.strictEqual(d.running, false, 'the clock waits for the new agent');
    const n = (await W.jake.get('/api/builds/notices')).json.handed; assert.strictEqual(n.length, 1); assert.strictEqual(n[0].from, 'Lani K'); assert.strictEqual(n[0].reason, 'out sick tomorrow');
    await W.jake.post('/api/builds/notices/seen', { ids: [n[0].id] }); assert.strictEqual((await W.jake.get('/api/builds/notices')).json.handed.length, 0);
    await W.jake.post(base + '/' + b1 + '/resume');
    const per = (await W.tay.get(base + '/' + b1)).json.perAgent; assert.ok(per.find((p) => p.name === 'Lani K').ms > BK * 2 / 3);
  });

  await t.test('the manager reassigns', async () => {
    assert.strictEqual((await W.jake.post(base + '/' + b1 + '/reassign', { toId: W.ids.lani })).status, 403);
    assert.strictEqual((await W.tay.post(base + '/' + b1 + '/reassign', { toId: W.ids.lani })).status, 200);
    assert.strictEqual((await W.jake.get(base + '/' + b1)).status, 403);
    await W.lani.post(base + '/' + b1 + '/resume');
    assert.strictEqual((await W.tay.get(base + '/dashboard')).json.moves.length, 2);
  });

  await t.test('zips go into Team files, managers only; the build’s agent downloads them', async () => {
    assert.strictEqual((await W.lani.get(base + '/' + b1)).json.can.attach, true, 'Files came on with Website builds');
    const files = (await W.tay.get('/api/teams/' + A + '/modules')).json.modules.find((m) => m.id === 'files'); assert.ok(files.on && files.locked);
    assert.match((await W.tay.put('/api/teams/' + A + '/modules', { files: false })).json.error, /stays on/);
    const up = await W.lani.req('POST', base + '/' + b1 + '/files?name=acme-site.zip', Buffer.from('PK zip bytes'), { 'Content-Type': 'application/octet-stream' });
    assert.strictEqual(up.status, 200, up.text);
    const fid = up.json.file.id;
    assert.strictEqual((await W.lani.get(base + '/' + b1 + '/files/' + fid)).text, 'PK zip bytes');
    assert.strictEqual((await W.jake.get(base + '/' + b1 + '/files/' + fid)).status, 403, 'not while it’s in progress');
    // in Files: Website builds / acme-plumbing.com, which agents don't see
    assert.strictEqual((await W.jake.get('/api/files/node/' + fid + '/download')).status, 403);
    assert.strictEqual((await W.tay.get('/api/files/node/' + fid + '/download')).text, 'PK zip bytes');
    const again = await W.lani.req('POST', base + '/' + b1 + '/files?name=acme-site.zip', Buffer.from('PK zip bytes v2'), { 'Content-Type': 'application/octet-stream' });
    assert.strictEqual(again.json.file.replaced, true, 'the same name keeps the old one as a version');
  });

  let fileId;
  await t.test('complete: a snapshot is taken, and the whole team sees it in the library', async () => {
    assert.strictEqual((await W.jake.post(base + '/' + b1 + '/complete')).status, 403);
    assert.strictEqual((await W.lani.post(base + '/' + b1 + '/complete')).status, 200);
    await until(async () => (await W.lani.get(base + '/' + b1)).json.snapshot.state === 'ok');
    const img = await W.jake.req('GET', base + '/' + b1 + '/snapshot'); assert.strictEqual(img.headers.get('content-type'), 'image/jpeg');
    // the picture of a finished build doesn't change
    assert.strictEqual((await W.lani.get(base + '/' + b1)).json.can.snapshot, false);
    assert.match((await W.tay.post(base + '/' + b1 + '/snapshot')).json.error, /can’t be changed/);
    assert.match((await W.lani.req('POST', base + '/' + b1 + '/screenshot', JPEG, { 'Content-Type': 'application/octet-stream' })).json.error, /can’t be changed/);
    const lib = (await W.jake.get(base + '?view=done')).json; assert.strictEqual(lib.builds.length, 1); assert.strictEqual(lib.builds[0].name, 'acme-plumbing.com');
    assert.strictEqual((await W.jake.get(base + '?view=done&q=homepage')).json.builds.length, 1, 'by note');
    assert.strictEqual((await W.jake.get(base + '?view=done&q=Lani')).json.builds.length, 1, 'by agent');
    assert.strictEqual((await W.jake.get(base + '?view=done&q=zzz')).json.builds.length, 0);
    const d = (await W.jake.get(base + '/' + b1)).json; fileId = d.files[0].id;
    assert.strictEqual((await W.jake.get(base + '/' + b1 + '/files/' + fileId)).text, 'PK zip bytes v2', 'download only, once complete');
    assert.strictEqual(d.can.edit, false);
    // a forgotten zip: whoever finished the build attaches it without reopening; the build stays done
    assert.strictEqual((await W.lani.get(base + '/' + b1)).json.can.attach, true); assert.strictEqual(d.can.attach, false, 'not another agent');
    assert.strictEqual((await W.jake.req('POST', base + '/' + b1 + '/files?name=late.zip', Buffer.from('PK'), { 'Content-Type': 'application/octet-stream' })).status, 403);
    assert.strictEqual((await W.lani.req('POST', base + '/' + b1 + '/files?name=late.zip', Buffer.from('PK late'), { 'Content-Type': 'application/octet-stream' })).status, 200);
    const late = (await W.lani.get(base + '/' + b1)).json; assert.strictEqual(late.status, 'done'); assert.ok(late.files.some((f) => f.name === 'late.zip'));
    assert.strictEqual((await W.lani.post(base + '/' + b1 + '/pause')).status, 403);
    assert.strictEqual((await W.olive.get(base + '/' + b1)).status, 403);
    assert.strictEqual((await W.admin.get(base + '/' + b1 + '/snapshot')).status, 403);
    const s = (await W.jake.get('/api/search?q=acme')).json.groups.find((g) => g.kind === 'builds'); assert.ok(s && s.items.length === 1);
    assert.strictEqual((await W.olive.get('/api/search?q=acme')).json.groups.length, 0);
  });

  await t.test('the same site again links to its history', async () => {
    const m = (await W.jake.get(base + '/match?site=http://acme-plumbing.com')).json;
    assert.strictEqual(m.name, 'acme-plumbing.com'); assert.strictEqual(m.earlier.length, 1);
    const r = await W.jake.post(base, { site: 'acme-plumbing.com', typeId: (await W.jake.get(base)).json.types[2].id, linkId: m.earlier[0].id });
    const d = (await W.jake.get(base + '/' + r.json.id)).json; assert.strictEqual(d.link.id, b1); assert.strictEqual(d.history.length, 1);
    await W.jake.post(base + '/' + r.json.id + '/complete');
    // reopen: a new build linked to the original, which stays as it was
    const ro = await W.lani.post(base + '/' + b1 + '/reopen', {}); assert.strictEqual(ro.status, 200);
    const rd = (await W.lani.get(base + '/' + ro.json.id)).json; assert.strictEqual(rd.reopened, true); assert.strictEqual(rd.link.id, b1);
    assert.strictEqual((await W.lani.get(base + '/' + b1)).json.status, 'done');
    assert.strictEqual((await W.tay.get(base + '/dashboard')).json.team.reopens, 1);
  });

  await t.test('the dashboard: managers and directors only', async () => {
    assert.strictEqual((await W.lani.get(base + '/dashboard')).status, 403);
    const d = (await W.dina.get(base + '/dashboard')).json;
    assert.strictEqual(d.team.month, 2); assert.ok(d.team.avgMs > 0);
    const lani = d.agents.find((a) => a.name === 'Lani K'); assert.strictEqual(lani.month, 1); assert.strictEqual(lani.reopens, 1);
    assert.ok(d.byType.length >= 1); assert.strictEqual(d.now.length, 1);
  });

  await t.test('an agent who leaves the team: the clock stops and the build needs an agent', async () => {
    const r = await W.jake.post(base, { site: 'beta-bakery.com', typeId });
    assert.strictEqual((await W.admin.post('/api/people/' + W.ids.jakePerson + '/move', { teamId: B })).status, 200);
    const d = (await W.tay.get(base + '/' + r.json.id)).json;
    assert.strictEqual(d.needsAgent, true); assert.strictEqual(d.running, false);
    assert.strictEqual((await W.tay.get('/api/builds/notices')).json.waiting[0].count, 1);
    assert.strictEqual((await W.jake.get(base + '/' + r.json.id)).status, 403);
    assert.strictEqual((await W.jake.get(base + '?view=done')).status, 403, 'not on the team any more');
    assert.strictEqual((await W.tay.post(base + '/' + r.json.id + '/reassign', { toId: W.ids.lani })).status, 200);
    assert.strictEqual((await W.tay.get(base + '/dashboard')).json.agents.find((a) => a.name === 'Jake P').month, 1, 'what they finished stays theirs');
  });

  await t.test('types: the manager renames and retires; a retired type stays on old builds', async () => {
    const add = await W.tay.post(base + '/types', { name: 'Rush Build' }); assert.strictEqual(add.status, 200);
    assert.match((await W.tay.post(base + '/types', { name: 'rush build' })).json.error, /already/);
    assert.strictEqual((await W.lani.post(base + '/types', { name: 'X' })).status, 403);
    await W.tay.patch(base + '/types/' + typeId, { retired: true });
    assert.match((await W.lani.post(base, { site: 'gamma.com', typeId })).json.error, /type/);
    assert.strictEqual((await W.lani.get(base + '/' + b1)).json.type.name, 'Paid Build');
  });

  await t.test('the manager can ask for a zip before a build is completed', async () => {
    assert.strictEqual((await W.lani.put(base + '/options', { requireZip: true })).status, 403);
    assert.strictEqual((await W.tay.put(base + '/options', { requireZip: true })).json.requireZip, true);
    const ty = (await W.lani.get(base)).json.types.find((x) => !x.retired).id, r = await W.lani.post(base, { site: 'delta-dental.com', typeId: ty });
    assert.strictEqual((await W.lani.get(base + '/' + r.json.id)).json.requireZip, true);
    assert.match((await W.lani.post(base + '/' + r.json.id + '/complete')).json.error, /zip/);
    await W.lani.req('POST', base + '/' + r.json.id + '/files?name=delta.zip', Buffer.from('PK'), { 'Content-Type': 'application/octet-stream' });
    assert.strictEqual((await W.lani.post(base + '/' + r.json.id + '/complete')).status, 200);
    await W.tay.put(base + '/options', { requireZip: false });
  });

  await t.test('turned off: hidden, kept', async () => {
    await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: false });
    assert.strictEqual((await W.lani.get(base)).status, 403);
    assert.deepStrictEqual((await W.lani.get('/api/builds')).json.teams, []);
    await W.dina.put('/api/teams/' + A + '/modules', { builds: true });
    assert.strictEqual((await W.lani.get(base + '?view=done')).json.builds.length, 3);
  });

  await t.test('team backups carry builds, for the team’s manager and director only', async () => {
    const file = await W.tay.get('/api/teams/' + A + '/backup?parts=builds'); assert.strictEqual(file.status, 200);
    const data = file.json; assert.ok(data.builds && data.builds.builds.length >= 4, 'every build');
    const acme = data.builds.builds.find((b) => b.site_key === 'acme-plumbing.com' && !b.reopened);
    assert.ok(acme.snapshot && acme.snapshot.data, 'with its picture'); assert.ok(acme.events.some((e) => e.kind === 'handoff' && e.reason === 'out sick tomorrow'));
    assert.ok(data.builds.types.some((x) => x.name === 'Rush Build'));
    assert.ok((await W.dina.get('/api/teams/' + A + '/backup?parts=builds')).json.builds, 'the director gets them too');
    // a manager the team is shared with in full gets no builds
    await W.admin.patch('/api/teams/' + B, { departmentId: W.dept });
    assert.strictEqual((await W.tay.post('/api/teams/' + A + '/shares', { userId: W.ids.max, level: 'full' })).status, 200);
    const shared = await W.max.get('/api/teams/' + A + '/backup?parts=attendance,builds'); assert.strictEqual(shared.status, 200); assert.strictEqual(shared.json.builds, undefined);
    // restored on another CrewDesk: added once, people matched by username, links and pictures kept
    const srv2 = await startServer(); t.after(() => srv2.stop()); const W2 = await seed(srv2.url), A2 = W2.teams.A;
    await W2.admin.put('/api/admin/teams/' + A2 + '/modules', { module: 'builds', on: true });
    const body = JSON.stringify(data), send = (c, dry) => c.req('POST', '/api/teams/' + A2 + '/backup?parts=builds&dry=' + (dry ? 1 : 0), body, { 'Content-Type': 'text/plain' });
    const dry = (await send(W2.tay, true)).json; assert.strictEqual(dry.builds.add, data.builds.builds.length); assert.strictEqual(dry.builds.allowed, true);
    assert.strictEqual((await send(W2.max, true)).status, 403);
    await send(W2.tay, false);
    const lib = (await W2.jake.get('/api/teams/' + A2 + '/builds?view=done')).json.builds, a2 = lib.find((b) => b.name === 'acme-plumbing.com' && b.type.name === 'Paid Build');
    assert.ok(a2 && a2.snapshot.has); assert.strictEqual(a2.completedBy, 'Lani K');
    const d2 = (await W2.lani.get('/api/teams/' + A2 + '/builds/' + a2.id)).json; assert.ok(d2.history.length >= 2); assert.ok(d2.timeline.some((e) => e.kind === 'handoff'));
    assert.ok((await W2.tay.get('/api/teams/' + A2 + '/builds/settings')).json.types.some((x) => x.name === 'Rush Build'));
    assert.strictEqual((await send(W2.tay, true)).json.builds.add, 0, 'nothing twice');
  });

  await t.test('the admin’s log never shows builds', async () => {
    const r = (await W.admin.get('/api/admin/audit')).json; assert.ok(r.history.length);
    assert.ok(!JSON.stringify(r.history).includes('builds.'));
  });
});
