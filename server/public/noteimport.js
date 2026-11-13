'use strict';
// CrewDesk: import past team notes from a document. Everything is read in the browser:
//   .docx (formatting kept), old .doc (text only), .htm/.html, .txt/.md, or text pasted from the document.
// The file is split into days at lines that are just a date ("October 29th, 2026", "Thu 10/29/2026", "2026-10-29").
// Text before the first date can become the team header; the first picture can become the team logo.
(() => {
const { smallestPicture, ACT, CHANGE, TN, OO, $, modal, closeModal, toast, api, esc, iso, parse, nice, route, todayD, addDays } = window.CD;

const NI = { blocks: null, preface: null, logo: null, days: [], source: '', kind: '', pics: [] };
let PICS = [];   // pictures found while reading a file; blocks refer to them as <img data-ni="n">
const niPic = (dataUrl) => { let k = PICS.indexOf(dataUrl); if (k < 0) { PICS.push(dataUrl); k = PICS.length - 1; } return '<img data-ni="' + k + '" alt="">'; };

// ---------- zip (for .docx) ----------
async function niUnzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), out = {};
  let e = buf.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('That file isn’t a Word (.docx) or OpenDocument (.odt) file.');
  const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true);
  for (let i = 0; i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), loc = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
    const start = loc + 30 + v.getUint16(loc + 26, true) + v.getUint16(loc + 28, true), data = u8.subarray(start, start + csize);
    out[name] = { method, data };
    p += 46 + nlen + xlen + clen;
  }
  out.read = async (name, asText) => {
    const f = out[name]; if (!f) return null;
    let bytes = f.data;
    if (f.method === 8) bytes = new Uint8Array(await new Response(new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    return asText ? new TextDecoder().decode(bytes) : bytes;
  };
  return out;
}
const niB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };

