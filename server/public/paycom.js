'use strict';
// Paycom "Web Time Sheet" reader: turns a printed-to-PDF timesheet (or pasted text) into day-by-day pay codes.
// Runs entirely in the browser; nothing is uploaded. Also loadable in Node for testing.
(function (root) {
  const dec = new TextDecoder('latin1');

  async function inflate(bytes) {
    const ds = new DecompressionStream('deflate');
    const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
    return new Uint8Array(await out.arrayBuffer());
  }

  // ---- minimal PDF object reader ----
  async function readObjects(buf) {
    const bytes = new Uint8Array(buf), text = dec.decode(bytes), objs = new Map();
    const re = /(\d+)\s+(\d+)\s+obj\b/g; let m;
    while ((m = re.exec(text))) {
      const start = m.index + m[0].length, end = text.indexOf('endobj', start); if (end < 0) break;
      const body = text.slice(start, end); let dict = body, stream = null;
      const si = body.search(/stream\r?\n/);
      if (si >= 0) {
        dict = body.slice(0, si);
        const s0 = start + si + body.slice(si).match(/stream\r?\n/)[0].length;
        let e0 = text.indexOf('endstream', s0); while (e0 > s0 && (bytes[e0 - 1] === 10 || bytes[e0 - 1] === 13)) e0--;
        stream = bytes.subarray(s0, e0);
        if (/\/FlateDecode/.test(dict)) { try { stream = await inflate(stream); } catch { stream = null; } }
        else if (/\/Filter/.test(dict)) stream = null; // images etc.
      }
      objs.set(+m[1], { dict, stream });
      re.lastIndex = end;
    }
    return objs;
  }
  const ref = (s, key) => { const m = s.match(new RegExp('/' + key + '\\s+(\\d+)\\s+0\\s+R')); return m ? +m[1] : null; };

  function parseCMap(src) {
    const map = new Map(), hex = (h) => parseInt(h, 16), uni = (h) => { let s = ''; for (let i = 0; i < h.length; i += 4) s += String.fromCharCode(hex(h.slice(i, i + 4))); return s; };
    for (const blk of src.match(/beginbfchar([\s\S]*?)endbfchar/g) || [])
      for (const m of blk.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) map.set(hex(m[1]), uni(m[2]));
    for (const blk of src.match(/beginbfrange([\s\S]*?)endbfrange/g) || [])
      for (const m of blk.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]+>|\[[^\]]*\])/g)) {
        const a = hex(m[1]), b = hex(m[2]);
        if (m[3][0] === '<') { const base = hex(m[3].slice(1, -1)); for (let c = a; c <= b; c++) map.set(c, String.fromCharCode(base + c - a)); }
        else { const list = [...m[3].matchAll(/<([0-9A-Fa-f]+)>/g)]; for (let c = a; c <= b && c - a < list.length; c++) map.set(c, uni(list[c - a][1])); }
      }
    return map;
  }

  // ---- content stream → positioned text runs ----
  function runsFromContent(src, fonts) {
    const runs = [], mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
    let ctm = [1, 0, 0, 1, 0, 0], stack = [], tm = [1, 0, 0, 1, 0, 0], tlm = tm, font = null, lead = 0;
    const stack2 = []; const toks = src.match(/<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\)|\[|\]|\/[^\s\/\[\]()<>]+|-?\d*\.?\d+|[A-Za-z'"*]+/g) || [];
    const decode = (t) => {
      let codes = [];
      if (t[0] === '<') { const h = t.slice(1, -1).replace(/\s/g, ''); for (let i = 0; i < h.length; i += 4) codes.push(parseInt(h.slice(i, i + 4), 16)); }
      else { const s = t.slice(1, -1).replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (x, c) => /[0-7]/.test(c) ? String.fromCharCode(parseInt(c, 8)) : ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[c] || c)); for (let i = 0; i + 1 < s.length; i += 2) codes.push(s.charCodeAt(i) * 256 + s.charCodeAt(i + 1)); }
      const cm = fonts.get(font); return codes.map((c) => (cm && cm.get(c)) || '').join('');
    };
    const emit = (str) => { if (!str) return; const p = mul(tm, ctm); runs.push({ x: p[4], y: p[5], s: str }); };
    let args = [];
    for (const t of toks) {
      if (t === '[') { stack2.push(args); args = []; continue; }
      if (t === ']') { const arr = args; args = stack2.pop(); args.push(arr); continue; }
      if (/^[A-Za-z'"*]+$/.test(t) && !/^(true|false|null)$/.test(t)) {
        const n = (i) => +args[i];
        switch (t) {
          case 'q': stack.push(ctm); break;
          case 'Q': ctm = stack.pop() || [1, 0, 0, 1, 0, 0]; break;
          case 'cm': ctm = mul([n(0), n(1), n(2), n(3), n(4), n(5)], ctm); break;
          case 'BT': tm = tlm = [1, 0, 0, 1, 0, 0]; break;
          case 'Tf': font = args[0]; break;
          case 'TL': lead = n(0); break;
          case 'Tm': tm = tlm = [n(0), n(1), n(2), n(3), n(4), n(5)]; break;
          case 'Td': tm = tlm = mul([1, 0, 0, 1, n(0), n(1)], tlm); break;
          case 'TD': lead = -n(1); tm = tlm = mul([1, 0, 0, 1, n(0), n(1)], tlm); break;
          case 'T*': tm = tlm = mul([1, 0, 0, 1, 0, -lead], tlm); break;
          case 'Tj': emit(decode(args[0])); break;
          case "'": tm = tlm = mul([1, 0, 0, 1, 0, -lead], tlm); emit(decode(args[0])); break;
          case 'TJ': { let s = ''; for (const a of args[0] || []) { if (typeof a === 'string' && (a[0] === '<' || a[0] === '(')) s += decode(a); else if (+a < -250) s += ' '; } emit(s); break; }
        }
        args = []; continue;
      }
      args.push(t);
    }
    return runs;
  }

  function runsToLines(runs) {
    runs.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = []; let cur = null;
    for (const r of runs) { if (!cur || Math.abs(cur.y - r.y) > 2.5) { cur = { y: r.y, runs: [] }; lines.push(cur); } cur.runs.push(r); }
    return lines.map((l) => l.runs.sort((a, b) => a.x - b.x).map((r) => r.s.trim()).filter(Boolean).join('\t'));
  }

  async function pdfToLines(buf) {
    const objs = await readObjects(buf), lines = [];
    const pages = [...objs.entries()].filter(([, o]) => /\/Type\s*\/Page\b/.test(o.dict)).map(([id]) => id).sort((a, b) => a - b);
    for (const pid of pages) {
      const page = objs.get(pid).dict, fonts = new Map();
      let res = page; const rr = ref(page, 'Resources'); if (rr) res = objs.get(rr).dict;
      let fdict = (res.match(/\/Font\s*<<([\s\S]*?)>>/) || [])[1]; const fr = ref(res, 'Font'); if (!fdict && fr) fdict = objs.get(fr).dict;
      for (const m of (fdict || '').matchAll(/\/([^\s\/]+)\s+(\d+)\s+0\s+R/g)) {
        const f = objs.get(+m[2]); const tu = f && ref(f.dict, 'ToUnicode');
        if (tu && objs.get(tu) && objs.get(tu).stream) fonts.set('/' + m[1], parseCMap(dec.decode(objs.get(tu).stream)));
      }
      const cs = []; const cm = page.match(/\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/);
      if (cm) for (const m of cm[1].matchAll(/(\d+)\s+0\s+R/g)) { const o = objs.get(+m[1]); if (o && o.stream) cs.push(dec.decode(o.stream)); }
      lines.push(...runsToLines(runsFromContent(cs.join('\n'), fonts)));
    }
    return lines;
  }

  // ---- timesheet lines → days ----
  const DOW = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\w*\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/;
  const pad = (n) => (n < 10 ? '0' : '') + n;
  function parseTimesheet(lines) {
    const days = new Map(); let period = null, cur = null, done = false;
    for (const raw of lines) {
      const line = raw.replace(/ /g, ' ').trim(); if (!line) continue;
      const pm = line.match(/Pay Period\s*(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2})\/(\d{2})\/(\d{4})/);
      if (pm) { period = { from: pm[3] + '-' + pm[1] + '-' + pm[2], to: pm[6] + '-' + pm[4] + '-' + pm[5] }; continue; }
      if (/^(Collapse All|View\b|Summary|Pay Period Totals)/.test(line)) { if (cur) done = true; continue; }
      if (done) continue;
      const dm = line.match(DOW);
      if (dm) {
        let y = dm[4] ? (dm[4].length === 2 ? 2000 + +dm[4] : +dm[4]) : null;
        if (!y && period) { y = +period.from.slice(0, 4); if (+dm[2] < +period.from.slice(5, 7)) y = +period.to.slice(0, 4); }
        if (!y) y = new Date().getFullYear();
        const date = y + '-' + pad(+dm[2]) + '-' + pad(+dm[3]);
        cur = days.get(date) || { date, worked: 0, codes: [] }; days.set(date, cur);
      }
      if (!cur || /Weekly Totals/.test(line)) continue;
      const rest = dm ? line.slice(dm[0].length) : line;
      const nums = [...rest.matchAll(/(?<![$\d.:,])(\d{1,2}\.\d{2})(?![\d%])/g)].map((m) => +m[1]);
      const code = rest.match(/\[([A-Z0-9]{1,8})\]\s*([^\t\[]*?)(?:\t|\s{2,}|$)/);
      if (code) { if (nums.length) cur.codes.push({ code: code[1], name: code[2].replace(/\s+\d.*$/, '').replace(/\s*\u2026.*$/, '').trim(), hours: nums[0] }); }
      else if (/\d{1,2}:\d{2}\s*[AP]M/i.test(rest) && nums.length) cur.worked += nums[0];
    }
    return { period, days: [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1)) };
  }

  const api = { pdfToLines, parseTimesheet, async readPdf(buf) { return parseTimesheet(await pdfToLines(buf)); }, readText(t) { return parseTimesheet(t.split(/\r?\n/)); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Paycom = api;
})(typeof window !== 'undefined' ? window : globalThis);
