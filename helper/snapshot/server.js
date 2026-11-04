'use strict';
// Crewdesk website snapshot helper: takes a full-page picture of a public web page.
// It ships inside Crewdesk's Docker image and runs as its own process, started by Crewdesk (server/sidecars.js) on
// 127.0.0.1 with a fresh token, only while an admin has Website snapshots turned on. Chromium only runs while it's
// taking pictures (about 300 to 500 MB of memory each) and closes after a few idle minutes.
// Plain Node.js, no npm packages: it drives Chromium over the DevTools Protocol.
//
//   POST /snapshot   {"url":"https://example.com","width":1366,"maxHeight":12000,"quality":80,"format":"webp"}
//                    Authorization: Bearer <SNAPSHOT_TOKEN>   -> image/webp (or image/jpeg with "format":"jpeg"; X-Page-Height, X-Final-Url, X-Title)
//   GET  /health     -> {"ok":true}
//
// Only public web addresses are opened: every request the page makes (redirects, images, scripts) is checked, and
// anything pointing at a private, loopback or link-local address is refused, so the helper can't be used to look
// inside your network. SNAPSHOT_ALLOW_PRIVATE=true lifts that (for testing).
const http = require('node:http'), { spawn } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dns = require('node:dns').promises, net = require('node:net');

const PORT = +(process.env.PORT || 8090), HOST = process.env.HOST || '127.0.0.1', TOKEN = process.env.SNAPSHOT_TOKEN || '';
const CHROME = process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p));
const MAX_PARALLEL = +(process.env.SNAPSHOT_PARALLEL || 2), MAX_WAITING = 10, PAGE_TIMEOUT = +(process.env.SNAPSHOT_TIMEOUT || 45e3);
const ALLOW_PRIVATE = process.env.SNAPSHOT_ALLOW_PRIVATE === 'true';

// ---------- which addresses may be opened ----------
function privateIp(ip) {
  ip = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v);
}
const seen = new Map();   // host -> ok, for a minute
async function publicHost(host) {
  host = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (ALLOW_PRIVATE) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  const c = seen.get(host); if (c && Date.now() - c.at < 60e3) return c.ok;
  let ok; try { const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address); ok = addrs.length > 0 && !addrs.some(privateIp); } catch { ok = false; }
  seen.set(host, { ok, at: Date.now() }); return ok;
}

// ---------- Chromium, driven over the DevTools Protocol ----------
let chrome = null;   // { proc, ws, send, on }
function startChrome() {
  return new Promise((ok, no) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-'));
    const args = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-dev-shm-usage',
      '--disable-extensions', '--disable-background-networking', '--disable-sync', '--mute-audio', '--hide-scrollbars', '--no-sandbox',
      '--disable-component-update', '--disable-domain-reliability', '--disable-client-side-phishing-detection', '--no-pings', '--disable-breakpad', '--metrics-recording-only',
      '--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication,CertificateTransparencyComponentUpdater'];   // no calls home to Google   // the container is the sandbox
    const proc = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let buf = '', done = false;
    const fail = (e) => { if (!done) { done = true; no(e); } };
    proc.on('error', fail);
    proc.on('exit', () => { if (chrome && chrome.proc === proc) chrome = null; fs.rmSync(dir, { recursive: true, force: true }); fail(new Error('Chromium stopped.')); });
    proc.stderr.on('data', (d) => {
      buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (!m || done) return;
      done = true;
      const ws = new WebSocket(m[1]), waiting = new Map(), listeners = new Set(); let id = 0;
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.id && waiting.has(msg.id)) { const w = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? w.no(new Error(msg.error.message)) : w.ok(msg.result); }
        else for (const l of listeners) l(msg);
      };
      ws.onclose = () => { for (const w of waiting.values()) w.no(new Error('Chromium went away.')); waiting.clear(); try { proc.kill('SIGKILL'); } catch {} };
      ws.onopen = () => {
        const c = { proc, ws, on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
          send: (method, params = {}, sessionId) => new Promise((r, j) => { const i = ++id; waiting.set(i, { ok: r, no: j }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); }) };
        chrome = c; ok(c);
      };
      ws.onerror = () => no(new Error('Couldn’t talk to Chromium.'));
    });
    setTimeout(() => fail(new Error('Chromium didn’t start.')), 20e3);
  });
}
const browser = async () => chrome || startChrome();

