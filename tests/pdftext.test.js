'use strict';
// server/pdftext.js: the words in a PDF for Search everything. The PDFs here are built by the test (made-up text), each
// in one of the shapes real writers use: standard fonts with plain strings, two-byte fonts with a ToUnicode map, ASCII85
// around Flate, objects packed in an object stream, kerning that mustn't split words, and ones with nothing to find.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { pdfText } = require('../server/pdftext.js');

// a tiny PDF: objects are strings, or { dict, data } for a stream (data is compressed unless raw is set)
function pdf(objs) {
  let out = '%PDF-1.5\n';
  objs.forEach((o, i) => {
    const n = i + 1;
    if (typeof o === 'string') { out += n + ' 0 obj\n' + o + '\nendobj\n'; return; }
    const data = o.raw ? Buffer.from(o.data, 'latin1') : zlib.deflateSync(Buffer.from(o.data, 'latin1')), enc = o.a85 ? a85(data) : data;
    const filter = o.raw ? '' : o.a85 ? '/Filter [/ASCII85Decode /FlateDecode]' : '/Filter /FlateDecode';
    out += n + ' 0 obj\n<< ' + (o.dict || '') + ' ' + filter + ' /Length ' + enc.length + ' >>\nstream\n' + enc.toString('latin1') + '\nendstream\nendobj\n';
  });
  return Buffer.from(out + 'trailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1');
}
function a85(buf) {
  let s = '';
  for (let i = 0; i < buf.length; i += 4) {
    const chunk = Buffer.alloc(4); buf.copy(chunk, 0, i, i + 4); let v = chunk.readUInt32BE(0); const n = Math.min(4, buf.length - i);
    if (v === 0 && n === 4) { s += 'z'; continue; }
    const g = []; for (let k = 0; k < 5; k++) { g.unshift(String.fromCharCode(33 + (v % 85))); v = Math.floor(v / 85); }
    s += g.join('').slice(0, n + 1);
  }
  return Buffer.from(s + '~>', 'latin1');
}
const page = (content, fonts) => ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /Resources << /Font << ' + fonts + ' >> >> /Contents 4 0 R >>', { data: content }];
const hex = (s, map) => '<' + [...s].map((ch) => map[ch].toString(16).padStart(4, '0')).join('') + '>';

test('standard fonts: plain strings, escapes, and lines', () => {
  const t = pdfText(pdf([...page('BT /F1 12 Tf 72 720 Td (Refunds over \\(two\\) hundred) Tj 0 -14 Td (need a lead.) Tj ET', '/F1 5 0 R'), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']));
  assert.equal(t, 'Refunds over (two) hundred\nneed a lead.');
});

test('two-byte fonts read through their ToUnicode map; kerning doesn’t split words', () => {
  const chars = [...new Set('Escalate after Tier 2'.split(''))], map = Object.fromEntries(chars.map((c, i) => [c, i + 3]));
  const cmap = 'begincmap\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n' + chars.length + ' beginbfchar\n' + chars.map((c) => '<' + map[c].toString(16).padStart(4, '0') + '> <' + c.charCodeAt(0).toString(16).padStart(4, '0') + '>').join('\n') + '\nendbfchar\nendcmap';
  const body = 'BT /F2 11 Tf 1 0 0 -1 8 37 Tm ' + hex('Escalate after', map) + ' Tj 1 0 0 -1 8 60 Tm ' + hex('T', map) + ' Tj 9.2 0 Td ' + hex('ier 2', map) + ' Tj [' + hex('E', map) + ' -40 ' + hex('scalate', map) + '] TJ ET';
  const t = pdfText(pdf([...page(body, '/F2 5 0 R'), '<< /Type /Font /Subtype /Type0 /BaseFont /AAAA+Made /Encoding /Identity-H /ToUnicode 6 0 R >>', { data: cmap }]));
  assert.equal(t, 'Escalate after\nTier 2Escalate');
});

test('bfrange maps, ASCII85 around Flate, and objects packed in an object stream', () => {
  const cmap = 'begincmap\n1 begincodespacerange <00> <FF> endcodespacerange\n1 beginbfrange\n<41> <5A> <0061>\nendbfrange\nendcmap';   // A..Z drawn as a..z
  const objstm = '7 0 << /Type /Font /Subtype /TrueType /BaseFont /Made /ToUnicode 6 0 R >>';   // object 7 lives only inside the object stream (object 5)
  const t = pdfText(pdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F3 7 0 R >> >> /Contents 4 0 R >>',
    { data: 'BT /F3 10 Tf 10 10 Td (PASSWORD RESET) Tj ET', a85: true }, { dict: '/Type /ObjStm /N 1 /First 4', data: objstm.slice(0, 3) + ' ' + objstm.slice(4) }, { data: cmap }]));
  assert.equal(t, 'password reset');
});

test('nothing to find: not a PDF, a password-protected one, pictures only', () => {
  assert.equal(pdfText(Buffer.from('just text')), null);
  assert.equal(pdfText(pdf(['<< /Type /Catalog >>', '<< /Filter /Standard /V 2 >>'])).length, 0, 'nothing from it is read');
  assert.equal(pdfText(Buffer.from('%PDF-1.4\n1 0 obj\n<< >>\nendobj\ntrailer << /Root 1 0 R /Encrypt 2 0 R >>\n%%EOF', 'latin1')), '');
  assert.equal(pdfText(pdf([...page('q 200 0 0 200 50 50 cm /Im1 Do Q', '')])), '');
});
