'use strict';
// The helpers that ship inside CrewDesk's Docker image and run as their own processes next to it, started and watched
// by CrewDesk (restarted if they stop), and only while an admin has them turned on:
//  - snapshot: helper/snapshot/server.js, pictures of websites with Chromium (Website builds). Listens on 127.0.0.1 only,
//    with a token made fresh at each start. Chromium itself only runs while it's taking pictures.
//  - clamav: ClamAV's clamd (virus scanning for Files) plus freshclam, which keeps its definitions current. The
//    definitions live in data/clamav (downloaded the first time it's turned on, about 300 MB).
module.exports = function setupSidecars(x) {
  const { DATA_DIR, getSetting } = x;
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { spawn, spawnSync } = require('node:child_process');
  const which = (names) => {
    for (const n of names) {
      if (n.includes('/')) { if (fs.existsSync(n)) return n; continue; }
      const result = spawnSync('sh', ['-c', 'command -v ' + n], { encoding: 'utf8', windowsHide: true });
      if (result.status === 0 && result.stdout && result.stdout.trim()) return result.stdout.trim();
    }
    return null;
  };
  const procs = {};
  // virus scanning runs at the lowest CPU priority: it still uses every spare moment (a big upload keeps it busy until it's
  // done), but CrewDesk itself always goes first. Started through `nice`, so every thread it makes inherits it.
  const LOW = 19, NICE = which(['/usr/bin/nice', '/bin/nice', 'nice']);
  const lowly = (cmd, args) => (NICE ? [NICE, ['-n', String(LOW), cmd, ...args]] : [cmd, args]);
  // run a helper and keep it running: restarts with a growing pause if it stops, until stop() is called
  function keep(name, cmd, args, env, onLine, low) {
    const st = procs[name] = procs[name] || { name, wanted: true, tries: 0, child: null, state: 'starting', msg: '' };
    st.wanted = true;
    const run = () => {
      if (!st.wanted) return;
      st.state = 'starting';
      const [c, a] = low ? lowly(cmd, args) : [cmd, args];
      const child = st.child = spawn(c, a, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
      if (low && !NICE) try { require('node:os').setPriority(child.pid, LOW); } catch {}   // no nice: lower it right after it starts
      const lines = (d) => String(d).split('\n').filter(Boolean).forEach((l) => { if (onLine) onLine(l, st); if (/error|fail|warn/i.test(l)) console.log('[' + name + '] ' + l.slice(0, 300)); });
      child.stdout.on('data', lines); child.stderr.on('data', lines);
      child.on('error', (e) => { st.state = 'error'; st.msg = e.message; });
      child.on('exit', (code) => {
        if (st.child === child) st.child = null;
        if (!st.wanted) { st.state = 'off'; return; }
        st.state = 'restarting'; st.msg = 'It stopped (code ' + code + '); starting it again.'; st.tries++;
        setTimeout(run, Math.min(60e3, 1000 * 2 ** Math.min(st.tries, 6))).unref();
      });
    };
    if (!st.child) run();
    return st;
  }
  function stop(name) { const st = procs[name]; if (!st) return; st.wanted = false; st.state = 'off'; if (st.child) { try { st.child.kill('SIGTERM'); } catch {} } }
  const killAll = () => { for (const k in procs) { try { procs[k].child && procs[k].child.kill('SIGKILL'); } catch {} } };
  process.on('exit', killAll);
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { killAll(); process.exit(0); });   // docker stop: take the helpers down too

  // ---------- website snapshots ----------
  const HELPER = path.join(__dirname, '..', 'helper', 'snapshot', 'server.js');
  const chromePath = () => process.env.CHROME_PATH || which(['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome']);
  const snap = { port: +(process.env.SNAPSHOT_PORT || 8091), token: crypto.randomBytes(18).toString('hex') };
  // on with the admin's switch, and always while a team uses Website builds (Nov 13: it can't be turned off then)
  let snapNeed = () => false; const setSnapNeed = (fn) => { snapNeed = fn; };
  const snapWanted = () => getSetting('snapshot_on', '0') === '1' || !!snapNeed();
  function snapshotSync() {
    const on = snapWanted();
    if (!on) return stop('snapshot');
    if (!chromePath() || !fs.existsSync(HELPER)) { procs.snapshot = { state: 'missing', msg: 'Chromium isn’t installed with this copy of CrewDesk. Use the CrewDesk Docker image, which includes it.' }; return; }
    if (procs.snapshot && procs.snapshot.child) return;
    keep('snapshot', process.execPath, [HELPER], { PORT: String(snap.port), HOST: '127.0.0.1', SNAPSHOT_TOKEN: snap.token, CHROME_PATH: chromePath() }, (l, st) => { if (/listening/.test(l)) { st.state = 'ready'; st.tries = 0; st.msg = ''; } });
  }
  const snapshotInfo = () => ({ url: 'http://127.0.0.1:' + snap.port, token: snap.token, state: (procs.snapshot || { state: 'off' }).state, msg: (procs.snapshot || {}).msg || '', installed: !!chromePath() });

  // ---------- virus scanning ----------
  const AV_DIR = path.join(DATA_DIR, 'clamav'), AV_PORT = +(process.env.CLAMD_PORT || 3311);
  const clamd = () => which(['/usr/sbin/clamd', '/usr/bin/clamd', 'clamd']), freshclam = () => which(['/usr/bin/freshclam', 'freshclam']);
  const haveDefs = () => { try { return fs.readdirSync(AV_DIR).some((f) => /^(main|daily)\.c[lv]d$/.test(f)); } catch { return false; } };
  function avConfigs() {
    fs.mkdirSync(AV_DIR, { recursive: true });
    const maxMb = Math.ceil(+getSetting('files_max_file', String(200 * 1024 ** 2)) / 1024 ** 2) + 10;
    fs.writeFileSync(path.join(AV_DIR, 'clamd.conf'), ['Foreground yes', 'TCPSocket ' + AV_PORT, 'TCPAddr 127.0.0.1', 'DatabaseDirectory ' + AV_DIR, 'SelfCheck 3600',
      'StreamMaxLength ' + maxMb + 'M', 'MaxFileSize ' + maxMb + 'M', 'MaxScanSize ' + (maxMb * 2) + 'M', 'LogTime yes', 'PidFile ' + path.join(AV_DIR, 'clamd.pid')].join('\n') + '\n');
    // NotifyClamd: after each update freshclam tells clamd to reload, so new definitions are used at once (crewdesk281)
    fs.writeFileSync(path.join(AV_DIR, 'freshclam.conf'), ['DatabaseDirectory ' + AV_DIR, 'DatabaseMirror database.clamav.net', 'Checks 4', 'Foreground yes', 'PidFile ' + path.join(AV_DIR, 'freshclam.pid'), 'NotifyClamd ' + path.join(AV_DIR, 'clamd.conf')].join('\n') + '\n');
  }
  // what freshclam has said (crewdesk281): when it last checked, whether that worked, and whether ClamAV itself is outdated.
  // The program comes with the Docker image, so it updates when the image is rebuilt; only the definitions update here.
  const fc = { checked: null, ok: null, msg: '', outdated: null, updating: false, manual: null };
  function fcLine(l) {
    const v = /Local version:\s*(\S+)\s+Recommended version:\s*(\S+)/i.exec(l); if (v) fc.outdated = { local: v[1], recommended: v[2] };
    if (/(daily|main|bytecode)\.c[lv]d (database )?is up[- ]to[- ]date|(daily|main|bytecode)\.c[lv]d updated|Database updated|Database test passed/i.test(l)) { fc.checked = Date.now(); fc.ok = true; fc.msg = ''; }
    else if (/^(ERROR|WARNING):.*(Can't|Cannot|failed|Failed|unreachable|refused|timed out)/i.test(l) && !/OUTDATED|version/i.test(l)) { fc.checked = Date.now(); fc.ok = false; fc.msg = l.replace(/^(ERROR|WARNING):\s*/i, '').slice(0, 200); }
  }
  const freshclamDaemon = () => keep('freshclam', freshclam(), ['--config-file=' + path.join(AV_DIR, 'freshclam.conf'), '--daemon', '--foreground'], {}, fcLine, true);
  // "Update now": stop the background freshclam, run one check now, then start it again (two at once would trip over each other)
  async function avUpdate() {
    if (getSetting('files_clamav_builtin', '0') !== '1' || !freshclam() || !haveDefs()) return { started: false, msg: 'Virus scanning isn’t running.' };
    if (fc.updating) return { started: false, msg: 'It’s already checking.' };
    fc.updating = true; avConfigs();
    (async () => {
      stop('freshclam');
      for (let i = 0; i < 50 && procs.freshclam && procs.freshclam.child; i++) await new Promise((r) => setTimeout(r, 100));
      const out = []; let code = null;
      try {
        code = await new Promise((done) => {
          const ch = spawn(...lowly(freshclam(), ['--config-file=' + path.join(AV_DIR, 'freshclam.conf')]), { stdio: ['ignore', 'pipe', 'pipe'] });
          const t = setTimeout(() => { try { ch.kill('SIGTERM'); } catch {} }, 10 * 60e3);
          const on = (d) => String(d).split('\n').filter(Boolean).forEach((l) => { out.push(l); fcLine(l); });
          ch.stdout.on('data', on); ch.stderr.on('data', on); ch.on('error', () => { clearTimeout(t); done(-1); }); ch.on('exit', (c) => { clearTimeout(t); done(c); });
        });
      } finally {
        // freshclam: 0 updated, 1 already up to date
        const ok = code === 0 || code === 1, err = out.find((l) => /^ERROR:/i.test(l));
        fc.manual = { at: Date.now(), ok, updated: code === 0, msg: ok ? '' : (err ? err.replace(/^ERROR:\s*/i, '') : 'freshclam stopped (code ' + code + ').').slice(0, 200) };
        if (ok) { fc.checked = Date.now(); fc.ok = true; fc.msg = ''; }
        fc.updating = false;
        if (getSetting('files_clamav_builtin', '0') === '1') freshclamDaemon();
      }
    })().catch((e) => { fc.updating = false; console.error('freshclam', e); });
    return { started: true };
  }
  let firstDownload = null;
  function avSync() {
    const on = getSetting('files_clamav_builtin', '0') === '1';
    if (!on) { stop('clamd'); stop('freshclam'); return; }
    if (!clamd() || !freshclam()) { procs.clamd = { state: 'missing', msg: 'ClamAV isn’t installed with this copy of CrewDesk. Use the CrewDesk Docker image, which includes it.' }; return; }
    avConfigs();
    const startAll = () => {
      if (!fc.updating) freshclamDaemon();   // keeps the definitions current
      if (!(procs.clamd && procs.clamd.child)) keep('clamd', clamd(), ['--config-file=' + path.join(AV_DIR, 'clamd.conf')], {}, (l, st) => { if (/listening|Self checking|TCP: Bound/i.test(l)) { st.state = 'ready'; st.tries = 0; st.msg = ''; } }, true);
    };
    if (haveDefs()) return startAll();
    if (firstDownload) return;
    procs.clamd = { state: 'downloading', msg: 'Downloading the virus definitions (about 300 MB) the first time. This takes a few minutes.' };
    firstDownload = spawn(...lowly(freshclam(), ['--config-file=' + path.join(AV_DIR, 'freshclam.conf')]), { stdio: 'ignore' });
    firstDownload.on('exit', (code) => {
      firstDownload = null;
      if (getSetting('files_clamav_builtin', '0') !== '1') return;
      if (haveDefs()) startAll(); else { procs.clamd = { state: 'error', msg: 'The virus definitions couldn’t be downloaded (freshclam ' + code + '). Check this server can reach database.clamav.net, then turn scanning off and on.' }; }
    });
  }
  const avInfo = () => ({ host: '127.0.0.1', port: AV_PORT, state: (procs.clamd || { state: 'off' }).state, msg: (procs.clamd || {}).msg || '', installed: !!(clamd() && freshclam()), defs: haveDefs(),
    fresh: { checked: fc.checked, ok: fc.ok, msg: fc.msg, outdated: fc.outdated, updating: fc.updating, manual: fc.manual } });

  // start whatever's turned on, and keep matching the switches
  setTimeout(() => { try { snapshotSync(); avSync(); } catch (e) { console.error('helpers', e); } }, 500).unref();
  setInterval(() => { try { snapshotSync(); } catch {} }, 60e3).unref();   // follows Website builds being turned on or off
  return { snapshotSync, snapshotInfo, snapWanted, setSnapNeed, avSync, avInfo, avUpdate, fcLine, stop };
};
