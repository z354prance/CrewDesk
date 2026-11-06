'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../server/public/messages.js'), 'utf8');
function connection(supported = true) {
  const M = { on: true, es: null, hello: false }, ACT = {}, el = { innerHTML: '' }, calls = { list: 0, open: 0 };
  class Stream { constructor() { this.handlers = {}; this.readyState = 0; } addEventListener(name, fn) { this.handlers[name] = fn; } close() { this.readyState = 2; } }
  const ctx = vm.createContext({ M, ACT, S: { me: { id: 1 } }, document: { visibilityState: 'visible' }, EventSource: supported ? Stream : undefined, $: () => el, esc: (v) => String(v), clearTimeout() {}, setTimeout() { return 1; }, refreshList: async () => { calls.list++; }, syncOpen: async () => { calls.open++; }, onMsg() {}, onConv() {} });
  vm.runInContext(src.slice(src.indexOf('function connectionText('), src.indexOf('// a tab in the background')), ctx);
  return { M, ACT, el, ctx, calls };
}
test('stream errors show reconnecting and hello catches up after reconnect', () => {
  const c = connection(); c.ctx.connect(); assert.match(c.el.innerHTML, /Connecting/);
  const es = c.M.es; es.handlers.hello(); assert.match(c.el.innerHTML, /connected/);
  es.onerror(); assert.match(c.el.innerHTML, /may be out of date/); assert.match(c.el.innerHTML, /data-act="mgReconnect">Refresh</);
  es.handlers.hello(); assert.equal(c.calls.list, 1); assert.equal(c.calls.open, 1); assert.match(c.el.innerHTML, /connected/);
});
test('events from a stopped stream cannot claim it is live', () => {
  const c = connection(); c.ctx.connect(); const old = c.M.es; c.ctx.stop(); old.handlers.hello(); old.onerror(); assert.match(c.el.innerHTML, /paused/); assert.equal(c.M.es, null);
});
test('manual refresh replaces the stream and catches up list and open chat', async () => {
  const c = connection(); c.ctx.connect(); const old = c.M.es; await c.ACT.mgReconnect(); assert.equal(old.readyState, 2); assert.notEqual(c.M.es, old); assert.equal(c.calls.list, 1); assert.equal(c.calls.open, 1);
});
test('browsers without live updates still offer manual refresh', async () => {
  const c = connection(false); c.ctx.connect(); assert.match(c.el.innerHTML, /aren’t supported/); await c.ACT.mgReconnect(); assert.equal(c.calls.list, 1); assert.equal(c.calls.open, 1);
});
