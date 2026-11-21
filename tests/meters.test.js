'use strict';
// Server load on Admin › Health (crewdesk279): the container's CPU, memory and network from its control group (both
// layouts), with the container's own limits; admins only; nothing about anyone's data.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { startServer, seed } = require('./helpers');
const setup = require('../server/meters.js');
const GB = 1024 ** 3;

function fake(layout) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-')), w = (f, t) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); };
  const net = (rx, tx) => w('net', 'Inter-| Receive\n face |bytes\n    lo: 999 1 0 0 0 0 0 0 999 1 0 0 0 0 0 0\n  eth0: ' + rx + ' 5 0 0 0 0 0 0 ' + tx + ' 5 0 0 0 0 0 0\n');
  const set = (cpuUsec, memBytes) => {
    if (layout === 2) { w('cg/cpu.stat', 'usage_usec ' + cpuUsec + '\nuser_usec 1\n'); w('cg/memory.current', String(memBytes + 0.5 * GB)); w('cg/memory.stat', 'anon 1\ninactive_file ' + 0.5 * GB + '\n'); w('cg/memory.max', String(2 * GB)); w('cg/cpu.max', '150000 100000'); }
    else { w('cg/cpuacct/cpuacct.usage', String(cpuUsec * 1000)); w('cg/memory/memory.usage_in_bytes', String(memBytes + 0.25 * GB)); w('cg/memory/memory.stat', 'total_inactive_file ' + 0.25 * GB + '\n'); w('cg/memory/memory.limit_in_bytes', '9223372036854771712'); w('cg/cpu/cpu.cfs_quota_us', '-1'); w('cg/cpu/cpu.cfs_period_us', '100000'); }
  };
  return { root: path.join(d, 'cg'), procNet: path.join(d, 'net'), set, net };
}

test('cgroup v2: the container’s quota and memory limit', async () => {
  const f = fake(2); f.set(0, 1 * GB); f.net(1000, 500);
  const M = setup({ root: f.root, procNet: f.procNet, timer: false, hostMem: 16 * GB, hostCores: 4 });
  await new Promise((r) => setTimeout(r, 1000));
  f.set(750000, 1.5 * GB); f.net(1000 + 1e6, 500 + 2e5); M.sample();
  const i = M.info();
  assert.equal(i.source, 'cgroup2'); assert.equal(i.cores, 1.5); assert.equal(i.coresLimited, true);
  assert.deepEqual(i.memory, { used: 1.5 * GB, limit: 2 * GB, limited: true }, 'cache the kernel can drop isn’t counted');
  assert.ok(i.now.cpu > 35 && i.now.cpu <= 50, 'about 0.75 s of CPU in about a second, on 1.5 cores: ' + i.now.cpu);
  assert.ok(i.now.rx > 7e5 && i.now.rx <= 1e6 && i.now.tx > 1.4e5 && i.now.tx <= 2e5, 'loopback isn’t counted: ' + JSON.stringify(i.now));
  assert.equal(i.history.length, 1);
});

test('cgroup v1 with no limits: the machine’s cores and memory', () => {
  const f = fake(1); f.set(0, 3 * GB); f.net(0, 0);
  const M = setup({ root: f.root, procNet: f.procNet, timer: false, hostMem: 16 * GB, hostCores: 4 }); M.sample();
  const i = M.info();
  assert.equal(i.source, 'cgroup1'); assert.equal(i.cores, 4); assert.equal(i.coresLimited, false);
  assert.deepEqual(i.memory, { used: 3 * GB, limit: 16 * GB, limited: false });
});

test('no control group: this process and the machine', () => {
  const M = setup({ root: '/nonexistent-cg', procNet: '/nonexistent-net', timer: false }); M.sample();
  const i = M.info(); assert.equal(i.source, 'process'); assert.equal(i.net, false); assert.ok(i.memory.limit > 0);
});

test('admins only', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const r = await W.admin.get('/api/admin/health/load'); assert.equal(r.status, 200); assert.ok(r.json.memory.limit > 0); assert.ok(Array.isArray(r.json.history));
  for (const c of [W.tay, W.dina, W.lani]) assert.equal((await c.get('/api/admin/health/load')).status, 403);
});
