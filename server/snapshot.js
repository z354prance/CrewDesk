'use strict';
// Talking to the website snapshot helper (helper/snapshot, its own process inside CrewDesk's Docker image). CrewDesk asks it for a
// full-page picture of a public website and gets a WebP back (a JPEG from an older helper). Website builds uses this when a build is completed.
// It ships inside CrewDesk's Docker image; an admin turns it on under Storage & backups › Website snapshots.
module.exports = function setupSnapshot(x) {
  const { route, bad, HttpError, getSetting, setSetting, requireAdmin, audit, rateLimit, SIDE, MODS } = x;
  const locked = () => !!(MODS && MODS.buildsInUse && MODS.buildsInUse());   // a team uses Website builds
  // the helper CrewDesk runs itself (server/sidecars.js); SNAPSHOT_URL / SNAPSHOT_TOKEN point at another one instead
  const cfg = () => {
    if (process.env.SNAPSHOT_URL) return { url: process.env.SNAPSHOT_URL.replace(/\/+$/, ''), token: process.env.SNAPSHOT_TOKEN || '', external: true };
    if (!SIDE.snapWanted()) return null;
    const i = SIDE.snapshotInfo(); return { url: i.url, token: i.token, state: i.state, msg: i.msg };
  };
  // a full-page picture of a public website: { image (Buffer), mime (image/webp, or image/jpeg), height, title, finalUrl, ms }
  async function take(pageUrl, opts = {}) {
    const c = cfg(); if (!c) throw new HttpError(400, 'Website snapshots are off. An admin turns them on under Storage & backups.');
    let u; try { u = new URL(String(pageUrl).trim()); } catch { bad('That isn’t a web address. It should start with https://'); }
    if (!/^https?:$/.test(u.protocol)) bad('The website address should start with https:// (or http://).');
    let r;
    try { r = await fetch(c.url + '/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(c.token ? { Authorization: 'Bearer ' + c.token } : {}) }, body: JSON.stringify({ url: u.href, width: opts.width || 1366, maxHeight: opts.maxHeight || 12000, quality: opts.quality || 80, format: 'webp' }), signal: AbortSignal.timeout(90e3) }); }
    catch (e) { throw new HttpError(502, 'The snapshot helper isn’t answering yet (' + (e.cause && e.cause.code || e.name) + '). Try again in a moment.'); }
    if (r.status === 401) throw new HttpError(502, 'The snapshot helper didn’t accept CrewDesk’s token. Turn Website snapshots off and on again.');
    if (!r.ok) { let m = ''; try { m = (await r.json()).error; } catch {} throw new HttpError(r.status === 400 ? 400 : 502, m || 'The snapshot helper couldn’t take the picture.'); }
    const image = Buffer.from(await r.arrayBuffer());
    const mime = image[0] === 0xff && image[1] === 0xd8 ? 'image/jpeg' : image.subarray(0, 4).toString('latin1') === 'RIFF' && image.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : null;   // what the bytes are
    if (image.length > 25 * 1024 * 1024 || !mime) throw new HttpError(502, 'The snapshot helper sent back something that isn’t a picture.');
    const h = (k) => r.headers.get(k) || '';
    return { image, mime, height: +h('x-page-height') || null, fullHeight: +h('x-full-height') || null, title: decodeURIComponent(h('x-title')), finalUrl: decodeURI(h('x-final-url')) || u.href, ms: +h('x-took-ms') || null };
  }
  async function health() {
    const on = SIDE.snapWanted(), i = SIDE.snapshotInfo(), lk = locked() ? { locked: true } : {};   // locked: a team uses Website builds, so it stays on
    if (!on && !process.env.SNAPSHOT_URL) return { on: false, installed: i.installed };
    const c = cfg(); if (!c) return { on, installed: i.installed, state: i.state, msg: i.msg, ok: false, ...lk };
    try { const r = await fetch(c.url + '/health', { signal: AbortSignal.timeout(5e3) }); const j = await r.json(); return { on: true, installed: i.installed || !!c.external, state: r.ok ? 'ready' : i.state, ok: !!(r.ok && j.ok && j.chrome), running: !!j.running, ...lk }; }
    catch (e) { return { on: true, installed: i.installed, state: i.state, ok: false, msg: i.msg || (i.state === 'starting' ? 'It’s starting.' : 'It isn’t answering (' + (e.cause && e.cause.code || e.name) + ').'), ...lk }; }
  }
  route('GET', '/api/admin/snapshot', async ({ user }) => { requireAdmin(user); return health(); });
  route('PUT', '/api/admin/snapshot', async ({ user, body }) => {
    requireAdmin(user); const on = !!(body && body.on);
    if (!on && locked()) bad('Website snapshots stay on while a team uses Website builds.');
    setSetting('snapshot_on', on ? '1' : '0'); SIDE.snapshotSync();
    audit(user.id, 'settings.snapshot', { detail: { on } });
    for (let i = 0; i < 30 && on && SIDE.snapshotInfo().state === 'starting'; i++) await new Promise((r) => setTimeout(r, 100));   // give it a moment to start
    return health();
  });
  // a test picture, shown on the admin card (nothing is saved)
  route('POST', '/api/admin/snapshot/test', async ({ user, body }) => {
    requireAdmin(user); rateLimit('snaptest:' + user.id, 20, 15 * 60e3);
    const r = await take((body || {}).url);
    return { image: 'data:' + r.mime + ';base64,' + r.image.toString('base64'), height: r.height, fullHeight: r.fullHeight, title: r.title, finalUrl: r.finalUrl, ms: r.ms, bytes: r.image.length };
  });
  return { take, health, configured: () => !!cfg() };
};
