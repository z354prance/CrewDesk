'use strict';
// Note formatting: what the formatting bar writes shows up formatted in Preview (md() in app-planner.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'app-planner.js'), 'utf8');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = new Function('esc', src.slice(src.indexOf('function md(src) {'), src.indexOf('\nwindow.addEventListener', src.indexOf('function md(src) {'))) + '\nreturn md;')(esc);

test('the formatting bar’s marks render in Preview', () => {
  assert.equal(md('**bold** and *italic* and ~~gone~~ and `code`'), '<p><strong>bold</strong> and <em>italic</em> and <s>gone</s> and <code>code</code></p>');
  assert.equal(md('## Heading with **bold**'), '<h3>Heading with <strong>bold</strong></h3>');
  assert.equal(md('---'), '<hr>');
  assert.match(md('- [ ] Call back'), /<ul class="tasks"><li><label><input type="checkbox"/);
  assert.equal(md('1. One\n2. Two'), '<ol><li>One</li><li>Two</li></ol>');
  assert.equal(md('> Quoted'), '<blockquote>Quoted</blockquote>');
  assert.equal(md('[Help](https://example.com)'), '<p><a href="https://example.com" target="_blank" rel="noopener">Help</a></p>');
  assert.equal(md('<script>x</script>'), '<p>&lt;script&gt;x&lt;/script&gt;</p>', 'still escaped');
});
