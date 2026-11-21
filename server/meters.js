'use strict';
// Server load for Admin › Health (crewdesk279): CPU, memory and network, sampled every 5 seconds, the last 15 minutes kept
// in memory (nothing written to disk). In a container (Docker, Kubernetes) it reads the container's own numbers from its
// control group, so ClamAV and the snapshot helper running beside the app count too, and the limits are the container's.
// Both cgroup layouts are read (v2, and the older v1); outside a container it falls back to this process and the machine.
// Network is every interface but loopback in /proc/net/dev (the container's own when it has its own network).
const fs = require('node:fs'), os = require('node:os');

// (opts.root and opts.procNet point it at stand-in files, for the tests; opts.timer false = no sampling of its own)
module.exports = function setupMeters(opts = {}) {
  const EVERY = 5e3, KEEP = 180;   // 15 minutes
  const ROOT = opts.root || '/sys/fs/cgroup', NETDEV = opts.procNet || '/proc/net/dev';
  const read = (p) => { try { return fs.readFileSync(p.replace(/^\/sys\/fs\/cgroup/, ROOT).replace(/^\/proc\/net\/dev$/, NETDEV), 'utf8').trim(); } catch { return null; } };
  const num = (s) => (s == null || s === '' || !isFinite(+s) ? null : +s);
  const statOf = (p) => { const o = {}; for (const l of (read(p) || '').split('\n')) { const [k, v] = l.split(/\s+/); if (k) o[k] = +v; } return o; };
  const hostMem = opts.hostMem || os.totalmem(), hostCores = opts.hostCores || (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);
  const V2 = read('/sys/fs/cgroup/cpu.stat') != null && read('/sys/fs/cgroup/memory.current') != null;
  const V1 = !V2 && read('/sys/fs/cgroup/cpuacct/cpuacct.usage') != null && read('/sys/fs/cgroup/memory/memory.usage_in_bytes') != null;
  const source = V2 ? 'cgroup2' : V1 ? 'cgroup1' : 'process';

  const cpuUsec = () => {   // CPU time used so far, in microseconds
    if (V2) return statOf('/sys/fs/cgroup/cpu.stat').usage_usec || 0;
    if (V1) return (num(read('/sys/fs/cgroup/cpuacct/cpuacct.usage')) || 0) / 1000;
    const u = process.cpuUsage(); return u.user + u.system;
  };
  const cores = () => {   // how many cores' worth this may use: the container's quota, else the machine's cores
    let q = null, p = null;
    if (V2) { const m = (read('/sys/fs/cgroup/cpu.max') || '').split(/\s+/); if (m[0] && m[0] !== 'max') { q = +m[0]; p = +m[1]; } }
    else if (V1) { q = num(read('/sys/fs/cgroup/cpu/cpu.cfs_quota_us')); p = num(read('/sys/fs/cgroup/cpu/cpu.cfs_period_us')); if (q != null && q <= 0) q = null; }
    const c = q && p ? q / p : hostCores; return Math.max(0.01, Math.min(c, hostCores));
  };
  const memory = () => {   // in use (not counting cache the kernel can drop at once, as docker stats does) and the limit
    let used, limit;
    if (V2) { used = num(read('/sys/fs/cgroup/memory.current')) || 0; used -= statOf('/sys/fs/cgroup/memory.stat').inactive_file || 0; const m = read('/sys/fs/cgroup/memory.max'); limit = m && m !== 'max' ? +m : null; }
    else if (V1) { used = num(read('/sys/fs/cgroup/memory/memory.usage_in_bytes')) || 0; used -= statOf('/sys/fs/cgroup/memory/memory.stat').total_inactive_file || 0; limit = num(read('/sys/fs/cgroup/memory/memory.limit_in_bytes')); }
    else { used = hostMem - os.freemem(); limit = null; }
    if (!limit || limit >= hostMem) limit = hostMem;   // no limit of its own: the machine's memory
    return { used: Math.max(0, Math.min(used, limit)), limit, limited: limit < hostMem };
  };
  const netBytes = () => {   // received and sent so far, every interface but loopback
    const t = read('/proc/net/dev'); if (t == null) return null;
    let rx = 0, tx = 0;
    for (const l of t.split('\n').slice(2)) { const m = l.trim().match(/^([^:]+):\s*(.*)$/); if (!m || m[1] === 'lo') continue; const f = m[2].split(/\s+/); rx += +f[0] || 0; tx += +f[8] || 0; }
    return { rx, tx };
  };

  const hist = []; let prev = null;
  function sample() {
    const at = Date.now(), cpu = cpuUsec(), net = netBytes(), mem = memory(), c = cores();
    if (prev) {
      const dt = (at - prev.at) / 1e3;
      const point = { at, cpu: Math.max(0, Math.min(100, ((cpu - prev.cpu) / 1e6 / dt / c) * 100)), mem: mem.used,
        rx: net && prev.net ? Math.max(0, (net.rx - prev.net.rx) / dt) : null, tx: net && prev.net ? Math.max(0, (net.tx - prev.net.tx) / dt) : null };
      hist.push(point); if (hist.length > KEEP) hist.shift();
    }
    prev = { at, cpu, net };
  }
  sample();
  if (opts.timer !== false) setInterval(sample, EVERY).unref();

  // what the Health page shows: the latest numbers and the last 15 minutes
  function info() {
    const mem = memory(), last = hist[hist.length - 1] || null, pm = process.memoryUsage();
    return { source, every: EVERY / 1e3, cores: Math.round(cores() * 100) / 100, coresLimited: cores() < hostCores, hostCores,
      memory: { used: mem.used, limit: mem.limit, limited: mem.limited }, app: { rss: pm.rss },
      now: last ? { cpu: Math.round(last.cpu * 10) / 10, rx: last.rx, tx: last.tx } : null,
      net: hist.some((p) => p.rx != null), history: hist.map((p) => [p.at, Math.round(p.cpu * 10) / 10, p.mem, p.rx == null ? null : Math.round(p.rx), p.tx == null ? null : Math.round(p.tx)]) };
  }
  return { info, sample };
};