async function snapshot({ url, width = 1366, maxHeight = 12000, quality = 80, format = 'webp' }) {
  format = format === 'jpeg' ? 'jpeg' : 'webp';   // WebP, like the rest of Crewdesk's pictures: about a third smaller than JPEG
  let u; try { u = new URL(String(url)); } catch { throw Object.assign(new Error('That isn’t a web address.'), { status: 400 }); }
  if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Only http:// and https:// addresses can be pictured.'), { status: 400 });
  if (u.username || u.password) throw Object.assign(new Error('Addresses with a username or password in them aren’t allowed.'), { status: 400 });
  if (!(await publicHost(u.hostname))) throw Object.assign(new Error('That address isn’t a public website, so it can’t be pictured.'), { status: 400 });
  width = Math.max(320, Math.min(2560, Math.round(+width) || 1366)); maxHeight = Math.max(600, Math.min(16000, Math.round(+maxHeight) || 12000));   // WebP stops at 16,383 pixels quality = Math.max(30, Math.min(95, Math.round(+quality) || 80));
  const c = await browser();
  const { browserContextId } = await c.send('Target.createBrowserContext', { disposeOnDetach: true });
  let sid = null, off = null, timer = null;
  try {
    const { targetId } = await c.send('Target.createTarget', { url: 'about:blank', browserContextId });
    sid = (await c.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    const s = (m, p) => c.send(m, p, sid);
    let loaded, blocked = 0; const load = new Promise((r) => { loaded = r; });
    off = c.on(async (msg) => {
      if (msg.sessionId !== sid) return;
      if (msg.method === 'Page.loadEventFired') loaded();
      if (msg.method === 'Fetch.requestPaused') {   // every request the page makes: public addresses only
        const p = msg.params; let ok = false; try { const h = new URL(p.request.url); ok = /^(https?|data|blob):$/.test(h.protocol) && (!/^https?:$/.test(h.protocol) || await publicHost(h.hostname)); } catch {}
        if (!ok) blocked++;
        s(ok ? 'Fetch.continueRequest' : 'Fetch.failRequest', ok ? { requestId: p.requestId } : { requestId: p.requestId, errorReason: 'AccessDenied' }).catch(() => {});
      }
    });
    await s('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await s('Page.enable');
    await s('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    const nav = await s('Page.navigate', { url: u.href });
    if (nav.errorText) throw Object.assign(new Error('The page didn’t open (' + nav.errorText + ').'), { status: 502 });
    await Promise.race([load, new Promise((r) => { timer = setTimeout(r, PAGE_TIMEOUT); })]); clearTimeout(timer);
    // scroll down once so pictures that load as you scroll show up, then back to the top
    await s('Runtime.evaluate', { awaitPromise: true, expression: `(async () => { const h = Math.min(document.documentElement.scrollHeight, ${maxHeight}); for (let y = 0; y < h; y += 800) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } window.scrollTo(0, 0); await new Promise((r) => setTimeout(r, 900)); })()` }).catch(() => {});
    const m = await s('Page.getLayoutMetrics'), size = m.cssContentSize || m.contentSize, height = Math.max(1, Math.min(Math.ceil(size.height), maxHeight));
    const shot = await s('Page.captureScreenshot', { format, quality, captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
    const info = await s('Runtime.evaluate', { expression: 'JSON.stringify({ t: document.title, u: location.href })', returnByValue: true }).then((r) => JSON.parse(r.result.value)).catch(() => ({}));
    return { image: Buffer.from(shot.data, 'base64'), mime: 'image/' + format, height, fullHeight: Math.ceil(size.height), title: info.t || '', finalUrl: info.u || u.href, blocked };
  } finally {
    if (off) off();
    c.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  }
}

// ---------- the web service ----------
let active = 0; const queue = [];
const slot = () => new Promise((ok, no) => { if (active < MAX_PARALLEL) { active++; return ok(); } if (queue.length >= MAX_WAITING) return no(Object.assign(new Error('Too many pictures at once. Try again in a minute.'), { status: 503 })); queue.push(ok); });
let idle = null;   // Chromium closes after 3 idle minutes, so it only takes memory while it's working
const free = () => { const next = queue.shift(); if (next) next(); else active--; clearTimeout(idle); if (!active) idle = setTimeout(() => stop(), 180e3); if (idle.unref) idle.unref(); };
const json = (res, status, o) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true, chrome: !!CHROME, running: !!chrome, active, waiting: queue.length });
    if (req.method !== 'POST' || req.url !== '/snapshot') return json(res, 404, { error: 'Not found.' });
    if (TOKEN && req.headers.authorization !== 'Bearer ' + TOKEN) return json(res, 401, { error: 'Wrong or missing token.' });
    let body = ''; for await (const c of req) { body += c; if (body.length > 10000) return json(res, 413, { error: 'Too big.' }); }
    let b; try { b = JSON.parse(body || '{}'); } catch { return json(res, 400, { error: 'Send JSON.' }); }
    await slot();
    try {
      const t = Date.now(), r = await snapshot(b);
      res.writeHead(200, { 'Content-Type': r.mime, 'Content-Length': r.image.length, 'X-Page-Height': String(r.height), 'X-Full-Height': String(r.fullHeight), 'X-Final-Url': encodeURI(r.finalUrl), 'X-Title': encodeURIComponent(r.title.slice(0, 300)), 'X-Blocked': String(r.blocked), 'X-Took-Ms': String(Date.now() - t) });
      res.end(r.image);
    } finally { free(); }
  } catch (e) { if (!res.headersSent) json(res, e.status || 500, { error: e.message || 'The picture couldn’t be taken.' }); }
});
if (require.main === module) {
  if (!CHROME) { console.error('Chromium wasn’t found. Set CHROME_PATH.'); process.exit(1); }
  if (!TOKEN) console.warn('SNAPSHOT_TOKEN isn’t set: anyone who can reach this helper can use it. Set one in docker-compose.yml.');
  server.listen(PORT, HOST, () => console.log('Crewdesk snapshot helper listening on ' + HOST + ':' + PORT));
  process.on('SIGTERM', () => { try { chrome && chrome.proc.kill(); } catch {} process.exit(0); });
}
function stop() { try { if (chrome) { chrome.ws.close(); chrome.proc.kill('SIGKILL'); } } catch {} chrome = null; }
module.exports = { server, snapshot, privateIp, publicHost, stop };
