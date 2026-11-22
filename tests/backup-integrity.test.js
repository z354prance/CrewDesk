'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');
function unpack(buffer) {
  const out = []; let pos = 0;
  while (pos + 512 <= buffer.length && buffer[pos]) {
    const name = buffer.subarray(pos, pos + 100).toString().split('\0')[0], size = parseInt(buffer.subarray(pos + 124, pos + 136).toString().replace(/\0.*$/, ''), 8);
    out.push({ name, offset: pos + 512, size, bytes: buffer.subarray(pos + 512, pos + 512 + size) }); pos += 512 + Math.ceil(size / 512) * 512;
  } return out;
}
test('downloaded backup has checksums and rejects damaged payloads before installing anything', async (t) => {
  const a = await startServer(), b = await startServer(); let restarted; t.after(async () => { if (restarted) await restarted.stop(); await a.stop(); await b.stop(); });
  const A = await seed(a.url), B = await seed(b.url); await A.tay.put('/api/teams/' + A.teams.A + '/modules', { files: true });
  const spaces = (await A.tay.get('/api/files')).json; const space = spaces.teams.find((s) => s.teamId === A.teams.A) || spaces.teams[0];
  assert.ok(space);
  const payload = Buffer.from('Original backup attachment');
  const uploaded = await A.tay.req('POST', '/api/files/space/' + space.id + '/upload?name=example.txt', payload, { 'Content-Type': 'application/octet-stream' }); assert.equal(uploaded.status, 200);
  const r = await fetch(a.url + '/api/admin/backup', { headers: { Cookie: A.admin.cookie } }); assert.equal(r.status, 200);
  const bytes = Buffer.from(await r.arrayBuffer()), entries = unpack(bytes), m = entries.find((e) => e.name === 'manifest.json'); assert.ok(m);
  const manifest = JSON.parse(m.bytes.toString()); assert.equal(manifest.formatVersion, 1); assert.equal(manifest.counts.users, 7);
  assert.equal(manifest.dependencies.encryptionKeyIncluded, false); assert.equal(manifest.dependencies.remoteFiles, 0);
  assert.ok(!entries.some((e) => /secret\.key/.test(e.name))); assert.ok(!JSON.stringify(manifest).includes('example.txt'));
  assert.equal(manifest.files.length, entries.length - 1);
  for (const item of manifest.files) { const e = entries.find((e) => e.name === item.path); assert.equal(e.size, item.size); assert.equal(crypto.createHash('sha256').update(e.bytes).digest('hex'), item.sha256); }
  const file = entries.find((e) => e.name.startsWith('files/')); assert.ok(file); bytes[file.offset] ^= 1;
  const restore = await B.admin.req('POST', '/api/admin/restore', bytes, { 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': Buffer.from('correcthorse1').toString('base64') });
  assert.equal(restore.status, 400); assert.match(restore.json.error, /missing or damaged/);
  assert.ok(!fs.existsSync(path.join(b.dir, file.name)), 'a rejected archive does not install its attachment');
  assert.ok(!fs.existsSync(path.join(b.dir, 'restore', 'pending.db'))); assert.equal((await B.admin.get('/api/me')).status, 200);
  bytes[file.offset] ^= 1; // put back the original bytes
  assert.equal((await B.admin.req('POST', '/api/admin/restore', bytes, { 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': Buffer.from('correcthorse1').toString('base64') })).status, 200);
  let exited = false; for (let i = 0; i < 100; i++) { try { await fetch(b.url + '/healthz'); } catch { exited = true; break; } await new Promise((r) => setTimeout(r, 20)); }
  assert.ok(exited, 'restore restarts the temporary server'); restarted = await startServer({ DATA_DIR: b.dir });
  const manager = await new Client(restarted.url).login('tay', A.PW);
  assert.equal((await manager.get('/api/files/node/' + uploaded.json.item.id + '/download')).text, payload.toString());
  fs.writeFileSync(path.join(a.dir, file.name), Buffer.alloc(payload.length, 120));
  const badDownload = await A.admin.get('/api/admin/backup'); assert.equal(badDownload.status, 409); assert.match(badDownload.json.error, /integrity/);

});
test('restore check detects missing pictures and same-size damaged files without exposing names', async (t) => {
  const s = await startServer(); t.after(() => s.stop()); const W = await seed(s.url);
  const day = new Date().toLocaleDateString('en-CA'), dir = path.join(s.dir, 'backups', day); fs.mkdirSync(path.join(dir, 'files'), { recursive: true }); fs.mkdirSync(path.join(dir, 'images'));
  const content = Buffer.from('healthy'), sha = crypto.createHash('sha256').update(content).digest('hex');
  const pic = Buffer.from('picture'), picsha = crypto.createHash('sha256').update(pic).digest('hex');
  const live = new DatabaseSync(path.join(s.dir, 'crewdesk.db'));
  live.prepare('INSERT INTO file_blobs(sha,size,local,remote,at) VALUES(?,?,1,0,?)').run(sha, content.length, Date.now());
  live.prepare("INSERT INTO note_images(scope,scope_id,mime,data,file,size,sha,created_at) VALUES('team',?,'image/png',X'',?,?,?,?)").run(W.teams.A, picsha + '.png', pic.length, picsha, Date.now());
  live.exec("VACUUM INTO '" + path.join(dir, 'crewdesk.db').replace(/'/g, "''") + "'"); live.close();
  fs.writeFileSync(path.join(dir, 'files', sha), content); fs.writeFileSync(path.join(dir, 'images', picsha + '.png'), pic);
  assert.equal((await W.admin.post('/api/admin/health/check')).json.ok, true);
  fs.writeFileSync(path.join(dir, 'files', sha), Buffer.from('damaged'));
  fs.unlinkSync(path.join(dir, 'images', picsha + '.png'));
  const r = (await W.admin.post('/api/admin/health/check')).json; assert.equal(r.ok, false); assert.match(r.problems.join(' '), /pictures are missing/); assert.match(r.problems.join(' '), /files failed/);
  assert.ok(!JSON.stringify(r).includes(sha)); assert.ok(!JSON.stringify(r).includes(picsha));
});

test('older archives without a manifest remain importable', async (t) => {
  const a = await startServer(), b = await startServer(); t.after(async () => { await a.stop(); await b.stop(); });
  const A = await seed(a.url), B = await seed(b.url);
  const r = await fetch(a.url + '/api/admin/backup', { headers: { Cookie: A.admin.cookie } });
  const bytes = Buffer.from(await r.arrayBuffer()), m = unpack(bytes).find((e) => e.name === 'manifest.json');
  const legacy = Buffer.concat([bytes.subarray(0, m.offset - 512), Buffer.alloc(1024)]);
  const result = await B.admin.req('POST', '/api/admin/restore', legacy, { 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': Buffer.from('correcthorse1').toString('base64') });
  assert.equal(result.status, 200);
});
test('manifest verification rejects invalid inventories and unexpected members', async (t) => {
  const os = require('node:os'), { verifyArchive } = require('../server/backup-integrity');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-manifest-'));
  t.after(() => { if (path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(dir, { recursive: true, force: true }); });
  const payload = Buffer.from('snapshot'), sha = crypto.createHash('sha256').update(payload).digest('hex');
  const base = { format: 'crewdesk-backup', formatVersion: 1, files: [{ path: 'crewdesk.db', size: payload.length, sha256: sha }] };
  async function check(manifest, extras = []) {
    const text = Buffer.from(typeof manifest === 'string' ? manifest : JSON.stringify(manifest)), file = path.join(dir, 'archive');
    fs.writeFileSync(file, Buffer.concat([payload, text]));
    return verifyArchive(file, [{ name: 'crewdesk.db', offset: 0, size: payload.length }, { name: 'manifest.json', offset: payload.length, size: text.length }, ...extras]);
  }
  assert.equal((await check(base)).formatVersion, 1);
  await assert.rejects(check({ ...base, formatVersion: 2 }), /not supported/);
  await assert.rejects(check('{broken'), /cannot be read/);
  await assert.rejects(check('null'), /not supported/);
  await assert.rejects(check({ ...base, files: [{ ...base.files[0], path: '../crewdesk.db' }] }), /inventory is invalid/);
  await assert.rejects(check({ ...base, files: [{ ...base.files[0], size: payload.length + 1 }] }), /missing or damaged/);
  await assert.rejects(check(base, [{ name: 'files/extra', offset: 0, size: 1 }]), /inventory does not match/);
  await assert.rejects(check({ ...base, files: [base.files[0], base.files[0]] }, [{ name: 'crewdesk.db', offset: 0, size: payload.length }]), /duplicate file paths/);
});