// ---------- .docx -> blocks ----------
const HL = { yellow: '#FEF08A', green: '#BBF7D0', cyan: '#A5F3FC', magenta: '#F5D0FE', blue: '#BFDBFE', red: '#FECACA', darkYellow: '#FDE68A', lightGray: '#E5E7EB', darkGray: '#9CA3AF' };
async function niDocx(buf) {
  const z = await niUnzip(buf), W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const xml = await z.read('word/document.xml', true); if (!xml) throw new Error('That .docx has no document inside.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const relsX = await z.read('word/_rels/document.xml.rels', true), rels = {};
  if (relsX) new DOMParser().parseFromString(relsX, 'application/xml').querySelectorAll('Relationship').forEach((r) => { rels[r.getAttribute('Id')] = { target: r.getAttribute('Target'), mode: r.getAttribute('TargetMode') }; });
  const numX = await z.read('word/numbering.xml', true), numFmt = {};
  if (numX) {
    const nd = new DOMParser().parseFromString(numX, 'application/xml'), abs = {};
    for (const a of nd.getElementsByTagNameNS(W, 'abstractNum')) { const l0 = [...a.getElementsByTagNameNS(W, 'lvl')].find((l) => l.getAttributeNS(W, 'ilvl') === '0'); const f = l0 && l0.getElementsByTagNameNS(W, 'numFmt')[0]; abs[a.getAttributeNS(W, 'abstractNumId')] = f ? f.getAttributeNS(W, 'val') : 'bullet'; }
    for (const nn of nd.getElementsByTagNameNS(W, 'num')) { const a = nn.getElementsByTagNameNS(W, 'abstractNumId')[0]; numFmt[nn.getAttributeNS(W, 'numId')] = a ? abs[a.getAttributeNS(W, 'val')] : 'bullet'; }
  }
  const at = (el, name) => (el ? el.getAttributeNS(W, name) : null), kid = (el, name) => (el ? [...el.children].find((c) => c.localName === name) : null);
  const RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const picFromRel = async (id) => {
    const r = id && rels[id]; if (!r || r.mode === 'External') return '';
    const path = r.target.startsWith('/') ? r.target.slice(1) : 'word/' + r.target.replace(/^\.?\//, ''), bytes = await z.read(path); if (!bytes) return '';
    const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }[path.split('.').pop().toLowerCase()];
    return type ? niPic('data:' + type + ';base64,' + niB64(bytes)) : '';   // EMF/WMF drawings can't be shown in a browser, so they're skipped
  };
  const imgOf = async (drawing) => { const blip = drawing.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'blip')[0]; return picFromRel(blip && blip.getAttributeNS(RNS, 'embed')); };
  const runHtml = (r) => {
    const pr = kid(r, 'rPr'); let txt = '';
    for (const c of r.children) {
      if (c.localName === 't') txt += esc(c.textContent);
      else if (c.localName === 'tab') txt += ' ';
      else if (c.localName === 'br' || c.localName === 'cr') txt += '<br>';
      else if (c.localName === 'noBreakHyphen') txt += '-';
    }
    if (!txt) return '';
    if (pr) {
      const on = (n) => { const e = kid(pr, n); return e && at(e, 'val') !== '0' && at(e, 'val') !== 'false'; };
      const st = [], col = at(kid(pr, 'color'), 'val'), hl = at(kid(pr, 'highlight'), 'val'), shd = at(kid(pr, 'shd'), 'fill');
      if (col && /^[0-9A-Fa-f]{6}$/.test(col) && !/^000000$/.test(col)) st.push('color:#' + col);
      if (hl && HL[hl]) st.push('background-color:' + HL[hl]); else if (shd && /^[0-9A-Fa-f]{6}$/.test(shd) && !/^(auto|FFFFFF)$/i.test(shd)) st.push('background-color:#' + shd);
      if (st.length) txt = '<span style="' + st.join(';') + '">' + txt + '</span>';
      if (on('strike')) txt = '<s>' + txt + '</s>'; if (on('u')) txt = '<u>' + txt + '</u>'; if (on('i')) txt = '<i>' + txt + '</i>'; if (on('b')) txt = '<b>' + txt + '</b>';
    }
    return txt;
  };
  const blocks = [];
  const para = async (p) => {
    let html = '';
    const walk = async (el) => {
      for (const c of el.children) {
        if (c.localName === 'r') {
          const dr = [...c.getElementsByTagNameNS(W, 'drawing')];
          for (const d of dr) html += await imgOf(d);
          if (!dr.length) for (const d of c.getElementsByTagNameNS('urn:schemas-microsoft-com:vml', 'imagedata')) html += await picFromRel(d.getAttributeNS(RNS, 'id'));   // older-style pictures
          html += runHtml(c);
        }
        else if (c.localName === 'hyperlink') { const r = rels[c.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')]; const before = html; html = ''; await walk(c); const inner = html; html = before + (r && /^(https?:|mailto:)/i.test(r.target) ? '<a href="' + esc(r.target) + '">' + inner + '</a>' : inner); }
        else if (['ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple'].includes(c.localName)) await walk(c);
      }
    };
    await walk(p);
    const pPr = kid(p, 'pPr'), sty = at(kid(pPr, 'pStyle'), 'val') || '', np = kid(pPr, 'numPr');
    const text = new DOMParser().parseFromString('<p>' + html + '</p>', 'text/html').body.textContent.replace(/\s+/g, ' ').trim(), pic = html.includes('data-ni=');
    if (np) { const id = at(kid(np, 'numId'), 'val'); if (id && id !== '0') return blocks.push({ kind: (numFmt[id] || 'bullet') === 'bullet' ? 'ul' : 'ol', html, text, pic }); }
    if (/^List(Bullet|Number|Paragraph)?\d*$/i.test(sty.replace(/\s+/g, '')) && /List(Bullet|Number)/i.test(sty.replace(/\s+/g, ''))) return blocks.push({ kind: /Number/i.test(sty) ? 'ol' : 'ul', html, text, pic });
    blocks.push({ kind: /^(Heading|Title)/i.test(sty) ? 'h' : 'p', html, text, pic });
  };
  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  // a real grid (2+ rows and columns, no date headings inside) stays a table; other tables were only used for layout
  const table = async (tbl) => {
    const rows = [];
    for (const tr of [...tbl.children].filter((c) => c.localName === 'tr')) {
      const cells = [];
      for (const tc of [...tr.children].filter((c) => c.localName === 'tc')) {
        const start = blocks.length; for (const p of tc.getElementsByTagNameNS(W, 'p')) await para(p);
        const got = blocks.splice(start), span = +at(kid(kid(tc, 'tcPr'), 'gridSpan'), 'val') || 1;
        cells.push({ html: got.map((b) => b.html).filter(Boolean).join('<br>'), text: got.map((b) => b.text).filter(Boolean).join(' '), pic: got.some((b) => b.pic), span });
      }
      rows.push(cells);
    }
    return niTableBlock(rows);
  };
  const walkBody = async (el) => { for (const c of el.children) {
    if (c.localName === 'p') await para(c);
    else if (c.localName === 'tbl') { const start = blocks.length, b = await table(c); if (b) blocks.push(b); else { blocks.splice(start); await walkBody(c); } }
    else if (c.localName === 'tr' || c.localName === 'tc' || c.localName === 'sdt' || c.localName === 'sdtContent') await walkBody(c); } };
  await walkBody(body);
  return { blocks };
}

// ---------- OpenDocument .odt (LibreOffice, OpenOffice, Google Docs downloads) -> the same blocks as .docx ----------
// content.xml holds the text; pictures are files in the zip (Pictures/...). Styles come from the automatic styles in
// content.xml and the named ones in styles.xml: bold, italic, underline, strike, color and highlight on text; headings by
// paragraph style or <text:h>; bulleted or numbered lists by list style.
async function niOdt(buf) {
  const z = await niUnzip(buf), xml = await z.read('content.xml', true); if (!xml) throw new Error('That .odt has no document inside.');
  const TX = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0', ST = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0', FO = 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0';
  const DR = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0', XL = 'http://www.w3.org/1999/xlink', TB = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0', OF = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
  const parse = (t) => new DOMParser().parseFromString(t, 'application/xml'), doc = parse(xml), sx = await z.read('styles.xml', true), sdoc = sx ? parse(sx) : null;
  const sty = { paragraph: {}, text: {} }, listKind = {};
  for (const d of [sdoc, doc]) if (d) {
    for (const st of d.getElementsByTagNameNS(ST, 'style')) {
      const fam = st.getAttributeNS(ST, 'family'); if (!sty[fam]) continue;
      const tp = [...st.children].find((c) => c.localName === 'text-properties'), g = (ns, n) => (tp ? tp.getAttributeNS(ns, n) || '' : '');
      sty[fam][st.getAttributeNS(ST, 'name')] = { parent: st.getAttributeNS(ST, 'parent-style-name') || '', list: st.getAttributeNS(ST, 'list-style-name') || '',
        b: /bold|^[6-9]00$/.test(g(FO, 'font-weight')) || null, i: g(FO, 'font-style') === 'italic' || null, u: !!g(ST, 'text-underline-style') && g(ST, 'text-underline-style') !== 'none' || null,
        s: !!g(ST, 'text-line-through-style') && g(ST, 'text-line-through-style') !== 'none' || null, color: g(FO, 'color'), bg: g(FO, 'background-color') };
    }
    for (const ls of d.getElementsByTagNameNS(TX, 'list-style')) { const first = [...ls.children].find((c) => /^list-level-style-(number|bullet|image)$/.test(c.localName)); listKind[ls.getAttributeNS(ST, 'name')] = first && first.localName === 'list-level-style-number' ? 'ol' : 'ul'; }
  }
  const look = (fam, name, key) => { for (let k = 0, n = name; n && k < 8; k++) { const x = sty[fam][n]; if (!x) return null; if (x[key] != null && x[key] !== '') return x[key]; n = x.parent; } return null; };
  const isHead = (name) => { for (let k = 0, n = name; n && k < 8; k++) { if (/^(Heading|Title)/i.test(n.replace(/_20_/g, ' '))) return true; n = (sty.paragraph[n] || {}).parent; } return false; };
  const pic = async (href) => {
    if (!href || /^[a-z]+:/i.test(href)) return '';   // a picture linked from outside the file can't be read
    const path = href.replace(/^\.\//, ''), type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }[path.split('.').pop().toLowerCase()];
    const bytes = type ? await z.read(path) : null; return bytes ? niPic('data:' + type + ';base64,' + niB64(bytes)) : '';   // .svm/.wmf/.emf drawings are skipped
  };
  const wrap = (html, name) => {
    if (!html || !name) return html;
    const st = [], col = look('text', name, 'color'), bg = look('text', name, 'bg');
    if (col && /^#[0-9a-f]{6}$/i.test(col) && !/^#000000$/.test(col)) st.push('color:' + col);
    if (bg && /^#[0-9a-f]{6}$/i.test(bg) && !/^#ffffff$/i.test(bg)) st.push('background-color:' + bg);
    if (st.length) html = '<span style="' + st.join(';') + '">' + html + '</span>';
    if (look('text', name, 's')) html = '<s>' + html + '</s>'; if (look('text', name, 'u')) html = '<u>' + html + '</u>';
    if (look('text', name, 'i')) html = '<i>' + html + '</i>'; if (look('text', name, 'b')) html = '<b>' + html + '</b>';
    return html;
  };
  const inline = async (el) => {
    let html = '';
    for (const c of el.childNodes) {
      if (c.nodeType === 3) { html += esc(c.nodeValue); continue; }
      if (c.nodeType !== 1) continue;
      const n = c.localName;
      if (n === 's') html += ' '.repeat(Math.min(20, +c.getAttributeNS(TX, 'c') || 1));
      else if (n === 'tab') html += ' ';
      else if (n === 'line-break') html += '<br>';
      else if (n === 'span') html += wrap(await inline(c), c.getAttributeNS(TX, 'style-name'));
      else if (n === 'a') { const href = c.getAttributeNS(XL, 'href') || '', inner = await inline(c); html += /^(https?:|mailto:)/i.test(href) ? '<a href="' + esc(href) + '">' + inner + '</a>' : inner; }
      else if (n === 'frame') { for (const im of c.getElementsByTagNameNS(DR, 'image')) { const h = await pic(im.getAttributeNS(XL, 'href')); if (h) { html += h; break; } }
        for (const tb of c.getElementsByTagNameNS(DR, 'text-box')) for (const p of tb.getElementsByTagNameNS(TX, 'p')) html += ' ' + await inline(p); }
      else if (['note', 'annotation', 'annotation-end', 'bookmark', 'bookmark-start', 'bookmark-end', 'soft-page-break', 'sequence-decls', 'tracked-changes'].includes(n)) continue;
      else html += await inline(c);
    }
    return html;
  };
  const blocks = [];
  const para = async (p, kind) => {
    const name = p.getAttributeNS(TX, 'style-name') || '', html = await inline(p);
    const text = new DOMParser().parseFromString('<p>' + html + '</p>', 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
    blocks.push({ kind: kind || (p.localName === 'h' || isHead(name) ? 'h' : 'p'), html, text, pic: html.includes('data-ni=') });
  };
  const list = async (l, kind) => {
    const k = listKind[l.getAttributeNS(TX, 'style-name')] || kind || 'ul';
    for (const it of [...l.children].filter((c) => c.localName === 'list-item' || c.localName === 'list-header'))
      for (const c of it.children) { if (c.localName === 'list') await list(c, k); else if (c.localName === 'p' || c.localName === 'h') await para(c, k); }
  };
  const table = async (tbl) => {
    const rows = [], rowEls = [...tbl.getElementsByTagNameNS(TB, 'table-row')].filter((r) => r.closest && r.parentNode && (r.parentNode === tbl || r.parentNode.parentNode === tbl));
    for (const tr of rowEls) {
      const cells = [];
      for (const tc of [...tr.children].filter((c) => c.localName === 'table-cell')) {
        const start = blocks.length; await walk(tc); const got = blocks.splice(start), span = +tc.getAttributeNS(TB, 'number-columns-spanned') || 1;
        cells.push({ html: got.map((b) => b.html).filter(Boolean).join('<br>'), text: got.map((b) => b.text).filter(Boolean).join(' '), pic: got.some((b) => b.pic), span });
      }
      rows.push(cells);
    }
    return niTableBlock(rows);
  };
  const walk = async (el) => { for (const c of el.children) {
    if (c.localName === 'p' || c.localName === 'h') await para(c);
    else if (c.localName === 'list') await list(c, listKind[(sty.paragraph[c.getAttributeNS(TX, 'style-name')] || {}).list]);
    else if (c.localName === 'table') { const start = blocks.length, b = await table(c); if (b) blocks.push(b); else { blocks.splice(start); for (const tc of c.getElementsByTagNameNS(TB, 'table-cell')) await walk(tc); } }
    else if (['section', 'table-cell', 'div'].includes(c.localName)) await walk(c);
  } };
  const body = doc.getElementsByTagNameNS(OF, 'text')[0]; if (!body) throw new Error('That .odt has no text in it.');
  await walk(body);
  return { blocks };
}
// a zip file is either Word (.docx) or OpenDocument (.odt): look inside to tell
async function niZipDoc(buf) {
  const z = await niUnzip(buf);
  if (z['word/document.xml']) return { r: await niDocx(buf), kind: 'docx' };
  if (z['content.xml']) return { r: await niOdt(buf), kind: 'odt' };
  throw new Error('That file isn’t a Word (.docx) or OpenDocument (.odt) file.');
}

// ---------- old Word .doc (binary) -> text blocks ----------
function niDoc(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf);
  if (v.getUint32(0, true) !== 0xE011CFD0) throw new Error('That file isn’t a Word document.');
  const ssz = 1 << v.getUint16(0x1E, true), mss = 1 << v.getUint16(0x20, true), cutoff = v.getUint32(0x38, true);
  const off = (s) => (s + 1) * ssz, fatSecs = [];
  for (let i = 0; i < 109; i++) { const s = v.getUint32(0x4C + i * 4, true); if (s < 0xFFFFFFFA) fatSecs.push(s); }
  for (let d = v.getUint32(0x44, true), k = 0; d < 0xFFFFFFFA && k < 10000; k++) { for (let i = 0; i < ssz / 4 - 1; i++) { const s = v.getUint32(off(d) + i * 4, true); if (s < 0xFFFFFFFA) fatSecs.push(s); } d = v.getUint32(off(d) + ssz - 4, true); }
  const fat = []; for (const s of fatSecs) for (let i = 0; i < ssz / 4; i++) fat.push(v.getUint32(off(s) + i * 4, true));
  const chain = (s, table) => { const out = []; for (let k = 0; s < 0xFFFFFFFA && k < 1e6; k++) { out.push(s); s = table[s]; } return out; };
  const readBig = (s, size) => { const parts = chain(s, fat).map((x) => u8.subarray(off(x), off(x) + ssz)), o = new Uint8Array(parts.length * ssz); parts.forEach((p, i) => o.set(p, i * ssz)); return o.subarray(0, size); };
  const dir = readBig(v.getUint32(0x30, true), 1e9), dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength), ents = [];
  for (let p = 0; p + 128 <= dir.length; p += 128) { const nl = dv.getUint16(p + 0x40, true); if (!nl) continue; ents.push({ name: new TextDecoder('utf-16le').decode(dir.subarray(p, p + nl - 2)), type: dir[p + 0x42], start: dv.getUint32(p + 0x74, true), size: dv.getUint32(p + 0x78, true) }); }
  const root = ents.find((e) => e.type === 5), mini = root ? readBig(root.start, root.size) : new Uint8Array(0);
  const mfat = []; if (v.getUint32(0x40, true)) for (const s of chain(v.getUint32(0x3C, true), fat)) for (let i = 0; i < ssz / 4; i++) mfat.push(v.getUint32(off(s) + i * 4, true));
  const stream = (name) => { const e = ents.find((x) => x.name === name && x.type === 2); if (!e) return null; if (e.size >= cutoff) return readBig(e.start, e.size);
    const parts = chain(e.start, mfat), o = new Uint8Array(parts.length * mss); parts.forEach((x, i) => o.set(mini.subarray(x * mss, x * mss + mss), i * mss)); return o.subarray(0, e.size); };
  const wd = stream('WordDocument'); if (!wd) throw new Error('That file isn’t a Word document.');
  const w = new DataView(wd.buffer, wd.byteOffset, wd.byteLength); if (w.getUint16(0, true) !== 0xA5EC) throw new Error('This Word file is too old to read. Save it as .docx and try again.');
  const tbl = stream(w.getUint16(0x0A, true) & 0x0200 ? '1Table' : '0Table'); if (!tbl) throw new Error('Couldn’t read this Word file. Save it as .docx and try again.');
  const ccpText = w.getUint32(0x4C, true), fcClx = w.getUint32(0x1A2, true), lcbClx = w.getUint32(0x1A6, true), t = new DataView(tbl.buffer, tbl.byteOffset, tbl.byteLength);
  let p = fcClx; while (p < fcClx + lcbClx && tbl[p] === 1) p += 3 + t.getInt16(p + 1, true);
  if (tbl[p] !== 2) throw new Error('Couldn’t read this Word file. Save it as .docx and try again.');
  const lcb = t.getUint32(p + 1, true), pl = p + 5, n = (lcb - 4) / 12, cp1252 = new TextDecoder('windows-1252'), u16 = new TextDecoder('utf-16le');
  let text = '';
  for (let i = 0; i < n && text.length < ccpText; i++) {
    const cp0 = t.getUint32(pl + i * 4, true), cp1 = t.getUint32(pl + (i + 1) * 4, true), fc = t.getUint32(pl + (n + 1) * 4 + i * 8 + 2, true), len = cp1 - cp0;
    text += fc & 0x40000000 ? cp1252.decode(wd.subarray((fc & 0x3FFFFFFF) / 2, (fc & 0x3FFFFFFF) / 2 + len)) : u16.decode(wd.subarray(fc, fc + len * 2));
  }
  text = text.slice(0, ccpText).replace(/\x13[^\x14\x15]*\x14?([^\x15]*)\x15/g, '$1').replace(/[\x13\x14\x15\x01\x08\x02\x05]/g, '').replace(/\x0B/g, '\n').replace(/\x07/g, '\r').replace(/\x0C/g, '\r');
  return { blocks: text.split('\r').map((l) => ({ kind: 'p', html: esc(l.replace(/\s+$/, '')).replace(/\n/g, '<br>'), text: l.replace(/\s+/g, ' ').trim() })), logo: null };
}

// ---------- HTML (saved web page or paste) and plain text ----------
// rows: [[{html, text, pic, span}]] -> one 'table' block, or null when it looks like a layout table
function niTableBlock(rows) {
  rows = rows.filter((r) => r.some((c) => c.text || c.pic));
  const width = Math.max(0, ...rows.map((r) => r.reduce((a, c) => a + (c.span || 1), 0)));
  if (rows.length < 2 || width < 2 || width > 20) return null;
  if (rows.some((r) => r.some((c) => c.text.length > 300))) return null;   // long paragraphs in cells: a layout table holding notes
  if (rows.some((r) => r.length === 1 && r[0].text && niDateOf(r[0].text))) return null;   // a full-width date heading inside the table
  const html = '<table><tbody>' + rows.map((r, i) => '<tr>' + r.map((c) => { const tag = i === 0 ? 'th' : 'td'; return '<' + tag + (c.span > 1 ? ' colspan="' + c.span + '"' : '') + '>' + (c.html || '<br>') + '</' + tag + '>'; }).join('') + '</tr>').join('') + '</tbody></table>';
  return { kind: 'table', html, text: rows.map((r) => r.map((c) => c.text).join(' ')).join(' ').trim(), pic: rows.some((r) => r.some((c) => c.pic)) };
}
function niHtml(html) {
  const d = new DOMParser().parseFromString(html, 'text/html'), blocks = []; let logo = null;
  [...d.images].forEach((i) => { const src = i.getAttribute('src') || ''; if (/^data:image\/(png|jpe?g|gif|webp|bmp);base64,/i.test(src)) { const t = d.createElement('template'); t.innerHTML = niPic(src); i.replaceWith(t.content); } else i.remove(); });
  const BLOCK = /^(P|DIV|H[1-6]|LI|BLOCKQUOTE|TR|TD|TH|UL|OL|TABLE|TBODY|SECTION|ARTICLE|HEADER|FOOTER|MAIN|BODY|CENTER)$/;
  const leaf = (el) => ![...el.children].some((c) => BLOCK.test(c.tagName));
  const walk = (el) => {
    for (const c of el.children) {
      if (/^(SCRIPT|STYLE|HEAD|TITLE|META|LINK)$/.test(c.tagName)) continue;
      if (c.tagName === 'TABLE') {
        const rows = [...c.rows].map((r) => [...r.cells].map((x) => ({ html: x.innerHTML.replace(/<\/?(p|div)\b[^>]*>/gi, (t) => (t[1] === '/' ? '<br>' : '')).replace(/(<br>\s*)+$/i, ''), text: x.textContent.replace(/\s+/g, ' ').trim(), pic: !!x.querySelector('img[data-ni]'), span: +x.getAttribute('colspan') || 1 })));
        const b = niTableBlock(rows); if (b) { blocks.push(b); continue; }
      }
      if (BLOCK.test(c.tagName) && !leaf(c)) { walk(c); continue; }
      if (!BLOCK.test(c.tagName) && c.tagName !== 'BR') { if (!c.textContent.trim()) continue; }
      const kind = c.tagName === 'LI' ? (c.parentElement && c.parentElement.tagName === 'OL' ? 'ol' : 'ul') : /^H[1-6]$/.test(c.tagName) ? 'h' : 'p';
      blocks.push({ kind, html: c.innerHTML, text: c.textContent.replace(/\s+/g, ' ').trim(), pic: !!c.querySelector('img[data-ni]') });
    }
  };
  walk(d.body);
  // a bare-text paste has no block elements: fall back to lines
  if (!blocks.length && d.body.textContent.trim()) return niText(d.body.textContent);
  return { blocks };
}
function niText(s) {
  return { blocks: s.replace(/\r\n?/g, '\n').split('\n').map((l) => { const m = l.match(/^\s*(?:[-*•◦▪]|\d+[.)])\s+(.*)$/);
    const body = m ? m[1] : l; const html = esc(body).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    return { kind: m ? (/^\s*\d/.test(l) ? 'ol' : 'ul') : /^#{1,6}\s/.test(l) ? 'h' : 'p', html: html.replace(/^#{1,6}\s+/, ''), text: body.replace(/\s+/g, ' ').trim() }; }), logo: null };
}

// ---------- dates ----------
const NI_MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const NI_M = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const NI_WD = '(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?\\.?,?\\s+)?';
const NI_RE = [
  [new RegExp('^' + NI_WD + NI_M + '\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?', 'i'), (m) => [m[3], NI_MON[m[1].slice(0, 3).toLowerCase()], +m[2]]],
  [new RegExp('^' + NI_WD + '(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + NI_M + ',?(?:\\s+(\\d{4}))?', 'i'), (m) => [m[3], NI_MON[m[2].slice(0, 3).toLowerCase()], +m[1]]],
  [/^(\d{4})-(\d{1,2})-(\d{1,2})/, (m) => [m[1], +m[2] - 1, +m[3]]],
  [new RegExp('^' + NI_WD + '(\\d{1,2})[/.-](\\d{1,2})(?:[/.-](\\d{2,4}))?', 'i'), (m) => [m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : null, +m[1] - 1, +m[2], !m[3]]],
];
function niDateOf(text, lastYear) {
  const s = text.replace(/^[^A-Za-z0-9]+/, '').replace(/^(date|day|notes?( for)?)\s*[:\-–]\s*/i, '').trim();
  if (!s || s.length > 70) return null;
  for (const [re, f] of NI_RE) {
    const m = s.match(re); if (!m) continue;
    const rest = s.slice(m[0].length).replace(/^[\s,.:;–—-]+/, '').trim(), [y, mo, d, noYearNumeric] = f(m);
    if (rest.length > 30 || (noYearNumeric && rest)) return null;   // "2/3 of the team" is not a date line
    if (!(mo >= 0 && mo < 12 && d >= 1 && d <= 31)) return null;
    let year = y ? +y : lastYear || todayD().getFullYear(), dt = new Date(year, mo, d);
    if (!y && dt > todayD()) dt = new Date(year - 1, mo, d);   // no year on the line: never guess a date after today
    if (dt.getMonth() !== mo) return null;
    return { date: iso(dt), year: !!y };
  }
  return null;
}

// ---------- split blocks into a preface and days ----------
const niHas = (b) => !!(b.text || b.pic);
function niSplit(blocks) {
  const days = []; let pre = [], cur = null, empty = 0, lastYear = null, seenDate = false;
  for (const b of blocks) {
    if (!b.text && !b.pic) { empty++; if (cur && cur.blocks.length) cur.blocks.push(b); continue; }
    const dt = b.text && b.kind !== 'ul' && b.kind !== 'ol' && b.kind !== 'table' ? niDateOf(b.text, lastYear) : null;
    if (dt) { if (dt.year) lastYear = +dt.date.slice(0, 4); seenDate = true; cur = { date: dt.date, label: b.text, blocks: [], noYear: !dt.year }; days.push(cur); empty = 0; continue; }
    if (cur && empty >= 3 && cur.blocks.some(niHas)) { cur = { date: '', label: '', blocks: [] }; days.push(cur); }   // a big gap with no date line: a new, undated day
    empty = 0;
    if (!seenDate) pre.push(b); else cur.blocks.push(b);
  }
  if (!seenDate && pre.length) { days.push({ date: '', label: '', blocks: pre }); pre = []; }
  for (const d of days) { while (d.blocks.length && !niHas(d.blocks[d.blocks.length - 1])) d.blocks.pop(); while (d.blocks.length && !niHas(d.blocks[0])) d.blocks.shift(); }
  return { preface: pre.filter((b, i, a) => niHas(b) || (i && niHas(a[i - 1]))), days: days.filter((d) => d.blocks.some(niHas)) };
}
const NI_PILL = /^([A-Za-z][A-Za-z0-9 /&'’()+-]{1,32}?)\s*:\s*(.*\d.*)$/;
function niHtmlOf(blocks, pills) {
  let out = '', list = null;
  for (const b of blocks) {
    const li = b.kind === 'ul' || b.kind === 'ol';
    if (list && (!li || b.kind !== list)) { out += '</' + list + '>'; list = null; }
    if (li) { if (!list) { out += '<' + b.kind + '>'; list = b.kind; } out += '<li>' + b.html + '</li>'; continue; }
    if (b.kind === 'table') { out += b.html; continue; }
    if (!b.text && !b.pic) { out += '<p><br></p>'; continue; }
    const m = pills && !b.pic && b.text.match(NI_PILL);
    if (m) { out += '<p><span class="stat">' + esc(m[1].trim()) + ' <b>' + esc(m[2].trim()) + '</b></span></p>'; continue; }
    out += b.kind === 'h' ? '<h3>' + b.html + '</h3>' : '<p>' + b.html + '</p>';
  }
  if (list) out += '</' + list + '>';
  return out.replace(/(<p><br><\/p>){2,}/g, '<p><br></p>');
}

// ---------- the import window ----------
const niTitle = () => (NI.target.kind === 'snotes' ? 'Import shared notes' : NI.target.kind === 'oneone' ? 'Import past 1x1 notes with ' + esc(NI.target.name) : NI.target.dept ? 'Import past meeting notes' : 'Import past team notes');
ACT.tnImport = () => niOpen({ kind: 'team', id: TN.kind === 'dept' || TN.kind === 'lead' ? TN.dept : TN.team, base: TN.base, dept: TN.kind === 'dept' || TN.kind === 'lead' });   // department and leadership notes import the same way
ACT.snImport = (b) => niOpen({ kind: 'snotes', id: +b.dataset.team, folders: JSON.parse(b.dataset.folders || '[]') });   // shared notes (team module): one note per day
ACT.ooImport = (b) => niOpen({ kind: 'oneone', id: OO.cur, name: b.dataset.name || 'this agent' });
ACT.niReopen = () => niOpen(NI.target);
function niOpen(target) {
  Object.assign(NI, { blocks: null, preface: null, logo: null, days: [], source: '', kind: '', year: null, target });
  modal('<h2>' + niTitle() + '</h2><p class="sub" style="margin-bottom:12px">Pick the document ' + (target.kind === 'oneone' ? 'your 1x1 notes with ' + esc(target.name) + ' are in. Only the two of you will see what you import.' : target.kind === 'snotes' ? 'your notes are in. Each date becomes its own shared note, titled with the date and filed under its month.' : 'your team’s notes are in.') + ' CrewDesk splits it into days wherever a line is just a date, like <b>October 29th, 2026</b> or <b>10/29/2026</b>, and shows you every day before anything is saved.</p>' +
    '<label class="nidrop" id="niDrop"><input type="file" accept=".docx,.doc,.odt,.htm,.html,.txt,.md,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text,application/msword,text/html,text/plain" data-change="niFile" hidden>' +
    '<b>Choose a file</b><span>Word (.docx or .doc), OpenDocument (.odt), web page (.htm), or text (.txt or .md). You can also drop it here.</span></label>' +
    (target.kind === 'snotes' ? '<p class="sub" style="font-size:13px;margin:10px 0 0">Want each file as its own note instead of splitting by date? <button class="linkbtn" data-act="nfOpen" data-kind="shared" data-team="' + target.id + '" data-folders="' + esc(JSON.stringify(target.folders || [])) + '">Import whole files</button></p>' : '') +
    '<details class="nipaste"><summary>Or paste the notes instead</summary><div class="nipbox" id="niPaste" contenteditable="true" aria-label="Paste your notes here"></div><button class="btn sm" data-act="niPasted">Read pasted notes</button></details>' +
    '<p class="err" id="niErr"></p><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button></div>', true);
  const drop = $('#niDrop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) niRead(f); });
}
CHANGE.niFile = (el) => { const f = el.files[0]; if (f) niRead(f); };
ACT.niPasted = () => { const box = $('#niPaste'); if (!box.textContent.trim() && !box.querySelector('img')) return toast('Paste your notes into the box first.'); PICS = []; niLoad(niHtml(box.innerHTML), 'pasted notes', 'paste'); };
async function niRead(f) {
  const err = $('#niErr'); if (err) err.textContent = '';
  try {
    PICS = [];
    if (f.size > 40e6) throw new Error('That file is larger than 40 MB.');
    const name = f.name.toLowerCase(), buf = await f.arrayBuffer(), head = new Uint8Array(buf.slice(0, 8));
    let r, kind;
    if (head[0] === 0x50 && head[1] === 0x4B) ({ r, kind } = await niZipDoc(buf));
    else if (head[0] === 0xD0 && head[1] === 0xCF) { r = niDoc(buf); kind = 'doc'; }
    else { const txt = new TextDecoder().decode(buf); if (/\.html?$/.test(name) || /^\s*</.test(txt)) { r = niHtml(txt); kind = 'html'; } else { r = niText(txt); kind = 'text'; } }
    niLoad(r, f.name, kind);
  } catch (e) { if (err) err.textContent = e.message || 'Couldn’t read that file.'; }
}
function niLoad(r, source, kind) {
  const { preface, days } = niSplit(r.blocks);
  if (!days.length) { $('#niErr').textContent = 'No dated notes found. Each day should start with a line that is just the date, like “October 29th, 2026”.'; return; }
  const tdy = iso(todayD()), list = days.map((d) => ({ ...d, orig: d.date, on: !!d.date && d.date <= tdy }));   // a day dated after today starts unticked
  if (NI.target.kind === 'oneone' && preface.some(niHas)) list.unshift({ date: '', orig: '', label: '', blocks: preface, on: false, pre: true });
  // the team logo: the first picture before the first date (a team only)
  const lk = NI.target.kind === 'team' ? (preface.map((x) => x.html).join('').match(/data-ni="(\d+)"/) || [])[1] : undefined;
  Object.assign(NI, { blocks: r.blocks, preface, pics: PICS.slice(), logoKey: lk != null ? +lk : null, logo: lk != null ? PICS[+lk] : null, source, kind, days: list });
  niPaint();
}
function niPaint() {
  const team = NI.target.kind === 'team', b = team ? TN.data.board : {}, dated = NI.days.filter((d) => d.orig), dates = dated.map((d) => d.date).sort(), undated = NI.days.filter((d) => !d.orig && !d.pre).length, unset = NI.days.filter((d) => !d.date && !d.pre).length;
  const dup = {}; NI.days.forEach((d) => { if (d.date) dup[d.date] = (dup[d.date] || 0) + 1; });
  const preHtml = team && NI.preface ? niHtmlOf(NI.preface, false).replace(NI.logoKey != null ? '<img data-ni="' + NI.logoKey + '" alt="">' : '\u0000', '').replace(/^(<p>(<br>)?<\/p>)+/, '') : '';
  const pre = preHtml.replace(/<[^>]+>/g, '').trim() || /data-ni=/.test(preHtml) ? niShow(preHtml) : '', npics = new Set(NI.days.filter((d) => !d.pre).flatMap((d) => niKeys(niHtmlOf(d.blocks, false)))).size;
  const row = (d, i) => '<div class="nirow' + (d.on ? '' : ' off') + '"><label class="nichk"><input type="checkbox" data-change="niOn" data-i="' + i + '"' + (d.on ? ' checked' : '') + ' aria-label="Import this day"></label>' +
    '<input type="date" class="nidate" value="' + esc(d.date) + '" data-change="niDate" data-i="' + i + '" aria-label="Date">' +
    '<div class="nisnip"><span>' + (() => { const k = niKeys(niHtmlOf(d.blocks, false)).length; return (k ? ic('image') + ' ' + k + ' picture' + (k === 1 ? '' : 's') + (d.blocks.some((x) => x.text) ? ' · ' : '') : '') + esc(d.blocks.filter((x) => x.text).slice(0, 3).map((x) => x.text).join(' · ').slice(0, 160)); })() + '</span>' +
    (d.date > iso(todayD()) ? '<em class="niwarn nifut">' + nice(parse(d.date)) + ', ' + d.date.slice(0, 4) + ' is after today. Check the year before importing it.</em>' : '') +
    (d.pre && !d.date ? '<em class="niwarn">This is the text before the first date, often just a title. To import it, tick it and pick a date.</em>' : !d.date ? '<em class="niwarn">No date line above this part of the file. Pick its date, or use “Guess missing dates” above.</em>' : d.guess ? '<em class="niguess">Guessed: the workday ' + (d.guess.back ? 'before ' : 'after ') + nice(parse(d.guess.from)) + '. Check it before importing.</em>' : dup[d.date] > 1 ? '<em class="niwarn">' + nice(parse(d.date)) + ' appears more than once; only the first is kept.</em>' : '') +
    '<button class="linkbtn" data-act="niPeek" data-i="' + i + '">Preview</button><div class="nipeek rich" id="nipk' + i + '" hidden></div></div></div>';
  $('#modalBody').innerHTML = '<h2>' + niTitle() + '</h2>' +
    '<p class="sub" style="margin-bottom:12px">From <b>' + esc(NI.source) + '</b>: ' + dated.length + ' day' + (dated.length === 1 ? '' : 's') + (dates.length ? ', ' + nice(parse(dates[0])) + (dates[0].slice(0, 4) !== dates[dates.length - 1].slice(0, 4) ? ', ' + dates[0].slice(0, 4) : '') + ' to ' + nice(parse(dates[dates.length - 1])) + ', ' + dates[dates.length - 1].slice(0, 4) : '') +
      (npics ? ', with ' + npics + ' picture' + (npics === 1 ? '' : 's') : '') + '.' + (NI.kind === 'doc' ? ' This is an older .doc file, so only the text comes through (no pictures or formatting). To keep bold, colors and bullet lists, open it in Word and save it as .docx first.' : '') + '</p>' +
    (undated ? '<div class="niund"><span><b>' + undated + ' part' + (undated === 1 ? '' : 's') + ' of the file ' + (undated === 1 ? 'has' : 'have') + ' no date line</b>, so ' + (undated === 1 ? 'it isn’t' : 'they aren’t') + ' included yet. ' + (unset ? (unset === 1 ? 'It’s' : 'They’re') + ' at the bottom of the list with an empty date.' : 'Guessed dates are filled in below.') + '</span>' + (unset ? '<button class="btn sm" data-act="niGuess">Guess missing dates</button>' : '') + '</div>' : '') +
    (() => { const ny = NI.days.filter((d) => d.noYear && d.date); if (!ny.length) return '';
      const used = [...new Set(ny.map((d) => d.date.slice(0, 4)))].sort(), y0 = todayD().getFullYear(), cur = NI.year || used[used.length - 1];
      return '<div class="niund"><span><b>' + ny.length + ' day' + (ny.length === 1 ? ' has' : 's have') + ' no year in the file</b>, so CrewDesk used ' + used.join(' and ') + ' (never a date after today). If ' + (ny.length === 1 ? 'it’s' : 'they’re') + ' from another year, choose it here.</span>' +
        '<span class="row" style="gap:6px;flex:none"><select id="niYear" aria-label="Year for days without one" style="height:32px">' + Array.from({ length: 12 }, (_, i) => y0 - i).map((y) => '<option' + (String(y) === String(cur) ? ' selected' : '') + '>' + y + '</option>').join('') + '</select><button class="btn sm" data-act="niYearSet">Use this year</button></span></div>'; })() +
    (() => { const f = NI.days.filter((d) => d.date > iso(todayD())).length; return f ? '<div class="niund"><span><b>' + f + ' day' + (f === 1 ? ' is' : 's are') + ' dated after today</b>, so ' + (f === 1 ? 'it isn’t' : 'they aren’t') + ' ticked. That usually means the year is wrong. Fix the date, or tick ' + (f === 1 ? 'it' : 'them') + ' if the date is right.</span></div>' : ''; })() +
    (pre || NI.logo ? '<div class="nihead"><b>Before the first date</b>' +
      (pre ? '<label class="nicb"><input type="checkbox" id="niUseBlurb"' + (b.blurb ? '' : ' checked') + '> Use this as the team header blurb' + (b.blurb ? ' (replaces the current one)' : '') + '</label><div class="nipeek rich niprev">' + pre + '</div>' : '') +
      (NI.logo ? '<label class="nicb"><input type="checkbox" id="niUseLogo"' + (b.logo ? '' : ' checked') + '> Use the first picture as the team logo' + (b.logo ? ' (replaces the current one)' : '') + '</label><img class="nilogo" src="' + esc(NI.logo) + '" alt="First picture in the document">' : '') + '</div>' : '') +
    (NI.target.kind === 'snotes' ? '<div class="niopts"><div><b>Each day becomes a shared note</b><span class="sub" style="font-size:13px;display:block">Titled with its date, like “Thu, Oct 29, 2026”, and listed under that month. A day you’ve already imported is skipped. Pictures come along.</span></div>' +
      (NI.target.folders.length ? '<label class="nicb">Put them in <select id="niFolder" style="height:32px"><option value="">No folder</option>' + fpOptions(NI.target.folders, null) + '</select></label>' : '') + '</div>' :
    '<div class="niopts"><div><b>Days that already have notes</b>' +
      '<label class="nicb"><input type="radio" name="niMode" value="skip" checked> Keep what’s there and skip the imported day</label>' +
      '<label class="nicb"><input type="radio" name="niMode" value="append"> Add the imported notes below what’s there</label>' +
      '<label class="nicb"><input type="radio" name="niMode" value="replace"> Replace what’s there</label></div>' +
      '<label class="nicb"><input type="checkbox" id="niPills"> Turn lines like “Answer Rate: 96%” into stat pills</label></div>') +
    '<div class="nilist">' + NI.days.map(row).join('') + '</div>' +
    '<p class="err" id="niErr"></p><div class="acts nistick"><button class="btn" data-act="niReopen">Choose a different file</button><button class="btn primary" data-act="niGo" id="niGo">Import</button></div>';
  niCount();
}
// repaint the list, keeping the options the manager already set
const niKeep = () => ({ pills: $('#niPills') && $('#niPills').checked, mode: (document.querySelector('input[name=niMode]:checked') || {}).value, blurb: $('#niUseBlurb') && $('#niUseBlurb').checked, logo: $('#niUseLogo') && $('#niUseLogo').checked, folder: $('#niFolder') && $('#niFolder').value });
function niRepaint(keep) {
  niPaint();
  if (keep.pills != null && $('#niPills')) $('#niPills').checked = keep.pills;
  if (keep.mode) { const r = document.querySelector('input[name=niMode][value=' + keep.mode + ']'); if (r) r.checked = true; }
  if (keep.blurb != null && $('#niUseBlurb')) $('#niUseBlurb').checked = keep.blurb;
  if (keep.logo != null && $('#niUseLogo')) $('#niUseLogo').checked = keep.logo;
  if (keep.folder && $('#niFolder')) $('#niFolder').value = keep.folder;
}
// days whose line had no year all move to the year the manager picks (a day that would land after today stays unticked)
ACT.niYearSet = () => {
  const keep = niKeep(), y = +$('#niYear').value, tdy = iso(todayD()); if (!y) return;
  NI.year = y;
  NI.days.forEach((d) => {
    if (!d.noYear || !d.date) return;
    const o = parse(d.date), dt = new Date(y, o.getMonth(), o.getDate()); if (dt.getMonth() !== o.getMonth()) return;   // Feb 29 in a year without one stays put
    d.date = iso(dt); d.guess = null; d.on = d.date <= tdy;
  });
  niRepaint(keep);
};
ACT.niGuess = () => {
  const keep = niKeep();
  const known = NI.days.filter((d) => d.orig).map((d) => d.orig), back = known.length < 2 || known[0] >= known[known.length - 1];   // notes usually run newest first
  const used = new Set(NI.days.filter((d) => d.date).map((d) => d.date));
  const step = (ds, dir) => { let d = parse(ds); do { d = addDays(d, dir); } while (d.getDay() === 0 || d.getDay() === 6 || used.has(iso(d))); return iso(d); };
  NI.days.forEach((d, i) => {
    if (d.date || d.pre) return;
    let ref = null; for (let j = i - 1; j >= 0; j--) if (NI.days[j].date) { ref = NI.days[j].date; break; }
    let dir = back ? -1 : 1;
    if (!ref) { for (let j = i + 1; j < NI.days.length; j++) if (NI.days[j].date) { ref = NI.days[j].date; break; } dir = -dir; }
    if (!ref) return;
    d.date = step(ref, dir); used.add(d.date); d.on = true; d.guess = { from: ref, back: dir < 0 };
  });
  niRepaint(keep);
};
const niCount = () => { const n = NI.days.filter((d) => d.on && d.date).length, g = $('#niGo'); if (g) { g.textContent = 'Import ' + n + ' day' + (n === 1 ? '' : 's'); g.disabled = !n; } };
CHANGE.niOn = (el) => { const d = NI.days[+el.dataset.i]; d.on = el.checked; el.closest('.nirow').classList.toggle('off', !d.on); niCount(); };
CHANGE.niDate = (el) => { const d = NI.days[+el.dataset.i]; d.date = el.value; { const f = el.closest('.nirow').querySelector('.nifut'); if (f && d.date <= iso(todayD())) f.remove(); } if (d.guess) { d.guess = null; const g = el.closest('.nirow').querySelector('.niguess'); if (g) g.remove(); } if (d.date && !d.on) { d.on = true; const c = el.closest('.nirow').querySelector('input[type=checkbox]'); c.checked = true; el.closest('.nirow').classList.remove('off'); } niCount(); };
ACT.niPeek = (b) => { const i = +b.dataset.i, box = $('#nipk' + i); if (box.hidden) box.innerHTML = niShow(niHtmlOf(NI.days[i].blocks, $('#niPills') && $('#niPills').checked)); box.hidden = !box.hidden; b.textContent = box.hidden ? 'Preview' : 'Hide preview'; };
const niKeys = (html) => [...html.matchAll(/data-ni="(\d+)"/g)].map((m) => +m[1]);
const niShow = (html) => html.replace(/<img data-ni="(\d+)" alt="">/g, (_, k) => (NI.pics[k] ? '<img src="' + NI.pics[k] + '" alt="">' : ''));   // preview only
const niPrep = (dataUrl) => smallestPicture(dataUrl);   // same sizing and WebP as pictures added in the editor
async function niShrink(dataUrl) {
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = dataUrl; });
  const scale = Math.min(1, 1200 / img.width), c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL(/^data:image\/(png|gif)/.test(dataUrl) ? 'image/png' : 'image/jpeg', 0.88);
}
// shared notes are Markdown: headings, lists, bold and italics come through; with keepPics, pictures become ![picture](ni:N)
// placeholders (N is the picture's place in PICS) that niPicsUp() swaps for the uploaded addresses
function niMd(blocks, keepPics) {
  const inline = (h) => h.replace(/<img data-ni="(\d+)"[^>]*>/g, (m, k) => (keepPics ? '\u0000PIC' + k + '\u0000' : '')).replace(/<img[^>]*>/g, '').replace(/<br\s*\/?>/g, ' ').replace(/<(b|strong)>([\s\S]*?)<\/\1>/g, '**$2**').replace(/<(i|em)>([\s\S]*?)<\/\1>/g, '_$2_')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\*\*\s*\*\*/g, '').trim();
  const out = []; let n = 0, last = null;
  for (const b of blocks) {
    const t = b.kind === 'table' ? b.text : inline(b.html || '');
    if (b.kind !== 'ol') n = 0;
    if (!t && !(b.pic && keepPics)) { if (last !== '') out.push(''); last = ''; continue; }
    const line = b.kind === 'h' ? '## ' + t : b.kind === 'ul' ? '- ' + t : b.kind === 'ol' ? (++n) + '. ' + t : t;
    const isList = (x) => /^(- |\d+\. )/.test(x);
    if (last && !(isList(line) && isList(last))) out.push('');   // blank lines between paragraphs; list items stay together
    out.push(line); last = line;
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().replace(/\u0000PIC(\d+)\u0000/g, (m, k) => '\n![picture](ni:' + k + ')\n').replace(/\n{3,}/g, '\n\n').trim();
}
const niPicKeys = (md) => [...new Set([...String(md).matchAll(/\]\(ni:(\d+)\)/g)].map((m) => +m[1]))];
// uploads the pictures a body refers to (once each, through `cache`) and puts their addresses in
async function niPicsUp(md, pics, where, cache, onPic) {
  for (const k of niPicKeys(md)) {
    if (!cache.has(k)) { let url = ''; try { if (pics[k]) url = await notePicData(pics[k], where); } catch { url = ''; } cache.set(k, url); if (onPic) onPic(); }
  }
  return md.replace(/!\[picture\]\(ni:(\d+)\)\n?/g, (m, k) => (cache.get(+k) ? '![picture](' + cache.get(+k) + ')' + (m.endsWith('\n') ? '\n' : '') : ''));
}
ACT.niGo = async (b) => {
  if (NI.target.kind === 'snotes') {
    const entries = NI.days.filter((d) => d.on && d.date).map((d) => ({ date: d.date, body: niMd(d.blocks, true) })).filter((e) => e.body);
    if (!entries.length) return;
    b.disabled = true; b.textContent = 'Importing…';
    try {
      const cache = new Map(), where = { kind: 'team', id: NI.target.id }, nPics = new Set(entries.flatMap((e) => niPicKeys(e.body))).size;   // pictures come along, once each
      for (const e of entries) e.body = await niPicsUp(e.body, NI.pics, where, cache, () => { b.textContent = 'Adding pictures ' + cache.size + ' of ' + nPics + '…'; });
      const fid = $('#niFolder') && $('#niFolder').value ? +$('#niFolder').value : null, tot = { added: 0, skipped: 0 };
      for (let i = 0; i < entries.length; i += 200) { const r = await api('POST', '/api/teams/' + NI.target.id + '/shared-notes/import', { entries: entries.slice(i, i + 200), folderId: fid }); tot.added += r.added; tot.skipped += r.skipped; }
      closeModal(); toast('Imported ' + tot.added + (tot.added === 1 ? ' note' : ' notes') + (tot.skipped ? ', ' + tot.skipped + ' already here' : '') + '.'); route();
    } catch (e) { b.disabled = false; niCount(); $('#niErr').textContent = e.message; }
    return;
  }
  const pills = $('#niPills').checked, mode = (document.querySelector('input[name=niMode]:checked') || {}).value || 'skip';
  const entries = NI.days.filter((d) => d.on && d.date).map((d) => ({ date: d.date, html: niHtmlOf(d.blocks, pills) }));
  if (!entries.length) return;
  b.disabled = true; b.textContent = 'Importing…';
  try {
    let total = { added: 0, appended: 0, replaced: 0, skipped: 0 }, failed = 0;
    const useBlurb = $('#niUseBlurb') && $('#niUseBlurb').checked, useLogo = $('#niUseLogo') && $('#niUseLogo').checked;
    let blurb = useBlurb ? niHtmlOf(NI.preface, false) : null;
    if (blurb && NI.logoKey != null) blurb = blurb.replace('<img data-ni="' + NI.logoKey + '" alt="">', '').replace(/^(<p>(<br>)?<\/p>)+/, '');   // the logo isn't repeated in the blurb
    const keys = [...new Set(entries.flatMap((e) => niKeys(e.html)).concat(blurb ? niKeys(blurb) : []))], urls = {};
    const upTo = NI.target.kind === 'oneone' ? '/api/oneones/' + NI.target.id + '/images' : (NI.target.base || '/api/teams/' + NI.target.id) + '/images';
    for (let i = 0; i < keys.length; i++) {
      b.textContent = 'Adding pictures ' + (i + 1) + ' of ' + keys.length + '…';
      try { urls[keys[i]] = (await api('POST', upTo, { data: await niPrep(NI.pics[keys[i]]) })).url; } catch { failed++; }
    }
    const swap = (h) => h.replace(/<img data-ni="(\d+)" alt="">/g, (_, k) => (urls[k] ? '<img src="' + urls[k] + '" alt="">' : ''));
    entries.forEach((e) => { e.html = swap(e.html); }); if (blurb) blurb = swap(blurb);
    b.textContent = 'Saving notes…';
    for (let i = 0; i < entries.length; i += 200) {   // keep each request small
      const r = await api('POST', NI.target.kind === 'oneone' ? '/api/oneones/' + NI.target.id + '/import' : (NI.target.base || '/api/teams/' + NI.target.id) + '/notes/import', { mode, entries: entries.slice(i, i + 200) });
      for (const k in total) total[k] += r[k] || 0;
    }
    if (useBlurb) await api('PUT', (NI.target.base || '/api/teams/' + NI.target.id) + '/board', { blurb });
    if (useLogo && NI.logo) { try { await api('PUT', (NI.target.base || '/api/teams/' + NI.target.id) + '/board', { logo: await niShrink(NI.logo) }); } catch (e) { toast('Notes imported, but the logo didn’t upload: ' + e.message); } }
    closeModal();
    const parts = [total.added && total.added + ' added', total.appended && total.appended + ' added to existing days', total.replaced && total.replaced + ' replaced', total.skipped && total.skipped + ' skipped'].filter(Boolean);
    toast('Imported: ' + (parts.join(', ') || 'nothing new') + '.' + (keys.length ? ' ' + (keys.length - failed) + ' picture' + (keys.length - failed === 1 ? '' : 's') + ' added.' : '') + (failed ? ' ' + failed + ' picture' + (failed === 1 ? '' : 's') + ' couldn’t be added.' : ''));
    route();
  } catch (e) { b.disabled = false; niCount(); $('#niErr').textContent = e.message; }
};
// ---------- whole files as notes: personal notes and shared notes, one note per file ----------
// .txt and .md come in as they are; Word files (.docx, and .doc as text only) become Markdown with headings, lists, bold and italics.
// Pictures inside Word files aren't brought in (add them afterwards with Picture).
const NF = { kind: 'me', team: null, folders: [], folder: '', items: [] };
const NF_MAX = { me: 200000, shared: 100000 };
ACT.nfOpen = (b) => {
  const kind = b.dataset.kind === 'shared' ? 'shared' : 'me';
  Object.assign(NF, { kind, team: kind === 'shared' ? +b.dataset.team : null, items: [],
    folders: kind === 'shared' ? JSON.parse(b.dataset.folders || '[]') : (PL.folders || []).map((f) => ({ id: f.id, name: f.name, parent: f.parent || null })),
    folder: kind === 'shared' ? '' : PL.fview && PL.fview[0] === 'f' ? PL.fview.slice(1) : '' });
  nfPaint();
};
function nfPaint() {
  const n = NF.items.filter((x) => x.on && !x.err).length;
  modal('<h2>' + (NF.kind === 'shared' ? 'Import files as shared notes' : 'Import files as notes') + '</h2><p class="sub" style="margin-bottom:12px">Each file becomes one note, titled with the file’s name. Text (.txt), Markdown (.md), Word (.docx, or .doc as text only) and OpenDocument (.odt) files work. Bold, italics, headings, lists and pictures come through (from .doc files, only the text). OneNote: export the page to Word first.</p>' +
    '<label class="nidrop" id="nfDrop"><input type="file" multiple accept=".txt,.md,.markdown,.docx,.doc,.odt,application/vnd.oasis.opendocument.text,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword" data-change="nfFiles" hidden><b>Choose files</b><span>Pick one or more. You can also drop them here.</span></label>' +
    (NF.items.length ? '<div class="nilist" style="margin-top:12px">' + NF.items.map((x, i) => '<div class="nirow nfrow' + (x.on && !x.err ? '' : ' off') + '"><label class="nichk"><input type="checkbox" data-change="nfOn" data-i="' + i + '"' + (x.on && !x.err ? ' checked' : '') + (x.err ? ' disabled' : '') + ' aria-label="Import this file"></label>' +
      '<div class="nisnip"><input class="ntin" data-i="' + i + '" value="' + esc(x.title) + '" maxlength="200" aria-label="Title"' + (x.err ? ' disabled' : '') + '><span class="nfmeta">' + esc(x.file) + (x.err ? '' : ' · ' + x.body.replace(/!\[picture\]\(ni:\d+\)/g, '').length.toLocaleString() + ' characters' + (niPicKeys(x.body).length ? ' · ' + niPicKeys(x.body).length + ' picture' + (niPicKeys(x.body).length === 1 ? '' : 's') : '')) + '</span>' +
        (x.err ? '<em class="niwarn">' + esc(x.err) + '</em>' : x.cut ? '<em class="niwarn">Longer than a note can hold, so the end is left off.</em>' : '') + '</div></div>').join('') + '</div>' : '') +
    (NF.folders.length ? '<label class="nicb" style="margin-top:12px">Put them in <select id="nfFolder" style="height:32px"><option value="">No folder</option>' + fpOptions(NF.folders, NF.folder ? +NF.folder : null) + '</select></label>' : '') +
    '<p class="err" id="nfErr"></p><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="nfGo"' + (n ? '' : ' disabled') + '>Import ' + n + ' note' + (n === 1 ? '' : 's') + '</button></div>', true);
  const drop = $('#nfDrop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); nfRead([...e.dataTransfer.files]); });
}
const nfKeep = () => { document.querySelectorAll('.nfrow .ntin').forEach((el) => { NF.items[+el.dataset.i].title = el.value; }); const f = $('#nfFolder'); if (f) NF.folder = f.value; };
CHANGE.nfFiles = (el) => nfRead([...el.files]);
CHANGE.nfOn = (el) => { nfKeep(); NF.items[+el.dataset.i].on = el.checked; nfPaint(); };
async function nfRead(files) {
  nfKeep();
  for (const f of files.slice(0, 50)) {
    const x = { file: f.name, title: f.name.replace(/\.(txt|md|markdown|docx|doc|odt)$/i, '').slice(0, 200), body: '', pics: [], on: true, err: null, cut: false };
    try {
      if (f.size > 40e6) throw new Error('Larger than 40 MB.');
      const buf = await f.arrayBuffer(), head = new Uint8Array(buf.slice(0, 4));
      if (head[0] === 0x50 && head[1] === 0x4B) { PICS = []; x.body = niMd((await niZipDoc(buf)).r.blocks, true); x.pics = PICS.slice(); }   // .docx or .odt; pictures come along
      else if (head[0] === 0xD0 && head[1] === 0xCF) x.body = niMd(niDoc(buf).blocks);
      else if (/\.(txt|md|markdown)$/i.test(f.name) || f.type.startsWith('text/')) x.body = new TextDecoder().decode(buf).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
      else throw new Error('Not a file this can read. Use .txt, .md, .docx, .doc or .odt.');
      if (!x.body.trim()) throw new Error('This file has no text in it.');
      const max = NF_MAX[NF.kind]; if (x.body.length > max) { x.body = x.body.slice(0, max); x.cut = true; }
    } catch (e) { x.err = e.message || 'Couldn’t read this file.'; x.on = false; }
    NF.items.push(x);
  }
  nfPaint();
}
ACT.nfGo = async (b) => {
  nfKeep();
  const list = NF.items.filter((x) => x.on && !x.err); if (!list.length) return;
  b.disabled = true; let done = 0;
  try {
    const where = NF.kind === 'shared' ? { kind: 'team', id: NF.team } : { kind: 'me' };
    for (const x of list) {
      b.textContent = 'Importing ' + (done + 1) + ' of ' + list.length + '…';
      const text = niPicKeys(x.body).length ? await niPicsUp(x.body, x.pics, where, new Map(), () => { b.textContent = 'Adding pictures to ' + (done + 1) + ' of ' + list.length + '…'; }) : x.body;
      const body = { title: x.title.trim(), body: text, folderId: NF.folder ? +NF.folder : null };
      await api('POST', NF.kind === 'shared' ? '/api/teams/' + NF.team + '/shared-notes' : '/api/notes', body); done++;
    }
    closeModal(); toast('Imported ' + done + (done === 1 ? ' note.' : ' notes.')); route();
  } catch (e) { b.disabled = false; b.textContent = 'Import the rest'; NF.items = NF.items.filter((x) => !list.slice(0, done).includes(x)); $('#nfErr').textContent = (done ? done + ' imported. ' : '') + e.message; }
};
window.CDUNZIP = niUnzip;   // Files' viewer reads .xlsx with it
// Files' viewer uses the same .docx reader to show Word documents (read-only, pictures included)
window.CDDOCX = async (buf) => { PICS = []; const { r } = await niZipDoc(buf); const pics = PICS.slice(); return niHtmlOf(r.blocks, false).replace(/<img data-ni="(\d+)" alt="">/g, (_, k) => (pics[k] ? '<img src="' + pics[k] + '" alt="">' : '')); };
})();
