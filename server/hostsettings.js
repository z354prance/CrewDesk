'use strict';
// Server settings (admins, on Health): what a host used to have to give CrewDesk as environment variables, kept in the
// app instead so a host only has to say where the data lives and which port to listen on.
//   time zone (TZ) · CrewDesk's address (PUBLIC_URL) · proxies in front (TRUST_PROXY_HOPS) · backups kept
//   (BACKUP_KEEP_DAILY / _WEEKLY / _MONTHLY) · company certificates (NODE_EXTRA_CA_CERTS) · everyone from the same
//   address (no variable: for a host whose proxy hides people's own addresses; raises the per-address sign-in limits)
// A value the host does give still wins and shows as "set by the host"; certificates are the exception: the ones saved
// here are trusted as well as the host's. Nothing here is team data.
const tls = require('node:tls'), crypto = require('node:crypto');

module.exports = (x) => {
  const { route, requireAdmin, getSetting, setSetting, audit, bad, validZone } = x;
  const env = (k) => { const v = process.env[k]; return v != null && String(v).trim() !== '' ? String(v).trim() : null; };
  const KEEPS = { keepDaily: ['BACKUP_KEEP_DAILY', 'backup_keep_daily', 7, 60, 'Nightly backups'], keepWeekly: ['BACKUP_KEEP_WEEKLY', 'backup_keep_weekly', 4, 52, 'Weekly backups'], keepMonthly: ['BACKUP_KEEP_MONTHLY', 'backup_keep_monthly', 6, 36, 'Monthly backups'] };

  // company certificates: trusted for every outgoing connection (single sign-on, connected calendars, Nextcloud), on top
  // of the ones Node starts with. Needs Node 24.5 or newer; on an older one the card says so and the host's file is the way.
  const BASE_CA = typeof tls.getCACertificates === 'function' ? tls.getCACertificates('default') : null;
  const canCa = !!BASE_CA && typeof tls.setDefaultCACertificates === 'function';
  const pemBlocks = (t) => String(t || '').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  const certInfo = (pem) => { const c = new crypto.X509Certificate(pem), cn = /(?:^|\n)CN=([^\n]+)/.exec(c.subject || ''); return { name: (cn ? cn[1] : (c.subject || 'Certificate').split('\n')[0]).slice(0, 120), expires: Date.parse(c.validTo) || null, authority: !!c.ca }; };
  const savedCerts = () => pemBlocks(getSetting('extra_ca', ''));
  const applyCa = () => { if (!canCa) return false; try { tls.setDefaultCACertificates([...BASE_CA, ...savedCerts()]); return true; } catch (e) { console.error('company certificates could not be applied', e.message); return false; } };
  if (savedCerts().length) applyCa();

  const view = (req) => {
    const keep = {}; for (const [k, [e, s, d]] of Object.entries(KEEPS)) keep[k] = { value: env(e) != null && Number.isFinite(+env(e)) ? +env(e) : +getSetting(s, d), host: env(e) != null };
    return {
      tz: { value: x.homeTz(), saved: getSetting('server_tz', ''), host: x.tzHost },
      address: { value: env('PUBLIC_URL') || getSetting('public_url', ''), host: !!env('PUBLIC_URL'), seen: x.seenUrl(req) },
      hops: { value: x.proxyHops(), host: !!env('TRUST_PROXY_HOPS') },
      sharedAddr: getSetting('shared_address', '0') === '1',
      keep,
      certs: { can: canCa, host: !!env('NODE_EXTRA_CA_CERTS'), pem: getSetting('extra_ca', ''), list: savedCerts().map((p) => { try { return certInfo(p); } catch { return { name: 'Unreadable certificate', expires: null, authority: false }; } }) },
    };
  };

  route('GET', '/api/admin/server-settings', ({ user, req }) => { requireAdmin(user); return view(req); });
  route('PATCH', '/api/admin/server-settings', ({ user, body, req }) => {
    requireAdmin(user);
    const changed = [], host = () => bad('That one is set by the host, so it can’t be changed here.');
    if (body.tz != null) {
      const z = String(body.tz).trim();
      if (x.tzHost) host();
      if (z && !validZone(z)) bad('Pick a time zone from the list.');
      if (z !== getSetting('server_tz', '')) { setSetting('server_tz', z); x.setHomeTz(z); changed.push('tz'); }
    }
    if (body.address != null) {
      let a = String(body.address).trim();
      if (env('PUBLIC_URL')) host();
      if (a) {
        let u = null; try { u = new URL(a); } catch {}
        if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash || a.length > 200) bad('Enter the address people use, like https://crewdesk.example.com');
        a = (u.origin + u.pathname).replace(/\/+$/, '');
      }
      if (a !== getSetting('public_url', '')) { setSetting('public_url', a); changed.push('address'); }
    }
    if (body.hops != null) {
      const n = +body.hops;
      if (env('TRUST_PROXY_HOPS')) host();
      if (!Number.isInteger(n) || n < 1 || n > 5) bad('Proxies in front: 1 to 5.');
      if (n !== +getSetting('proxy_hops', 1)) { setSetting('proxy_hops', n); x.hopsChanged(); changed.push('hops'); }
    }
    if (body.sharedAddr != null) {
      const v = body.sharedAddr ? '1' : '0';
      if (v !== getSetting('shared_address', '0')) { setSetting('shared_address', v); changed.push('sharedAddr'); }
    }
    for (const [k, [e, s, d, max, label]] of Object.entries(KEEPS)) {
      if (body[k] == null) continue;
      const n = +body[k];
      if (env(e) != null) host();
      if (!Number.isInteger(n) || n < 1 || n > max) bad(label + ': 1 to ' + max + '.');
      if (n !== +getSetting(s, d)) { setSetting(s, n); changed.push(k); }
    }
    if (body.certs != null) {
      const t = String(body.certs);
      if (t.trim()) {
        if (!canCa) bad('This needs Node 24.5 or newer. Until then, the host gives CrewDesk the certificate file (NODE_EXTRA_CA_CERTS).');
        if (t.length > 200000) bad('That’s too much text for certificates.');
        const blocks = pemBlocks(t);
        if (!blocks.length) bad('Paste the certificate as text. It starts with -----BEGIN CERTIFICATE-----');
        if (blocks.length > 20) bad('20 certificates at most.');
        for (const p of blocks) { try { certInfo(p); } catch { bad('One of those isn’t a certificate CrewDesk can read.'); } }
        if (blocks.join('\n') !== getSetting('extra_ca', '')) { setSetting('extra_ca', blocks.join('\n')); applyCa(); changed.push('certs'); }
      } else if (getSetting('extra_ca', '')) { setSetting('extra_ca', ''); applyCa(); changed.push('certs'); }
    }
    if (changed.length) audit(user.id, 'settings.server', { detail: { changed } });
    return view(req);
  });
  return { view, applyCa };
};
