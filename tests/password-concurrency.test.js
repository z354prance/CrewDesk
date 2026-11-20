const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, Client } = require('./helpers');
test('concurrent wrong passwords still lock the account', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const admin = new Client(srv.url);
  assert.equal((await admin.post('/api/setup', { username: 'admin', name: 'Admin', password: 'correcthorse1' })).status, 200);
  const attempts = await Promise.all(Array.from({ length: 6 }, () => new Client(srv.url).post('/api/login', { username: 'admin', password: 'incorrect1' })));
  // the fifth wrong password locks it and says so (with the flag for the sign-in page's link, crewdesk277); the sixth finds it locked
  assert.equal(attempts.filter((r) => r.status === 401).length, 4);
  assert.equal(attempts.filter((r) => r.status === 423).length, 2);
  assert.equal((await new Client(srv.url).post('/api/login', { username: 'admin', password: 'correcthorse1' })).status, 423);
});
