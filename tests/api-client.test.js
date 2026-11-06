'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../server/public/app.js'), 'utf8');
const code = src.slice(src.indexOf('async function api('), src.indexOf('let modalReturnFocus'));
function client(fetch) {
  let expire, cleared = false;
  const ctx = vm.createContext({ fetch, AbortController, TypeError, S: { me: { id: 1 } }, location: {}, setTimeout: (fn) => { expire = fn; return 1; }, clearTimeout: () => { cleared = true; } });
  vm.runInContext(code, ctx);
  return { ctx, api: ctx.api, expire: () => expire(), cleared: () => cleared };
}
test('API redirects expired sessions and clears its timer', async () => {
  const c = client(async () => new Response('{"error":"Please sign in."}', { status: 401 }));
  await assert.rejects(c.api('GET', '/api/me'), /Please sign in/);
  assert.equal(c.ctx.location.hash, '#/login'); assert.equal(c.ctx.S.me, null); assert.ok(c.cleared());
});
test('API never retries an interrupted save and warns its outcome is uncertain', async () => {
  let count = 0;
  const c = client((url, opts) => { count++; return new Promise((resolve, reject) => opts.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))); });
  const pending = c.api('POST', '/api/notes', { text: 'Keep my work' }); c.expire();
  await assert.rejects(pending, /may have been saved/); assert.equal(count, 1); assert.ok(c.cleared());
});
test('API rejects a malformed successful response', async () => {
  const c = client(async () => new Response('<html>proxy response</html>'));
  await assert.rejects(c.api('POST', '/api/notes', {}), /incomplete response/);
});
test('API retains server validation details', async () => {
  const c = client(async () => new Response('{"error":"Changed elsewhere","conflict":true}', { status: 409 }));
  await assert.rejects(c.api('POST', '/api/notes', {}), (err) => err.message === 'Changed elsewhere' && err.conflict === true);
});
