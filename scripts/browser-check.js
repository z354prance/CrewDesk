'use strict';
// Opens every page of CrewDesk in a real browser as an admin, a manager, an agent and a director, with every team module
// and the Outage board turned on, and fails if any page shows an error (a script error, an error in the console, or the
// red error banner). It catches what the API tests can't: a page whose code calls something that no longer exists.
//   node scripts/browser-check.js
// Needs Playwright with Chromium, which CrewDesk itself never uses. GitHub installs it for this check only
// (.github/workflows/tests.yml); on your own computer: npm install --no-save playwright && npx playwright install chromium
// Uses a throwaway test server and made-up people (tests/helpers.js), like the tests.
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
let chromium;
try { ({ chromium } = require('playwright')); } catch {
  console.error('Playwright isn’t installed, so the browser check can’t run. Install it with:\n  npm install --no-save playwright && npx playwright install chromium');
  process.exit(process.env.CI ? 1 : 0);   // on GitHub a missing browser is a failure; on your own computer it's just skipped
}
const { startServer, seed } = require('../tests/helpers.js');

// pages a role reaches by a link but isn't allowed into show "You don't have access" by design; that's not an error
const DENIED = /You don.t have access/;
const EXTRA = ['#/account', '#/guide', '#/calendar', '#/notes'];   // pages not in the sidebar

(async () => {
  const srv = await startServer(), W = await seed(srv.url), A = W.teams.A;
  const problems = [];
  try {
    // every team module on Team A (Team status first: some need it), and the Outage board for the department
    const mods = {}; for (const m of (await W.tay.get('/api/teams/' + A + '/modules')).json.modules) if (!m.locked) mods[m.id] = true;
    const r = await W.tay.put('/api/teams/' + A + '/modules', mods); if (r.status !== 200) throw new Error('Turning modules on failed: ' + r.text);
    const o = await W.dina.put('/api/outage/' + W.dept + '/module', { on: true }); if (o.status !== 200) throw new Error('Turning on the Outage board failed: ' + o.text);
    // a finished backup check, so Health shows its full Restore check line
    const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'));
    db.prepare("INSERT OR REPLACE INTO app_settings(key,value) VALUES('backup_check',?)").run(JSON.stringify({ ok: true, at: Date.now() - 3600e3, backup: new Date().toISOString().slice(0, 10),
      counts: { users: 7, entries: 0, files: 0, pictures: 0, onNextcloud: 0 }, problems: [] }));
    db.close();

    const browser = await chromium.launch();
    try {
      for (const who of ['admin', 'tay', 'lani', 'dina']) {
        for (const dark of [false, true]) {
          const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, colorScheme: dark ? 'dark' : 'light' });
          await ctx.addCookies([{ name: 'at_session', value: W[who].cookie.split('=')[1], url: srv.url }]);
          const page = await ctx.newPage(); let errs = [];
          page.on('pageerror', (e) => errs.push('script error: ' + e.message));
          page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); });
          await page.goto(srv.url + '/#/home'); await page.waitForTimeout(1500);
          const links = await page.$$eval('a[href^="#/"]', (as) => as.map((a) => a.getAttribute('href')));
          const pages = [...new Set(['#/home', ...links, ...EXTRA])];
          for (const h of pages) {
            errs = [];
            await page.goto(srv.url + '/' + h); await page.waitForTimeout(1200);
            const banners = (await page.$$eval('.banner.err', (x) => x.map((e) => e.textContent.trim()))).filter((t) => t && !DENIED.test(t));
            for (const e of [...new Set([...errs, ...banners.map((t) => 'error banner: ' + t)])]) problems.push(who + (dark ? ' (dark)' : '') + ' ' + h + ': ' + e);
          }
          if (!dark) console.log(who + ': ' + pages.length + ' pages opened');
          await ctx.close();
        }
      }
    } finally { await browser.close(); }
  } finally { await srv.stop(); }
  if (problems.length) { console.error('\nPages with errors:\n  ' + problems.join('\n  ')); process.exit(1); }
  console.log('Every page opened without an error.');
})().catch((e) => { console.error(e); process.exit(1); });
