'use strict';
// Versioned files are kept by the browser for good; the page itself always rechecks. Scripts only some pages need load on demand.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const { startServer } = require('./helpers');

test('caching and scripts on demand', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const v = await fetch(srv.url + '/app.js?v=1'); assert.match(v.headers.get('cache-control'), /immutable/);
  const i = await fetch(srv.url + '/'); assert.strictEqual(i.headers.get('cache-control'), 'no-cache');
  const html = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'index.html'), 'utf8');
  for (const n of ['guide', 'noteimport', 'paycom', 'companyimport']) assert.ok(!html.includes('/' + n + '.js'), n + ' loads when it’s needed');
});
