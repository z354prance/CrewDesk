'use strict';
// Set to Offline (decided Nov 13): the team's manager, or a shadow with Read-write on Today, sets an agent who forgot to
// Offline from the time they actually went. History, builds and the agent's own pill follow; Undo puts it back.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

test('set an agent to Offline', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, sb = '/api/teams/' + A + '/status';
  const db = () => new DatabaseSync(path.join(srv.dir, 'crewdesk.db'));
  // moves someone's current status back in time, as if they'd picked it `min` minutes ago
  const backdate = (uid, min) => { const d = db(); try { const at = Date.now() - min * 60e3; d.prepare('UPDATE st_current SET since=? WHERE user_id=?').run(at, uid); d.prepare('UPDATE st_log SET from_at=? WHERE user_id=? AND to_at IS NULL').run(at, uid); return at; } finally { d.close(); } };
  const pick = async (c, name) => { const m = (await c.get('/api/status/me')).json; return (await c.put('/api/status/me', { typeId: m.types.find((x) => x.name === name).id })).json; };
  const off = (c, uid, at) => c.post(sb + '/people/' + uid + '/offline', at === undefined ? {} : { at });
  const person = async (c, name) => (await c.get(sb)).json.people.find((p) => p.name === name);

  await t.test('set up: Team status on, Lani on Available since 3 hours ago', async () => {
    assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { status: true })).status, 200);
    await pick(W.lani, 'Available'); await pick(W.jake, 'Available');
    backdate(W.ids.lani, 180);
    const p = await person(W.tay, 'Lani K'); assert.ok(p.force, 'the manager gets the button'); assert.strictEqual((await W.tay.get(sb)).json.canForce, true);
    assert.ok(!(await person(W.dina, 'Lani K')).force, 'never the director'); assert.ok(!(await person(W.jake, 'Lani K')).force, 'never another agent');
  });

  await t.test('who can: the manager only (never agents, the director, another manager or an admin)', async () => {
    for (const c of [W.jake, W.dina, W.max]) assert.strictEqual((await off(c, W.ids.lani)).status, 403);
    assert.ok([403, 404].includes((await off(W.admin, W.ids.lani)).status));
    assert.strictEqual((await off(W.tay, W.ids.olive)).status, 400, 'only agents on this team');
  });

  let fid, at;
  await t.test('from a past time: only between the start of their status and now', async () => {
    assert.match((await off(W.tay, W.ids.lani, Date.now() - 240 * 60e3)).json.error, /after they went on Available/);
    assert.match((await off(W.tay, W.ids.lani, Date.now() + 10 * 60e3)).json.error, /already happened/);
    at = Math.floor((Date.now() - 60 * 60e3) / 60e3) * 60e3;
    const r = await off(W.tay, W.ids.lani, at); assert.strictEqual(r.status, 200, r.text); fid = r.json.id; assert.strictEqual(r.json.at, at);
    assert.match((await off(W.tay, W.ids.lani)).json.error, /already Offline/);
    const me = (await W.lani.get('/api/status/me')).json.current;
    assert.strictEqual(me.base, 'offline'); assert.strictEqual(me.since, at); assert.strictEqual(me.forcedAt, at, 'the agent is told when');
    assert.strictEqual((await W.lani.post('/api/status/ping')).json.current.base, 'offline', 'her open page keeps her Offline');
    assert.strictEqual((await person(W.tay, 'Lani K')).forcedAt, at, 'the manager sees it was set');
    assert.strictEqual((await person(W.jake, 'Lani K')).forcedAt, undefined, 'teammates don’t');
  });

  await t.test('history counts her Offline from that time, with a line on the day', async () => {
    const h = (await W.tay.get(sb + '/history?range=day&person=' + W.ids.lani)).json, ts = h.types;
    const lani = h.people.find((p) => p.name === 'Lani K'), av = lani.by.find((x) => x.id === ts.find((y) => y.name === 'Available').id);
    assert.ok(Math.abs(av.ms - 120 * 60e3) < 2 * 60e3, 'two hours Available, not three');
    const f = h.days.flatMap((d) => d.forced); assert.strictEqual(f.length, 1); assert.strictEqual(f[0].by, 'Tay Rivers'); assert.strictEqual(f[0].at, at);
    const d = db(); try { const a = d.prepare("SELECT detail FROM audit WHERE action='status.set_offline'").all(); assert.strictEqual(a.length, 1); assert.doesNotMatch(String(a[0].detail), /Lani|lani/, 'no names in the audit log'); } finally { d.close(); }
  });

  await t.test('Undo puts her status back exactly; not once she’s changed it', async () => {
    assert.strictEqual((await W.jake.post(sb + '/forced/' + fid + '/undo')).status, 403);
    assert.strictEqual((await W.tay.post(sb + '/forced/' + fid + '/undo')).status, 200);
    const me = (await W.lani.get('/api/status/me')).json.current; assert.strictEqual(me.name, 'Available'); assert.ok(me.since < at - 100 * 60e3, 'since 3 hours ago again'); assert.strictEqual(me.forcedAt, undefined);
    assert.match((await W.tay.post(sb + '/forced/' + fid + '/undo')).json.error, /already been undone/);
    const r = await off(W.tay, W.ids.lani); assert.strictEqual(r.status, 200);
    await pick(W.lani, 'Available');
    assert.match((await W.tay.post(sb + '/forced/' + r.json.id + '/undo')).json.error, /changed their status/);
  });

  await t.test('Website builds pause from that time, and Undo takes the pause out', async () => {
    await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: true });
    const bb = '/api/teams/' + A + '/builds', id = (await W.jake.post(bb, { site: 'forgot.example', typeId: (await W.jake.get(bb)).json.types[0].id })).json.id;
    const d = db(); try { d.prepare('UPDATE wb_events SET at=? WHERE build_id=?').run(Date.now() - 90 * 60e3, id); } finally { d.close(); }
    backdate(W.ids.jake, 100);
    const r = await off(W.tay, W.ids.jake, Date.now() - 30 * 60e3); assert.strictEqual(r.status, 200, r.text);
    const ev = () => { const x = db(); try { return x.prepare("SELECT at, removed FROM wb_events WHERE build_id=? AND kind='pause'").all(id); } finally { x.close(); } };
    assert.strictEqual(ev().length, 1); assert.strictEqual(ev()[0].at, r.json.at, 'paused from the time picked');
    await W.tay.post(sb + '/forced/' + r.json.id + '/undo');
    assert.strictEqual(ev()[0].removed, 1, 'Undo takes the pause out');
  });

  await t.test('an earlier stretch: from when they went offline until a stop time, the last 7 days', async () => {
    // Lani: Available from 20 hours ago until 2 hours ago (left on overnight), Away since
    await pick(W.lani, 'Available'); await pick(W.lani, 'Away');
    const H = (h) => Math.floor((Date.now() - h * 3600e3) / 60e3) * 60e3;
    { const d = db(); try { const rs = d.prepare('SELECT id FROM st_log WHERE user_id=? ORDER BY id DESC LIMIT 2').all(W.ids.lani);
      d.prepare('UPDATE st_log SET from_at=?, to_at=? WHERE id=?').run(H(20), H(2), rs[1].id); d.prepare('UPDATE st_log SET from_at=? WHERE id=?').run(H(2), rs[0].id);
      d.prepare('DELETE FROM st_log WHERE user_id=? AND id NOT IN (?,?) AND COALESCE(to_at, 9e15)>?').run(W.ids.lani, rs[0].id, rs[1].id, H(20)); d.prepare('UPDATE st_current SET since=? WHERE user_id=?').run(H(2), W.ids.lani); } finally { d.close(); } }
    const bb = '/api/teams/' + A + '/builds', bid = (await W.lani.post(bb, { site: 'overnight.example', typeId: (await W.lani.get(bb)).json.types[0].id })).json.id;
    { const d = db(); try { d.prepare('UPDATE wb_events SET at=? WHERE build_id=?').run(H(19), bid); d.prepare("DELETE FROM wb_events WHERE build_id=? AND kind<>'start'").run(bid); } finally { d.close(); } }
    const pb = sb + '/people/' + W.ids.lani;
    for (const c of [W.jake, W.dina]) assert.strictEqual((await c.get(pb + '/offline-plan?at=' + H(18))).status, 403);
    const h0 = (await W.tay.get(sb + '/history?range=week&person=' + W.ids.lani)).json; assert.strictEqual(h0.canForce, true);
    assert.strictEqual((await W.dina.get(sb + '/history?range=week&person=' + W.ids.lani)).json.canForce, false, 'never the director');
    const p = (await W.tay.get(pb + '/offline-plan?at=' + H(18))).json;
    assert.strictEqual(p.until, H(2), 'stops at her next status change by default'); assert.strictEqual(p.why, 'change');
    assert.deepStrictEqual(p.replaced.map((r) => [r.name, r.from, r.to]), [['Available', H(18), H(2)]]);
    assert.deepStrictEqual(p.builds, { paused: 1, skipped: 0 });
    assert.match((await W.tay.post(pb + '/offline', { at: H(8 * 24), until: H(8 * 24 - 1) })).json.error, /last 7 days/);
    assert.match((await W.tay.post(pb + '/offline', { at: H(3), until: Date.now() + 3600e3 })).json.error, /already happened/);
    const r = await W.tay.post(pb + '/offline', { at: H(18), until: H(2) }); assert.strictEqual(r.status, 200, r.text);
    const seg = () => { const d = db(); try { return d.prepare('SELECT t.name, l.from_at, l.to_at FROM st_log l JOIN st_types t ON t.id=l.type_id WHERE l.user_id=? AND COALESCE(l.to_at, 9e15)>? ORDER BY l.from_at').all(W.ids.lani, H(21)).map((x) => [x.name, x.from_at, x.to_at]); } finally { d.close(); } };
    assert.deepStrictEqual(seg(), [['Available', H(20), H(18)], ['Offline', H(18), H(2)], ['Away', H(2), null]]);
    const me = (await W.lani.get('/api/status/me')).json.current; assert.strictEqual(me.name, 'Away', 'still on what she picked'); assert.strictEqual(me.forcedAt, undefined);
    const ev = () => { const d = db(); try { return d.prepare('SELECT kind, at, removed FROM wb_events WHERE build_id=? ORDER BY at, id').all(bid).map((x) => [x.kind, x.at, x.removed]); } finally { d.close(); } };
    assert.deepStrictEqual(ev(), [['start', H(19), 0], ['pause', H(18), 0], ['resume', H(2), 0]], 'the build stops counting for that stretch');
    // 18 hours back can be last week (on a Monday), so look at this week and the one before
    const f = (await Promise.all([0, 1].map((b) => W.tay.get(sb + '/history?range=week&back=' + b + '&person=' + W.ids.lani)))).flatMap((r) => r.json.days.flatMap((x) => x.forced)).find((x) => x.until);
    assert.deepStrictEqual([f.at, f.until, f.by], [H(18), H(2), 'Tay Rivers'], 'a line on the day');
    // Undo: back as it was
    assert.strictEqual((await W.tay.post(sb + '/forced/' + r.json.id + '/undo')).status, 200);
    assert.deepStrictEqual(seg(), [['Available', H(20), H(2)], ['Away', H(2), null]]);
    assert.deepStrictEqual(ev().map((x) => x[2]), [0, 1, 1], 'the pause and resume are taken out');
    assert.strictEqual((await W.lani.get('/api/status/me')).json.current.since, H(2));
  });

  await t.test('an earlier time they’re still on: Offline from then on; and with a schedule, it stops at the next shift', async () => {
    const H = (h) => Math.floor((Date.now() - h * 3600e3) / 60e3) * 60e3, pb = sb + '/people/' + W.ids.lani;
    const p = (await W.tay.get(pb + '/offline-plan?at=' + H(1))).json; assert.strictEqual(p.why, 'now');
    const r = await W.tay.post(pb + '/offline', { at: H(1), until: 'now' }); assert.strictEqual(r.status, 200, r.text);
    const me = (await W.lani.get('/api/status/me')).json.current; assert.strictEqual(me.base, 'offline'); assert.strictEqual(me.since, H(1)); assert.strictEqual(me.forcedAt, H(1));
    assert.strictEqual((await W.tay.post(sb + '/forced/' + r.json.id + '/undo')).status, 200);
    const back = (await W.lani.get('/api/status/me')).json.current; assert.strictEqual(back.name, 'Away'); assert.strictEqual(back.since, H(2));
    // Schedules on: her shift today starts at 8am, so a stretch from last night stops there
    await W.tay.put('/api/teams/' + A + '/modules', { schedules: true });
    const today = new Date(), day = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    await W.tay.put('/api/teams/' + A + '/schedule/day', { userId: W.ids.lani, day, start: 480, end: 1020, blocks: [] });
    await W.tay.post('/api/teams/' + A + '/schedule/publish', { week: day });
    const q8 = (await W.tay.get(pb + '/offline-plan?at=' + H(14))).json, eight = new Date(); eight.setHours(8, 0, 0, 0);
    assert.strictEqual(q8.why, 'shift'); assert.strictEqual(q8.until, eight.getTime());
  });

  await t.test('a shadow with Read-write on Today can; with Read, not', async () => {
    await pick(W.lani, 'Available');
    const sh = '/api/teams/' + A + '/shadow/' + W.ids.jake;
    assert.strictEqual((await W.tay.put(sh, { on: true, mods: { today: { level: 'read' } } })).status, 200);
    assert.strictEqual((await off(W.jake, W.ids.lani)).status, 403);
    assert.ok(!(await person(W.jake, 'Lani K')).force);
    assert.strictEqual((await W.tay.put(sh, { on: true, mods: { today: { level: 'write' } } })).status, 200);
    assert.ok((await person(W.jake, 'Lani K')).force);
    assert.match((await off(W.jake, W.ids.jake)).json.error, /your own status/, 'never their own');
    assert.strictEqual((await off(W.jake, W.ids.lani)).status, 200);
  });
});
