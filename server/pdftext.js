'use strict';
// The words in a PDF, for Search everything (server/files.js). Good enough to find a document by what it says, not to
// lay it out again: no page order guarantees, no columns. No dependencies: Node's own zlib inflates the streams.
//  - Reads every object (plain ones and those packed in object streams), finds each font's ToUnicode map (how most
//    PDFs, Word's and LibreOffice's included, say which letter a glyph is), then reads the text operators (Tj, TJ, ', ")
//    of every content stream, using the map of the font set with Tf.
//  - A font without a map is read as plain Latin-1 (fine for the standard fonts); a two-byte font without one is skipped.
//  - Scanned PDFs (pictures of pages) have no text, and encrypted PDFs aren't read: both give an empty result.
const zlib = require('node:zlib');

const MAX_OUT = 64 * 1024 * 1024;
function inflate(buf) {
  try { return zlib.inflateSync(buf, { maxOutputLength: MAX_OUT }); } catch {}
  try { return zlib.inflateRawSync(buf, { maxOutputLength: MAX_OUT }); } catch {}
  try { return zlib.inflateSync(buf, { maxOutputLength: MAX_OUT, finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return null; }
}
// ASCII85 (<~ … ~>), which some PDF writers put around the compressed data
function a85(buf) {
  const s = buf.toString('latin1').replace(/\s+/g, '').replace(/^<~/, '').replace(/~>.*$/, ''), out = [];
  let g = [];
  for (const ch of s) {
    if (ch === 'z' && !g.length) { out.push(0, 0, 0, 0); continue; }
    const c = ch.charCodeAt(0) - 33; if (c < 0 || c > 84) continue; g.push(c);
    if (g.length === 5) { let v = 0; for (const x of g) v = v * 85 + x; out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); g = []; }
  }
  if (g.length > 1) { const n = g.length; while (g.length < 5) g.push(84); let v = 0; for (const x of g) v = v * 85 + x; out.push(...[(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].slice(0, n - 1)); }
  return Buffer.from(out);
}
// a stream's bytes, decoded when it's Flate and/or ASCII85 (or not compressed); other filters (pictures, mostly) are left out
function streamData(dict, raw) {
  const f = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dict);
  if (!f) return raw;
  if (/\/DecodeParms[\s\S]*\/Predictor\s+(1[0-5]|[2-9])/.test(dict)) return null;   // predictors are for cross-reference and picture data, not text
  let d = raw;
  for (const nm of f[1].match(/\/\w+/g) || []) {
    if (nm === '/ASCII85Decode' || nm === '/A85') d = a85(d);
    else if (nm === '/FlateDecode' || nm === '/Fl') { d = inflate(d); if (!d) return null; }
    else return null;
  }
  return d;
}
// every stream in the file with its dictionary: { num, dict, raw }. Walks object by object, so one object's dictionary
// never runs into the next one's.
function streams(buf) {
  const s = buf.toString('latin1'), out = [], re = /(\d+)\s+\d+\s+obj\b/g; let m;
  while ((m = re.exec(s))) {
    const at = m.index + m[0].length, eo = s.indexOf('endobj', at), so = s.indexOf('stream', at);
    if (so < 0 || (eo >= 0 && eo < so)) { if (eo >= 0) re.lastIndex = eo; continue; }
    const dict = s.slice(at, so); let start = so + 6; if (s[start] === '\r') start++; if (s[start] === '\n') start++;
    const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let end = len ? start + +len[1] : -1;
    if (!len || s.slice(end, end + 30).indexOf('endstream') < 0) end = s.indexOf('endstream', start);   // a Length that points elsewhere: find the end
    if (end < 0) break;
    out.push({ num: +m[1], dict, raw: buf.subarray(start, end) });
    re.lastIndex = end;
  }
  return out;
}
// plain objects as text (numbers -> body), plus the ones packed in object streams
function objects(buf, strs) {
  const s = buf.toString('latin1'), objs = new Map(); let m;
  const re = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g;
  while ((m = re.exec(s))) objs.set(+m[1], m[2]);
  for (const st of strs) {
    if (!/\/Type\s*\/ObjStm/.test(st.dict)) continue;
    const d = streamData(st.dict, st.raw); if (!d) continue;
    const n = +((/\/N\s+(\d+)/.exec(st.dict) || [])[1] || 0), first = +((/\/First\s+(\d+)/.exec(st.dict) || [])[1] || 0), t = d.toString('latin1');
    const nums = t.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) { const on = nums[i * 2], at = first + nums[i * 2 + 1], to = i + 1 < n ? first + nums[i * 2 + 3] : t.length; if (Number.isFinite(on) && !objs.has(on)) objs.set(on, t.slice(at, to)); }
  }
  return objs;
}
const hexBytes = (h) => { h = h.replace(/\s+/g, ''); if (h.length % 2) h += '0'; return Buffer.from(h, 'hex'); };
const utf16 = (b) => { let r = ''; for (let i = 0; i + 1 < b.length; i += 2) r += String.fromCharCode(b.readUInt16BE(i)); return r; };
// a ToUnicode CMap: { bytes: 1|2, map: Map(code -> text) }
function cmapOf(t) {
  const map = new Map(); let bytes = 1, m;
  const cs = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(t); if (cs && cs[1].length >= 4) bytes = 2;
  for (const blk of t.split('beginbfchar').slice(1)) {
    const body = blk.split('endbfchar')[0], re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g;
    while ((m = re.exec(body))) map.set(parseInt(m[1], 16), utf16(hexBytes(m[2])));
  }
  for (const blk of t.split('beginbfrange').slice(1)) {
    const body = blk.split('endbfrange')[0], re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]*)>|\[([^\]]*)\])/g;
    while ((m = re.exec(body))) {
      const a = parseInt(m[1], 16), z = Math.min(parseInt(m[2], 16), a + 65535);
      if (m[4] != null) { const base = hexBytes(m[4]); for (let c = a; c <= z; c++) { const b = Buffer.from(base); if (b.length >= 2) b.writeUInt16BE((b.readUInt16BE(b.length - 2) + c - a) & 0xffff, b.length - 2); map.set(c, utf16(b)); } }
      else { const list = m[5].match(/<([0-9a-fA-F]*)>/g) || []; list.forEach((h, i) => map.set(a + i, utf16(hexBytes(h.slice(1, -1))))); }
    }
  }
  return { bytes, map };
}
// a PDF literal string's bytes: (...) with escapes and nested brackets
function literal(s, i) {
  const out = []; let depth = 1;
  for (i++; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { const n = s[++i]; const e = { n: 10, r: 13, t: 9, b: 8, f: 12 }[n];
      if (e != null) out.push(e); else if (/[0-7]/.test(n)) { let o = n; while (o.length < 3 && /[0-7]/.test(s[i + 1])) o += s[++i]; out.push(parseInt(o, 8) & 255); }
      else if (n === '\r') { if (s[i + 1] === '\n') i++; } else if (n !== '\n') out.push(n.charCodeAt(0)); continue; }
    if (c === '(') depth++; else if (c === ')' && --depth === 0) break;
    out.push(c.charCodeAt(0) & 255);
  }
  return [Buffer.from(out), i + 1];
}
function decode(bytes, font) {
  if (!font) return bytes.toString('latin1');
  let r = '';
  if (font.bytes === 2) { for (let i = 0; i + 1 < bytes.length; i += 2) r += font.map.get(bytes.readUInt16BE(i)) ?? ''; return r; }
  for (const b of bytes) r += font.map.get(b) ?? String.fromCharCode(b);
  return r;
}
// the text drawn by one content stream
function contentText(t, fontOf) {
  let out = '', font = null, last = null; const toks = [];
  const push = (x) => { out += x; };
  for (let i = 0; i < t.length;) {
    const c = t[i];
    if (c === '(') { const [b, j] = literal(t, i); toks.push({ s: b }); i = j; continue; }
    if (c === '<' && t[i + 1] !== '<') { const j = t.indexOf('>', i); toks.push({ s: hexBytes(t.slice(i + 1, j)) }); i = j + 1; continue; }
    if (c === '[') { toks.push({ open: true }); i++; continue; }
    if (c === ']') { const arr = []; while (toks.length && !toks[toks.length - 1].open) arr.unshift(toks.pop()); toks.pop(); toks.push({ arr }); i++; continue; }
    if (c === '%') { const j = t.indexOf('\n', i); i = j < 0 ? t.length : j; continue; }
    if (/\s/.test(c)) { i++; continue; }
    const m = /^(\/[^\s/\[\]()<>{}%]+|[-+]?\d*\.?\d+|[A-Za-z'"*]+[0-9*]?|<<|>>|\{|\})/.exec(t.slice(i, i + 64));
    if (!m) { i++; continue; }
    const w = m[1]; i += w.length;
    if (w[0] === '/' ) { toks.push({ n: w.slice(1) }); continue; }
    if (/^[-+]?\d*\.?\d+$/.test(w)) { toks.push({ v: +w }); continue; }
    // operators
    if (w === 'Tf') { const nm = toks.slice().reverse().find((x) => x.n); font = nm ? fontOf(nm.n) : null; }
    else if (w === 'Tj' || w === "'" || w === '"') { const s = toks.slice().reverse().find((x) => x.s); if (w !== 'Tj') push('\n'); if (s) push(decode(s.s, font)); }
    else if (w === 'TJ') { const a = toks.slice().reverse().find((x) => x.arr); if (a) for (const x of a.arr) { if (x.s) push(decode(x.s, font)); else if (x.v != null && x.v < -180) push(' '); } }
    else if (w === 'T*') push('\n');
    // a move along the same line is usually kerning (writers put real spaces in the text), so it adds nothing: a stray
    // space would split a word ("T ier") and search matches parts of words anyway
    else if (w === 'Td' || w === 'TD') { const nums = toks.filter((x) => x.v != null).slice(-2); if (nums.length === 2 && Math.abs(nums[1].v) > 0.1) push('\n'); }
    else if (w === 'Tm') { const y = toks.filter((x) => x.v != null).slice(-1)[0]; push(last != null && y && Math.abs(y.v - last) > 0.1 ? '\n' : ' '); last = y ? y.v : last; }
    else if (w === 'ET') push(' ');
    toks.length = 0;
  }
  return out;
}
// the whole document's text ('' when there's none to find)
function pdfText(buf) {
  if (!Buffer.isBuffer(buf) || buf.subarray(0, 1024).toString('latin1').indexOf('%PDF') < 0) return null;
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(buf.subarray(Math.max(0, buf.length - 4096)).toString('latin1')) || /\/Encrypt\s*<</.test(buf.toString('latin1'))) return '';
  const strs = streams(buf), objs = objects(buf, strs), byNum = new Map(strs.map((x) => [x.num, x]));
  // fonts by their resource name (/F1 …), from every page's resources; each with its ToUnicode map if it has one
  const cmaps = new Map(), fonts = new Map();
  const cmapFor = (n) => { if (cmaps.has(n)) return cmaps.get(n); const st = byNum.get(n), d = st && streamData(st.dict, st.raw), c = d ? cmapOf(d.toString('latin1')) : null; cmaps.set(n, c); return c; };
  const deref = (body) => { const r = /^\s*(\d+)\s+\d+\s+R\s*$/.exec(body || ''); return r ? objs.get(+r[1]) || '' : body || ''; };
  const fontEntry = (n) => { const o = objs.get(n) || ''; const tu = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(o); const two = /\/Subtype\s*\/Type0/.test(o); return tu ? cmapFor(+tu[1]) || (two ? { bytes: 2, map: new Map() } : null) : two ? { bytes: 2, map: new Map() } : null; };
  for (const body of objs.values()) {
    const fm = /\/Font\s*(<<([^<>]*(?:<<[^<>]*>>[^<>]*)*)>>|(\d+)\s+\d+\s+R)/.exec(body); if (!fm) continue;
    const dict = fm[2] != null ? fm[2] : deref(fm[3] + ' 0 R'); let r; const re = /\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g;
    while ((r = re.exec(dict))) if (!fonts.has(r[1])) fonts.set(r[1], fontEntry(+r[2]));
  }
  const fontOf = (name) => fonts.get(name) || null;
  let text = '';
  for (const st of strs) {
    if (/\/(Subtype\s*\/(Image|Form|Type1C|CIDFontType0C|OpenType)|Type\s*\/(ObjStm|XRef|Metadata|EmbeddedFile)|Length1|Length2)/.test(st.dict) && !/\/Subtype\s*\/Form/.test(st.dict)) continue;
    const d = streamData(st.dict, st.raw); if (!d || d.length > MAX_OUT) continue;
    const t = d.toString('latin1'); if (!/\bBT\b/.test(t) || !/T[jJ]|'|"/.test(t)) continue;
    text += contentText(t, fontOf) + '\n';
    if (text.length > 2e6) break;
  }
  return text.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}
module.exports = { pdfText };
