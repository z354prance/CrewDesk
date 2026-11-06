'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../server/public/app-notes.js'), 'utf8');
function editor() {
  let html = '<p>My draft</p>', writable = true, state = '', message = '';
  const storage = new Map(), ACT = {}, CP = { scope: { key: 'team3', save: async () => ({ note: { version: 5 } }) }, owner: 1, date: '2026-11-02', version: 2, dirty: true, draft: { html: '<p>Old draft</p>', base: 1 }, theirs: { html: '<p>Newer notes</p>', version: 4, updated_by: 'Manager' } };
  const warning = { hidden: false, innerHTML: '' };
  const ctx = vm.createContext({ CP, ACT, CHANGE: {}, S: { me: { id: 1 } }, ED: { cpEd: {} }, Date, clearTimeout() {}, closeComposer() {}, cpPill() {}, toast: (m) => { message = m; }, esc: (s) => s, ask: async () => true, editorValue: () => html, setEditorHtml: (id, value) => { html = value; }, lsSet: (k, v) => { if (writable) storage.set(k, v); }, lsGet: (k, d) => storage.get(k) ?? d, $: (s) => s === '#cpState' ? { set textContent(v) { state = v; } } : warning });
  vm.runInContext(src.slice(src.indexOf('function setComposerScope'), src.indexOf('async function openComposer')), ctx);
  vm.runInContext(src.slice(src.indexOf('function saveDraft()'), src.indexOf('ACT.cpOpen')), ctx);
  vm.runInContext(src.match(/^ACT.cpDraft =.*$/m)[0], ctx);
  vm.runInContext(src.slice(src.indexOf('ACT.cpSave ='), src.indexOf('// drag the composer')), ctx);
  return { CP, ACT, ctx, storage, html: () => html, edit: (v) => { html = v; }, noStorage: () => { writable = false; }, state: () => state, message: () => message };
}
test('restoring a draft preserves its original revision for server conflict checks', () => {
  const e = editor(); e.ACT.cpDraft(); assert.equal(e.CP.version, 1); assert.equal(e.html(), '<p>Old draft</p>');
  assert.equal(JSON.parse([...e.storage.values()][0]).base, 1);
});
test('drafts belong to one signed-in account', () => {
  const e = editor(); e.ctx.saveDraft(); assert.match([...e.storage.keys()][0], /^at\.draft\.user\.1\./);
  e.ctx.S.me.id = 2; e.edit('Another account'); assert.equal(e.ctx.saveDraft(), false);
  assert.equal(JSON.parse([...e.storage.values()][0]).html, '<p>My draft</p>');
});
test('switching note scope saves under the old scope', () => {
  const e = editor(); e.ctx.setComposerScope({ key: 'team4' });
  assert.match([...e.storage.keys()][0], /\.team3\./); assert.equal(e.CP.dirty, false);
});
test('loading their version keeps my draft without a later autosave replacing it', () => {
  const e = editor(); e.ACT.cpTheirs(); assert.equal(e.CP.dirty, false); assert.equal(e.html(), '<p>Newer notes</p>');
  e.ctx.saveDraft(); assert.equal(JSON.parse([...e.storage.values()][0]).html, '<p>My draft</p>');
});
test('storage failure is visible and blocks replacing the editor with their version', () => {
  const e = editor(); e.noStorage(); e.ACT.cpTheirs(); assert.equal(e.html(), '<p>My draft</p>'); assert.match(e.message(), /Copy your text/); assert.match(e.state(), /Couldn’t save/);
});
test('typing during a save preserves newer edits and advances their base revision', async () => {
  const e = editor(); let finish; e.CP.scope.save = () => new Promise((resolve) => { finish = resolve; });
  const pending = e.ACT.cpSave(); e.edit('<p>Typed while saving</p>'); finish({ note: { version: 5 } }); await pending;
  assert.equal(e.CP.dirty, true); assert.equal(e.CP.version, 5); assert.equal(JSON.parse([...e.storage.values()][0]).html, '<p>Typed while saving</p>');
});
