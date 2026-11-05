'use strict';
// Profile pictures: each person sets their own; checked by their bytes; anyone signed in sees them.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

// a 1x1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('profile pictures', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  assert.strictEqual((await W.lani.put('/api/me/photo', { data: 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64') })).status, 400, 'checked by its bytes');
  assert.strictEqual((await W.lani.put('/api/me/photo', { data: 'data:text/html;base64,PGI+' })).status, 400);
  assert.strictEqual((await W.lani.put('/api/me/photo', { data: 'data:image/png;base64,' + PNG })).status, 200);
  const list = (await W.jake.get('/api/photos')).json.photos; assert.deepStrictEqual(list.map((p) => p.name), ['Lani K']);
  const img = await W.max.get('/api/photos/' + W.ids.lani); assert.strictEqual(img.status, 200); assert.strictEqual(img.headers.get('content-type'), 'image/png');
  assert.match(img.headers.get('content-security-policy'), /sandbox/);
  assert.strictEqual((await new Client(srv.url).get('/api/photos/' + W.ids.lani)).status, 401, 'signed-in people only');
  assert.strictEqual((await W.lani.del('/api/me/photo')).status, 200);
  assert.strictEqual((await W.jake.get('/api/photos/' + W.ids.lani)).status, 404);
});
