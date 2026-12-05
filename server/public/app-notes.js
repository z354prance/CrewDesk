'use strict';
// Team notes, department notes, 1x1s and team sharing, with the shared rich-text editor and floating composer.
// Part of the front end; shares names with the other app*.js files (see app.js).
// ---------- shared rich-text editor (team notes, team header, reminders, 1x1s) ----------
const EMOJI = ['😀', '😄', '😅', '😂', '🙂', '😉', '😍', '🥳', '😎', '🤠', '🤔', '😬', '😴', '🙏', '👍', '👏', '🙌', '💪', '🎉', '🎊', '🏆', '⭐', '🌟', '🔥', '💯', '✅', '❌', '⚠️', '❗', '❓', '📣', '📌', '📅', '🕑', '☕', '🍕', '📞', '☎️', '📬', '✉️', '📊', '📈', '📉', '🎯', '💡', '🛠️', '🚫', '🚨', '❤️', '💙', '💚', '💜', '🧡', '🤝', '👀', '🗓️', '🏖️', '🎂', '🌮', '🎃'];
const TXT_COLORS = [['#B91C1C', 'Red'], ['#C2410C', 'Orange'], ['#15803D', 'Green'], ['#2F5BEA', 'Blue'], ['#7C3AED', 'Purple'], ['#BE185D', 'Pink'], ['#0F172A', 'Black']];
const HL_COLORS = [['#FEF3C7', 'Yellow'], ['#DCFCE7', 'Green'], ['#DBEAFE', 'Blue'], ['#FCE7F3', 'Pink'], ['#EDE9FE', 'Purple'], ['#FEE2E2', 'Red']];
const PILL_COLORS = [['', 'Plain'], ['green', 'Green'], ['blue', 'Blue'], ['orange', 'Orange'], ['red', 'Red'], ['purple', 'Purple'], ['gray', 'Gray']];
const ED = {};   // editors by id
// a client-side copy of the server's cleaner, used for pasted content (the server cleans again on save)
function cleanPaste(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html'), OK = { P: 1, DIV: 1, BR: 1, B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, UL: 1, OL: 1, LI: 1, H2: 1, H3: 1, BLOCKQUOTE: 1, A: 1, SPAN: 1, MARK: 1, IMG: 1, TABLE: 1, THEAD: 1, TBODY: 1, TR: 1, TH: 1, TD: 1, CAPTION: 1 };
  const walk = (node) => {
    for (const ch of [...node.childNodes]) {
      if (ch.nodeType === 8) { ch.remove(); continue; }
      if (ch.nodeType !== 1) continue;
      if (['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'XML', 'O:P'].includes(ch.tagName)) { ch.remove(); continue; }
      walk(ch);
      if (!OK[ch.tagName]) { ch.replaceWith(...ch.childNodes); continue; }
      const keep = { color: ch.style.color, backgroundColor: ch.style.backgroundColor, fontWeight: ch.style.fontWeight };
      const href = ch.tagName === 'A' ? ch.getAttribute('href') : null, src = ch.tagName === 'IMG' ? ch.getAttribute('src') || '' : null;
      const span = /^T[DH]$/.test(ch.tagName) ? [ch.getAttribute('colspan'), ch.getAttribute('rowspan')] : null, tcls = ch.tagName === 'TABLE' ? (ch.className.match(/\bchart-(bar|line|pie|only)\b/g) || []).join(' ') : '';
      if (src !== null && !/^\/api\/(teams|oneones)\/\d+\/images\/\d+$/.test(src)) { ch.remove(); continue; }
      for (const at of [...ch.attributes]) ch.removeAttribute(at.name);
      Object.entries(keep).forEach(([k, v]) => { if (v) ch.style[k] = v; });
      if (href && /^(https?:|mailto:)/i.test(href)) ch.setAttribute('href', href);
      if (src) ch.setAttribute('src', src);
      if (span) { if (+span[0] > 1) ch.setAttribute('colspan', span[0]); if (+span[1] > 1) ch.setAttribute('rowspan', span[1]); }
      if (tcls) ch.className = tcls;
    }
  };
  doc.body.querySelectorAll('.chartview').forEach((v) => v.remove());
  walk(doc.body); doc.body.querySelectorAll('tr').forEach((r) => { if (!r.textContent.trim() && !r.querySelector('img')) r.remove(); });
  return doc.body.innerHTML;
}
function editorHtml(id, opts) {
  const b = (cmd, label, title, extra) => '<button type="button" class="tbtn" data-act="edCmd" data-ed="' + id + '" data-cmd="' + cmd + '" title="' + title + '" aria-label="' + title + '"' + (extra || '') + '>' + label + '</button>';
  const menu = (name, label, title, body) => '<span class="tmenu"><button type="button" class="tbtn" data-act="edMenu" data-ed="' + id + '" data-menu="' + name + '" title="' + title + '" aria-label="' + title + '" aria-haspopup="true">' + label + '</button><span class="tpop" data-pop="' + name + '" hidden>' + body + '</span></span>';
  return '<div class="rte" id="' + id + '">' +
    '<div class="rtb" role="toolbar" aria-label="Formatting">' + b('bold', '<b>B</b>', 'Bold') + b('italic', '<i>I</i>', 'Italic') + b('underline', '<u>U</u>', 'Underline') + b('strikeThrough', '<s>S</s>', 'Strikethrough') + '<span class="tsep"></span>' +
      menu('color', '<span class="tcolor">A</span>', 'Text color', TXT_COLORS.map(([c, n]) => '<button type="button" class="sw3" style="background:' + c + '" data-act="edCmd" data-ed="' + id + '" data-cmd="foreColor" data-v="' + c + '" title="' + n + '" aria-label="' + n + ' text"></button>').join('')) +
      menu('hl', '<span class="thl">▮</span>', 'Highlight', HL_COLORS.map(([c, n]) => '<button type="button" class="sw3" style="background:' + c + '" data-act="edCmd" data-ed="' + id + '" data-cmd="hiliteColor" data-v="' + c + '" title="' + n + '" aria-label="' + n + ' highlight"></button>').join('') + '<button type="button" class="tbtn sm2" data-act="edCmd" data-ed="' + id + '" data-cmd="hiliteColor" data-v="transparent">None</button>') +
      '<span class="tsep"></span>' + b('insertUnorderedList', ic('list'), 'Bulleted list') + b('insertOrderedList', ic('olist'), 'Numbered list') + b('todo', ic('checkc'), 'To-do list') + menu('head', 'H', 'Heading', '<span class="tpoptitle">Heading size</span>' + [['h2', 'Large heading'], ['h3', 'Medium heading'], ['h4', 'Small heading'], ['p', 'Normal text']].map(([t, n]) => '<button type="button" class="mlist hsz-' + t + '" data-act="edCmd" data-ed="' + id + '" data-cmd="head" data-v="' + t + '">' + n + '</button>').join('')) + b('blockquote', ic('quote'), 'Quote') + b('link', ic('link'), 'Link') + (S.nav.files ? '<button type="button" class="tbtn" data-act="edAttach" data-ed="' + id + '" title="Attach from Files" aria-label="Attach from Files">' + ic('clip') + '</button>' : '') + (opts.tables ? menu('table', ic('table') + ' Table', 'Table or chart', '<span class="tpoptitle">Add a table or chart</span>' + CH_KINDS.map(([v, l]) => '<button type="button" class="mlist" data-act="edTable" data-ed="' + id + '" data-v="' + v + '">' + ic(({ '': 'table', bar: 'chart', line: 'linechart', pie: 'pie' })[v]) + ' ' + (v ? l : 'Table') + '</button>').join('') + '<span class="tpophint">Charts start with sample numbers to type over. You can also copy cells from Excel or Google Sheets and paste them in.</span>') : '') + (opts.upload ? '<label class="tbtn tpic" title="Add a picture (or paste or drop one in)" aria-label="Add a picture">' + ic('image') + '<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple data-change="edImg" data-ed="' + id + '" hidden></label>' : '') + '<span class="tsep"></span>' +
      (opts.pills === false ? '' : menu('pill', ic('chart') + ' Stat', 'Stat pill', '<span class="tpoptitle">Stat pill color</span>' + PILL_COLORS.map(([c, n]) => '<button type="button" class="pillbtn stat' + (c ? ' stat-' + c : '') + '" data-act="edPill" data-ed="' + id + '" data-v="' + c + '">' + n + '</button>').join(''))) +
      menu('emoji', ic('smile'), 'Emoji', '<span class="emgrid">' + EMOJI.map((e) => '<button type="button" data-act="edEmoji" data-ed="' + id + '" data-v="' + e + '">' + e + '</button>').join('') + '</span>') +
      (opts.members && opts.members.length ? menu('mention', '@', 'Mention someone', opts.members.map((m) => '<button type="button" class="mlist" data-act="edMention" data-ed="' + id + '" data-id="' + m.id + '" data-u="' + esc(m.username) + '">' + esc(m.name) + ' <span class="muted">@' + esc(m.username) + '</span></button>').join('')) : '') +
      b('removeFormat', ic('close'), 'Clear formatting') + (opts.help === false ? '' : b('help', '?', 'How to format')) +
      (opts.care ? '<span class="tsep"></span>' + menu('care', ic('care') + ' CARE', 'CARE review', '<button type="button" class="mlist" data-act="careStart" data-v="call">Call review</button><button type="button" class="mlist" data-act="careStart" data-v="email">Email review</button><button type="button" class="mlist" data-act="careStart" data-v="chat">Chat review</button><button type="button" class="mlist" data-act="careStart" data-v="atsr">ATSR review</button><button type="button" class="mlist" data-act="careStart" data-v="website">Website review</button>' + (opts.care.rubric ? '<span class="tpopsep"></span><a class="mlist muted" href="#/care/rubrics">Edit the rubric</a>' : '')) +
        '' : '') +
      (opts.audio ? '<button type="button" class="tbtn" data-act="edAudioPick" data-ed="' + id + '" title="Attach a call recording (kept 90 days)" aria-label="Attach a call recording">' + ic('play') + ' Recording</button><input type="file" class="edaudio" accept="audio/*,.mp3,.m4a,.wav,.ogg" data-change="edAudio" data-ed="' + id + '" hidden>' : '') +
      (opts.nums ? '<span class="tmenu" id="' + (id === 'cpEd' ? 'cpNumbers' : id + 'Numbers') + '" hidden><button type="button" class="tbtn" data-act="edMenu" data-ed="' + id + '" data-menu="nums" title="Insert a week from Agent metrics" aria-label="Insert a week from Agent metrics" aria-haspopup="true">' + ic('chart') + ' Week’s numbers</button><span class="tpop" data-pop="nums" hidden></span></span>' : '') + '</div>' +
    (opts.tables ? '<div class="rtbl" role="toolbar" aria-label="Table" hidden></div>' : '') +
    '<div class="rimg" role="toolbar" aria-label="Picture" hidden></div><span class="rimgh" data-ed="' + id + '" title="Drag to resize" hidden></span>' +
    (opts.help === false ? '' : '<div class="rhelp" data-help="' + id + '"' + (lsGet('at.edHelpHidden', '') ? ' hidden' : '') + '><b>How to make it pretty</b><ul>' +
      '<li><b>' + ic('chart') + ' Stat pills:</b> type something like <i>Answer rate 96%</i>, select it, then click <b>' + ic('chart') + ' Stat</b> and pick a color. Click ' + ic('chart') + ' with nothing selected to add an empty pill to type into. Bold the number inside with <b>B</b> to make it pop.</li>' +
      '<li><b>Colors:</b> select text, then <span class="tcolor">A</span> for text color or <span class="thl">▮</span> to highlight it, like the colored boxes in the team header.</li>' +
      '<li><b>Shout-outs:</b> type <b>@</b> (or click @) to mention a teammate; it’s highlighted for them.</li>' +
      (opts.upload ? '<li><b>Pictures:</b> click ' + ic('image') + ', or paste or drag a picture in. Big photos are shrunk for you. Click a picture in a post to see it full size.</li>' : '') +
      (opts.tables ? '<li><b>Tables and charts:</b> click <b>Table</b>, or paste cells from Excel or Google Sheets. Click in a table to add rows and columns or show it as a bar, line or pie chart (first column = labels, the next columns = numbers).</li>' : '') +
      '<li><b>To-do lists:</b> click ' + ic('checkc') + ' to start one, or to turn a bulleted list into one. Click an item’s box to tick it.</li>' +
      '<li><b>Emoji:</b> ' + ic('smile') + ' in the toolbar, or your keyboard’s emoji panel (Windows key + period).</li></ul><button type="button" class="linkbtn" data-act="edHelpHide" data-ed="' + id + '">Hide tips</button></div>') +
    '<div class="rbody" contenteditable="true" role="textbox" aria-multiline="true" aria-label="' + esc(opts.label || 'Notes') + '" data-ph="' + esc(opts.placeholder || 'Write here…') + '"></div></div>';
}
// ---------- a call recording in a 1x1: pick an audio file; it uploads and plays right in the notes ----------
ACT.edAudioPick = (b) => { const ed = ED[b.dataset.ed]; if (ed) ed.root.querySelector('.edaudio').click(); };
CHANGE.edAudio = async (el) => {
  const id = el.dataset.ed, f = el.files[0], url = CP.scope && CP.scope.audio; el.value = ''; if (!f || !url || !ED[id]) return;
  if (f.size > 50 * 1024 * 1024) return toast('That recording is larger than 50 MB, the most one can be.');
  toast('Uploading the recording…');
  let r, j = null; try { r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'AbsenceTracker', 'Content-Type': 'application/octet-stream' }, body: f }); j = await r.json().catch(() => null); } catch { r = null; }
  if (!r || !r.ok || !j || !j.url) return toast((j && j.error) || 'The recording couldn’t be uploaded. Try again.');
  if (!ED[id]) return;
  restoreRange(id); document.execCommand('insertHTML', false, '<p><audio controls controlslist="nodownload" preload="none" src="' + esc(j.url) + '"></audio></p><p><br></p>');
  ED[id].body.dispatchEvent(new Event('input')); toast('Recording added. It plays for you, ' + ((CP.scope.members && CP.scope.members[0] && CP.scope.members[0].name.split(' ')[0]) || 'the agent') + ' and your director, and is kept 90 days.');
};
// ---------- Week's numbers: a week from Agent metrics, dropped into the notes ----------
// In a 1x1 it's the agent's own week, as a table by channel (tasks, a day, share, a total row, then the median time);
// in team notes it's the team's totals, as stat pills. The button only shows when whoever is writing
// can see Agent metrics for them and there's a week to use. Each channel's pill has its Agent metrics color.
const WKN = { d: null };
const WK_CH = { email: 'Email', sms: 'SMS', voicemail: 'Voicemail', outbound: 'Outbound call', inbound: 'Inbound call', livechat: 'Live chat', callback: 'Callback' };
const wkRange = (w) => nice(parse(w.week)) + (w.to ? ' – ' + nice(parse(w.to)) : '');
async function weekNumsCheck(sc) {
  if (!$('#cpNumbers')) return;
  const src = sc.care && sc.members && sc.members[0] ? 'user=' + sc.members[0].id : sc.metricsTeam ? 'team=' + sc.metricsTeam : ''; if (!src) return;
  await weekNumsFill('cpEd', src, () => CP.scope === sc);
}
// the Week's numbers menu of any editor (the floating one, or a practice 1x1's): src is 'user=<id>' or 'team=<id>', '' hides it
async function weekNumsFill(ed, src, still) {
  const boxId = '#' + (ed === 'cpEd' ? 'cpNumbers' : ed + 'Numbers'); if (!$(boxId)) return;
  let d = null; if (src) try { d = await api('GET', '/api/metrics/weeks?' + src); } catch { d = null; }
  const box = $(boxId); if (!box || (still && !still())) return;
  WKN[ed] = d; const ws = (d && d.weeks) || []; box.hidden = !ws.length;
  box.querySelector('.tpop').innerHTML = '<span class="tpoptitle">' + (d && d.kind === 'team' ? 'The team’s numbers for' : 'Their numbers for') + '</span>' + ws.map((w, i) => '<button type="button" class="mlist" data-act="weekNums" data-i="' + i + '">' + wkRange(w) + ' <span class="muted">' + (w.tasks == null ? '' : w.tasks + ' tasks') + '</span></button>').join('');
}
ACT.weekNums = (b) => {
  const tm = b.closest('.tmenu'), ed = (tm && tm.querySelector('[data-ed]') || { dataset: {} }).dataset.ed || 'cpEd';
  const d = WKN[ed], w = d && d.weeks[+b.dataset.i]; closeMenus(); if (!w || !ED[ed]) return;
  const pill = (cls, label, v, day) => '<span class="stat' + (cls ? ' stat-' + cls : '') + '">' + label + ' <b>' + v + '</b>' + (day == null ? '' : ' · ' + day + ' a day') + '</span>', r1 = (v) => Math.round(v * 10) / 10;
  // a 1x1: every pill carries its average per day. The report gives the agent's tasks and tasks per day, so the days they
  // worked are tasks ÷ per day, and each channel's share of a day follows from that.
  const days = d.kind !== 'team' && w.tasks > 0 && w.perDay > 0 ? w.tasks / w.perDay : 0, perDay = (n) => (days ? r1(n / days) : null);
  const ch = Object.entries(w.ch || {}).sort((x, y) => y[1] - x[1]).map(([k, n]) => pill('ch-' + k, WK_CH[k] || k, n, perDay(n))).join(' ');
  const more = d.kind === 'team' || w.median == null ? '' : ' ' + pill('', 'Median', r1(w.median) + ' min');
  restoreRange(ed);
  if (d.kind !== 'team') {   // a 1x1: an ordinary table in the note, so it can be edited, added to or charted afterwards
    const all = Object.entries(w.ch || {}).sort((x, y) => y[1] - x[1]), sum = all.reduce((t, [, n]) => t + n, 0), tot = w.tasks == null ? sum : w.tasks;
    const pct = (n) => (tot > 0 ? Math.round((n / tot) * 100) + '%' : ''), dash = (v) => (v == null ? '–' : v);
    const mm = (m) => { m = Math.round(m); return m < 60 ? Math.max(1, m) + ' min' : Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
    const rows = all.map(([k, n]) => '<tr><td><span class="stat stat-ch-' + esc(k) + '">' + esc(WK_CH[k] || k) + '</span></td><td>' + n + '</td><td>' + dash(perDay(n)) + '</td><td>' + pct(n) + '</td></tr>').join('');
    document.execCommand('insertHTML', false, '<p><strong>Week of ' + wkRange(w) + '</strong></p><table><thead><tr><th>Channel</th><th>Tasks</th><th>A day</th><th>Share</th></tr></thead><tbody>' + rows +
      '<tr><td><strong>Total</strong></td><td><strong>' + dash(w.tasks) + '</strong></td><td><strong>' + dash(w.perDay == null ? null : r1(w.perDay)) + '</strong></td><td></td></tr></tbody></table>' +
      (w.median == null ? '' : '<p>Median time to finish a task: <strong>' + mm(w.median) + '</strong></p>') + '<p><br></p>');
    return ED[ed].body.dispatchEvent(new Event('input'));
  }
  document.execCommand('insertHTML', false, '<p><strong>' + (d.kind === 'team' ? esc(d.name) + ', week' : 'Week') + ' of ' + wkRange(w) + '</strong></p><p>' + pill('gray', 'Tasks', w.tasks == null ? '–' : w.tasks, d.kind === 'team' || w.perDay == null ? null : r1(w.perDay)) + (ch ? ' ' + ch : '') + more + '</p><p><br></p>');
  ED[ed].body.dispatchEvent(new Event('input'));
};
function mountEditor(id, opts) {
  const root = $('#' + id), body = root.querySelector('.rbody');
  ED[id] = { root, body, opts, range: null };
  setEditorHtml(id, opts.html || '');
  try { document.execCommand('styleWithCSS', false, true); } catch {}
  const saveRange = () => { const s = window.getSelection(); if (s.rangeCount && body.contains(s.anchorNode)) ED[id].range = s.getRangeAt(0).cloneRange(); };
  ['keyup', 'mouseup', 'input', 'focus'].forEach((t) => body.addEventListener(t, saveRange));
  body.addEventListener('click', (e) => edImgBar(id, e.target.tagName === 'IMG' ? e.target : null));   // a picture: its size bar
  body.addEventListener('mousedown', (e) => {   // a to-do item: a click on its box ticks it
    const li = e.target.closest && e.target.closest('ul.todo > li'); if (!li || !body.contains(li) || e.clientX - li.getBoundingClientRect().left > 24) return;
    e.preventDefault(); li.classList.toggle('done'); body.dispatchEvent(new Event('input'));
  });
  body.addEventListener('keyup', () => { if (ED[id] && ED[id].img && !body.contains(ED[id].img)) edImgBar(id, null); else edImgGrip(id); });
  body.addEventListener('scroll', () => edImgGrip(id)); body.addEventListener('input', () => edImgGrip(id));
  body.addEventListener('input', () => { body.classList.toggle('empty', !body.textContent.trim() && !body.querySelector('li,.stat,img,table')); if (opts.tables) { clearTimeout(ED[id].chT); ED[id].chT = setTimeout(() => drawCharts(body, true), 250); } opts.onChange && opts.onChange(); });
  body.addEventListener('paste', (e) => {
    const html = e.clipboardData.getData('text/html'), text = e.clipboardData.getData('text/plain'), pics = [...e.clipboardData.files].filter((f) => /^image\//.test(f.type));
    if (pics.length && !/<(p|div|span|li|table|b|i)\b/i.test(html || '')) { e.preventDefault(); if (opts.upload) edPictures(id, pics); else toast('Pictures can’t be added here.'); return; }
    e.preventDefault(); const tsv = opts.tables && !/<table\b/i.test(html || '') && tsvTable(text || '');
    let ins = tsv || (html ? cleanPaste(html) : esc(text).replace(/\n/g, '<br>')); if (!opts.tables) ins = ins.replace(/<\/t[dh]>/gi, ' ').replace(/<\/tr>/gi, '<br>').replace(/<\/?(table|thead|tbody|tr|th|td|caption)\b[^>]*>/gi, '');
    document.execCommand('insertHTML', false, ins);
  });
  body.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); body.classList.add('dropping'); } });
  body.addEventListener('dragleave', () => body.classList.remove('dropping'));
  body.addEventListener('drop', (e) => {
    const pics = [...e.dataTransfer.files].filter((f) => /^image\//.test(f.type)); body.classList.remove('dropping'); if (!pics.length) return;
    e.preventDefault(); if (!opts.upload) return toast('Pictures can’t be added here.');
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null; if (r && body.contains(r.startContainer)) ED[id].range = r;
    edPictures(id, pics);
  });
  body.addEventListener('keydown', (e) => {
    if (e.key === '@' && opts.members && opts.members.length) { setTimeout(() => { saveRange(); openMenu(id, 'mention'); }, 0); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); opts.onSubmit && opts.onSubmit(); }
    if (e.key === 'Tab' && opts.tables) {
      const c = edCell(id); if (!c) return; e.preventDefault();
      const cells = [...c.closest('table').querySelectorAll('td,th')], i = cells.indexOf(c);
      let nx = cells[i + (e.shiftKey ? -1 : 1)];
      if (!nx && !e.shiftKey) { ED[id].cell = c; ACT.tblOp({ dataset: { ed: id, op: 'addRow' } }); const r = c.parentElement.nextElementSibling; nx = r && r.cells[0]; }
      if (nx) { const r = document.createRange(); r.selectNodeContents(nx); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    }
  });
  body.classList.toggle('empty', !body.textContent.trim() && !body.querySelector('li,.stat,img,table'));
}
function setEditorHtml(id, html) {
  const ed = ED[id]; ed.body.innerHTML = html || '';
  ed.body.querySelectorAll('.mention').forEach((m) => m.setAttribute('contenteditable', 'false'));
  if (ed.opts.tables) drawCharts(ed.body, true);
  ed.body.classList.toggle('empty', !ed.body.textContent.trim() && !ed.body.querySelector('li,.stat,img,table'));
}
const editorValue = (id) => { const b = ED[id].body.cloneNode(true); b.querySelectorAll('.chartview').forEach((v) => v.remove()); b.querySelectorAll('[contenteditable]').forEach((m) => m.removeAttribute('contenteditable')); b.querySelectorAll('img.sel').forEach((m) => { m.classList.remove('sel'); if (!m.className) m.removeAttribute('class'); }); return b.innerHTML.replace(/^(<br>|\s)+$/, ''); };
// ---------- tables and charts in notes ----------
// A chart is just a table with a chart-bar / chart-line / chart-pie class: the first row names the columns, the
// first column names each bar or slice, and the number columns are drawn. chart-only hides the numbers under it.
const CH_KINDS = [['', 'Table only'], ['bar', 'Bar chart'], ['line', 'Line chart'], ['pie', 'Pie chart']];
const chKind = (t) => ((t.className.match(/\bchart-(bar|line|pie)\b/) || [])[1] || '');
const chNum = (v) => { v = String(v).replace(/[\s$€£,]/g, '').replace(/%$/, ''); return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(v) ? +v : NaN; };
const chFmt = (v, pct) => (Math.round(v * 100) / 100).toLocaleString() + (pct ? '%' : '');
function chData(table) {
  const rows = [...table.rows].map((r) => [...r.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
  if (rows.length < 2) return null;
  const head = rows[0], body = rows.slice(1).filter((r) => r.some((x) => x)), cols = Math.max(...rows.map((r) => r.length)), series = [];
  for (let j = 1; j < cols; j++) {
    const vals = body.map((r) => chNum(r[j] ?? '')), n = vals.filter((v) => !isNaN(v)).length;
    if (n && n >= Math.ceil(body.length / 2)) series.push({ name: head[j] || 'Column ' + (j + 1), vals: vals.map((v) => (isNaN(v) ? 0 : v)), pct: body.every((r) => !r[j] || /%\s*$/.test(r[j])) });
  }
  if (!series.length || !body.length) return null;
  return { title: table.caption ? table.caption.textContent.trim() : '', labels: body.map((r) => r[0] || ''), series };
}
const chCut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function chTicks(lo, hi) {
  if (hi === lo) hi = lo + 1;
  const raw = (hi - lo) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, out = [];
  for (let v = a; v <= b + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}
function chSvg(kind, d) {
  const S2 = d.series, pct = S2.every((s) => s.pct), legend = (items) => '<div class="chleg">' + items.map(([n, i]) => '<span><i class="chsw c' + (i % 6) + '"></i>' + esc(n) + '</span>').join('') + '</div>';
  const title = d.title ? '<div class="chtitle">' + esc(d.title) + '</div>' : '';
  if (kind === 'pie') {
    const s = S2[0], parts = d.labels.map((l, i) => [l, Math.max(0, s.vals[i]), i]).filter((p) => p[1] > 0), tot = parts.reduce((a, p) => a + p[1], 0);
    if (!tot) return title + '<p class="chnote">Add some numbers above zero to draw the pie.</p>';
    let a0 = -Math.PI / 2, paths = '';
    const pt = (a, r) => (110 + r * Math.cos(a)).toFixed(2) + ' ' + (110 + r * Math.sin(a)).toFixed(2);
    for (const [l, v, i] of parts) {
      const a1 = a0 + (v / tot) * Math.PI * 2;
      paths += parts.length === 1 ? '<circle class="c' + (i % 6) + '" cx="110" cy="110" r="100"><title>' + esc(l) + ': ' + chFmt(v, s.pct) + '</title></circle>'
        : '<path class="c' + (i % 6) + '" d="M110 110 L' + pt(a0, 100) + ' A100 100 0 ' + (a1 - a0 > Math.PI ? 1 : 0) + ' 1 ' + pt(a1, 100) + ' Z"><title>' + esc(l) + ': ' + chFmt(v, s.pct) + '</title></path>';
      a0 = a1;
    }
    return (title || '<div class="chtitle">' + esc(s.name) + '</div>') + '<div class="chpie"><svg viewBox="0 0 220 220" class="chsvg" role="img" aria-label="' + esc(s.name) + ' pie chart">' + paths + '<circle class="chhole" cx="110" cy="110" r="46"></circle></svg>' +
      '<div class="chpleg">' + parts.map(([l, v, i]) => '<div><i class="chsw c' + (i % 6) + '"></i><span>' + esc(l) + '</span><b>' + chFmt(v, s.pct) + '</b><em>' + Math.round((v / tot) * 100) + '%</em></div>').join('') + '</div></div>';
  }
  const W = 640, H = 220, L = 48, R = 12, T = 14, B = 34, n = d.labels.length, all = S2.flatMap((s) => s.vals);
  const ticks = chTicks(Math.min(0, ...all), Math.max(0, ...all)), lo = ticks[0], hi = ticks[ticks.length - 1];
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo)), slot = (W - L - R) / n, every = Math.ceil(n / 12);
  let g = ticks.map((t) => '<line class="chgrid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '"></line><text class="chax" x="' + (L - 6) + '" y="' + (y(t) + 4).toFixed(1) + '" text-anchor="end">' + chFmt(t, pct) + '</text>').join('');
  g += d.labels.map((l, i) => (i % every ? '' : '<text class="chax" x="' + (L + slot * (i + 0.5)).toFixed(1) + '" y="' + (H - B + 18) + '" text-anchor="middle">' + esc(chCut(l, Math.max(4, Math.floor(slot * every / 7)))) + '</text>')).join('');
  if (kind === 'line') {
    S2.forEach((s, k) => {
      const pts = s.vals.map((v, i) => [L + slot * (i + 0.5), y(v)]);
      g += '<polyline class="chline s' + (k % 6) + '" points="' + pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') + '"></polyline>';
      g += pts.map((p, i) => '<circle class="c' + (k % 6) + '" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3.5"><title>' + esc(d.labels[i]) + ' · ' + esc(s.name) + ': ' + chFmt(s.vals[i], s.pct) + '</title></circle>').join('');
    });
  } else {
    const bw = Math.min(46, (slot * 0.76) / S2.length), z = y(Math.max(lo, 0)), show = n * S2.length <= 16;
    S2.forEach((s, k) => s.vals.forEach((v, i) => {
      const x = L + slot * i + (slot - bw * S2.length) / 2 + bw * k, top = Math.min(y(v), z), h = Math.max(Math.abs(y(v) - z), v ? 1 : 0);
      g += '<rect class="c' + (k % 6) + '" x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + Math.max(2, bw - 3).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3"><title>' + esc(d.labels[i]) + ' · ' + esc(s.name) + ': ' + chFmt(v, s.pct) + '</title></rect>';
      if (show) g += '<text class="chval" x="' + (x + (bw - 3) / 2).toFixed(1) + '" y="' + (v >= 0 ? top - 4 : top + h + 12).toFixed(1) + '" text-anchor="middle">' + chFmt(v, s.pct) + '</text>';
    }));
  }
  g += '<line class="chbase" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(Math.max(lo, 0)).toFixed(1) + '" y2="' + y(Math.max(lo, 0)).toFixed(1) + '"></line>';
  return title + (S2.length > 1 ? legend(S2.map((s, k) => [s.name, k])) : '<div class="chleg one">' + esc(S2[0].name) + '</div>') + '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chsvg" role="img" aria-label="' + kind + ' chart">' + g + '</svg>';
}
function chartHtml(table) { const k = chKind(table), d = k && chData(table); return k ? (d ? chSvg(k, d) : '<p class="chnote">Put labels in the first column and numbers in the next ones to draw the chart.</p>') : ''; }
// draw (or redraw) the chart above each chart table inside el; editing=true keeps the drawings out of the saved text
function drawCharts(el, editing) {
  if (!el || !el.querySelectorAll) return;
  el.querySelectorAll('.chartview').forEach((v) => { const t = v.nextElementSibling; if (!t || t.tagName !== 'TABLE' || !chKind(t)) v.remove(); });
  el.querySelectorAll('table').forEach((t) => {
    if (!editing && t.closest('.rbody')) return;
    const prev = t.previousElementSibling, has = prev && prev.classList.contains('chartview') ? prev : null;
    if (!chKind(t)) { if (has) has.remove(); return; }
    const html = chartHtml(t);
    if (has) { if (has.dataset.sig !== html) { has.innerHTML = html; has.dataset.sig = html; } return; }
    const v = document.createElement('div'); v.className = 'chartview'; v.innerHTML = html; v.dataset.sig = html;
    if (editing) v.setAttribute('contenteditable', 'false');
    t.before(v);
  });
}
new MutationObserver((list) => {
  for (const m of list) for (const n of m.addedNodes) {
    if (n.nodeType !== 1 || n.classList.contains('chartview') || n.closest('.rbody,.chartview')) continue;
    if (n.tagName === 'TABLE' ? chKind(n) : n.querySelector('table[class*="chart-"]')) drawCharts(n.tagName === 'TABLE' ? n.parentElement : n, false);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
// editor: insert a table, keep the table bar in step with the cursor
const cellHtml = (tag, v) => '<' + tag + '>' + (v === '' || v == null ? '<br>' : esc(String(v))) + '</' + tag + '>';
function tableHtml(rows, kind) { return '<table' + (kind ? ' class="chart-' + kind + '"' : '') + '><tbody>' + rows.map((r, i) => '<tr>' + r.map((v) => cellHtml(i ? 'td' : 'th', v)).join('') + '</tr>').join('') + '</tbody></table>'; }
ACT.edTable = (b) => {
  const id = b.dataset.ed, k = b.dataset.v; closeMenus(); restoreRange(id);
  const rows = k ? (k === 'pie' ? [['Reason', 'Calls'], ['Billing', 42], ['Tech', 31], ['Account', 18]] : [['Week', 'Answer rate'], ['Oct 5', '91%'], ['Oct 12', '94%'], ['Oct 19', '96%']]) : [['', '', ''], ['', '', ''], ['', '', '']];
  document.execCommand('insertHTML', false, tableHtml(rows, k) + '<p><br></p>');
  const t = [...ED[id].body.querySelectorAll('table')].pop(); if (t) { const c = t.rows[0].cells[0], r = document.createRange(); r.selectNodeContents(c); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  edTables(id); ED[id].body.dispatchEvent(new Event('input'));
};
// ---------- a picture in the editor: click it to resize it (a share of the width) or take it out ----------
function edImgBar(id, img) {
  const ed = ED[id], bar = ed && ed.root.querySelector('.rimg'); if (!bar) return;
  for (const x of ed.body.querySelectorAll('img.sel')) x.classList.remove('sel');
  ed.img = img && ed.body.contains(img) ? img : null; if (!ed.img) { bar.hidden = true; edImgGrip(id); return; }
  ed.img.classList.add('sel'); const w = parseInt(ed.img.style.width, 10) || 100; bar.hidden = false; edImgGrip(id);
  bar.innerHTML = '<span class="rtl">Picture size</span>' + [[25, 'Small'], [50, 'Medium'], [75, 'Large'], [100, 'Full']].map(([v, l]) => '<button type="button" class="tbtn sm2' + (w === v ? ' on' : '') + '" data-act="edImgSize" data-ed="' + id + '" data-v="' + v + '">' + l + '</button>').join('') +
    '<span class="rtl rimgv">' + w + '%</span><span class="muted rimgtip">or drag the picture’s corner</span><span class="tsep"></span><button type="button" class="tbtn sm2 danger" data-act="edImgDel" data-ed="' + id + '">Remove picture</button>';
}
function edImgSet(id, v) { const ed = ED[id]; if (!ed || !ed.img) return; v = Math.max(10, Math.min(100, Math.round(+v) || 100)); ed.img.style.width = v < 100 ? v + '%' : ''; if (!ed.img.getAttribute('style')) ed.img.removeAttribute('style'); edImgBar(id, ed.img); ed.body.dispatchEvent(new Event('input')); }
ACT.edImgSize = (b) => edImgSet(b.dataset.ed, b.dataset.v);
// the corner handle on the picked picture: drag it to resize (a share of the editor's width, saved with the notes)
function edImgGrip(id) {
  const ed = ED[id], h = ed && ed.root.querySelector('.rimgh'); if (!h) return;
  if (!ed.img || !ed.body.contains(ed.img)) { h.hidden = true; return; }
  const r = ed.img.getBoundingClientRect(), b = ed.body.getBoundingClientRect(), o = ed.root.getBoundingClientRect();
  if (r.bottom < b.top + 8 || r.top > b.bottom - 8) { h.hidden = true; return; }   // scrolled out of the box
  h.hidden = false; h.style.left = (r.right - o.left - 9) + 'px'; h.style.top = (Math.min(r.bottom, b.bottom) - o.top - 9) + 'px';   // a tall picture: the handle rides the box's bottom edge
}
document.addEventListener('pointerdown', (e) => {
  const h = e.target.closest && e.target.closest('.rimgh'); if (!h || e.button) return; const id = h.dataset.ed, ed = ED[id]; if (!ed || !ed.img) return; e.preventDefault();
  const img = ed.img, left = img.getBoundingClientRect().left, cs = getComputedStyle(ed.body), full = ed.body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); let pct = parseInt(img.style.width, 10) || 100;
  try { h.setPointerCapture(e.pointerId); } catch {}
  const move = (ev) => { pct = Math.max(10, Math.min(100, Math.round((ev.clientX - left) / full * 100))); img.style.width = pct + '%'; edImgGrip(id); const v = ed.root.querySelector('.rimgv'); if (v) v.textContent = pct + '%'; };
  const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); edImgSet(id, pct); };
  h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
});
ACT.edImgDel = (b) => { const ed = ED[b.dataset.ed]; if (!ed || !ed.img) return; ed.img.remove(); edImgBar(b.dataset.ed, null); ed.body.dispatchEvent(new Event('input')); };
function edCell(id) { const ed = ED[id], s = getSelection(); const n = s.rangeCount && s.anchorNode; const c = n && (n.nodeType === 1 ? n : n.parentElement).closest('td,th'); return c && ed.body.contains(c) ? c : null; }
function edTables(id) {
  const ed = ED[id]; if (!ed || !ed.opts.tables) return;
  drawCharts(ed.body, true);
  const c = edCell(id) || (ed.cell && ed.body.contains(ed.cell) && document.activeElement !== ed.body ? ed.cell : null), bar = ed.root.querySelector('.rtbl');
  ed.cell = c; if (!bar) return;
  if (!c) { bar.hidden = true; return; }
  const t = c.closest('table'), k = chKind(t), only = t.classList.contains('chart-only');
  bar.hidden = false;
  bar.innerHTML = '<span class="rtl">Table</span>' + [['addRow', '+ Row'], ['addCol', '+ Column'], ['delRow', '− Row'], ['delCol', '− Column']].map(([a, l]) => '<button type="button" class="tbtn sm2" data-act="tblOp" data-ed="' + id + '" data-op="' + a + '">' + l + '</button>').join('') +
    '<span class="tsep"></span><span class="rtl">Show as</span>' + CH_KINDS.map(([v, l]) => '<button type="button" class="tbtn sm2' + (k === v ? ' on' : '') + '" data-act="tblOp" data-ed="' + id + '" data-op="kind" data-v="' + v + '">' + l.replace(' chart', '') + '</button>').join('') +
    (k ? '<label class="rtlck"><input type="checkbox" data-change="tblOnly" data-ed="' + id + '"' + (only ? ' checked' : '') + '> Hide the numbers</label>' : '') +
    '<span class="tsep"></span><input class="rtltitle" data-change="tblTitle" data-ed="' + id + '" maxlength="120" placeholder="Title (optional)" aria-label="Table title" value="' + esc(t.caption ? t.caption.textContent : '') + '"><button type="button" class="tbtn sm2 danger" data-act="tblOp" data-ed="' + id + '" data-op="delTable">Delete table</button>';
}
document.addEventListener('selectionchange', () => { const s = getSelection(); if (!s.rangeCount) return; const n = s.anchorNode, b = n && (n.nodeType === 1 ? n : n.parentElement).closest('.rbody'); const id = b && b.closest('.rte') && b.closest('.rte').id; if (id && ED[id] && ED[id].opts.tables) edTables(id); });
ACT.tblOp = (b) => {
  const id = b.dataset.ed, ed = ED[id], c = ed.cell; if (!c || !ed.body.contains(c)) return;
  const t = c.closest('table'), tr = c.parentElement, ci = c.cellIndex, op = b.dataset.op; let focus = c;
  if (op === 'addRow') { const nr = document.createElement('tr'); nr.innerHTML = [...tr.cells].map(() => '<td><br></td>').join(''); tr.after(nr); focus = nr.cells[Math.min(ci, nr.cells.length - 1)]; }
  else if (op === 'addCol') { [...t.rows].forEach((r, i) => { const x = document.createElement(r.cells[0] && r.cells[0].tagName === 'TH' && i === 0 ? 'th' : 'td'); x.innerHTML = '<br>'; const ref = r.cells[Math.min(ci, r.cells.length - 1)]; if (ref) ref.after(x); else r.append(x); }); focus = tr.cells[ci + 1]; }
  else if (op === 'delRow') { if (t.rows.length <= 1) return ACT.tblOp({ dataset: { ed: id, op: 'delTable' } }); const nx = tr.nextElementSibling || tr.previousElementSibling; tr.remove(); focus = nx && nx.cells[Math.min(ci, nx.cells.length - 1)]; }
  else if (op === 'delCol') { if (tr.cells.length <= 1) return ACT.tblOp({ dataset: { ed: id, op: 'delTable' } }); [...t.rows].forEach((r) => r.cells[ci] && r.cells[ci].remove()); focus = tr.cells[Math.max(0, ci - 1)]; }
  else if (op === 'delTable') { const p = document.createElement('p'); p.innerHTML = '<br>'; t.replaceWith(p); focus = null; ed.cell = null; const r = document.createRange(); r.selectNodeContents(p); r.collapse(true); ed.body.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  else if (op === 'kind') { t.classList.remove('chart-bar', 'chart-line', 'chart-pie'); if (b.dataset.v) t.classList.add('chart-' + b.dataset.v); else t.classList.remove('chart-only'); if (!t.className) t.removeAttribute('class'); }
  if (focus) { const r = document.createRange(); r.selectNodeContents(focus); r.collapse(false); ed.body.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); ed.range = r.cloneRange(); }
  edTables(id); ed.body.dispatchEvent(new Event('input'));
};
CHANGE.tblTitle = (el) => { const ed = ED[el.dataset.ed], c = ed && ed.cell; if (!c) return; const t = c.closest('table'), v = el.value.trim(); if (!v) { if (t.caption) t.caption.remove(); } else (t.caption || t.createCaption()).textContent = v; drawCharts(ed.body, true); ed.body.dispatchEvent(new Event('input')); };
CHANGE.tblOnly = (el) => { const ed = ED[el.dataset.ed], c = ed && ed.cell; if (!c) return; c.closest('table').classList.toggle('chart-only', el.checked); ed.body.dispatchEvent(new Event('input')); };
// a plain tab-separated paste (cells copied from a spreadsheet as text) becomes a table
const tsvTable = (text) => { const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n'); if (lines.length < 2 || !lines.every((l) => l.includes('\t'))) return ''; const rows = lines.map((l) => l.split('\t')), w = Math.max(...rows.map((r) => r.length)); return tableHtml(rows.map((r) => [...r, ...Array(w - r.length).fill('')])) + '<p><br></p>'; };
function restoreRange(id) {
  // focus() fires the editor's own focus handler, which would save wherever the browser drops the cursor (often the very
  // start) over the spot we kept, so hold on to it first
  const ed = ED[id], r = ed.range; ed.body.focus();
  if (r) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); ed.range = r; }
}
// a link: wraps the selected words, or goes in at the cursor showing its address
async function edLink(id) {
  const keep = ED[id].range ? ED[id].range.cloneRange() : null;
  const u = await askText({ title: 'Link address', body: 'Start it with https:// (or mailto: for an email address).', placeholder: 'https://', max: 500, okLabel: 'Add link' });
  ED[id].range = keep; restoreRange(id);
  if (!u) return;
  if (!/^(https?:\/\/|mailto:)/i.test(u)) { toast('Links need to start with https://'); return; }
  const s = window.getSelection();
  if (s.rangeCount && !s.isCollapsed) document.execCommand('createLink', false, u);
  else document.execCommand('insertHTML', false, '<a href="' + esc(u) + '">' + esc(u.replace(/^mailto:/i, '')) + '</a>&nbsp;');
}
function closeMenus(except) { document.querySelectorAll('.tpop').forEach((p) => { if (p !== except) p.hidden = true; }); }
function openMenu(id, name) {
  const root = ED[id].root, p = root.querySelector('[data-pop="' + name + '"]'); closeMenus(p); p.hidden = !p.hidden;
  // keep it inside the editor (and the window): a menu near the right end of the toolbar slides left instead of running off
  p.style.left = ''; if (p.hidden) return;
  const r = p.getBoundingClientRect(), box = root.getBoundingClientRect(), right = Math.min(box.right, document.documentElement.clientWidth) - 8, left = Math.max(box.left, 0) + 8;
  if (r.right > right) p.style.left = Math.round(Math.max(left - r.left, right - r.right)) + 'px';
}
document.addEventListener('mousedown', (e) => { if (!e.target.closest('.tmenu')) closeMenus(); });
ACT.edMenu = (b) => openMenu(b.dataset.ed, b.dataset.menu);
ACT.edCmd = async (b) => {
  const id = b.dataset.ed, cmd = b.dataset.cmd; closeMenus();
  if (cmd === 'help') { const h = ED[id].root.querySelector('.rhelp'); h.hidden = !h.hidden; lsSet('at.edHelpHidden', h.hidden ? '1' : ''); return; }
  restoreRange(id);
  if (cmd === 'head') document.execCommand('formatBlock', false, ['h2', 'h3', 'h4'].includes(b.dataset.v) ? b.dataset.v : 'p');
  else if (cmd === 'blockquote') document.execCommand('formatBlock', false, 'blockquote');
  else if (cmd === 'link') await edLink(id);
  else if (cmd === 'todo') {   // a to-do list: turn the list the cursor is in into one (or back), else start a new one
    const s = window.getSelection(), n = s.rangeCount ? s.anchorNode : null, el = n && (n.nodeType === 1 ? n : n.parentElement), ul = el && el.closest('ul,ol');
    if (ul && ED[id].body.contains(ul)) { if (ul.tagName === 'UL') ul.classList.toggle('todo'); else { const u = document.createElement('ul'); u.className = 'todo'; while (ul.firstChild) u.appendChild(ul.firstChild); ul.replaceWith(u); } }
    else { document.execCommand('insertUnorderedList'); const s2 = window.getSelection(), n2 = s2.anchorNode, e2 = n2 && (n2.nodeType === 1 ? n2 : n2.parentElement), u2 = e2 && e2.closest('ul'); if (u2) u2.classList.add('todo'); }
  }
  else if (cmd === 'hiliteColor') { if (!document.execCommand('hiliteColor', false, b.dataset.v)) document.execCommand('backColor', false, b.dataset.v); }
  else document.execCommand(cmd, false, b.dataset.v || null);
  ED[id].body.dispatchEvent(new Event('input'));
};
// pictures in notes: shrink in the browser, upload, then drop an <img> at the cursor
const readAsDataUrl = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
// Make a picture as small as it can be without visibly losing quality: at most 1600 px wide, saved as WebP when
// that's smaller (screenshots get a higher quality so text stays sharp). Animated GIFs are left alone.
async function smallestPicture(dataUrl) {
  const bytes = (u) => Math.round(u.length * 0.75);
  if (/^data:image\/gif/.test(dataUrl)) { if (bytes(dataUrl) <= 3.4e6) return dataUrl; throw new Error('That GIF is too large (3.4 MB max).'); }
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('That picture couldn’t be opened.')); i.src = dataUrl; });
  const png = /^data:image\/png/.test(dataUrl);
  for (const max of [1600, 1200, 900]) {
    const scale = Math.min(1, max / img.width), c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const opts = [c.toDataURL('image/webp', png ? 0.9 : 0.82), c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85)].filter((u) => /^data:image\/(webp|png|jpeg)/.test(u));
    if (scale === 1 && /^data:image\/(png|jpeg|webp)/.test(dataUrl)) opts.push(dataUrl);   // the original, when it needs no resizing
    const best = opts.sort((x, y) => x.length - y.length)[0];
    if (bytes(best) <= 3.4e6) return best;
  }
  throw new Error('That picture is too large.');
}
const shrinkPicture = async (f) => smallestPicture(await readAsDataUrl(f));
async function edPictures(id, files) {
  const ed = ED[id]; if (!ed || !ed.opts.upload) return;
  for (const f of files.slice(0, 10)) {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) { toast('Use a PNG, JPEG, WebP or GIF picture.'); continue; }
    toast('Adding picture…');
    try {
      const r = await api('POST', ed.opts.upload, { data: await shrinkPicture(f) });
      restoreRange(id); document.execCommand('insertHTML', false, '<img src="' + esc(r.url) + '" alt=""><br>');
      const s = window.getSelection(); if (s.rangeCount) ed.range = s.getRangeAt(0).cloneRange();
      ed.body.dispatchEvent(new Event('input'));
    } catch (e) { toast(e.message || 'That picture couldn’t be added.'); }
  }
  toast('Picture added.');
}
CHANGE.edImg = (el) => { const files = [...el.files]; el.value = ''; if (files.length) edPictures(el.dataset.ed, files); };
// open a picture in a note at full size
document.addEventListener('click', (e) => { const im = e.target.closest('.rich img, .tn-body img'); if (im && !im.closest('[contenteditable=true]')) window.open(im.src, '_blank', 'noopener'); });
ACT.edHelpHide = (b) => { ED[b.dataset.ed].root.querySelector('.rhelp').hidden = true; lsSet('at.edHelpHidden', '1'); };
ACT.edEmoji = (b) => { closeMenus(); restoreRange(b.dataset.ed); document.execCommand('insertText', false, b.dataset.v); };
ACT.edMention = (b) => {
  const id = b.dataset.ed; closeMenus(); restoreRange(id);
  const s = window.getSelection();   // drop the "@" the person just typed, if any
  if (s.rangeCount && s.anchorNode.nodeType === 3 && s.anchorOffset > 0 && s.anchorNode.textContent[s.anchorOffset - 1] === '@') { const r = document.createRange(); r.setStart(s.anchorNode, s.anchorOffset - 1); r.setEnd(s.anchorNode, s.anchorOffset); r.deleteContents(); }
  // insert the mention as a real element (the browser's insertHTML strips classes from spans)
  const sel = window.getSelection(); if (!sel.rangeCount) return;
  const rg = sel.getRangeAt(0); rg.deleteContents();
  const span = document.createElement('span'); span.className = 'mention'; span.dataset.user = b.dataset.id; span.setAttribute('contenteditable', 'false'); span.textContent = '@' + b.dataset.u;
  const after = document.createTextNode('\u00a0');
  rg.insertNode(after); rg.insertNode(span);
  const nr = document.createRange(); nr.setStartAfter(after); nr.collapse(true); sel.removeAllRanges(); sel.addRange(nr);
  ED[id].range = nr.cloneRange(); ED[id].body.dispatchEvent(new Event('input'));
};
ACT.edPill = (b) => {
  const id = b.dataset.ed, cls = 'stat' + (b.dataset.v ? ' stat-' + b.dataset.v : ''); closeMenus(); restoreRange(id);
  const s = window.getSelection(), text = s.rangeCount ? s.toString() : '';
  const inPill = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('.stat');
  if (inPill && ED[id].body.contains(inPill)) { inPill.className = cls; }   // recolor the pill the cursor is in
  else if (text.trim()) {
    const frag = s.getRangeAt(0).cloneContents(), tmp = document.createElement('div'); tmp.appendChild(frag);
    document.execCommand('insertHTML', false, '<span class="' + cls + '">' + tmp.innerHTML + '</span>&nbsp;');
  } else document.execCommand('insertHTML', false, '<span class="' + cls + '">Label <b>0</b></span>&nbsp;');
  ED[id].body.dispatchEvent(new Event('input'));
};

// ---------- floating composer: one per page, for a team's or a 1x1's day ----------
// scope = { key, title, load(date) -> {note, previous, draft}, save(date, html, version, force) -> saved, members, after() }
// scope.draftBase (Team, Department and Leadership notes): adds Save as draft, kept on the server for you alone until you post
const CP = { scope: null, date: null, version: null, dirty: false, timer: null };
const cpPos = () => { try { return JSON.parse(lsGet('at.cpPos', 'null')); } catch { return null; } };
function composerShell() {
  let el = $('#composer'); if (el) return el;
  el = document.createElement('section'); el.id = 'composer'; el.className = 'composer noprint'; el.hidden = true; el.setAttribute('aria-label', 'Notes editor');
  document.body.appendChild(el); return el;
}
function cpPill(show) {
  let p = $('#cpPill');
  if (!p) { p = document.createElement('button'); p.id = 'cpPill'; p.className = 'cppill noprint'; p.setAttribute('data-act', 'cpOpen'); document.body.appendChild(p); }
  p.hidden = !show; if (CP.scope) p.innerHTML = ic('pencil') + ' ' + esc(CP.scope.pill || 'Today’s notes') + (CP.dirty ? ' <span class="dotdirty" title="Unsaved draft"></span>' : '');
}
function closeComposer(keepPill) { const el = $('#composer'); if (el) el.hidden = true; cpPill(!!keepPill && !!CP.scope); }
function setComposerScope(scope) {   // called by the page; shows the pill only
  if (CP.scope && CP.scope.key !== scope.key) { if (CP.dirty) saveDraft(); clearTimeout(CP.timer); CP.dirty = false; closeComposer(); CP.date = null; }
  CP.scope = scope; CP.owner = S.me && S.me.id; cpPill(false);   // the page has its own button; the pill is for a minimized draft
}
function dropComposer() { if (CP.dirty) saveDraft(); clearTimeout(CP.timer); CP.dirty = false; CP.scope = null; closeComposer(); cpPill(false); }
const draftKey = (date) => 'at.draft.user.' + CP.owner + '.' + CP.scope.key + '.' + date;
async function openComposer(date) {
  const sc = CP.scope; if (!sc) return;
  date = date || CP.date || sc.today;
  if (CP.dirty) saveDraft(); clearTimeout(CP.timer);
  const owner = CP.owner, el = composerShell(), r = await sc.load(date);
  if (CP.scope !== sc || CP.owner !== owner || !S.me || S.me.id !== owner) return;
  CP.date = date; CP.version = r.note ? r.note.version : null; CP.dirty = false; CP.previous = r.previous; CP.template = r.template || null; CP.canTemplate = !!r.canTemplate;
  const sd = CP.srvDraft = sc.draftBase && r.draft ? r.draft : null; if (sd) CP.version = sd.base ?? null;   // your saved draft opens instead of the posted notes
  const start = sd ? sd.html : r.note ? r.note.html : r.template ? r.template.html : '';
  let draft = null; try { draft = JSON.parse(lsGet(draftKey(date), 'null')); } catch {}
  el.innerHTML = '<header class="cph" data-drag="1">' + ic('pencil') + '<label class="sr" for="cpDate">Date</label><input type="date" id="cpDate" value="' + date + '" data-change="cpDate">' +
    '<b class="cptitle">' + esc(sc.title) + '</b>' + (r.template ? '<button class="btn sm" data-act="cpTemplate" title="Start from the team’s daily template">Use template</button>' : '') + (r.previous ? '<button class="btn sm" data-act="cpYesterday" title="Copy the layout of the ' + niceY(r.previous.date) + ' notes">Start from last notes</button>' : '') +
    '<button class="ibtn" data-act="cpMin" aria-label="Minimize">—</button></header>' +
    '<div class="cpwarn" id="cpWarn" hidden></div><div class="cpcarry" id="cpCarry" hidden></div>' + editorHtml('cpEd', { members: sc.members, upload: sc.upload, audio: sc.audio, tables: true, nums: !!(sc.care || sc.metricsTeam), care: sc.care ? { rubric: isMgr() && S.nav.leads && S.nav.leads.length } : null, label: sc.title, placeholder: r.note ? '' : 'Notes for ' + nice(parse(date)) + '…' }) + (sc.care ? '<div id="cpCare" class="cpcare" hidden></div>' : '') +
    '<footer class="cpf"><span class="muted" id="cpState">' + (sd ? 'Your draft, not posted yet' : r.note ? 'Editing the ' + niceY(date) + ' notes' + (r.note.updated_by ? ' · last saved by ' + esc(r.note.updated_by) : '') : 'New notes for ' + niceY(date) + (r.template ? ', started from the team’s template' : '')) + '</span>' +
    (r.canTemplate && sc.tplBase ? '<button class="linkbtn" data-act="cpSaveTpl" title="New days start from what’s in the box">Save as template</button>' : '') + '<button class="btn" data-act="cpCancel">Close</button>' + (sc.draftBase ? '<button class="btn" data-act="cpDraftSave" title="Keep it for later. Only you can see it until you post it.">Save as draft</button>' : '') + '<button class="btn primary" data-act="cpSave">' + (r.note ? 'Save' : 'Post') + '</button></footer>' +
    '<span class="cpgrip l" data-resize="l" title="Drag to resize. Double-click for the normal size." aria-hidden="true"></span><span class="cpgrip r" data-resize="r" title="Drag to resize. Double-click for the normal size." aria-hidden="true"></span>';
  mountEditor('cpEd', { html: start, members: sc.members, upload: sc.upload, tables: true, onChange: () => { CP.dirty = true; clearTimeout(CP.timer); CP.timer = setTimeout(saveDraft, 800); }, onSubmit: () => ACT.cpSave() });
  if (sd) {
    const warn = $('#cpWarn'); warn.hidden = false;
    warn.innerHTML = 'This is your draft from ' + esc(when(sd.at)) + '. Only you can see it until you post it.' + (r.note && sd.base !== r.note.version ? ' The posted notes for this day changed since' + (r.note.updated_by ? ' (' + esc(r.note.updated_by) + ')' : '') + '.' : '') + ' <button class="linkbtn danger" data-act="cpDraftDiscard">Discard draft</button>';
  }
  if (draft && draft.html && draft.html !== start && (!sd || draft.at > sd.at)) {
    const warn = $('#cpWarn'); warn.hidden = false;
    warn.innerHTML = 'You have an unsaved draft for this day from ' + when(draft.at) + '. <button class="linkbtn" data-act="cpDraft">Restore it</button> · <button class="linkbtn danger" data-act="cpDraftDrop">Discard</button>';
    CP.draft = draft;
  }
  cpCarryOffer(sc, date, r);
  const pos = cpPos(); if (pos && window.innerWidth > 760) { el.style.left = Math.min(pos.x, window.innerWidth - 120) + 'px'; el.style.top = Math.min(pos.y, window.innerHeight - 80) + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto'; }
  cpSizeApply(el);
  el.hidden = false; cpPill(false); ED.cpEd.body.focus();
  if (sc.care) needJs('care').then(() => window.CDCARE.composer()).catch(() => {});   // this day's CARE review, if it has one
  weekNumsCheck(sc);
}
function saveDraft() {
  if (!CP.scope || !CP.dirty || !ED.cpEd || !S.me || S.me.id !== CP.owner) return false;
  const key = draftKey(CP.date), value = JSON.stringify({ html: editorValue('cpEd'), base: CP.version, at: Date.now() });
  lsSet(key, value);
  const saved = lsGet(key, '') === value, st = $('#cpState');
  if (st) st.textContent = saved ? 'Draft saved on this device' : 'Couldn’t save a draft on this device. Keep this window open and copy your text before leaving.';
  return saved;
}
ACT.cpOpen = () => openComposer();
// Save as draft: kept on the server for you alone (any device) until you post it; posting removes it
ACT.cpDraftSave = async () => {
  const sc = CP.scope, date = CP.date; if (!sc || !sc.draftBase || CP.saving) return;
  CP.saving = true;
  try {
    await api('PUT', sc.draftBase + '/notes/draft', { date, html: editorValue('cpEd'), base: CP.version });
    if (CP.scope !== sc || CP.date !== date) return;
    clearTimeout(CP.timer); lsSet(draftKey(date), ''); CP.dirty = false; closeComposer(); toast('Saved as a draft. Only you can see it until you post it.'); sc.after && sc.after(date);
  } catch (e) { toast(e.message); } finally { CP.saving = false; }
};
ACT.cpDraftDiscard = async () => {
  const sc = CP.scope, date = CP.date; if (!sc || !sc.draftBase) return;
  try {
    const was = (await api('DELETE', sc.draftBase + '/notes/draft?date=' + date)).draft;
    clearTimeout(CP.timer); lsSet(draftKey(date), ''); CP.dirty = false;
    if (CP.scope === sc) await openComposer(date);
    sc.after && sc.after(date);
    toast('Draft discarded.', was ? { label: 'Undo', fn: async () => { try { await api('PUT', sc.draftBase + '/notes/draft', { date, html: was.html, base: was.base }); if (CP.scope === sc && CP.date === date && !$('#composer').hidden) await openComposer(date); sc.after && sc.after(date); toast('Draft put back.'); } catch (e) { toast(e.message); } } } : undefined);
  } catch (e) { toast(e.message); }
};
// the drafts you've saved on a notes page: only ever yours
function draftsBar(d) {
  const ds = d.drafts || []; if (!ds.length || !d.access.write) return '';
  return '<div class="banner info noprint tndrafts">' + ic('pencil') + '<span>' + (ds.length === 1 ? 'You have a draft' : 'You have ' + ds.length + ' drafts') + ', only you can see ' + (ds.length === 1 ? 'it' : 'them') + ':</span>' +
    ds.map((x) => '<button class="linkbtn" data-act="tnDraftOpen" data-date="' + x.date + '">' + esc(niceY(x.date)) + '</button>').join('') + '</div>';
}
ACT.tnDraftOpen = (b) => openComposer(b.dataset.date);
ACT.cpMin = () => { saveDraft(); closeComposer(true); };
ACT.cpCancel = () => { if (CP.dirty) saveDraft(); closeComposer(true); };
ACT.cpDraft = () => { setEditorHtml('cpEd', CP.draft.html); CP.version = CP.draft.base ?? null; CP.dirty = true; saveDraft(); $('#cpWarn').hidden = true; };
ACT.cpDraftDrop = () => { lsSet(draftKey(CP.date), ''); $('#cpWarn').hidden = true; };
// The date box sets the date of what's in the editor. Saved notes move to the new day (with Undo); new notes that aren't
// saved yet carry over to it. If the new day already has notes, those open instead and nothing moves.
CHANGE.cpDate = async (el) => {
  const to = el.value, from = CP.date, sc = CP.scope; if (!to || !sc || to === from) return;
  if (CP.version != null && sc.move) {
    try {
      const v = await sc.move(from, to, CP.version);
      if (CP.scope !== sc || CP.date !== from) return;
      const old = lsGet(draftKey(from), ''); CP.date = to; CP.version = v; if (old) { lsSet(draftKey(to), old); lsSet(draftKey(from), ''); }
      if (CP.dirty) saveDraft();
      if (sc.care && window.CDCARE) window.CDCARE.composer(); weekNumsCheck(sc);
      const st = $('#cpState'); if (st) st.textContent = 'Editing the ' + niceY(to) + ' notes';
      toast('Moved to ' + niceY(to) + '.', { label: 'Undo', fn: async () => {
        try {
          const back = await sc.move(to, from, CP.scope === sc && CP.date === to ? CP.version : undefined);
          if (CP.scope === sc && CP.date === to) { const dk = lsGet(draftKey(to), ''); if (dk) { lsSet(draftKey(from), dk); lsSet(draftKey(to), ''); } CP.date = from; CP.version = back; const d = $('#cpDate'); if (d) d.value = from; const s2 = $('#cpState'); if (s2) s2.textContent = 'Editing the ' + niceY(from) + ' notes'; }
          toast('Moved back to ' + niceY(from) + '.'); sc.after && sc.after(from);
        } catch (e) { toast(e.message); }
      } });
      sc.after && sc.after(to);
    } catch (e) {
      if (e.taken) { if (CP.dirty) saveDraft(); await openComposer(to); }
      else el.value = from;
      toast(e.message);
    }
    return;
  }
  const carry = CP.dirty && ED.cpEd ? editorValue('cpEd') : '';
  if (CP.dirty) saveDraft();
  await openComposer(to);
  if (carry && CP.version == null && CP.scope === sc && CP.date === to) { setEditorHtml('cpEd', carry); CP.dirty = true; if (saveDraft()) lsSet(draftKey(from), ''); }
};
// Carry forward (team notes): today's notes offer the to-do items left unticked in the last day's notes, at the top.
// Items already in today's notes (same words) aren't offered again.
function cpCarryOffer(sc, date, r) {
  const box = $('#cpCarry'); if (!box) return; box.hidden = true; CP.carry = null;
  if (!sc.carry || date !== sc.today || !r.previous) return;
  const tmp = document.createElement('div'); tmp.innerHTML = r.previous.html;
  const have = new Set(); const cur = document.createElement('div'); cur.innerHTML = r.note ? r.note.html : ''; cur.querySelectorAll('li').forEach((li) => have.add(li.textContent.trim()));
  const open = [...tmp.querySelectorAll('ul.todo > li:not(.done)')].filter((li) => li.textContent.trim() && !have.has(li.textContent.trim()) && !li.closest('li.done'));
  if (!open.length) return;
  CP.carry = open.map((li) => { const c = li.cloneNode(true); c.querySelectorAll('ul,ol').forEach((x) => x.remove()); return c.innerHTML; });
  box.innerHTML = ic('checkc') + '<span>' + open.length + ' to-do item' + (open.length === 1 ? '' : 's') + ' still open from ' + esc(niceY(r.previous.date)) + '.</span><button class="btn sm" data-act="cpCarry">Add ' + (open.length === 1 ? 'it' : 'them') + ' at the top</button><button class="linkbtn" data-act="cpCarryNo">No thanks</button>';
  box.hidden = false;
}
ACT.cpCarry = () => {
  if (!CP.carry) return;
  setEditorHtml('cpEd', '<ul class="todo">' + CP.carry.map((h) => '<li>' + h + '</li>').join('') + '</ul>' + (editorValue('cpEd') || '<p><br></p>'));
  CP.dirty = true; saveDraft(); $('#cpCarry').hidden = true; CP.carry = null;
};
ACT.cpCarryNo = () => { $('#cpCarry').hidden = true; CP.carry = null; };
ACT.cpYesterday = async () => {
  if (!CP.previous) return;
  if (editorValue('cpEd') && !(await ask('Replace what’s in the box with the layout from ' + niceY(CP.previous.date) + '?', 'Replace', false))) return;
  const tmp = document.createElement('div'); tmp.innerHTML = CP.previous.html;
  tmp.querySelectorAll('.stat b, .stat strong').forEach((n) => { n.textContent = '__'; });   // numbers in stat pills are blanked so they're easy to fill in
  setEditorHtml('cpEd', tmp.innerHTML); CP.dirty = true; toast('Copied the layout. Stat numbers are blank (__) and ready to fill in.');
};
ACT.cpTemplate = async () => {
  if (!CP.template) return;
  if (editorValue('cpEd') && !(await ask('Replace what’s in the box with the team’s template?', 'Replace', false))) return;
  setEditorHtml('cpEd', CP.template.html); CP.dirty = true;
};
// the team's daily template: what new days start with. Saving over one can be undone.
async function saveTemplate(base, html, was) {
  const r = await api('PUT', base + '/notes/template', { html });
  CP.template = r.template; TN.tpl = r.template;
  toast((r.template ? 'Saved as the daily template. New days start from it.' : 'Template removed. New days start empty.'), { label: 'Undo', fn: async () => { const x = await api('PUT', base + '/notes/template', { html: was ? was.html : '' }); CP.template = x.template; TN.tpl = x.template; toast('Put back.'); } });
}
ACT.cpSaveTpl = async () => { const html = editorValue('cpEd'); if (!html.replace(/<[^>]*>|&nbsp;|\s/g, '') && !/<(img|table)/.test(html)) return toast('Write the layout first, then save it as the template.'); try { await saveTemplate(CP.scope.tplBase, html, CP.template); } catch (e) { toast(e.message); } };
ACT.tnTemplate = async () => {
  const r = await api('GET', TN.base + '/notes/day?date=' + TN.data.today), t = TN.tpl = r.template;
  modal('<h2>Daily template</h2><p class="sub" style="margin-bottom:12px">New days start from this layout: headings, stat pills, a table to fill in. Whoever writes the notes can still change anything.' + (t && t.by ? ' Last saved by ' + esc(t.by) + ' ' + when(t.at) + '.' : '') + '</p>' +
    editorHtml('tplEd', { label: 'Daily template', placeholder: 'For example: Wins, Numbers (stat pills), Reminders, Coverage…', pills: true, tables: true, members: TN.data.members, upload: TN.base + '/images' }) +
    '<div class="acts" style="justify-content:space-between"><span>' + (t ? '<button class="btn danger" data-act="tnTemplateDel">Remove template</button>' : '') + '</span><span class="row" style="gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="tnTemplateSave">Save template</button></span></div>', true);
  mountEditor('tplEd', { html: t ? t.html : '', tables: true, members: TN.data.members, upload: TN.base + '/images' });
};
ACT.tnTemplateSave = async () => { const html = editorValue('tplEd'); try { await saveTemplate(TN.base, html, TN.tpl); closeModal(); } catch (e) { toast(e.message); } };
ACT.tnTemplateDel = async () => { try { await saveTemplate(TN.base, '', TN.tpl); closeModal(); } catch (e) { toast(e.message); } };
ACT.cpSave = async (force) => {
  if (CP.saving || !CP.scope) return;
  const scope = CP.scope, date = CP.date, owner = CP.owner, key = draftKey(date), version = CP.version, html = editorValue('cpEd');
  saveDraft(); CP.saving = true;
  try {
    const result = await scope.save(date, html, version, force === true);
    if (CP.scope !== scope || CP.date !== date || CP.owner !== owner) return;
    if (result.draft) {   // a manager's shadow with Drafts first: it waits for the manager
      clearTimeout(CP.timer); lsSet(key, ''); CP.dirty = false; closeComposer(true); toast('Sent to your manager to review. It’s on their Home, and on your Shadow tasks card.'); return;
    }
    if (editorValue('cpEd') !== html) { CP.version = (result.note || result.entry).version; saveDraft(); toast('Saved. Your newer edits are still in the editor.'); return; }
    clearTimeout(CP.timer); lsSet(key, ''); CP.dirty = false; closeComposer(true); toast('Saved.'); CP.scope.after && CP.scope.after(CP.date);
  } catch (e) {
    if (CP.scope !== scope || CP.date !== date || CP.owner !== owner) return;
    if (e.current) {   // someone else saved first
      CP.theirs = e.current; const w = $('#cpWarn'); w.hidden = false;
      w.innerHTML = esc(e.message) + ' <button class="linkbtn" data-act="cpTheirs">Load their version</button> · <button class="linkbtn" data-act="cpForce">Save mine over it</button>';
    } else toast(e.message);
  } finally { CP.saving = false; }
};
ACT.cpTheirs = () => { if (!saveDraft()) return toast('Couldn’t keep your draft. Copy your text before loading their version.'); clearTimeout(CP.timer); CP.dirty = false; setEditorHtml('cpEd', CP.theirs.html); CP.version = CP.theirs.version; $('#cpWarn').innerHTML = 'Loaded ' + esc(CP.theirs.updated_by) + '’s version. Your text is kept as a draft on this device.'; };
ACT.cpForce = async () => { if (await ask('Replace their saved notes? Your text will replace the latest saved version for everyone who can read this day.', 'Replace notes', true)) await ACT.cpSave(true); };
// drag the composer by its header
document.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('#composer [data-drag]'); if (!h || e.target.closest('button,input') || window.innerWidth <= 760) return;
  const el = $('#composer'), r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
  const z = parseFloat(document.documentElement.style.zoom) || 1;   // Account › Text size zooms the page; positions are set in unzoomed pixels
  const move = (ev) => { el.style.left = Math.max(0, Math.min(window.innerWidth / z - 120, (ev.clientX - dx) / z)) + 'px'; el.style.top = Math.max(0, Math.min(window.innerHeight / z - 60, (ev.clientY - dy) / z)) + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto'; };
  const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); lsSet('at.cpPos', JSON.stringify({ x: parseInt(el.style.left, 10), y: parseInt(el.style.top, 10) })); };
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
});
// resize it from either bottom corner; the size is remembered on this device (double-click a corner for the normal size)
const CP_MIN_W = 420, CP_MIN_H = 340;
const cpSize = () => { try { return JSON.parse(lsGet('at.cpSize', 'null')); } catch { return null; } };
function cpSizeApply(el) {
  const sz = cpSize(), z = parseFloat(document.documentElement.style.zoom) || 1;
  if (!sz || window.innerWidth <= 760) { el.style.width = ''; el.style.height = ''; el.classList.remove('sized'); return; }
  el.style.width = Math.max(CP_MIN_W, Math.min(sz.w, window.innerWidth / z - 16)) + 'px'; el.style.height = Math.max(CP_MIN_H, Math.min(sz.h, window.innerHeight / z - 16)) + 'px'; el.classList.add('sized');
}
document.addEventListener('pointerdown', (e) => {
  const g = e.target.closest('#composer [data-resize]'); if (!g || window.innerWidth <= 760) return;
  e.preventDefault();
  const el = $('#composer'), z = parseFloat(document.documentElement.style.zoom) || 1, r = el.getBoundingClientRect(), left = g.dataset.resize === 'l';
  const x0 = e.clientX, y0 = e.clientY, L = r.left / z, T = r.top / z, W = r.width / z, H = r.height / z, vw = window.innerWidth / z, vh = window.innerHeight / z;
  el.style.left = L + 'px'; el.style.top = T + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto'; el.classList.add('sized', 'resizing');
  const move = (ev) => {
    const dx = (ev.clientX - x0) / z, dy = (ev.clientY - y0) / z, h = Math.max(CP_MIN_H, Math.min(H + dy, vh - T - 8));
    if (left) { const w = Math.max(CP_MIN_W, Math.min(W - dx, L + W - 8)); el.style.left = (L + W - w) + 'px'; el.style.width = w + 'px'; }
    else el.style.width = Math.max(CP_MIN_W, Math.min(W + dx, vw - L - 8)) + 'px';
    el.style.height = h + 'px';
  };
  const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); el.classList.remove('resizing');
    lsSet('at.cpSize', JSON.stringify({ w: parseInt(el.style.width, 10), h: parseInt(el.style.height, 10) })); lsSet('at.cpPos', JSON.stringify({ x: parseInt(el.style.left, 10), y: parseInt(el.style.top, 10) })); };
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
});
document.addEventListener('dblclick', (e) => { if (!e.target.closest('#composer [data-resize]')) return; try { localStorage.removeItem('at.cpSize'); } catch {} cpSizeApply($('#composer')); });
window.addEventListener('beforeunload', (e) => { if (CP.dirty) { saveDraft(); } });

// ---------- badges in the sidebar (unread team notes / 1x1s) ----------
S.nav = { teams: [], oneones: false, unread: { team: { count: 0, mention: false }, oneone: 0 } };
async function loadNav() {
  try {
    const none = { teams: [], unread: { count: 0, mention: false } };
    const [t, o] = await Promise.all([api('GET', '/api/team-notes').catch(() => none), api('GET', '/api/oneones').catch(() => ({ threads: [], canStart: [] })), loadPhotos()]);
    S.nav.teams = t.teams; S.nav.oneones = !isAdmin(); S.nav.unread.team = t.unread;   // 1x1s are always in the sidebar, like Team notes; empty until a manager starts one
    S.nav.depts = (await api('GET', '/api/dept-notes').catch(() => ({ departments: [] }))).departments;
    S.nav.leads = isDir() || isMgr() ? (await api('GET', '/api/lead-notes').catch(() => ({ departments: [] }))).departments : [];   // Leadership notes: director and managers only
    S.nav.snotes = (await api('GET', '/api/shared-notes').catch(() => ({ teams: [] }))).teams;
    S.nav.builds = (await api('GET', '/api/builds').catch(() => ({ teams: [] }))).teams;   // Website builds: only the teams it's on for
    S.nav.status = (await api('GET', '/api/status/teams').catch(() => ({ teams: [] }))).teams;   // Team status
    S.nav.schedules = (await api('GET', '/api/schedules').catch(() => ({ teams: [] }))).teams;   // Schedules
    S.nav.metrics = isMgr() || shMod('metrics') ? (await api('GET', '/api/metrics').catch(() => ({ teams: [] }))).teams : [];   // Agent metrics: managers and directors only
    S.nav.mymx = S.me.role === 'agent' ? (await api('GET', '/api/me/metrics?list=1').catch(() => ({ teams: [] }))).teams : [];   // My metrics: an agent's own numbers, where their team turned it on
    S.nav.games = isAdmin() ? [] : (await api('GET', '/api/play').catch(() => ({ teams: [] }))).teams;   // Games: the teams it's on for
    S.nav.commit = isAdmin() ? { teams: [], self: false } : await api('GET', '/api/commitments/teams').catch(() => ({ teams: [], self: false }));   // Commitments: teams where I see them, and whether I keep my own
    commitAlertsLoad();   // and their alerts (app-planner.js)
    S.nav.tasks = isAdmin() ? { teams: [], self: false } : await api('GET', '/api/tasks/teams').catch(() => ({ teams: [], self: false }));   // Team tasks: teams whose tasks I see, and whether I get my own
    S.nav.outage = isAdmin() ? [] : (await api('GET', '/api/outage').catch(() => ({ boards: [] }))).boards;   // Outage board: the departments where it's on for me, what's out, and reports waiting
    S.nav.msg = window.CDMSG ? await window.CDMSG.load() : false;
    S.nav.cards = window.CDCARDS && !isAdmin() ? await window.CDCARDS.load() : false;
    S.nav.bulletin = window.CDBULLETIN && !isAdmin() ? await window.CDBULLETIN.load() : false;   // Bulletin: announcements, polls, quick links   // Cards: for everyone but admins   // Messages: on for my department, and the unread count
    if (window.CDSTATUS) await window.CDSTATUS.load();   // my own status, for the pill at the top of the sidebar
    const fl = await api('GET', '/api/files').catch(() => ({ on: false }));   // the Files link shows once any level is on for this person
    S.nav.files = !!(fl.on && ((fl.me && fl.me.id) || fl.teams.length || fl.depts.some((d) => d.id) || (fl.leads || []).length || fl.shared));
    S.nav.filesOn = !!fl.on;
    S.nav.unread.oneone = o.threads.reduce((n, x) => n + x.unread, 0);
    if (typeof liveConnect === 'function') liveConnect();   // live updates for people without Messages (admins)
    cuLoad();   // Catch up's extra counts (schedule, builds, files, back from time off) for the sidebar link
  } catch {}
}
function paintBadges() {
  const u = S.nav.unread;
  // Team notes: one count for the Team, Department and Leadership tabs it holds (department notes are counted in u.team)
  const lu = (S.nav.leads || []).reduce((n, x) => n + x.unread.count, 0), lm = (S.nav.leads || []).some((x) => x.unread.mention);
  for (const [t, n, at] of [[$('#bTeam'), u.team.count + lu, u.team.mention || lm], [$('#bTeamM'), u.team.count, u.team.mention]]) if (t) { t.textContent = n ? (at ? '@ ' : '') + n : ''; t.hidden = !n; }
  for (const o of [$('#bOne'), $('#bOneM')]) if (o) { o.textContent = u.oneone || ''; o.hidden = !u.oneone; }
  const mb = $('#bMsg'); if (mb) { mb.textContent = u.msg || ''; mb.hidden = !u.msg; }
  const ob = $('#bOut'); if (ob) { const n = outageCount(); ob.textContent = n || ''; ob.hidden = !n; ob.title = n ? 'Something is out, or a report is waiting' : ''; }   // Outage board: services down or degraded, and reports waiting for the people who run it
  const bn = (S.nav.bullN || 0) + (S.nav.cardsN || 0), bb = $('#bBull'); if (bb) { bb.textContent = bn || ''; bb.hidden = !bn; }   // Bulletin: unread announcements, polls to answer, and cards to sign (its Cards tab)
  const nc = $('#navCatch'); if (nc && !nc.classList.contains('on')) nc.hidden = !cuShow();
  const ma = $('#bMsgAt'); if (ma) { ma.textContent = '@' + (u.msgAt > 1 ? u.msgAt : ''); ma.hidden = !u.msgAt; }   // Messages: you're @mentioned
  tabTitle();
}
// the browser tab: your status and how many unread notes and 1x1s you have, like "(2) Break · CrewDesk" (not while an alert is ringing)
function tabTitle() {
  const r = $('#ring'); if (r && r.children.length) return;
  if (!S.me) { document.title = 'CrewDesk'; return; }
  // time to change your status: every other second while CrewDesk isn't the window you're looking at (status.js)
  const rt = window.CDSTATUS && window.CDSTATUS.remindTitle && window.CDSTATUS.remindTitle(); if (rt) { document.title = rt; return; }
  const u = (S.nav && S.nav.unread) || { team: { count: 0 }, oneone: 0 }, n = ((u.team && u.team.count) || 0) + (u.oneone || 0) + (u.msg || 0);
  const st = window.CDSTATUS && window.CDSTATUS.me && window.CDSTATUS.me(), name = st && st.on && st.current ? st.current.name : '';
  document.title = (n ? '(' + n + ') ' : '') + (name ? name + ' · ' : '') + 'CrewDesk';
}
async function refreshBadges() { try { const r = await api('GET', '/api/notes-unread'); S.nav.unread = Object.assign(r, { msg: S.nav.unread.msg || 0, msgAt: S.nav.unread.msgAt || 0 }); paintBadges(); cuLoad(); } catch {} }
// Settings other people change (an admin turning Dev or the Feedback button on, a manager turning a module on, a new
// team or department) reach a tab that's already open: every few minutes, and when you come back to the tab, CrewDesk
// reads your account and the sidebar again and redraws the sidebar if anything in it changed. The page itself is left
// alone (nothing you're typing is touched); it picks up the change the next time it's opened.
let syncAt = 0, syncing = false;
async function syncSession(force) {
  if (!S.me || S.me.mustChange || syncing || (!force && Date.now() - syncAt < 60e3)) return;
  syncing = true; syncAt = Date.now();
  try {
    const before = $('nav.side') ? sideHtml(S.active) : null, role = S.me.role;
    const r = await api('GET', '/api/me'); if (!S.me) return;
    if (r.user.role !== role || !!r.user.devAs !== !!S.me.devAs) { location.reload(); return; }   // a different role (or Dev account): start fresh
    S.me = Object.assign(S.me, r.user);
    await loadNav(); await refreshBadges();
    const nav = $('nav.side'), now2 = nav ? sideHtml(S.active) : null;
    if (nav && before !== now2 && !nav.contains(document.activeElement)) { nav.outerHTML = now2; paintBadges(); sideFade(); }
    if (window.CDFEST) window.CDFEST.apply();   // a redrawn sidebar, or a new day: Holiday touches follow
  } catch {} finally { syncing = false; }
}
setInterval(() => { if (S.me && !S.me.mustChange) syncSession(); }, 5 * 60e3);
// Outage board: a minute is too long to wait to hear a service is down, so check on its own (only where it's on for me)
const outageCount = () => (S.nav.outage || []).reduce((n, b) => n + b.active.filter((a) => a.state !== 'maintenance').length + (b.role !== 'viewer' ? b.reports : 0), 0);
const outageSigOf = (bs) => JSON.stringify((bs || []).map((b) => [b.dept, b.active.map((a) => [a.id, a.state]), b.planned.map((a) => a.id), b.reports]));
async function outagePoll() {
  if (!S.me || S.me.mustChange || !(S.nav.outage || []).length || document.hidden) return;
  try {
    const before = outageSigOf(S.nav.outage), r = await api('GET', '/api/outage'); S.nav.outage = r.boards; paintBadges();
    if (before !== outageSigOf(r.boards) && $('#modal').hidden && !S.homeEdit && (location.hash === '#/home' || location.hash === '')) route();   // Home shows the card the moment something changes; the Outage board page watches itself
  } catch {}
}
setInterval(outagePoll, 45e3);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncSession(); });
// The sidebar's Team and Tools groups. Pages that hold several kinds of the same thing are one link with tabs inside:
// Team notes (Team, Department, Leadership), Today (right now, the week's schedule, history), Bulletin (with Cards).
const navNotesLinks = (a) => { const N = S.nav;
  const inner =
  (isDir() ? a('#/attendance', 'Teams overview', 'attendance', 'attendance') + a('#/director', 'Managers &amp; teams', 'director', 'teams') : isMgr() ? a('#/attendance', 'Team overview', 'attendance', 'attendance') : S.me.personId && !isAdmin() ? a('#/me', 'My attendance', 'me', 'attendance') + (shMod('attendance') ? a('#/attendance', 'Team overview', 'attendance', 'teams') : '') : '') +
  // Today: live status, the week's schedule and history, for leads and agents alike (each sees their own tabs)
  (N.status && N.status.length ? a('#/today', 'Today', 'today', 'activity') : '') +
  (N.teams.length || (N.leads && N.leads.length) ? a(N.teams.length ? '#/team-notes' : '#/lead-notes', 'Team notes <span class="nbadge" id="bTeam" hidden></span>', 'teamnotes', 'leadnotes') : '') +
  (N.oneones ? a('#/oneones', '1x1s <span class="nbadge" id="bOne" hidden></span>', 'oneones', 'oneones') : '') +
  (N.bulletin || N.cards ? a('#/bulletin', 'Bulletin <span class="nbadge" id="bBull" hidden></span>', 'bulletin', 'megaphone') : '') +
  (N.cards ? a('#/org', 'My department', 'org', 'building') : '');
  const mods = (N.files ? a('#/files', 'Files', 'files', 'floppy') : '') + (N.builds && N.builds.length ? a('#/builds', 'Website builds', 'builds', 'builds') : '') + (N.outage && N.outage.length ? a('#/outage', 'Outage board <span class="nbadge out" id="bOut" hidden></span>', 'outage', 'alert') : '') + (N.metrics && N.metrics.length ? a('#/metrics', 'Agent metrics', 'metrics', 'linechart') : '') + (N.mymx && N.mymx.length ? a('#/my-metrics', 'My metrics', 'mymetrics', 'linechart') : '') + (N.games && N.games.length ? a('#/games', 'Games', 'games', 'dice') : '');   // module switches are under Team overview › Actions › Modules
  return (inner ? '<div class="grp"><p>' + (isDir() ? 'Teams' : 'Team') + '</p>' + inner + '</div>' : '') + (mods ? '<div class="grp"><p>Tools</p>' + mods + '</div>' : ''); };

// ---------- team notes page ----------
const TN = { team: null, data: null, q: '', around: null };
const meMention = (html) => html.replace(new RegExp('class="mention" data-user="' + S.me.id + '"|data-user="' + S.me.id + '" class="mention"', 'g'), 'class="mention me" data-user="' + S.me.id + '"');
async function viewTeamNotes(teamId, extra) {
  if (!S.nav.teams.length) await loadNav();
  if (!S.nav.teams.length) return shell('teamnotes', '<h1>Team notes</h1><div class="card pad emptyc"><span class="emptyart">' + ic('teamnotes') + '</span><p class="sub">' + (isDir() ? 'Your department has no teams yet.' : 'You’re not on a team yet.') + '</p></div>');
  if (isDir() && !teamId) return viewTeamNotesPicker();   // a director starts from all their teams, then opens one
  // everyone else lands on their own team; teams shared with them sit under "Other teams"
  const own = S.nav.teams.filter((t) => !t.shared), others = S.nav.teams.filter((t) => t.shared), isOwn = (v) => own.some((t) => t.id === +v);
  if (!teamId && !own.length) return viewTeamNotesPicker('others');
  // the team picked earlier in this visit, else your own (home) team, which the server lists first
  const id = +(teamId || (isOwn(TN.team) && TN.team) || (own[0] || S.nav.teams[0]).id), team = S.nav.teams.find((t) => t.id === id) || own[0] || S.nav.teams[0];
  if (TN.kind !== 'team' || team.id !== TN.team) { TN.q = ''; TN.around = null; }
  TN.kind = 'team'; TN.team = team.id; TN.base = '/api/teams/' + team.id;
  const qs = TN.q ? '?q=' + encodeURIComponent(TN.q) : TN.around ? '?around=' + TN.around : '';
  const d = TN.data = await api('GET', TN.base + '/notes' + qs);
  if (!S.nav.depts) S.nav.depts = (await api('GET', '/api/dept-notes').catch(() => ({ departments: [] }))).departments;
  if (extra && extra.print) return printMonth(d, extra.print);
  const A = d.access, today = d.today;
  const sh = A.shared;
  shell('teamnotes', (isDir() ? '<a href="#/team-notes" class="noprint" style="font-size:13px;text-decoration:none">← All teams</a>' : team.shared ? '<a href="#/team-notes" class="noprint" style="font-size:13px;text-decoration:none">← ' + (own.length ? 'Your team’s notes' : 'Team notes') + '</a>' : notesSwitch('team')) + '<header class="between"><div><h1>' + (isDir() ? esc(d.team.name) : 'Team notes') + helpLink(isDir() ? 'team-notes-director' : team.shared ? 'covering' : isMgr() ? 'writing-team-notes' : 'reading-team-notes') + '</h1><p class="sub">Daily meeting notes for <b>' + esc(d.team.name) + '</b>.' + (team.shared ? '' : ' Only people on this team' + (A.shareAdmin ? ' and anyone you share it with' : '') + ' can see them.') + '</p></div>' +
    '<div class="row noprint">' + (!isDir() && others.length && !team.shared ? '<button class="btn" data-act="tnOthers">Other teams <span class="muted">' + others.length + '</span></button>' : '') + (A.shareAdmin || A.manage ? dropMenu('Manage', (A.shareAdmin ? '<button class="flmi" data-act="teamShare" data-id="' + team.id + '">Sharing</button>' : '') + (A.manage ? '<button class="flmi" data-act="tnTakers">Note takers' + (d.takers.length ? ' (' + d.takers.length + ')' : '') + '</button><button class="flmi" data-act="tnHeader">Edit team header</button><button class="flmi" data-act="tnTemplate">Daily template</button><button class="flmi" data-act="tnImport">Import notes</button><button class="flmi" data-act="tnBulk">Remove days</button><button class="flmi" data-act="nbin" data-base="' + TN.base + '/notes">Recycle bin</button>' : '')) : '') +
    (A.write ? '<button class="btn primary" data-act="cpOpen">' + ic('pencil') + ' ' + ((d.drafts || []).some((x) => x.date === today) ? 'Continue today’s draft' : d.notes.some((n) => n.date === today) ? 'Edit today’s notes' : 'Add today’s notes') + '</button>' : '') + '</div></header>' +
    (sh ? '<p class="banner info noprint" style="margin:0">' + (sh.readOnly ? 'Shared with your manager' + (sh.owner ? ' by <b>' + esc(sh.owner) + '</b>' : '') + '. You can read these notes.' : 'Shared with you' + (sh.owner ? ' by <b>' + esc(sh.owner) + '</b>' : '') + ' · ' + esc(SHARE_LABEL[sh.level]) + (sh.until ? ' until ' + nice(parse(sh.until)) : ', ongoing') + '. You can read and write the notes.') + '</p>' : '') +
    (own.length > 1 && !isDir() && !team.shared ? '<div class="teamtabs noprint">' + own.map((t) => '<button data-act="tnTeam" data-id="' + t.id + '"' + (t.id === team.id ? ' class="on"' : '') + '>' + esc(t.name) + '</button>').join('') + '</div>' : '') +
    teamHeader(d) + remindersBox(d) + draftsBar(d) +
    pinsSlot() + '<div class="tn-bar noprint"><form data-form="tnSearch" class="row" style="gap:8px"><input name="q" type="search" placeholder="Search notes" value="' + esc(TN.q) + '" style="width:240px" aria-label="Search notes"><button class="btn" type="submit">Search</button>' + (TN.q || TN.around ? '<button class="btn" type="button" data-act="tnClear">Show latest</button>' : '') + '</form>' +
    '<label class="sr" for="tnJump">Jump to date</label><input type="date" id="tnJump" data-change="tnJump" value="' + (TN.around || '') + '" title="Jump to a date">' +
    '<button class="btn" data-act="tnPrint">Print a month</button></div>' +
    (TN.q ? '<p class="sub">' + d.notes.length + ' day' + (d.notes.length === 1 ? '' : 's') + ' matching “' + esc(TN.q) + '”</p>' : '') +
    '<div id="tnList">' + (d.notes.length ? d.notes.map((n) => noteCard(n, d)).join('') : '<div class="card pad emptyc"><span class="emptyart">' + ic('teamnotes') + '</span><p class="sub">' + (TN.q ? 'Nothing matches.' : 'No notes yet.' + (A.write ? ' Click <b>Add today’s notes</b> to post the first one.' : '')) + '</p></div>') + '</div>' +
    (d.older && !TN.q ? '<button class="btn noprint" data-act="tnOlder" style="align-self:flex-start">Load older notes</button>' : ''));
  paintBadges();
  if (A.write) setComposerScope({ key: 'team' + team.id, carry: true, metricsTeam: (S.nav.metrics || []).some((m) => m.id === team.id) ? team.id : null, tplBase: '/api/teams/' + team.id, upload: '/api/teams/' + team.id + '/images', title: d.team.name + ' notes', pill: 'Today’s notes', today, members: d.members,
    draftBase: '/api/teams/' + team.id,
    load: (date) => api('GET', '/api/teams/' + team.id + '/notes/day?date=' + date),
    save: (date, html, version, force) => api('PUT', '/api/teams/' + team.id + '/notes/day', { date, html, version, force }),
    move: (from, to, version) => api('POST', '/api/teams/' + team.id + '/notes/move', { from, to, version }).then((r) => r.note.version),
    after: () => route() });
  else dropComposer();
  markSeen('/api/teams/' + team.id + '/notes/seen', d.notes);
}
// ---------- department notes: the notes for a department's (monthly) meeting ----------
// Team | Department | Leadership at the top of each notes page: one sidebar link for all three. Department shows when
// your team (or, for a director, your department) has department notes; Leadership only for a department's leads.
function notesSwitch(on) {
  const ds = S.nav.depts || [], ls = S.nav.leads || [], du = ds.reduce((n, x) => n + x.unread.count, 0), lu = ls.reduce((n, x) => n + x.unread.count, 0);
  const tabs = [S.nav.teams.length && ['team', '#/team-notes', 'Team', 0], ds.length && ['dept', '#/dept-notes', 'Department', du], ls.length && ['lead', '#/lead-notes', 'Leadership', lu]].filter(Boolean);
  if (tabs.length < 2) return '';
  return '<div class="lvlswitch noprint" role="tablist" aria-label="Notes">' + tabs.map(([k, h, l, u]) => '<a role="tab" href="' + h + '" class="' + (on === k ? 'on' : '') + '" aria-selected="' + (on === k) + '">' + l + (u && on !== k ? ' <span class="nbadge">' + u + '</span>' : '') + '</a>').join('') + '</div>';
}
// Leadership notes (lead = true) use the same page: a department's director and its managers only, never agents or admins
async function viewDeptNotes(deptId, extra, lead) {
  const K = lead ? 'lead' : 'dept', nav = lead ? 'leadnotes' : 'teamnotes', ds = (await api('GET', lead ? '/api/lead-notes' : '/api/dept-notes')).departments; if (lead) S.nav.leads = ds; else S.nav.depts = ds;
  if (!ds.length) return shell(nav, '<h1>' + (lead ? 'Leadership notes' : 'Department notes') + '</h1><div class="card pad emptyc"><span class="emptyart">' + ic(lead ? 'leadnotes' : 'building') + '</span><p class="sub">' + (lead ? 'Leadership notes are for a department’s director and the managers of its teams.' + (isDir() || isMgr() ? ' Your teams aren’t in a department yet.' : '') : 'Your team isn’t in a department, so there are no department notes.') + '</p></div>');
  const dept = ds.find((x) => x.id === +deptId) || ds.find((x) => x.id === +lsGet('at.' + K + 'Dept', '')) || ds[0];
  if (TN.kind !== K || TN.dept !== dept.id) { TN.q = ''; TN.around = null; }
  TN.kind = K; TN.dept = dept.id; TN.base = (lead ? '/api/leadnotes/' : '/api/departments/') + dept.id; lsSet('at.' + K + 'Dept', String(dept.id));
  const qs = TN.q ? '?q=' + encodeURIComponent(TN.q) : TN.around ? '?around=' + TN.around : '';
  const d = TN.data = await api('GET', TN.base + '/notes' + qs);
  if (extra && extra.print) return printMonth(d, extra.print);
  const A = d.access, today = d.today;
  shell(nav, notesSwitch(lead ? 'lead' : 'dept') +
    '<header class="between"><div><h1>' + (lead ? 'Leadership notes' + (ds.length > 1 ? ': ' + esc(dept.name) : '') + helpLink('lead-notes') : esc(dept.name) + helpLink(isMgr() ? 'dept-notes-write' : 'dept-notes-read')) + '</h1><p class="sub">' + (lead ? 'Meeting notes for ' + (dept.director ? esc(dept.director) + ' and the ' : 'the ') + esc(dept.name) + ' managers. Only the director and the managers of the department’s teams see them; agents and admins never do.' : 'Notes from the ' + esc(dept.name) + ' department meeting. Everyone in the department can read them; its managers' + (dept.director ? ' and director' : '') + ' write them.') + '</p></div>' +
    '<div class="row noprint">' + (A.manage ? '<button class="btn" data-act="tnHeader">Edit ' + (lead ? '' : 'department ') + 'header</button><button class="btn" data-act="tnImport">Import notes</button><button class="btn" data-act="tnBulk">Remove days</button><button class="btn" data-act="nbin" data-base="' + TN.base + '/notes">' + ic('archive') + ' Recycle bin</button>' : '') +
    (A.write ? '<button class="btn primary" data-act="cpOpen">' + ic('pencil') + ((d.drafts || []).some((x) => x.date === today) ? ' Continue today’s draft' : ' Add meeting notes') + '</button>' : '') + '</div></header>' +
    (ds.length > 1 ? '<div class="teamtabs noprint">' + ds.map((x) => '<button data-act="dnDept" data-id="' + x.id + '" data-lead="' + (lead ? 1 : 0) + '"' + (x.id === dept.id ? ' class="on"' : '') + '>' + esc(x.name) + (x.unread.count && x.id !== dept.id ? ' <span class="nbadge">' + x.unread.count + '</span>' : '') + '</button>').join('') + '</div>' : '') +
    teamHeader(d) + draftsBar(d) +
    pinsSlot() + '<div class="tn-bar noprint"><form data-form="tnSearch" class="row" style="gap:8px"><input name="q" type="search" placeholder="Search notes" value="' + esc(TN.q) + '" style="width:240px" aria-label="Search notes"><button class="btn" type="submit">Search</button>' + (TN.q || TN.around ? '<button class="btn" type="button" data-act="tnClear">Show latest</button>' : '') + '</form>' +
    '<label class="sr" for="tnJump">Jump to date</label><input type="date" id="tnJump" data-change="tnJump" value="' + (TN.around || '') + '" title="Jump to a date">' +
    '<button class="btn" data-act="tnPrint">Print a month</button></div>' +
    (TN.q ? '<p class="sub">' + d.notes.length + ' meeting' + (d.notes.length === 1 ? '' : 's') + ' matching “' + esc(TN.q) + '”</p>' : '') +
    '<div id="tnList">' + (d.notes.length ? d.notes.map((n) => noteCard(n, d)).join('') : '<div class="card pad emptyc"><span class="emptyart">' + ic('teamnotes') + '</span><p class="sub">' + (TN.q ? 'Nothing matches.' : 'No meeting notes yet.' + (A.write ? ' Click <b>Add meeting notes</b> to post the first ones. You can pick the meeting’s date.' : '')) + '</p></div>') + '</div>' +
    (d.older && !TN.q ? '<button class="btn noprint" data-act="tnOlder" style="align-self:flex-start">Load older notes</button>' : ''));
  paintBadges();
  if (A.write) setComposerScope({ key: K + dept.id, upload: TN.base + '/images', title: lead ? 'Leadership notes' + (ds.length > 1 ? ', ' + dept.name : '') : dept.name + ' meeting notes', pill: lead ? 'Leadership notes' : 'Meeting notes', today, members: d.members,
    draftBase: TN.base,
    load: (date) => api('GET', TN.base + '/notes/day?date=' + date),
    save: (date, html, version, force) => api('PUT', TN.base + '/notes/day', { date, html, version, force }),
    move: ((base) => (from, to, version) => api('POST', base + '/notes/move', { from, to, version }).then((r) => r.note.version))(TN.base),
    after: () => route() });
  else dropComposer();
  markSeen(TN.base + '/notes/seen', d.notes);
}
ACT.dnDept = (b) => { location.hash = (b.dataset.lead === '1' ? '#/lead-notes/' : '#/dept-notes/') + b.dataset.id; };
async function markSeen(path, list) {
  const ids = list.filter((n) => n.unseen).map((n) => n.id); if (!ids.length) return;
  try { const r = await api('POST', path, { ids }); if (r.unread != null) { if (typeof r.unread === 'number') S.nav.unread.oneone = r.unread; else S.nav.unread.team = r.unread; } paintBadges(); } catch {}
}
function teamHeader(d) {
  const b = d.board; if (!b.logo && !b.blurb) return d.access.manage ? '<div class="banner info noprint">' + (d.kind === 'lead' ? 'Add a logo and a short blurb with <b>Edit header</b>.' : d.kind === 'dept' ? 'Add the department’s logo and a welcome blurb with <b>Edit department header</b>.' : 'Add your team’s logo and a welcome blurb with <b>Manage › Edit team header</b>.') + ' It stays at the top of this page.</div>' : '';
  return '<section class="card tn-head' + (b.logo ? '' : ' nologo') + '">' + (b.logo ? '<img src="' + esc(b.logo) + '" alt="' + esc(d.team.name) + ' logo"' + (b.logoH ? ' style="height:' + (+b.logoH) + 'px"' : '') + '>' + (d.access.manage ? '<div class="tn-grip noprint" data-grip="tnLogo" title="Drag to resize the picture. Double-click for the automatic size."><span></span></div>' : '') : '') + '<div class="tn-blurb rich">' + b.blurb + '</div></section>';
}
// when a reminder shows: until a date, or every weekday / every Monday (until a date, or for good)
const REM_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const remWhen = (r) => (r.repeat ? (r.repeat === 'weekdays' ? 'every weekday' : 'every ' + REM_DAYS[+r.repeat.slice(1)]) + (r.until ? ' until ' + nice(parse(r.until)) : '') + (r.today === false ? ' · not today' : '') : 'until ' + nice(parse(r.until)));
function remindersBox(d) {
  if (!d.reminders.length && !d.access.write) return '';
  return '<section class="reminders"><div class="between" style="align-items:center"><h2>' + ic('pin') + ' Reminders</h2>' + (d.access.write ? '<button class="btn sm noprint" data-act="tnRemNew">' + ic('plus') + ' Reminder</button>' : '') + '</div>' +
    (d.reminders.length ? d.reminders.map((r) => '<div class="remrow' + (r.today === false ? ' notday' : '') + '"><div class="rich">' + meMention(r.html) + '</div><span class="muted remmeta">' + remWhen(r) + (d.access.manage || r.created_by === S.me.id ? ' <button class="ibtn del noprint" data-act="tnRemDel" data-id="' + r.id + '" aria-label="Remove reminder">' + ic('close') + '</button>' : '') + '</span></div>').join('')
      : '<p class="muted" style="margin:4px 0 0;font-size:13px">Pin short reminders here (“Daylight savings this weekend!”). They disappear on the date you pick, or repeat every weekday or every Monday.</p>') + '</section>';
}
function noteCard(n, d) {
  const dt = parse(n.date), mgr = d.access.manage;
  return '<div class="tn-day">' + WD[dt.getDay()] + ', ' + MONTHS[dt.getMonth()] + ' ' + dt.getDate() + (dt.getFullYear() !== new Date().getFullYear() ? ', ' + dt.getFullYear() : '') +
    (n.unseen ? '<span class="new-flag">' + (n.mentionsMe ? '@ you' : 'New') + '</span>' : '') + '</div>' +
    '<article class="card tn-post' + (n.unseen ? ' unseen' : '') + '"><div class="tn-meta"><span class="whoav">' + av(n.contributors[0] || n.updated_by || '?', 'sm') + '<span><b>' + (n.contributors.length ? n.contributors.map((x) => shName(x, n.shadows)).join(', ') : shName(n.updated_by || '', n.shadows)) + '</b>' +
      (n.updated_by ? ' · last edited by ' + shName(n.updated_by, n.shadows) + ' ' + when(n.updated_at) : '') + '</span></span><span class="noprint">' +
      (n.history ? '<button class="btn sm" data-act="histOpen" data-url="' + TN.base + '/notes/history?date=' + n.date + '" data-day="' + TN.base + '/notes/day' + '" data-date="' + n.date + '" title="Earlier versions">' + ic('history') + '</button> ' : '') + (d.access.write ? '<button class="btn sm" data-act="tnEdit" data-date="' + n.date + '">Edit</button> ' : '') + (mgr ? '<button class="ibtn del" data-act="tnDel" data-id="' + n.id + '" aria-label="Delete this day’s notes">' + ic('close') + '</button>' : '') + '</span></div>' +
    '<div class="tn-body rich' + (d.access.write && /class="todo"/.test(n.html) ? ' cantick" data-tick="' + n.date : '') + '">' + meMention(n.html) + '</div>' +
    '<div class="reacts noprint">' + d.reactions.map((e) => { const r = n.reactions.find((x) => x.emoji === e); return r ? '<button class="react' + (r.mine ? ' on' : '') + '" data-act="tnReact" data-id="' + n.id + '" data-e="' + e + '" title="' + esc(r.names.join(', ')) + '">' + e + ' ' + r.count + '</button>' : ''; }).join('') +
      '<span class="tmenu"><button class="react add" data-act="tnReactMenu" data-id="' + n.id + '" aria-label="Add a reaction">' + ic('smile') + '+</button><span class="tpop" id="rp' + n.id + '" hidden>' + d.reactions.map((e) => '<button data-act="tnReact" data-id="' + n.id + '" data-e="' + e + '">' + e + '</button>').join('') + '</span></span>' +
      (mgr ? '<button class="seen linkbtn" data-act="tnSeen" data-id="' + n.id + '">Seen by ' + n.seenCount + ' of ' + Math.max(0, d.memberCount - 1) + '</button>' : '<span class="seen">Seen by ' + n.seenCount + '</span>') + '</div></article>';
}
// a director's Team notes: every team in their department at a glance; choosing one opens its notes
async function viewTeamNotesPicker(mode) {
  const r = await api('GET', '/api/team-notes'); S.nav.teams = r.teams; S.nav.unread.team = r.unread;
  const byDept = {};
  if (mode === 'others') for (const t of r.teams) (byDept[t.shared ? '2Shared with you' : '1Your team' + (r.teams.filter((x) => !x.shared).length > 1 ? 's' : '')] ||= []).push(t);
  else for (const t of r.teams) (byDept[t.department || ''] ||= []).push(t);
  const ago = (d) => { if (!d) return 'No notes yet'; const n = Math.round((parse(r.today) - parse(d)) / 864e5); return 'Last notes ' + (n === 0 ? 'today' : n === 1 ? 'yesterday' : nice(parse(d))); };
  const tile = (t) => '<a class="tnpick card" href="#/team-notes/' + t.id + '">' +
    '<span class="tnpick-top">' + (t.logo ? '<img src="' + esc(t.logo) + '" alt="">' : '<span class="tnpick-ini">' + esc(t.name.trim().slice(0, 1).toUpperCase()) + '</span>') +
      '<span><b>' + esc(t.name) + '</b><span class="muted" style="display:block;font-size:13px">' + (t.shared ? (t.shared.readOnly ? 'Shared with your manager · read-only' : 'Shared with you' + (t.shared.until ? ' until ' + nice(parse(t.shared.until)) : '')) : mode === 'others' ? 'Your team' : t.owner ? 'Manager: ' + esc(t.owner) : 'No manager yet') + '</span></span>' +
      (t.unread.count ? '<span class="nbadge' + (t.unread.mention ? ' mention' : '') + '" title="Unread">' + t.unread.count + '</span>' : '') + '</span>' +
    '<span class="tnpick-stats"><span class="' + (t.todayWritten ? 'dok' : 'muted') + '">' + (t.todayWritten ? '' + ic('checkc') + ' Today’s notes are in' : 'No notes today yet') + '</span>' +
      '<span class="muted">' + t.week + ' day' + (t.week === 1 ? '' : 's') + ' this week · ' + esc(ago(t.last)) + '</span></span></a>';
  const groups = Object.keys(byDept).sort();
  const depts = mode === 'others' ? [] : (S.nav.depts = (await api('GET', '/api/dept-notes').catch(() => ({ departments: [] }))).departments);
  const dtile = (x) => '<a class="tnpick card tnpick-dept" href="#/dept-notes/' + x.id + '"><span class="tnpick-top">' + (x.logo ? '<img src="' + esc(x.logo) + '" alt="">' : '<span class="tnpick-ini">' + esc(x.name.trim().slice(0, 1).toUpperCase()) + '</span>') +
    '<span><b>' + esc(x.name) + '</b><span class="muted" style="display:block;font-size:13px">Department meeting notes</span></span>' + (x.unread.count ? '<span class="nbadge" title="Unread">' + x.unread.count + '</span>' : '') + '</span>' +
    '<span class="tnpick-stats"><span class="muted">' + (x.last ? 'Last meeting ' + nice(parse(x.last)) : 'No meeting notes yet') + '</span></span></a>';
  shell('teamnotes', (mode === 'others' ? '' : notesSwitch('team')) + (depts.length ? '<header><h1>Team notes</h1><p class="sub">Department meeting notes first, then your teams. Anything you haven’t read shows a count.</p></header><div class="tnpicks">' + depts.map(dtile).join('') + '</div>' : '') + (mode === 'others' && r.teams.some((t) => !t.shared) ? '<a href="#/team-notes" class="noprint" style="font-size:13px;text-decoration:none">← Your team’s notes</a>' : '') +
    (depts.length ? '<h2 style="font-size:16px;margin:8px 0 -4px">Teams</h2>' : '<header><h1>' + (mode === 'others' ? 'Other teams' : 'Team notes') + '</h1><p class="sub">' + (mode === 'others' ? 'Teams that share their notes with you, and your own. Teams with notes you haven’t read show a count.' : 'Choose a team to read its daily notes. Teams with notes you haven’t read show a count.') + '</p></header>') +
    groups.map((g) => (groups.length > 1 && g ? '<h2 style="font-size:16px;margin:8px 0 -4px">' + esc(mode === 'others' ? g.slice(1) : g) + '</h2>' : '') + '<div class="tnpicks">' + byDept[g].map(tile).join('') + '</div>').join(''));
  paintBadges(); dropComposer();
}
// ---------- sharing a team with another manager (its manager or director decides) ----------
const SHARE_LABEL = { notes: 'Team notes', attview: 'Notes and attendance (view)', full: 'Full cover' };
const SHARE_HELP = { notes: 'Read and write the team notes.', attview: 'Team notes, plus seeing attendance.', full: 'Team notes, plus editing attendance and team settings.' };
function coverNotice(nav) {
  const c = ((nav && nav.teams) || []).filter((t) => t.shared && t.shared.level && t.shared.until);
  return c.map((t) => '<p class="banner info dcover">You’re covering <b>' + esc(t.name) + '</b> (' + esc(SHARE_LABEL[t.shared.level].toLowerCase()) + ') until ' + nice(parse(t.shared.until)) + '. <a href="#/team-notes/' + t.id + '">Open its notes</a>' + (t.shared.level !== 'notes' ? ' · <a href="#/team/' + t.id + '">Attendance</a>' : '') + '</p>').join('');
}
ACT.teamShare = async (b) => shareModal(+b.dataset.id);
async function shareModal(teamId) {
  const S2 = await api('GET', '/api/teams/' + teamId + '/shares'); S.share = S2;
  const lvlSel = (name, v, attrs) => '<select name="' + name + '"' + (attrs || '') + '>' + Object.entries(SHARE_LABEL).map(([k, l]) => '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
  modal('<h2>Share ' + esc(S2.team.name) + '</h2><p class="sub" style="margin-bottom:12px">Let another manager' + (S2.team.department ? ' in this department' : '') + ' read and write the team notes while you’re out, or for good. 1x1s are never shared.</p>' +
    (S2.shares.length ? '<div class="sharelist">' + S2.shares.map((a) => '<div class="sharerow"><div class="whoav">' + av(a.name) + '<span><b>' + esc(a.name) + '</b><span class="muted" style="display:block;font-size:12px">' + (a.until ? 'Covering until ' + nice(parse(a.until)) : 'Ongoing, until turned off') + (a.by ? ' · shared by ' + esc(a.by) : '') + '</span></span></div>' +
        '<div class="shareacts">' + lvlSel('lvl', a.level, ' data-change="shareLevel" data-id="' + a.userId + '" aria-label="What ' + esc(a.name) + ' can do"') +
        '<label class="row" style="gap:6px;font-size:13px;align-items:center"><input type="checkbox" data-change="shareAgents" data-id="' + a.userId + '"' + (a.agents ? ' checked' : '') + '>Their agents can read the notes</label>' +
        '<button class="btn sm danger" data-act="shareStop" data-id="' + a.userId + '" data-name="' + esc(a.name) + '">Stop</button></div></div>').join('') + '</div>' : '<p class="muted" style="margin:0 0 12px">Not shared with anyone.</p>') +
    (S2.candidates.length ? '<form data-form="shareAdd" class="shareform"><h3 style="margin:0;font-size:15px">Share with</h3>' +
      '<div class="row"><label class="f" style="flex:1 1 200px">Manager<select name="userId" required><option value="">Choose…</option>' + S2.candidates.map((c) => '<option value="' + c.id + '">' + esc(c.name) + '</option>').join('') + '</select></label>' +
      '<label class="f" style="flex:1 1 200px">What they get' + lvlSel('level', 'notes', ' data-change="shareHelp"') + '</label></div><p class="sub" id="shareHelp" style="font-size:12px;margin:-4px 0 0">' + SHARE_HELP.notes + '</p>' +
      '<fieldset class="expfmt"><legend>For how long</legend><label><input type="radio" name="how" value="until" checked data-change="shareHow"><span><b>Covering, until a date</b><br><span class="muted">They see a reminder on Home, and it ends by itself.</span></span></label>' +
        '<label class="f" id="shareUntil" style="margin:0 0 0 30px;max-width:220px">Last day<input type="date" name="until" min="' + S2.today + '"></label>' +
        '<label><input type="radio" name="how" value="ongoing" data-change="shareHow"><span><b>Ongoing</b><br><span class="muted">Their Team notes shows this team under Other teams, until you turn it off.</span></span></label></fieldset>' +
      '<label class="row" style="gap:8px;font-size:14px;align-items:center"><input type="checkbox" name="agents">Their agents can read the notes too (read-only)</label>' +
      '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Close</button><button class="btn primary" type="submit">Share</button></div></form>'
      : '<p class="sub" style="font-size:13px">' + (S2.shares.length ? 'Everyone who can be added already has access.' : S2.team.department ? 'There are no other managers in this department yet.' : 'There are no other managers yet.') + '</p><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>'), true);
}
CHANGE.shareHow = (el) => { const u = $('#shareUntil'); if (u) u.hidden = el.value !== 'until'; };
CHANGE.shareHelp = (el) => { const h = $('#shareHelp'); if (h) h.textContent = SHARE_HELP[el.value]; };
FORM.shareAdd = async (d) => {
  if (!d.userId) throw new Error('Choose a manager.');
  if (d.how === 'until' && !d.until) throw new Error('Choose the last day, or make it ongoing.');
  await api('POST', '/api/teams/' + S.share.team.id + '/shares', { userId: +d.userId, level: d.level, until: d.how === 'until' ? d.until : null, agents: !!d.agents });
  toast('Shared.'); shareModal(S.share.team.id);
};
CHANGE.shareLevel = async (el) => { try { await api('PATCH', '/api/teams/' + S.share.team.id + '/shares/' + el.dataset.id, { level: el.value }); toast('Updated.'); } catch (e) { toast(e.message); } shareModal(S.share.team.id); };
CHANGE.shareAgents = async (el) => { try { await api('PATCH', '/api/teams/' + S.share.team.id + '/shares/' + el.dataset.id, { agents: el.checked }); toast(el.checked ? 'Their agents can read the notes.' : 'Only they can see it now.'); } catch (e) { toast(e.message); } };
ACT.shareStop = async (b) => { if (!(await ask('Stop sharing with ' + b.dataset.name + '? Anything they wrote stays.', 'Stop sharing', true))) return; await api('DELETE', '/api/teams/' + S.share.team.id + '/shares/' + b.dataset.id); toast('Sharing stopped.'); shareModal(S.share.team.id); };
ACT.tnOthers = () => { location.hash = '#/team-notes/others'; };
ACT.tnTeam = (b) => { location.hash = '#/team-notes/' + b.dataset.id; };
ACT.tnEdit = (b) => openComposer(b.dataset.date);
// ticking a to-do item right on the page (team, department and Leadership notes), for whoever can write the notes
document.addEventListener('click', async (e) => {
  const li = e.target.closest && e.target.closest('.tn-body.cantick ul.todo > li'); if (!li || e.clientX - li.getBoundingClientRect().left > 24) return;
  const box = li.closest('.tn-body'), i = [...box.querySelectorAll('ul.todo > li')].indexOf(li), done = !li.classList.contains('done');
  li.classList.toggle('done', done);
  try { await api('POST', TN.base + '/notes/todo', { date: box.dataset.tick, i, done }); } catch (err) { li.classList.toggle('done', !done); toast(err.message); }
});
// ---------- Earlier versions of a note: team, department and Leadership notes, 1x1 days, Shared notes ----------
// The server keeps what a note said before each sitting of edits (server/versions.js). The list is read by whoever reads the
// note; Restore goes through the note's normal save (so a shadow's restore is a draft, and a 1x1 day from before a move stays
// as it is), and keeps what it replaces, so Undo is one more restore.
const HIST = { ctx: null };
ACT.histOpen = async (b) => {
  if (typeof flushShared === 'function' && b.dataset.kind === 'shared') flushShared();
  try { const r = await api('GET', b.dataset.url); HIST.ctx = { ...b.dataset, versions: r.versions, canRestore: r.canRestore, pick: 0 }; histPaint(); } catch (e) { toast(e.message); }
};
ACT.histPick = (b) => { HIST.ctx.pick = +b.dataset.i; histPaint(); };
function histPaint() {
  const H = HIST.ctx, v = H.versions[H.pick], shared = H.kind === 'shared';
  const when2 = (at) => { const d = new Date(at); return nice(d) + ', ' + timeOf(d); };
  modal('<h2>Earlier versions</h2><p class="sub" style="margin-bottom:12px">What it said before each round of edits, newest first. The newest ' + 50 + ' are kept.</p>' +
    (!H.versions.length ? '<div class="emptyc"><span class="emptyart">' + ic('history') + '</span><p class="sub">No earlier versions.</p></div>' :
      '<div class="histgrid"><div class="histlist">' + H.versions.map((x, i) => '<button class="histitem' + (i === H.pick ? ' on' : '') + '" data-act="histPick" data-i="' + i + '"><b>' + esc(when2(x.at)) + '</b><span class="muted">' + esc(x.by || 'Someone') + '</span></button>').join('') + '</div>' +
      '<div class="histprev rich">' + (shared ? (v.title ? '<h3>' + esc(v.title) + '</h3>' : '') + md(v.html) : meMention(v.html)) + '</div></div>') +
    '<div class="row" style="justify-content:flex-end;gap:8px;margin-top:16px"><button class="btn" data-act="closeModal">Close</button>' + (H.canRestore && v ? '<button class="btn primary" data-act="histRestore">Restore this version</button>' : '') + '</div>', true);
}
async function histPut(H, v) {
  if (H.kind === 'shared') return api('PATCH', H.url.replace(/\/history$/, ''), { title: v.title || '', body: v.html, restore: true });
  const cur = (await api('GET', H.day + '?date=' + H.date)).note;
  return api('PUT', H.day, { date: H.date, html: v.html, version: cur ? cur.version : 0, restore: true });
}
const histReload = (H) => (H.kind === 'shared' && typeof snReload === 'function' ? snReload() : route());
ACT.histRestore = async () => {
  const H = HIST.ctx, v = H.versions[H.pick]; let r;
  try { r = await histPut(H, v); } catch (e) { return toast(e.message); }
  closeModal(); histReload(H);
  if (r && r.draft) return toast('Sent to your manager as a draft, like your other edits here.');
  toast('Restored the version from ' + nice(new Date(v.at)) + '.', { label: 'Undo', fn: async () => {
    try { const l = await api('GET', H.url); if (l.versions[0]) await histPut(H, l.versions[0]); histReload(H); toast('Put back.'); } catch (e) { toast(e.message); } } });
};
FORM.tnSearch = (d) => { TN.q = d.q.trim(); TN.around = null; route(); };
ACT.tnClear = () => { TN.q = ''; TN.around = null; route(); };
CHANGE.tnJump = (el) => { TN.q = ''; TN.around = el.value || null; route(); };
ACT.tnOlder = async (b) => {
  const last = TN.data.notes[TN.data.notes.length - 1]; b.disabled = true;
  const d = await api('GET', TN.base + '/notes?before=' + last.date);
  TN.data.notes = TN.data.notes.concat(d.notes); $('#tnList').insertAdjacentHTML('beforeend', d.notes.map((n) => noteCard(n, TN.data)).join(''));
  if (!d.older) b.remove(); else b.disabled = false; markSeen(TN.base + '/notes/seen', d.notes);
};
ACT.tnReactMenu = (b) => { const p = $('#rp' + b.dataset.id); closeMenus(p); p.hidden = !p.hidden; };
ACT.tnReact = async (b) => {
  closeMenus(); const r = await api('POST', TN.base + '/notes/' + b.dataset.id + '/react', { emoji: b.dataset.e });
  const i = TN.data.notes.findIndex((n) => n.id === r.note.id); TN.data.notes[i] = r.note;
  const card = b.closest('article'); const tmp = document.createElement('div'); tmp.innerHTML = noteCard(r.note, TN.data);
  card.replaceWith(tmp.querySelector('article'));
};
ACT.tnSeen = (b) => {
  const n = TN.data.notes.find((x) => x.id === +b.dataset.id), seen = new Map(n.seen.map((s) => [s.name, s]));
  const rows = TN.data.members.map((m) => { const s = seen.get(m.name); return '<div class="between" style="align-items:center"><span>' + esc(m.name) + '</span><span class="muted">' + (s ? (s.current ? ic('checkc') + ' Seen ' : ic('repeat') + ' Saw an earlier version ') + when(s.at) : '— Not yet') + '</span></div>'; });
  modal('<h2>Who has seen these notes</h2><p class="sub" style="margin-bottom:12px">' + nice(parse(n.date)) + '. “Earlier version” means they looked before the last edit.</p><div class="list">' + rows.join('') + '</div><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
};
// removing a day (or several, from Manage › Remove days) can be undone for 10 minutes
async function tnRemoveDays(ids) {
  const base = TN.base, r = await api('POST', base + '/notes/remove', { ids });
  toast('Removed ' + r.removed + (r.removed === 1 ? ' day' : ' days') + ' of notes.', { label: 'Undo', fn: async () => {
    try { const u = await api('POST', base + '/notes/restore', { batch: r.batch }); toast(u.skipped ? 'Put back ' + u.restored + '. ' + u.skipped + (u.skipped === 1 ? ' day was' : ' days were') + ' written again since, so ' + (u.skipped === 1 ? 'it was' : 'they were') + ' left alone.' : 'Put back.'); } catch (e) { toast(e.message); }
    route(); } });
  route();
}
ACT.tnDel = (b) => tnRemoveDays([+b.dataset.id]);
ACT.tnBulk = async () => {
  const r = await api('GET', TN.base + '/notes/days');
  TN.bulk = { days: r.days, today: r.today, on: new Set() };
  tnBulkPaint();
};
function tnBulkPaint() {
  const B = TN.bulk, fut = B.days.filter((d) => d.date > B.today), yr = (d) => d.slice(0, 4);
  const added = {}; B.days.forEach((d) => { added[d.added] = (added[d.added] || 0) + 1; });
  const batches = Object.keys(added).filter((k) => added[k] >= 5).sort().reverse().slice(0, 6);   // days added together are usually one import
  modal('<h2>Remove days of notes</h2><p class="sub" style="margin-bottom:12px">Tick the days to remove' + (TN.kind === 'dept' ? ' from the department’s notes' : TN.kind === 'lead' ? ' from the leadership notes' : '') + '. They’re removed for everyone, and you can undo it for 10 minutes.</p>' +
    (B.days.length ? '<div class="tnbpick"><span class="muted">Select</span><button class="btn sm" data-act="tnBulkPick" data-k="all">All ' + B.days.length + '</button>' +
      (fut.length ? '<button class="btn sm" data-act="tnBulkPick" data-k="future">Dated after today (' + fut.length + ')</button>' : '') +
      batches.map((k) => '<button class="btn sm" data-act="tnBulkPick" data-k="added" data-d="' + k + '">Added ' + nice(parse(k)) + ' (' + added[k] + ')</button>').join('') +
      '<button class="btn sm" data-act="tnBulkPick" data-k="none">None</button></div>' +
      '<div class="nilist tnblist">' + B.days.map((d) => '<label class="nirow tnbrow"><span class="nichk"><input type="checkbox" data-change="tnBulkOn" data-id="' + d.id + '"' + (B.on.has(d.id) ? ' checked' : '') + '></span>' +
        '<b class="tnbdate">' + nice(parse(d.date)) + ', ' + yr(d.date) + (d.date > B.today ? ' <span class="tag warn">After today</span>' : '') + '</b>' +
        '<span class="nisnip"><span>' + (esc(d.snip) || '<i class="muted">Pictures or a table only</i>') + '</span><em class="muted tnbby">' + (d.by ? 'Last changed by ' + esc(d.by) + ' · ' : '') + 'added ' + nice(parse(d.added)) + '</em></span></label>').join('') + '</div>'
      : '<div class="emptyc"><span class="emptyart">' + ic('teamnotes') + '</span><p class="sub">There are no notes to remove.</p></div>') +
    '<p class="err" id="tnbErr"></p><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button>' + (B.days.length ? '<button class="btn danger" data-act="tnBulkGo" id="tnbGo" disabled>Remove</button>' : '') + '</div>', true);
  tnBulkCount();
}
function tnBulkCount() { const n = TN.bulk.on.size, g = $('#tnbGo'); if (g) { g.disabled = !n; g.textContent = n ? 'Remove ' + n + (n === 1 ? ' day' : ' days') : 'Remove'; } }
CHANGE.tnBulkOn = (el) => { const id = +el.dataset.id; if (el.checked) TN.bulk.on.add(id); else TN.bulk.on.delete(id); tnBulkCount(); };
ACT.tnBulkPick = (b) => {
  const B = TN.bulk, k = b.dataset.k;
  if (k === 'none') B.on.clear(); else B.days.filter((d) => k === 'all' || (k === 'future' && d.date > B.today) || (k === 'added' && d.added === b.dataset.d)).forEach((d) => B.on.add(d.id));
  document.querySelectorAll('.tnblist input[type=checkbox]').forEach((c) => { c.checked = B.on.has(+c.dataset.id); });
  tnBulkCount();
};
ACT.tnBulkGo = async (b) => {
  b.disabled = true;
  try { const ids = [...TN.bulk.on]; closeModal(); await tnRemoveDays(ids); } catch (e) { toast(e.message); }
};
ACT.tnTakers = () => {
  const d = TN.data, agents = d.members.filter((m) => m.id !== S.me.id);
  modal('<h2>Note takers</h2><p class="sub" style="margin-bottom:12px">Managers can always add notes. Pick the agents on ' + esc(d.team.name) + ' who can add and edit them too.</p><form data-form="tnTakers"><div class="list">' +
    (agents.length ? agents.map((m) => '<div><label style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="u' + m.id + '"' + (d.takers.includes(m.id) ? ' checked' : '') + '>' + esc(m.name) + ' <span class="muted">@' + esc(m.username) + '</span></label></div>').join('') : '<div class="muted">Nobody on this team has a sign-in yet.</div>') +
    '</div><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
};
FORM.tnTakers = async (d) => { const ids = Object.keys(d).filter((k) => k.startsWith('u') && d[k]).map((k) => +k.slice(1)); await api('PUT', TN.base + '/note-takers', { userIds: ids }); closeModal(); toast('Note takers saved.'); route(); };
// the header picture: whoever manages the notes drags its bottom edge to make it taller or shorter (saved on release);
// a double-click on the edge goes back to the automatic size
document.addEventListener('pointerdown', (e) => {
  const g = e.target.closest && e.target.closest('.tn-grip'); if (!g || e.button) return;
  const img = g.parentElement.querySelector('img'); if (!img) return; e.preventDefault();
  const y0 = e.clientY, h0 = img.getBoundingClientRect().height; let h = Math.round(h0), moved = false; g.classList.add('on'); try { g.setPointerCapture(e.pointerId); } catch {}
  const move = (ev) => { h = Math.max(60, Math.min(600, Math.round(h0 + ev.clientY - y0))); if (Math.abs(ev.clientY - y0) > 2) moved = true; if (moved) img.style.height = h + 'px'; };
  const up = async () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); g.classList.remove('on'); if (!moved) return;
    try { await api('PUT', TN.base + '/board', { logoH: h }); TN.data.board.logoH = h; toast('Picture size saved.'); } catch (err) { toast(err.message); } };
  g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
});
document.addEventListener('dblclick', async (e) => {
  const g = e.target.closest && e.target.closest('.tn-grip'); if (!g) return; const img = g.parentElement.querySelector('img');
  try { await api('PUT', TN.base + '/board', { logoH: null }); TN.data.board.logoH = null; if (img) img.style.height = ''; toast('Back to the automatic size.'); } catch (err) { toast(err.message); }
});
ACT.tnHeader = () => {
  const b = TN.data.board;
  modal('<h2>Team header</h2><p class="sub" style="margin-bottom:12px">Shown at the top of the notes page. Only managers can change it.</p>' +
    '<div class="logorow"><div class="logoprev" id="logoPrev">' + (b.logo ? '<img src="' + esc(b.logo) + '" alt="">' : '<span class="muted">No logo</span>') + '</div>' +
    '<div style="display:flex;flex-direction:column;gap:6px"><label class="btn sm" style="display:inline-flex;align-items:center;cursor:pointer">Upload logo<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-change="tnLogo" hidden></label>' +
    (b.logo ? '<button class="btn sm danger" data-act="tnLogoDel">Remove logo</button>' : '') + '<span class="muted" style="font-size:12px">PNG, JPEG, WebP or GIF. Large images are shrunk automatically.</span></div></div>' +
    '<p class="muted" style="font-size:12px;margin:10px 0 0">To resize the picture, close this and drag its bottom edge on the notes page. Double-click the edge to go back to the automatic size.</p>' +
    '<div style="margin-top:12px">' + editorHtml('hdrEd', { label: 'Team blurb', placeholder: 'Welcome message, contact info, break rules…', pills: true, tables: true, upload: TN.base + '/images' }) + '</div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="tnHeaderSave">Save header</button></div>', true);
  mountEditor('hdrEd', { html: b.blurb, tables: true, upload: TN.base + '/images' });
};
ACT.tnHeaderSave = async () => { await api('PUT', TN.base + '/board', { blurb: editorValue('hdrEd') }); closeModal(); toast('Header saved.'); route(); };
ACT.tnLogoDel = async () => { if (!(await ask('Remove the logo?', 'Remove logo', true))) return; await api('PUT', TN.base + '/board', { logo: null }); TN.data.board.logo = null; $('#logoPrev').innerHTML = '<span class="muted">No logo</span>'; toast('Logo removed.'); };
CHANGE.tnLogo = async (el) => {   // shrink in the browser (max 1200 px wide) before uploading
  const f = el.files[0]; if (!f) return;
  try {
    const src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });   // a data: URL; the page's security rules don't allow blob: images
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const scale = Math.min(1, 1200 / img.width), c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const data = c.toDataURL(f.type === 'image/png' || f.type === 'image/gif' ? 'image/png' : 'image/jpeg', 0.88);
    await api('PUT', TN.base + '/board', { logo: data });
    $('#logoPrev').innerHTML = '<img src="' + data + '" alt="">'; toast('Logo saved.');
    const d = await api('GET', TN.base + '/notes'); TN.data.board = d.board;
  } catch (e) { toast(e.message || 'That image couldn’t be read.'); }
};
ACT.tnRemNew = () => {
  const until = iso(addDays(todayD(), 7));
  modal('<h2>New reminder</h2><p class="sub" style="margin-bottom:12px">Pinned above the notes until the date you pick, or on the days it repeats.</p>' + editorHtml('remEd', { label: 'Reminder', placeholder: 'Daylight saving time ends this weekend', members: TN.data.members, help: false, pills: false }) +
    '<div class="row" style="gap:12px;margin-top:12px;align-items:flex-end"><label class="f">Repeats<select id="remRepeat" data-change="remRepeat"><option value="">Doesn’t repeat</option><option value="weekdays">Every weekday</option>' + REM_DAYS.map((n, i) => '<option value="w' + i + '">Every ' + n + '</option>').join('') + '</select></label>' +
    '<label class="f" style="flex:1"><span id="remUntilLab">Show until (the last day it appears)</span><input type="date" id="remUntil" value="' + until + '" min="' + TN.data.today + '"></label></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="tnRemSave">Pin reminder</button></div>');
  mountEditor('remEd', { members: TN.data.members });
};
CHANGE.remRepeat = (el) => { const on = !!el.value; $('#remUntilLab').textContent = on ? 'Until (leave blank to keep it going)' : 'Show until (the last day it appears)'; if (on) $('#remUntil').value = ''; };
ACT.tnRemSave = async () => { await api('POST', TN.base + '/reminders', { html: editorValue('remEd'), until: $('#remUntil').value, repeat: $('#remRepeat').value }); closeModal(); toast('Reminder pinned.'); route(); };
ACT.tnRemDel = async (b) => { const r = (TN.data.reminders || []).find((x) => x.id === +b.dataset.id), base = TN.base; await api('DELETE', base + '/reminders/' + b.dataset.id); route(); if (r) toast('Reminder removed.', { label: 'Undo', fn: async () => { await api('POST', base + '/reminders', { html: r.html, until: r.until }); toast('Put back.'); route(); } }); };
ACT.tnPrint = async () => {
  const ym = await askText({ title: 'Print a month', body: 'Which month do you want?', type: 'month', value: TN.data.today.slice(0, 7), okLabel: 'Open' }); if (!ym) return;
  if (!/^\d{4}-\d{2}$/.test(ym)) return toast('Pick a month, like October 2026.');
  location.hash = (TN.kind === 'dept' ? '#/dept-notes/' + TN.dept : TN.kind === 'lead' ? '#/lead-notes/' + TN.dept : '#/team-notes/' + TN.team) + '/print/' + ym;
};
async function printMonth(d, ym) {
  const m = await api('GET', TN.base + '/notes?month=' + ym), [y, mo] = ym.split('-').map(Number);
  shell('teamnotes', '<div class="noprint row"><a class="btn" href="#/team-notes/' + d.team.id + '" style="display:inline-flex;align-items:center;text-decoration:none">← Back</a><button class="btn primary" data-act="doPrint">Print</button></div>' +
    '<h1>' + esc(d.team.name) + ' notes · ' + MONTHS[mo - 1] + ' ' + y + '</h1>' + teamHeader(m) +
    (m.notes.length ? m.notes.map((n) => { const dt = parse(n.date); return '<div class="tn-day">' + WD[dt.getDay()] + ', ' + MONTHS[dt.getMonth()] + ' ' + dt.getDate() + '</div><article class="card tn-post"><div class="tn-body rich">' + n.html + '</div></article>'; }).join('') : '<p class="sub">No notes that month.</p>'));
  setTimeout(() => window.print(), 400);
}
ACT.doPrint = () => window.print();

// ---------- 1x1s ----------
const OO = { list: null, cur: null, q: '' };
async function viewOneOnes(threadId) {
  if (isMgr() && !threadId) return isDir() ? viewOneOnesDirector() : viewOneOnesPicker();   // managers and directors start from everyone they hold 1x1s with
  if (!isMgr() && threadId) {   // a teammate's 1x1 they let this shadow help with opens on its own; their own threads open in the one line
    const x = await api('GET', '/api/oneones/' + threadId + (OO.q ? '?q=' + encodeURIComponent(OO.q) : '')).catch(() => null);
    if (!x || x.thread.role !== 'shadow') { OO.who = +threadId; return viewOneOnesMine(); }
  } else if (!isMgr()) return viewOneOnesMine();   // agents: every manager's notes in one line
  OO.list = isMgr() ? await api('GET', '/api/oneones') : { threads: [], canStart: [] };
  const L = OO.list, id = +(threadId || 0) || (OO.cur && L.threads.some((t) => t.id === OO.cur) ? OO.cur : L.threads[0] && L.threads[0].id);
  OO.cur = id || null;
  const th = id ? await api('GET', '/api/oneones/' + id + (OO.q ? '?q=' + encodeURIComponent(OO.q) : '')) : null;
  const t = th && th.thread, other = t ? t.with : null;
  const solo = isMgr() || (t && t.role === 'shadow');   // managers and directors: one 1x1 at a time, with the picker one click back
  if (solo && !t) { location.replace('#/oneones'); return; }
  shell('oneones', solo ? (t.role === 'shadow' ? '<a href="#/oneones" class="noprint" style="font-size:13px;text-decoration:none">← Your 1x1s</a>' : t.role === 'director' ? '<a href="#/oneones" class="noprint" style="font-size:13px;text-decoration:none;margin-right:14px">← All teams</a>' : '<a href="#/oneones" class="noprint" style="font-size:13px;text-decoration:none">← ' + (t.role === 'agent' ? 'Your 1x1s' : 'All ' + (isDir() ? 'managers' : 'agents')) + '</a>') +
    '<div class="oosolo"><section class="oothread">' + ooThreadHtml(t, th, other) + '</section></div>' : '<header class="between"><div><h1>1x1s' + helpLink(isDir() ? 'oneones-director' : isMgr() ? 'oneones-manager' : 'oneones-agent') + '</h1><p class="sub">' + (isDir() ? 'Your 1x1s with your managers. To read an agent’s 1x1s with their manager, open the agent from their team. Admins can’t see any 1x1s.' : L.canStart.length ? 'Private notes you keep for each of your agents. Only you, that agent and your director can see them (read-only for the agent); admins can’t.' : 'Notes from your 1x1s with your manager. Your department’s director may also read agent 1x1s. Admins cannot read them.') + '</p></div>' +
    (L.canStart.length ? '<form data-form="ooStart" class="row noprint" style="gap:8px"><label class="sr" for="ooWho">Start a 1x1 with</label><select id="ooWho" name="agentId"><option value="">Start a 1x1 with…</option>' +
      L.canStart.filter((a) => !L.threads.some((x) => x.role === 'manager' && x.with.id === a.id)).map((a) => '<option value="' + a.id + '">' + esc(a.name) + ' (' + esc(a.team) + ')</option>').join('') + '</select><button class="btn primary" type="submit">Start</button></form>' : '') + '</header>' +
    (L.threads.length || t ? '<div class="oogrid"><section class="card oolist" aria-label="Your 1x1s">' + (L.threads.length ? '' : '<p class="sub" style="padding:14px 16px;margin:0">No 1x1s of your own yet.</p>') + L.threads.map((x) => '<button class="ooitem' + (x.id === id ? ' on' : '') + '" data-act="ooOpen" data-id="' + x.id + '">' + av(x.with.name, 'lg') + '<span class="ootxt"><b>' + esc(x.with.name) + (x.role === 'director' && x.manager ? '<span class="oomgr">with ' + esc(x.manager.name) + '</span>' : '') + (x.unread ? ' <span class="nbadge">' + x.unread + '</span>' : '') + '</b><span class="muted">' + (x.role === 'manager' ? (isDir() ? 'Your manager' : 'Your agent') : x.role === 'director' ? 'On your team' : x.with.role === 'director' ? 'Your director' : 'Your manager') + (x.last ? ' · last ' + niceY(x.last) : ' · no notes yet') + '</span></span></button>').join('') + '</section>' +
      '<section class="oothread">' + ooThreadHtml(t, th, other) + '</section></div>'
      : '<div class="card pad emptyc"><span class="emptyart">' + ic('oneones') + '</span><p class="sub">' + (L.canStart.length ? 'No 1x1s yet. Pick someone above to start one.' : 'No 1x1s yet. When your manager starts one with you, it shows up here.') + '</p></div>'));
  paintBadges();
  if (t && t.role === 'manager' && !t.peer && window.CDSHADOW) window.CDSHADOW.askPaint(t.id, other.name).catch(() => {});
  if (t && (t.role === 'manager' || t.role === 'shadow')) {   // a shadow writes in a teammate's 1x1 while the teammate lets them
    setComposerScope({ key: 'oo' + t.id, upload: '/api/oneones/' + t.id + '/images', audio: '/api/oneones/' + t.id + '/audio', title: (t.role === 'shadow' ? '1x1: ' : '1x1 with ') + other.name, pill: '1x1 notes', today: th.today, members: [{ id: other.id, name: other.name, username: other.username }], care: t.peer ? null : t.id,
      load: (date) => api('GET', '/api/oneones/' + t.id + '/day?date=' + date),
      save: (date, html, version, force) => api('PUT', '/api/oneones/' + t.id + '/day', { date, html, version, force }),
      move: (from, to, version) => api('POST', '/api/oneones/' + t.id + '/move', { from, to, version }).then((r) => r.entry.version), after: () => route() });
  } else if (t && t.peer && t.role === 'agent') {   // a manager's own notes in their 1x1 with their director
    setComposerScope({ key: 'oom' + t.id, upload: '/api/oneones/' + t.id + '/images', title: 'Your notes · 1x1 with ' + other.name, pill: 'Your 1x1 notes', today: th.today, members: [{ id: other.id, name: other.name, username: other.username }],
      load: (date) => api('GET', '/api/oneones/' + t.id + '/mynotes?date=' + date),
      save: (date, html, version, force) => api('PUT', '/api/oneones/' + t.id + '/mynotes', { date, html, version, force }),
      move: (from, to, version) => api('POST', '/api/oneones/' + t.id + '/mynotes/move', { from, to, version }).then((r) => r.notes.version), after: () => route() });
  } else dropComposer();
  if (t) markSeen('/api/oneones/' + t.id + '/seen', th.entries.filter((e) => e.id));
  // the agent's words the manager hasn't seen: seen now that they're on screen
  const agNew = t && t.role === 'manager' ? [th.agentNext].concat(...th.entries.map((e) => [e.agent, e.agentCare])).filter((a) => a && a.unseen).map((a) => a.id) : [];
  if (agNew.length) api('POST', '/api/oneones/' + t.id + '/seen', { ids: [], agent: agNew }).then((r) => { if (r && typeof r.unread === 'number') { S.nav.unread.oneone = r.unread; paintBadges(); } }).catch(() => {});
  const newNotes = t && t.peer && t.role === 'manager' ? th.entries.filter((e) => e.notes && e.notes.unseen).map((e) => e.notes.id) : [];
  if (newNotes.length) api('POST', '/api/oneones/' + t.id + '/seen', { ids: [], notes: newNotes }).then((r) => { if (r && typeof r.unread === 'number') { S.nav.unread.oneone = r.unread; paintBadges(); } }).catch(() => {});
}
// follow-ups: things to come back to, at the top of the 1x1 until the manager ticks them off
function ooFollowHtml(t, list) {
  const W = t.role === 'manager' || t.role === 'shadow' || (t.peer && t.role === 'agent'), open = list.filter((f) => !f.done), done = list.filter((f) => f.done);
  const canDel = (f) => W && !(t.peer && t.role === 'agent' && f.mine !== 'manager');   // in a director's 1x1, the manager removes only their own
  if (!W && !list.length) return '';
  const row = (f) => '<li class="oofu' + (f.done ? ' done' : '') + '">' + (W ? '<input type="checkbox" data-change="ooFuDone" data-id="' + f.id + '"' + (f.done ? ' checked' : '') + ' aria-label="' + (f.done ? 'Not done yet: ' : 'Done: ') + esc(f.text) + '">' : '<span class="oofuc" aria-hidden="true">' + (f.done ? ic('checkc') : '') + '</span>') +
    '<span class="oofut">' + esc(f.text) + '<small class="muted"> · ' + (t.peer && f.by ? 'added by ' + esc(f.by) + ' · ' : '') + (f.done ? 'done ' + when(f.done) : 'since ' + nice(new Date(f.at))) + '</small></span>' + (canDel(f) ? '<button class="ibtn del noprint" data-act="ooFuDel" data-id="' + f.id + '" aria-label="Remove ' + esc(f.text) + '" title="Remove">' + ic('close') + '</button>' : '') + '</li>';
  return '<section class="card pad oofus" id="ooFu"><div class="between" style="align-items:baseline"><h3>' + ic('checkc') + ' Follow-ups' + (open.length ? ' <span class="muted">' + open.length + ' open</span>' : '') + '</h3><span class="muted" style="font-size:12px">' + (t.peer ? 'Either of you can add them and tick them off' : W ? 'They stay here until you tick them off' : 'From your manager, read-only') + '</span></div>' +
    (open.length ? '<ul class="oofulist">' + open.map(row).join('') + '</ul>' : '<p class="sub" style="margin:6px 0 0;font-size:13px">' + (W ? 'Nothing open. Add things to come back to next time.' : 'Nothing open.') + '</p>') +
    (W ? '<form data-form="ooFuAdd" class="row noprint oofuadd"><label class="sr" for="ooFuNew">New follow-up</label><input id="ooFuNew" name="text" maxlength="300" placeholder="Something to follow up on…" autocomplete="off"><button class="btn sm" type="submit">Add</button></form>' : '') +
    (done.length ? '<details class="oofudone"><summary>Done in the last 30 days (' + done.length + ')</summary><ul class="oofulist">' + done.map(row).join('') + '</ul></details>' : '') + '</section>';
}
function ooFuPaint(list) { if (OO.th) OO.th.followups = list; const el = $('#ooFu'); if (el && OO.th) { const open = el.querySelector('details[open]'); el.outerHTML = ooFollowHtml(OO.th.thread, list); if (open) { const d = $('#ooFu details'); if (d) d.open = true; } } }
FORM.ooFuAdd = async (d) => { const r = await api('POST', '/api/oneones/' + OO.th.thread.id + '/followups', { text: d.text }); ooFuPaint(r.followups); const i = $('#ooFuNew'); if (i) i.focus(); };
CHANGE.ooFuDone = async (el) => {
  const id = el.dataset.id, tid = OO.th.thread.id, done = el.checked;
  try { const r = await api('PATCH', '/api/oneones/' + tid + '/followups/' + id, { done }); ooFuPaint(r.followups); if (done) toast('Ticked off.', { label: 'Undo', fn: async () => { const x = await api('PATCH', '/api/oneones/' + tid + '/followups/' + id, { done: false }); ooFuPaint(x.followups); } }); } catch (e) { el.checked = !done; toast(e.message); }
};
ACT.ooFuDel = async (b) => {
  const id = b.dataset.id, tid = OO.th.thread.id;
  try { const r = await api('PATCH', '/api/oneones/' + tid + '/followups/' + id, { removed: true }); ooFuPaint(r.followups); toast('Follow-up removed.', { label: 'Undo', fn: async () => { const x = await api('PATCH', '/api/oneones/' + tid + '/followups/' + id, { removed: false }); ooFuPaint(x.followups); } }); } catch (e) { toast(e.message); }
};
// goals: longer-running than a follow-up. The manager sets them (five open at most) with a target date and adds progress
// notes; a shadow the agent let in may add progress notes too. Nothing shows until the manager has set one.
const ooGoalDue = (g) => { const n = Math.round((parse(g.due) - todayD()) / 86400e3), d = nice(parse(g.due));
  return n < 0 ? '<span class="pill bad">Past its date · ' + d + '</span>' : n <= 7 ? '<span class="pill warn">By ' + d + ' · ' + (n === 0 ? 'today' : n === 1 ? 'tomorrow' : 'in ' + n + ' days') + '</span>' : '<span class="pill">By ' + d + '</span>'; };
// on the manager's 1x1s page: an agent's card says when a goal is within a week of its date, or past it
const ooGoalPill = (th) => { const g = th && th.goalsDue; if (!g || !g.length) return ''; const late = g.filter((x) => x.late).length;
  return '<span class="pill ' + (late ? 'bad' : 'warn') + '">' + (late ? (late === 1 ? 'A goal is' : late + ' goals are') + ' past the date' : (g.length === 1 ? 'A goal is' : g.length + ' goals are') + ' due by ' + nice(parse(g[g.length - 1].due)).split(', ')[1]) + '</span>'; };
function ooGoalsHtml(t, goals, o) {   // o.live: the 1x1 being worked in (gets the id that repaints); o.from: whose goals, for an agent with several managers
  o = o || {}; if (!t || t.peer) return '';
  const W = !!o.live && t.role === 'manager', N = !!o.live && (W || t.role === 'shadow'), open = goals.filter((g) => g.state === 'open'), ended = goals.filter((g) => g.state !== 'open'), idAt = o.live ? ' id="ooGoals"' : '';
  if (!goals.length) return W ? '<div' + idAt + ' class="oogadd noprint"><button class="btn sm" data-act="ooGoalNew">' + ic('plus') + ' Add a goal</button></div>' : '';
  const note = (g, n) => '<li><span class="oogwhen">' + nice(zd(n.at)) + '</span><span class="oogtext">' + esc(n.text) + (n.by ? ' <small class="muted">· ' + esc(n.by) + '</small>' : '') + (n.shadow ? '<span class="shtag" title="Wrote this as a manager’s shadow">shadow</span>' : '') + '</span>' +
    (g.state === 'open' && (W || (N && n.mine)) ? '<button class="ibtn del noprint" data-act="ooGoalNoteDel" data-g="' + g.id + '" data-id="' + n.id + '" aria-label="Remove this progress note" title="Remove">' + ic('close') + '</button>' : '') + '</li>';
  const goal = (g) => '<li class="oogoal"><div class="ooghead"><b>' + esc(g.title) + '</b>' + (g.state === 'open' ? ooGoalDue(g) : '<span class="pill' + (g.state === 'done' ? ' ok' : '') + '">' + (g.state === 'done' ? 'Done ' : 'Dropped ') + nice(zd(g.ended)) + '</span>') +
    (W ? '<span class="oogacts noprint">' + (g.state === 'open' ? '<button class="linkbtn" data-act="ooGoalState" data-id="' + g.id + '" data-state="done">Mark done</button><button class="linkbtn" data-act="ooGoalState" data-id="' + g.id + '" data-state="dropped">Drop</button><button class="linkbtn" data-act="ooGoalEdit" data-id="' + g.id + '">Edit</button>'
      : '<button class="linkbtn" data-act="ooGoalState" data-id="' + g.id + '" data-state="open">Reopen</button>') + '</span>' : '') + '</div>' +
    (g.detail ? '<p class="oogdetail">' + esc(g.detail) + '</p>' : '') + (g.notes.length ? '<ul class="oognotes">' + g.notes.map((n) => note(g, n)).join('') + '</ul>' : '') +
    (N && g.state === 'open' ? '<form data-form="ooGoalNote" class="row noprint oofuadd"><input type="hidden" name="g" value="' + g.id + '"><input name="text" maxlength="300" placeholder="Add a progress note…" autocomplete="off" aria-label="Progress note for ' + esc(g.title) + '"><button class="btn sm" type="submit">Add</button><div class="err"></div></form>' : '') + '</li>';
  return '<section class="card pad oofus oogoals"' + idAt + '><div class="between" style="align-items:baseline"><h3>' + ic('linechart') + ' Goals' + (o.from ? ' from ' + esc(o.from) : '') + (open.length ? ' <span class="muted">' + open.length + ' open</span>' : '') + '</h3><span class="row" style="gap:10px"><span class="muted" style="font-size:12px">' +
      (W ? 'Up to five open at a time' : N ? 'Set by their manager. You can add progress notes' : t.role === 'agent' ? 'From your manager, read-only' : 'Set by their manager, read-only') + '</span>' + (W && open.length < 5 ? '<button class="btn sm noprint" data-act="ooGoalNew">' + ic('plus') + ' Add a goal</button>' : '') + '</span></div>' +
    (open.length ? '<ul class="ooglist">' + open.map(goal).join('') + '</ul>' : '<p class="sub" style="margin:6px 0 0;font-size:13px">No open goals.</p>') +
    (ended.length ? '<details class="oofudone"><summary>Earlier goals (' + ended.length + ')</summary><ul class="ooglist">' + ended.map(goal).join('') + '</ul></details>' : '') + '</section>';
}
function ooGoalPaint(list) { if (!OO.th) return; OO.th.goals = list; const el = $('#ooGoals'); if (el) { const open = el.querySelector('details[open]'); el.outerHTML = ooGoalsHtml(OO.th.thread, list, { live: true }) || '<div id="ooGoals"></div>'; if (open) { const d = $('#ooGoals details'); if (d) d.open = true; } } }
const ooGoalUrl = (id) => '/api/oneones/' + OO.th.thread.id + '/goals' + (id ? '/' + id : '');
function ooGoalForm(g) {
  modal('<form data-form="ooGoalSave"><h2>' + (g ? 'Edit the goal' : 'Add a goal') + '</h2><input type="hidden" name="id" value="' + (g ? g.id : '') + '">' +
    '<label class="f">Goal<input name="title" maxlength="120" required value="' + esc(g ? g.title : '') + '" placeholder="A short title"></label>' +
    '<label class="f">Target date<input name="due" type="date" required value="' + esc(g ? g.due : iso(addDays(todayD(), 30))) + '"' + (g ? '' : ' min="' + iso(todayD()) + '"') + '></label>' +
    '<label class="f">What it looks like when it’s done (optional)<textarea name="detail" class="ooggta" maxlength="600" rows="3">' + esc(g ? g.detail : '') + '</textarea></label>' +
    '<p class="sub" style="font-size:13px">' + esc(OO.th.thread.with.name.split(' ')[0]) + ' and your director can read it. It stays at the top of this 1x1 until you mark it done or drop it.</p><div class="err"></div>' +
    '<div class="acts">' + (g ? '<button type="button" class="btn danger" data-act="ooGoalRemove" data-id="' + g.id + '" style="margin-right:auto">Remove</button>' : '') + '<button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">' + (g ? 'Save' : 'Add the goal') + '</button></div></form>');
}
ACT.ooGoalNew = () => ooGoalForm(null);
ACT.ooGoalEdit = (b) => { const g = (OO.th.goals || []).find((x) => x.id === +b.dataset.id); if (g) ooGoalForm(g); };
FORM.ooGoalSave = async (d) => { const body = { title: d.title, due: d.due, detail: d.detail }, r = d.id ? await api('PATCH', ooGoalUrl(d.id), body) : await api('POST', ooGoalUrl(), body); closeModal(); ooGoalPaint(r.goals); };
ACT.ooGoalState = async (b) => {
  const id = b.dataset.id, st = b.dataset.state, url = ooGoalUrl(id), was = ((OO.th.goals || []).find((x) => x.id === +id) || {}).state || 'open';
  try { ooGoalPaint((await api('PATCH', url, { state: st })).goals); toast(st === 'done' ? 'Marked done.' : st === 'dropped' ? 'Goal dropped.' : 'Goal reopened.', { label: 'Undo', fn: async () => { try { ooGoalPaint((await api('PATCH', url, { state: was })).goals); } catch (e) { toast(e.message); } } }); } catch (e) { toast(e.message); }
};
ACT.ooGoalRemove = async (b) => { const url = ooGoalUrl(b.dataset.id);
  try { const r = await api('PATCH', url, { removed: true }); closeModal(); ooGoalPaint(r.goals); toast('Goal removed.', { label: 'Undo', fn: async () => { try { ooGoalPaint((await api('PATCH', url, { removed: false })).goals); } catch (e) { toast(e.message); } } }); } catch (e) { toast(e.message); } };
FORM.ooGoalNote = async (d) => { ooGoalPaint((await api('POST', ooGoalUrl(d.g) + '/notes', { text: d.text })).goals); const i = $('#ooGoals input[name=g][value="' + d.g + '"]'); if (i && i.nextElementSibling) i.nextElementSibling.focus(); };
ACT.ooGoalNoteDel = async (b) => { const url = ooGoalUrl(b.dataset.g) + '/notes/' + b.dataset.id;
  try { ooGoalPaint((await api('PATCH', url, { removed: true })).goals); toast('Progress note removed.', { label: 'Undo', fn: async () => { try { ooGoalPaint((await api('PATCH', url, { removed: false })).goals); } catch (e) { toast(e.message); } } }); } catch (e) { toast(e.message); } };
// a director's 1x1 with a manager: the manager's own notes on the session, under the director's
function ooMgrNotes(t, e, other) {
  const n = e.notes; if (!t.peer || !n) return '';
  const me = t.role === 'agent', who = me ? 'Your notes' : esc(other.name) + '’s notes';
  return '<article class="card tn-post oomgrn"><div class="tn-meta"><span class="whoav">' + av(me ? S.me.name : other.name, 'sm') + '<span><b>' + who + '</b> · ' + (e.html ? 'on this 1x1' : 'before this 1x1') + ' · last edited ' + when(n.updated_at) + '</span></span><span class="noprint">' +
    (me ? (n.seen ? '<span class="muted" title="' + esc(other.name) + ' has seen the latest version">' + ic('checkc') + ' Seen by ' + esc(other.name.split(' ')[0]) + '</span> ' : '') + '<button class="btn sm" data-act="tnEdit" data-date="' + e.date + '">Edit</button>' : '') + '</span></div><div class="tn-body rich">' + meMention(n.html) + '</div></article>';
}
// A day's CARE review, under that day's notes: the call or email, the four letter scores, the final score (their average), and
// for each letter the descriptors that applied and the comment. write: the manager, or a shadow the agent let in.
const CARE_KIND = { call: 'Call', email: 'Email', chat: 'Chat', atsr: 'ATSR', website: 'Website' }, CARE_NOUN = { call: 'call', email: 'email', chat: 'chat', atsr: 'ticket', website: 'website' };
// this month's CARE reviews in a 1x1: the average final score and how many
const careMonth = (m, from) => (m ? '<p class="caremonth">' + ic('care') + ' CARE this month' + (from ? ' with ' + esc(from) : '') + ': <b>' + m.avg.toFixed(1) + '</b> average · ' + m.n + (m.n === 1 ? ' review' : ' reviews') + '</p>' : '');
// The call or email a review is about: a link, a recording (gone after 90 days), the pasted email and its screenshots.
// The email shows open; its heading folds it away.
function careMedia(m, kind, open) {
  if (!m) return '';
  const parts = [];
  if (m.audio && m.audio.url) parts.push('<div class="careaud">' + ic('music') + '<audio controls controlslist="nodownload" preload="none" src="' + esc(m.audio.url) + '"></audio><small>Kept until ' + monDay(zd(m.audio.until)) + '</small></div>');
  else if (m.audio && m.audio.gone) parts.push('<p class="caresub">' + ic('music') + ' Call recording removed after 90 days.</p>');
  if (m.link) parts.push('<a class="carelink" href="' + esc(m.link) + '" target="_blank" rel="noopener noreferrer">' + ic('link') + ' Open the ' + (kind === 'call' ? 'call recording' : CARE_NOUN[kind] || 'email') + '</a>');
  if (kind !== 'call' && (m.text || (m.shots && m.shots.length))) {
    const what = [m.text ? 'Pasted text' : '', m.shots && m.shots.length ? m.shots.length + ' screenshot' + (m.shots.length === 1 ? '' : 's') : ''].filter(Boolean).join(' and ');
    parts.push('<details class="caremail" open><summary>' + ic(kind === 'website' ? 'image' : 'mail') + ' The ' + (CARE_NOUN[kind] || 'email') + '<small>' + what + '</small></summary>' + (m.text ? '<div class="caremtxt">' + esc(m.text) + '</div>' : '') +
      (m.shots && m.shots.length ? '<div class="cgshots">' + m.shots.map((u, i) => '<a class="cgshot" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer"><img src="' + esc(u) + '" alt="Screenshot ' + (i + 1) + '" loading="lazy"></a>').join('') + '</div>' : '') + '</details>');
  }
  return parts.length ? '<div class="caremedia">' + parts.join('') + '</div>' : '';
}
// the person reading: "You", or someone's first name
const careWho = (name) => (S.me && name === S.me.name ? 'You' : esc(String(name || '').split(' ')[0]));
// the agent's own score next to the writer's, once the agent has finished (the self-review): both are final
function careCompare(c, threadId) {
  const S1 = c.self, mine = {}, lvl = (l) => '<span class="pill ' + (['bad', 'hot', 'info', 'ok'][l.level] || '') + '">' + l.level + ' · ' + esc(l.levelName) + '</span>';
  S1.letters.forEach((l) => { mine[l.key] = l; });
  const ag = careWho(S1.agent), mg = careWho(c.by && c.shadow ? c.by : S1.manager), side = (who, l) => (l.comment || l.picked.length ? '<dt>' + who + '</dt><dd>' + (l.comment ? esc(l.comment).replace(/\n/g, '<br>') : '') + (l.picked.length ? '<span class="muted">' + (l.comment ? '<br>' : '') + l.picked.map(esc).join('; ') + '</span>' : '') + '</dd>' : '');
  return '<article class="card careblk cscmp"><div class="carehd"><div><b class="caret">' + ic('care') + ' CARE review · ' + CARE_KIND[c.kind] + (c.shadow ? ' <span class="tag shchip" title="A manager’s shadow helped write this review">shadow</span>' : '') + '</b>' +
      '<div class="caresub">' + [c.noted ? 'Note left on ' + niceY(c.noted) : '', c.account ? '<a href="' + esc(c.account) + '" target="_blank" rel="noopener noreferrer">Open the account</a>' : '', '<a href="#/care/rubric/' + threadId + '/' + c.date + '">See the whole ' + CARE_KIND[c.kind] + ' rubric</a>', ag + (ag === 'You' ? ' scored it yourself' : ' scored it too') + ' on ' + monDay(zd(S1.at))].filter(Boolean).join(' · ') + '</div></div>' +
      '<div class="carescore csfin"><span class="carefinal"><b>' + (S1.final == null ? '–' : S1.final.toFixed(1)) + '</b><small>' + (ag === 'You' ? 'Your score' : ag + '’s score') + '</small></span><span class="carefinal"><b>' + (c.final == null ? '–' : c.final.toFixed(1)) + '</b><small>' + (mg === 'You' ? 'Your score' : mg + '’s score') + '</small></span></div></div>' +
    careMedia(c.media, c.kind) +
    c.letters.map((l) => { const a = mine[l.key] || { level: null, levelName: '', picked: [], comment: '' }, d = a.level == null || l.level == null ? null : Math.abs(a.level - l.level);
      return '<div class="carel"><div class="carelh"><span class="careltr ck-' + l.key + '">' + l.key.toUpperCase() + '</span><b>' + esc(l.name) + '</b>' + (d == null ? '' : d ? '<span class="csgap">' + d + ' apart</span>' : '<span class="csmatch">Same</span>') +
        '<span class="cswho"><small>' + ag + '</small>' + (a.level == null ? '–' : lvl(a)) + '<small>' + mg + '</small>' + lvl(l) + '</span></div>' +
        (side(ag, a) || side(mg, l) ? '<dl class="cscm">' + side(ag, a) + side(mg, l) + '</dl>' : '') + '</div>'; }).join('') + '</article>';
}
function careBlock(c, threadId, write, from) {
  if (!c) return '';
  const pr = String(threadId)[0] === 'p';   // a practice 1x1's review (Manager shadow): no rubric page, no follow-ups
  const at = ' data-id="' + threadId + '" data-date="' + c.date + '"', fin = c.final == null ? '–' : c.final.toFixed(1);
  const what = CARE_NOUN[c.kind] || 'call';
  // the agent, asked to score it first: which call or email it was, and the button to score it (none of the writer's scores)
  if (c.pending) {
    const mgr = esc(String(c.self.manager || 'Your manager').split(' ')[0]), started = (c.self.letters || []).some((l) => l.level != null);
    return '<article class="card careblk"><div class="carehd"><div><b class="caret">' + ic('care') + ' CARE review · ' + CARE_KIND[c.kind] + (from ? ' <span class="muted">from ' + esc(from) + '</span>' : '') + '</b>' +
      '<div class="caresub">' + [c.noted ? 'Note left on ' + niceY(c.noted) : '', c.account ? '<a href="' + esc(c.account) + '" target="_blank" rel="noopener noreferrer">Open the account</a>' : '', '<a href="#/care/rubric/' + threadId + '/' + c.date + '">See the whole ' + CARE_KIND[c.kind] + ' rubric</a>'].filter(Boolean).join(' · ') + '</div></div>' +
      '<div class="carescore"><span class="pill info">Your turn</span></div></div>' + careMedia(c.media, c.kind) +
      '<div class="csrow"><span class="pic" aria-hidden="true">' + ic('care') + '</span><div><p><b>' + mgr + ' reviewed this ' + what + ' and asked you to score it yourself first.</b></p><p class="sub">Go through the same four letters. As soon as you finish, you’ll see ' + mgr + '’s review next to yours. Once you finish, your scores can’t be changed.</p></div></div>' +
      '<div class="careacts noprint"><button class="btn sm primary" data-act="careSelf"' + at + '>' + (started ? 'Keep scoring' : 'Score this ' + what) + '</button></div></article>';
  }
  if (c.self && c.self.done && !c.draft) return careCompare(c, threadId);
  const chips = '<span class="carechips">' + c.letters.map((l) => '<span class="carechip ck-' + l.key + '"><b>' + l.key.toUpperCase() + '</b>' + (l.level == null ? '–' : l.level) + '</span>').join('') + '</span>';
  if (c.draft) return '<article class="card careblk draft noprint"><div class="carehd"><div><b class="caret">' + ic('care') + ' CARE review · ' + CARE_KIND[c.kind] + (pr ? ' <span class="pill">Practice</span>' : '') + ' <span class="pill warn">Draft</span></b><div class="caresub">' + (pr ? 'Not finished yet. It isn’t sent with the practice 1x1 until it is.' : 'Not finished yet. Only you see it until it is.') + '</div></div>' + chips + '</div>' +
    (write ? '<div class="careacts"><button class="btn sm" data-act="careEdit"' + at + '>Finish the review</button><button class="btn sm danger" data-act="careRemove"' + at + '>Remove</button></div>' : '') + '</article>';
  const low = c.letters.reduce((a, l) => (a == null || l.level < a.level ? l : a), null);
  return '<article class="card careblk"><div class="carehd"><div><b class="caret">' + ic('care') + ' CARE review · ' + CARE_KIND[c.kind] + (from ? ' <span class="muted">from ' + esc(from) + '</span>' : '') + (pr ? ' <span class="pill">Practice</span>' : '') + (c.shadow ? ' <span class="tag shchip" title="A manager’s shadow helped write this review">shadow</span>' : '') + '</b>' +
    '<div class="caresub">' + [c.noted ? 'Note left on ' + niceY(c.noted) : '', c.account ? '<a href="' + esc(c.account) + '" target="_blank" rel="noopener noreferrer">Open the account</a>' : '', pr ? '' : '<a href="#/care/rubric/' + threadId + '/' + c.date + '">See the whole ' + CARE_KIND[c.kind] + ' rubric</a>'].filter(Boolean).join(' · ') + '</div></div>' +
    '<div class="carescore">' + chips + '<span class="carefinal"><b>' + fin + '</b><small>Final score</small></span></div></div>' +
    (c.self && c.self.open ? '<div class="cswait">' + ic('hourglass') + '<span><b>Waiting for ' + esc(c.self.agent.split(' ')[0]) + ' to score it.</b> ' + esc(c.self.agent.split(' ')[0]) + ' can’t see this review until they’ve scored the ' + what + ' themselves.</span>' + (write ? '<button class="btn sm" data-act="careShow"' + at + '>Show my review now</button>' : '') + '</div>' : '') +
    careMedia(c.media, c.kind) +
    c.letters.map((l) => '<div class="carel"><div class="carelh"><span class="careltr ck-' + l.key + '">' + l.key.toUpperCase() + '</span><b>' + esc(l.name) + '</b><span class="pill ' + (['bad', 'hot', 'info', 'ok'][l.level] || '') + '">' + l.level + ' · ' + esc(l.levelName) + '</span></div>' +
      (l.picked.length ? '<ul>' + l.picked.map((p) => '<li>' + esc(p) + '</li>').join('') + '</ul>' : '') + (l.comment ? '<p class="carecm">' + esc(l.comment).replace(/\n/g, '<br>') + '</p>' : '') + '</div>').join('') +
    (write ? '<div class="careacts noprint"><button class="btn sm" data-act="careEdit"' + at + '>Edit the review</button>' + (low && low.level < 3 && !pr ? '<button class="btn sm" data-act="careFollow"' + at + ' data-k="' + low.key + '">Make a follow-up from ' + low.key.toUpperCase() + '</button>' : '') + '<button class="btn sm danger" data-act="careRemove"' + at + ' style="margin-left:auto">Remove</button></div>' : '') + '</article>';
}
// ---------- 1x1 prep: a manager's page of what's happened since the last 1x1 ----------
// The agent's own manager, and the director read-only. Each line can be ticked and added to today's notes as a list.
const PREP_DAY = 864e5;
async function ooPrepOpen(id) {
  const P = await api('GET', '/api/oneones/' + id + '/prep');
  const per = P.agent.personId ? await api('GET', '/api/people/' + P.agent.personId).catch(() => null) : null;
  const W = P.write, first = esc(P.agent.name.split(' ')[0]), secs = [];
  const item = (line, html) => (W ? '<label class="prepit"><input type="checkbox" data-change="ooPrepTick" data-line="' + esc(line) + '"><span>' + html + '</span></label>' : '<div class="prepit"><span>' + html + '</span></div>');
  const sec = (icon, title, rows, note) => { if (rows.length) secs.push('<section class="prepsec"><h3>' + ic(icon) + ' ' + title + '</h3>' + rows.join('') + (note ? '<p class="prepnote">' + note + '</p>' : '') + '</section>'); };
  const dshort = (d) => nice(parse(d)), mdate = (ms) => nice(zd(ms)), since = P.last ? dshort(P.last) : null;
  // attendance: where they stand now and then, and each entry since (never its note)
  if (per && per.person) {
    const st = per.person.settings, en = per.entries || [], key = S.showTrue ? 'tv' : 'rv';
    const then = calc(st, en, parse(P.from))[key], c = calc(st, en), nowv = c[key];
    const fresh = en.filter((e) => (P.last ? e.date > P.from : e.date >= P.from) && e.date <= P.today).sort((a, b) => a.date.localeCompare(b.date));
    const rows = [];
    if (fresh.length || Math.abs(nowv - then) >= 0.0005) rows.push(item('Attendance: ' + pct(then) + ' → ' + pct(nowv) + (since ? ' since ' + since : ' over the last 30 days'), '<b>' + pct(then) + ' → ' + pct(nowv) + '</b> <span class="pill ' + ['ok', 'warn', 'bad'][band(nowv)] + '">' + ['Under 4%', 'At risk', 'Critical'][band(nowv)] + '</span>'));
    for (const e of fresh) { const kind = e.type || (e.cat === 'planned' ? 'Pre-planned time off' : 'Absent'), h = hrs(e.hours) + (e.hours === 1 ? ' hr' : ' hrs');
      rows.push(item('Attendance: ' + kind + ' on ' + dshort(e.date) + ' (' + h + ')', esc(kind) + ' · ' + dshort(e.date) + ' · ' + h + (e.cat === 'planned' ? ' <span class="muted">pre-planned</span>' : ''))); }
    sec('attendance', 'Attendance', rows, rows.length && c.next ? 'Next drop-off: ' + nice(c.next) : '');
  }
  const ago = (ms) => { const d = Math.max(0, Math.round((parse(P.today) - parse(iso(zd(ms)))) / PREP_DAY)); return d === 0 ? 'since today' : d === 1 ? '1 day' : d + ' days'; };
  sec('checkc', 'Follow-ups', P.followups.open.map((f) => item('Follow-up: ' + f.text + ' (open since ' + mdate(f.at) + ')', esc(f.text) + ' <span class="muted">' + (ago(f.at) === 'since today' ? 'added today' : 'open ' + ago(f.at)) + '</span>'))
    .concat(P.followups.done.map((f) => item('Follow-up done: ' + f.text, '<s>' + esc(f.text) + '</s> <span class="muted">done ' + mdate(f.at) + '</span>'))));
  sec('trophy', 'Goals', P.goals.map((g) => item('Goal: ' + g.title + (g.due ? ' (due ' + dshort(g.due) + ')' : '') + (g.note ? '. Latest: ' + g.note.text : ''),
    '<b>' + esc(g.title) + '</b>' + (g.due ? ' <span class="pill' + (g.late ? ' bad' : g.soon ? ' warn' : '') + '">' + (g.late ? 'Past its date, ' : 'Due ') + dshort(g.due) + '</span>' : '') + (g.note ? '<small class="muted prepsub">Latest: ' + esc(g.note.text) + ' · ' + mdate(g.note.at) + '</small>' : '<small class="muted prepsub">No progress notes yet</small>'))));
  sec('care', 'CARE reviews', P.care.map((r) => { const k = CARE_KIND[r.kind] || 'Call', f = r.final != null ? (+r.final).toFixed(2) : '—';
    return item('CARE ' + k.toLowerCase() + ' review on ' + dshort(r.date) + ': ' + f + (r.low ? ' (lowest: ' + r.low.key + (r.low.name ? ', ' + r.low.name : '') + ')' : ''), k + ' review · ' + dshort(r.date) + ' · <b>' + f + '</b>' + (r.low ? ' <span class="muted">lowest ' + esc(r.low.key) + (r.low.name ? ', ' + esc(r.low.name) : '') + '</span>' : '')); }),
    P.careMonth ? 'This month: ' + P.careMonth.avg.toFixed(1) + ' over ' + P.careMonth.n + (P.careMonth.n === 1 ? ' review' : ' reviews') : '');
  sec('learn', 'Crosstrain', P.crosstrain.map((x) => item('Crosstrain: ' + x.skill + ' is now ' + x.level, esc(x.skill) + ' → <b>' + esc(x.level) + '</b> <span class="muted">' + mdate(x.at) + '</span>')));
  if (P.overlimits) sec('hourglass', 'Over Break and Lunch limits', P.overlimits.map((o) => item(o.kind + ' on ' + mdate(o.at) + ': ' + o.mins + ' min (limit ' + o.limit + ')', o.kind + ' · ' + mdate(o.at) + ', ' + timeOf(zd(o.at)) + ' · <b>' + o.mins + ' min</b> <span class="muted">limit ' + o.limit + '</span>')));
  if (P.metrics && P.metrics.cur) { const a = P.metrics.cur, b = P.metrics.prev, n = (v, d) => (v == null ? '—' : (+v).toFixed(d));
    const wk = 'Week of ' + dshort(P.metrics.week);
    sec('linechart', 'Agent metrics', [item(wk + ': ' + n(a.tasks, 0) + ' tasks, ' + n(a.tpd, 1) + ' a day, median ' + n(a.med, 0) + ' min' + (b ? ' (week before: ' + n(b.tasks, 0) + ', ' + n(b.tpd, 1) + ', ' + n(b.med, 0) + ' min)' : ''),
      wk + ' · <b>' + n(a.tasks, 0) + '</b> tasks · <b>' + n(a.tpd, 1) + '</b> a day · median <b>' + n(a.med, 0) + ' min</b>' + (b ? '<small class="muted prepsub">Week before: ' + n(b.tasks, 0) + ' tasks · ' + n(b.tpd, 1) + ' a day · median ' + n(b.med, 0) + ' min</small>' : ''))]); }
  if (P.anniversary) sec('gift', 'Coming up', [item('Work anniversary on ' + dshort(P.anniversary.on) + ': ' + P.anniversary.years + (P.anniversary.years === 1 ? ' year' : ' years'), 'Work anniversary · ' + dshort(P.anniversary.on) + ' · <b>' + P.anniversary.years + (P.anniversary.years === 1 ? ' year' : ' years') + '</b>')]);
  const days = P.last ? Math.round((parse(P.today) - parse(P.last)) / PREP_DAY) : 0;
  modal('<h2>Prep: ' + esc(P.agent.name) + '</h2><p class="sub">' + (P.last ? 'Since ' + (W ? 'your' : 'their') + ' last 1x1 on ' + since + ' (' + (days === 1 ? '1 day' : days + ' days') + ' ago)' : 'No 1x1 yet, so here are the last 30 days') + (W ? '. Tick what you want to bring up.' : '. Read-only.') + '</p>' +
    '<div class="prepbody">' + (secs.length ? secs.join('') : '<div class="emptyc"><span class="emptyart">' + ic('list') + '</span><p class="sub">Nothing new since ' + (since || 'then') + '.</p></div>') + '</div>' +
    (P.canSettings ? '<label class="prepset"><input type="checkbox" data-change="ooPrepOver" data-id="' + P.thread + '"' + (P.overlimitsOn ? ' checked' : '') + '> Include time over Break and Lunch limits (for everyone on your team)</label>' : '') +
    '<div class="row" style="justify-content:flex-end;gap:8px;margin-top:16px">' + '<button class="btn" data-act="closeModal">Close</button>' +
    (W && secs.length ? '<button class="btn primary" data-act="ooPrepAdd" data-id="' + P.thread + '" data-today="' + P.today + '" disabled>' + ic('plus') + ' Add to today’s notes</button>' : '') + '</div>', true);
}
CHANGE.ooPrepTick = () => { const b = $('[data-act=ooPrepAdd]'); if (b) b.disabled = !$('#modalBody').querySelector('.prepit input:checked'); };
ACT.ooPrep = async () => { if (OO.th) await ooPrepOpen(OO.th.thread.id); };
ACT.ooPrepAdd = async (b) => {
  const lines = [...document.querySelectorAll('#modalBody .prepit input:checked')].map((i) => i.dataset.line); if (!lines.length) return;
  b.disabled = true;
  const id = b.dataset.id, date = b.dataset.today, add = '<p><b>From prep</b></p><ul>' + lines.map((l) => '<li>' + esc(l) + '</li>').join('') + '</ul>';
  try {
    const d = await api('GET', '/api/oneones/' + id + '/day?date=' + date), cur = d.note;
    await api('PUT', '/api/oneones/' + id + '/day', { date, html: (cur && cur.html ? cur.html + add : add), version: cur ? cur.version : 0 });
  } catch (e) { b.disabled = false; return toast(e.message); }
  closeModal(); toast(lines.length === 1 ? 'Added 1 line to today’s notes.' : 'Added ' + lines.length + ' lines to today’s notes.'); route();
};
CHANGE.ooPrepOver = async (el) => {
  try { await api('PUT', '/api/oneones/' + el.dataset.id + '/prep/settings', { overlimits: el.checked }); } catch (e) { el.checked = !el.checked; return toast(e.message); }
  await ooPrepOpen(el.dataset.id);
};
// ---------- the agent's own words in a 1x1: topics for the next one, a response to a day, a response to a CARE review ----------
// Only the agent writes them, and only once; Undo is there for a moment after posting. Everyone who reads the 1x1 sees them.
const OO_AG_LABEL = { next: 'For our next 1x1', before: 'Wanted to talk about', day: 'Response', care: 'Response to the review' };
function ooAgCard(a, th, who, label) {
  return '<article class="card ooag' + (a.unseen ? ' unseen' : '') + '"><div class="tn-meta"><span class="whoav">' + av(who === 'You' && S.me ? S.me.name : who, 'sm') + '<span><b>' + esc(who) + '</b> <span class="ootag">' + esc(label) + '</span> · ' + when(a.at) + '</span></span>' +
    (a.undo ? '<button class="btn sm noprint" data-act="ooAgUndo" data-th="' + th + '" data-id="' + a.id + '">Undo</button>' : '') + '</div><div class="tn-body ooagtx">' + esc(a.text).replace(/\n/g, '<br>') + '</div></article>';
}
const ooAgDay = (e, th, who) => (e.agent ? ooAgCard(e.agent, th, who, e.agent.before ? OO_AG_LABEL.before : OO_AG_LABEL.day) : '');
const ooAgCare = (e, th, who) => (e.agentCare ? ooAgCard(e.agentCare, th, who, OO_AG_LABEL.care) : '');
// topics waiting for the next 1x1: the card everyone sees, or (for the agent, with none waiting) the box to add them
function ooAgNextHtml(a, th, who, canWrite, mgr) {
  if (a) return '<section class="ooagnext">' + ooAgCard(a, th, who, OO_AG_LABEL.next + (who === 'You' && mgr ? ' with ' + mgr.split(' ')[0] : '')) + '</section>';
  if (!canWrite) return '';
  return '<form class="card pad ooagform noprint" data-form="ooAgNext" data-th="' + th + '"><label class="f"><b>' + ic('list') + ' For your next 1x1' + (mgr ? ' with ' + esc(mgr.split(' ')[0]) : '') + '</b>' +
    '<textarea name="text" rows="2" maxlength="4000" placeholder="Things you want to talk about"></textarea></label><div class="row" style="justify-content:space-between;align-items:center;gap:8px"><span class="muted" style="font-size:13px">' + esc(mgr ? mgr.split(' ')[0] : 'Your manager') + ' sees it at the top of your 1x1. It joins the day of your next 1x1, and can’t be changed once it’s posted.</span><button class="btn sm primary">Share</button></div></form>';
}
async function ooAgPost(th, body) { ooAgPosted(th, body, await api('POST', '/api/oneones/' + th + '/agent', body)); }
function ooAgPosted(th, body, r) {
  toast(body.kind === 'next' ? 'Shared for your next 1x1.' : 'Posted.', { label: 'Undo', fn: async () => { try { await api('DELETE', '/api/oneones/' + th + '/agent/' + r.entry.id); toast('Taken back.'); } catch (e) { toast(e.message); } route(); } });
  route();
}
FORM.ooAgNext = async (d, f) => { if (!d.text.trim()) return toast('Write something first.'); await ooAgPost(f.dataset.th, { kind: 'next', text: d.text }); };
ACT.ooAgWrite = (b) => {
  const care = b.dataset.kind === 'care', dt = parse(b.dataset.date);
  modal('<h2>' + (care ? 'Respond to the CARE review' : 'Respond to your 1x1') + '</h2><p class="sub">' + WD[dt.getDay()] + ', ' + MONTHS[dt.getMonth()] + ' ' + dt.getDate() + '. Your manager and director can read it. Once it’s posted, it can’t be changed.</p>' +
    '<form data-form="ooAgDay" data-th="' + b.dataset.th + '" data-kind="' + b.dataset.kind + '" data-date="' + b.dataset.date + '"><textarea name="text" rows="5" maxlength="4000" placeholder="' + (care ? 'What you think of the review' : 'Your thoughts on the 1x1') + '" style="width:100%"></textarea>' +
    '<div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Post</button></div></form>');
  const ta = $('#modalBody textarea'); if (ta) ta.focus();
};
FORM.ooAgDay = async (d, f) => { if (!d.text.trim()) return toast('Write something first.');
  const body = { kind: f.dataset.kind, date: f.dataset.date, text: d.text }; await api('POST', '/api/oneones/' + f.dataset.th + '/agent', body).then((r) => { closeModal(); ooAgPosted(f.dataset.th, body, r); }); };
ACT.ooAgUndo = async (b) => { try { await api('DELETE', '/api/oneones/' + b.dataset.th + '/agent/' + b.dataset.id); toast('Taken back.'); } catch (e) { toast(e.message); } route(); };
function ooThreadHtml(t, th, other) {
  if (th) OO.th = th;
  return (t && t.role === 'director' && t.personId ? '<a href="#/person/' + t.personId + '" style="font-size:13px;text-decoration:none" class="noprint">← ' + esc(other.name) + '’s record</a>' : '') + (t ? '<div class="between" style="align-items:center"><h2 style="font-size:18px">' + (t.role === 'director' || t.role === 'shadow' ? '1x1: ' + esc(other.name) + ' and ' + esc(t.manager ? t.manager.name : 'their manager') : '1x1 with ' + esc(other.name)) + (t.held ? ' <span class="pill warn" title="' + esc(other.name) + '’s new team has no manager yet. ' + esc(t.manager ? t.manager.name : 'The earlier manager') + ' no longer sees this 1x1; it goes to the team’s manager once it has one.">Waiting for a manager</span>' : '') + '</h2><span class="row noprint" style="gap:8px">' + (t.role === 'manager' && t.due ? '<label class="sr" for="ooRh">How often you meet</label><select id="ooRh" data-change="ooRhythm" data-id="' + t.id + '" data-was="' + t.due.rhythm + '" style="height:34px" title="How often you meet. Only you see this.">' + Object.entries(OO_RH).map(([k, v]) => '<option value="' + k + '"' + (t.due.rhythm === k ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>' : '') + '<form data-form="ooSearch" class="row" style="gap:6px"><input name="q" type="search" placeholder="Search" value="' + esc(OO.q) + '" style="width:180px;height:34px" aria-label="Search this 1x1"></form>' + ((t.role === 'manager' && !t.peer) || t.role === 'director' ? '<button class="btn" data-act="ooPrep" title="What’s happened since your last 1x1">' + ic('list') + ' Prep</button>' : '') + (t.role === 'manager' ? '<button class="btn primary" data-act="cpOpen">' + ic('pencil') + ' ' + (th.entries.some((e) => e.date === th.today) ? 'Edit today’s notes' : 'Add today’s notes') + '</button>' + '<button class="btn" data-act="ooImport" data-name="' + esc(other.name) + '">Import notes</button>' + '<button class="btn" data-act="nbin" data-base="/api/oneones/' + t.id + '" title="Days you deleted in the last 30 days">' + ic('archive') + ' Recycle bin</button>' + '<button class="btn danger" data-act="ooDrop" data-name="' + esc(other.name) + '" data-n="' + th.entries.length + '">Delete 1x1</button>' : t.role === 'shadow' ? '<span class="pill info">' + ic('learn') + ' Helping until ' + nice(new Date(t.until)) + '</span><button class="btn primary" data-act="cpOpen">' + ic('pencil') + ' ' + (th.entries.some((e) => e.date === th.today) ? 'Edit today’s notes' : 'Add today’s notes') + '</button>' : t.role === 'director' ? '<span class="pill">Director view · read-only</span>' : t.peer ? '<button class="btn primary" data-act="cpOpen">' + ic('pencil') + ' ' + (th.entries.some((e) => e.date === th.today && e.notes) ? 'Edit your notes for today' : 'Add your notes') + '</button>' : '<span class="pill">Read-only</span>') + '</span></div>' +
        (t.role === 'manager' && !t.peer && window.CDSHADOW ? '<div id="ooAsk" class="noprint"></div>' : '') +   // Manager shadow: ask this agent to let a shadow help
        (OO.q ? '' : ooAgNextHtml(th.agentNext, t.id, other.name, false) + ooGoalsHtml(t, th.goals || [], { live: true }) + ooFollowHtml(t, th.followups || [])) + careMonth(th.care) +
        (th.entries.length ? th.entries.map((e) => { const dt = parse(e.date); return '<div class="tn-day">' + WD[dt.getDay()] + ', ' + MONTHS[dt.getMonth()] + ' ' + dt.getDate() + (dt.getFullYear() !== new Date().getFullYear() ? ', ' + dt.getFullYear() : '') + (e.unseen || (e.notes && e.notes.unseen) || (e.agent && e.agent.unseen) || (e.agentCare && e.agentCare.unseen) ? '<span class="new-flag">New</span>' : '') + '</div>' +
          (!e.html ? (t.peer && t.role === 'agent' ? '<p class="sub oonone">' + esc(other.name.split(' ')[0]) + ' hasn’t written notes for this day yet.</p>' : '') + ooAgDay(e, t.id, other.name) + ooMgrNotes(t, e, other) + careBlock(e.care, t.id, (t.role === 'manager' || t.role === 'shadow') && !(e.care && e.care.handed), e.care && e.care.handed ? e.care.by || '' : '') + ooAgCare(e, t.id, other.name) : '') + (!e.html ? '' :
          '<article class="card tn-post"><div class="tn-meta"><span class="whoav">' + av(e.contributors[0] || '?', 'sm') + '<span><b>' + e.contributors.map((c) => shName(c, e.shadows)).join(' &amp; ') + '</b>' + (e.updated_by ? ' · last edited by ' + shName(e.updated_by, e.shadows) + ' ' + when(e.updated_at) : '') + '</span></span><span class="noprint">' + (e.otherSeen ? '<span class="muted" title="' + esc(other.name) + ' has seen the latest version">' + ic('checkc') + ' Seen by ' + esc(other.name.split(' ')[0]) + '</span> ' : '') +
          (e.history ? '<button class="btn sm" data-act="histOpen" data-url="' + '/api/oneones/' + t.id + '/history?date=' + e.date + '" data-day="' + '/api/oneones/' + t.id + '/day' + '" data-date="' + e.date + '" title="Earlier versions">' + ic('history') + '</button> ' : '') + (e.handed ? '<span class="pill" title="Written before they joined your team. It can’t be changed.">Before the move</span>' : t.role === 'manager' ? '<button class="btn sm" data-act="tnEdit" data-date="' + e.date + '">Edit</button> <button class="ibtn del" data-act="ooDel" data-id="' + e.id + '" aria-label="Delete">' + ic('close') + '</button>' : t.role === 'shadow' ? '<button class="btn sm" data-act="tnEdit" data-date="' + e.date + '">Edit</button>' : '') + '</span></div><div class="tn-body rich">' + meMention(e.html) + '</div></article>' + ooAgDay(e, t.id, other.name) + ooMgrNotes(t, e, other) + careBlock(e.care, t.id, (t.role === 'manager' || t.role === 'shadow') && !(e.care && e.care.handed), e.care && e.care.handed ? e.care.by || '' : '') + ooAgCare(e, t.id, other.name)); }).join('')
          : '<div class="card pad emptyc"><span class="emptyart">' + ic('oneones') + '</span><p class="sub">' + (OO.q ? 'Nothing matches.' : (t.peer && t.role === 'agent' ? 'No notes yet. Use <b>Add your notes</b> to prepare for your next 1x1 or respond to one. ' + esc(other.name.split(' ')[0]) + ' can read them.' : t.role === 'manager' ? 'No notes yet. Use <b>Add today’s notes</b> to start: goals, wins, things to work on, follow-ups. ' + esc(other.name.split(' ')[0]) + ' can read them but not change them.' : 'No notes yet. Your manager\u2019s notes from your 1x1s will show up here.')) + '</p></div>') : '');
}
// managers and directors land here: a card for everyone they hold 1x1s with, and how this week is going
// how often a manager meets an agent (the 1x1's rhythm); only the manager sees it
const OO_RH = { week: 'Every week', '2weeks': 'Every two weeks', month: 'Every month' };
CHANGE.ooRhythm = async (el) => {
  const id = el.dataset.id, before = el.dataset.was || 'week';
  try { await api('PUT', '/api/oneones/' + id + '/rhythm', { rhythm: el.value }); toast('You meet ' + OO_RH[el.value].toLowerCase() + '.', { label: 'Undo', fn: async () => { await api('PUT', '/api/oneones/' + id + '/rhythm', { rhythm: before }); route(); } }); route(); } catch (e) { toast(e.message); el.value = before; }
};
async function viewOneOnesPicker() {
  const L = OO.list = await api('GET', '/api/oneones'), td = todayD(), mon = iso(addDays(td, -((td.getDay() + 6) % 7)));
  const mine = (uid) => L.threads.find((x) => x.role === 'manager' && x.with.id === uid);
  const card = (p, th, sub, up) => {
    const ds = th && th.due ? th.due.state : null, every = th && th.due && th.due.rhythm !== 'week' ? ' · ' + OO_RH[th.due.rhythm].toLowerCase() : '';
    const st = up ? ['muted', 'Your director’s notes, read-only'] : !th ? ['muted', 'No 1x1s yet'] : ds === 'done' ? ['dok', '' + ic('checkc') + ' 1x1 this week'] : ds === 'skipped' ? ['muted', 'Skipped this week'] : ds === 'later' ? ['muted', 'Next one the week of ' + nice(parse(th.due.next)) + every] : ds === 'overdue' ? ['oodue oolate', 'Overdue' + every] : ['oodue', 'Due this week' + every];
    return '<button class="tnpick card oopick" data-act="ooPick"' + (th ? ' data-id="' + th.id + '"' : ' data-uid="' + p.id + '"') + '>' +
      '<span class="tnpick-top">' + av(p.name, 'lg') + '<span><b>' + esc(p.name) + '</b><span class="muted" style="display:block;font-size:13px">' + esc(sub || '') + '</span></span>' +
      (th && th.unread ? '<span class="nbadge" title="Unread">' + th.unread + '</span>' : '') + '</span>' +
      '<span class="tnpick-stats"><span class="' + st[0] + '">' + st[1] + '</span>' + (th && th.followups ? '<span class="muted">' + th.followups + ' follow-up' + (th.followups === 1 ? '' : 's') + ' open</span>' : '') + ooGoalPill(th) + '<span class="muted">' + (th && th.last ? 'Last 1x1 ' + (th.last === iso(td) ? 'today' : nice(parse(th.last))) : th ? 'No notes yet' : 'Click to start one') + '</span></span></button>';
  };
  // the people I hold 1x1s with, grouped by team (for a director: their managers)
  const groups = {};
  for (const a of L.canStart.filter((x) => !x.cross)) (groups[isDir() ? '' : a.team || ''] ||= []).push(card(a, mine(a.id), isDir() ? (a.team ? 'Manages ' + a.team : 'No team yet') : null));
  const cross = L.canStart.filter((x) => x.cross);   // on one of my teams as an extra team: listed apart from my own agents
  const gone = L.threads.filter((x) => x.role === 'manager' && !L.canStart.some((a) => a.id === x.with.id));   // e.g. someone who moved off my teams
  const up = L.threads.filter((x) => x.role === 'agent');   // a manager's own 1x1s with their director
  const keys = Object.keys(groups).sort(), grid = (h) => '<div class="tnpicks">' + h + '</div>', h2 = (t) => '<h2 style="font-size:16px;margin:8px 0 -4px">' + esc(t) + '</h2>';
  const due = L.canStart.filter((a) => { const th = mine(a.id); return (!a.cross || th) && !(th && th.due && ['done', 'skipped', 'later'].includes(th.due.state)); }).length;   // a cross-skilled agent only counts once you've started a 1x1 with them
  shell('oneones', '<header><h1>1x1s' + helpLink(isDir() ? 'oneones-director' : isMgr() ? 'oneones-manager' : 'oneones-agent') + '</h1><p class="sub">' + (isDir() ? 'Your 1x1s with your managers. Only you and that manager see them. To read an agent’s 1x1s, open the agent from their team.' : 'Private notes you keep for each of your agents. Only you, that agent and your director (read-only) see them; admins can’t.') +
      (L.canStart.length ? ' <b>' + (due ? due + ' still due this week.' : 'All done this week.') + '</b>' : '') + '</p></header>' +
    (L.canStart.length ? keys.map((k) => ((keys.length > 1 || cross.length) && k ? h2(k) : '') + grid(groups[k].join(''))).join('') +
      (cross.length ? h2('Cross-skilled agents') + '<p class="sub" style="font-size:13px;margin:0">On your team as an extra team. Your 1x1s with them are yours: their home team’s manager can’t see them, and you can’t see theirs.</p>' + grid(cross.map((a) => card(a, mine(a.id), 'Home team: ' + (a.home || '') + ' · also on ' + a.team)).join('')) : '') : '<div class="card pad"><p class="sub">' + (isDir() ? 'No managers yet. When a team in your department has a manager, they show up here.' : 'No agents yet. When people with a sign-in join your team, they show up here.') + '</p></div>') +
    (up.length ? h2('With your director') + grid(up.map((x) => card(x.with, x, 'Your director', true)).join('')) : '') +
    (gone.length ? h2('Earlier 1x1s') + grid(gone.map((x) => card(x.with, x, 'No longer on your teams')).join('')) : ''));
  paintBadges(); dropComposer();
}
// A director's 1x1 tab: one row per team, closed until opened. Inside: their own 1x1 with the team's manager, and (one more
// level in) that manager's 1x1s with the team, to read.
async function viewOneOnesDirector() {
  const [L, D] = await Promise.all([api('GET', '/api/oneones'), api('GET', '/api/director/oneones')]); OO.list = L;
  const td = todayD(), ST = { done: ['dok', ic('checkc') + ' 1x1 this week'], skipped: ['muted', 'Skipped this week'], due: ['oodue', 'Due this week'], none: ['muted', 'No 1x1s yet'] };
  const lastTxt = (d) => (d ? 'Last 1x1 ' + (d === iso(td) ? 'today' : nice(parse(d))) : 'No notes yet');
  const pick = (name, sub, st, last, fu, attrs, off) => '<button class="tnpick card oopick' + (off ? ' off' : '') + '" ' + attrs + (off ? ' disabled' : '') + '><span class="tnpick-top">' + av(name, 'lg') + '<span><b>' + esc(name) + '</b><span class="muted" style="display:block;font-size:13px">' + esc(sub) + '</span></span></span>' +
    '<span class="tnpick-stats"><span class="' + ST[st][0] + '">' + ST[st][1] + '</span>' + (fu ? '<span class="muted">' + fu + ' follow-up' + (fu === 1 ? '' : 's') + ' open</span>' : '') + '<span class="muted">' + last + '</span></span></button>';
  const dueMine = new Set(D.teams.filter((t) => t.manager && (!t.mine || t.mine.status === 'due')).map((t) => t.manager.id)).size;
  const team = (t) => {
    const held = t.agents.filter((a) => a.status === 'done').length, withTh = t.agents.filter((a) => a.threadId).length, first = t.manager ? t.manager.name.split(' ')[0] : '';
    return '<details class="card ooteam"' + (OO.openTeam === t.id ? ' open' : '') + '><summary data-act="ooTeamTog" data-id="' + t.id + '"><span class="ooteamn"><b>' + esc(t.name) + '</b><span class="muted">' + (t.manager ? esc(t.manager.name) : 'No manager yet') + ' · ' + t.agents.length + ' agent' + (t.agents.length === 1 ? '' : 's') + '</span></span>' +
      '<span class="ooteams">' + (t.manager ? '<span class="' + (t.mine ? ST[t.mine.status][0] : 'muted') + '">Yours: ' + (t.mine ? (t.mine.status === 'done' ? 'held this week' : t.mine.status === 'skipped' ? 'skipped' : 'due') : 'not started') + '</span><span class="muted">Team: ' + held + ' of ' + t.agents.length + ' held this week</span>' : '') + '</span><span class="ooteamc" aria-hidden="true">' + ic('chevdown') + '</span></summary>' +
      '<div class="ooteamin">' + (t.manager ? '<p class="ooteamk">Your 1x1 with the manager</p><div class="tnpicks">' + pick(t.manager.name, 'Manages ' + t.name, t.mine ? t.mine.status : 'none', t.mine ? lastTxt(t.mine.last) : 'Click to start one', t.mine ? t.mine.followups : 0, 'data-act="ooPick" ' + (t.mine ? 'data-id="' + t.mine.id + '"' : 'data-uid="' + t.manager.id + '"')) + '</div>' +
        '<details class="ooteamag"' + (OO.openAgents === t.id ? ' open' : '') + '><summary data-act="ooAgentsTog" data-id="' + t.id + '">' + esc(first) + '’s 1x1s with the team <span class="muted">' + withTh + ' of ' + t.agents.length + ' started · read-only</span></summary>' +
        (t.agents.length ? '<div class="tnpicks">' + t.agents.map((a) => pick(a.name, a.cross ? 'Cross-skilled · home team ' + (a.home || '') : 'On ' + t.name, a.status, a.threadId ? lastTxt(a.last) : esc(first) + ' hasn’t started one', a.followups, 'data-act="ooOpen" data-id="' + (a.threadId || '') + '"', !a.threadId)).join('') + '</div>' : '<p class="sub" style="margin:8px 0 0">No agents on this team yet.</p>') + '</details>'
        : '<p class="sub" style="margin:0">This team has no manager yet, so there are no 1x1s to hold or read.</p>') + '</div></details>';
  };
  shell('oneones', '<header><h1>1x1s' + helpLink('oneones-director') + '</h1><p class="sub">Open a team to hold your own 1x1 with its manager, or to read that manager’s 1x1s with the team. Only you and the manager see yours; agents’ 1x1s are read-only for you.' +
      (D.teams.some((t) => t.manager) ? ' <b>' + (dueMine ? dueMine + ' of yours still due this week.' : 'All of yours are done this week.') + '</b>' : '') + '</p></header>' +
    (D.teams.length ? '<div class="ooteams-list">' + D.teams.map(team).join('') + '</div>' : '<div class="card pad emptyc"><span class="emptyart">' + ic('oneones') + '</span><p class="sub">No teams yet. When your department has teams, they show up here.</p></div>'));
  paintBadges(); dropComposer();
}
ACT.ooTeamTog = (el) => { const d = el.parentNode; d.open = !d.open; OO.openTeam = d.open ? +el.dataset.id : null; };   // remembered, so coming back from a 1x1 lands on the same team
ACT.ooAgentsTog = (el) => { const d = el.parentNode; d.open = !d.open; OO.openAgents = d.open ? +el.dataset.id : null; };
// An agent's 1x1s: every manager's notes in one continuous line, newest first, each tagged with who wrote it.
async function viewOneOnesMine() {
  const M = await api('GET', '/api/oneones/mine' + (OO.q ? '?q=' + encodeURIComponent(OO.q) : '')), many = M.threads.length > 1, byId = new Map(M.threads.map((t) => [t.id, t]));
  if (OO.who && !byId.has(OO.who)) OO.who = null;
  const entries = M.entries.filter((e) => !OO.who || e.thread === OO.who), fus = M.threads.filter((t) => (!OO.who || t.id === OO.who) && t.followups.length);
  const tag = (t, e) => (t.archive || (e && e.handed) ? 'Before you moved' : t.held ? 'Waiting for a manager' : t.with.role === 'director' ? 'Your director' : t.team ? t.team : 'Manager');
  // each day shows who actually wrote it: after a move, the days from before keep their writer's name, not the new manager's
  const wrote = (t, e) => (e.contributors && e.contributors[0]) || (t.archive || e.handed ? 'An earlier manager' : t.with.name);
  const fuRow = (f) => '<li class="oofu' + (f.done ? ' done' : '') + '"><span class="oofuc" aria-hidden="true">' + (f.done ? ic('checkc') : '') + '</span><span class="oofut">' + esc(f.text) + '<small class="muted"> · ' + (f.done ? 'done ' + when(f.done) : 'since ' + nice(new Date(f.at))) + '</small></span></li>';
  shell('oneones', '<header class="between"><div><h1>1x1s' + helpLink('oneones-agent') + '</h1><p class="sub">' + (many ? 'Notes from your 1x1s with each of your managers, newest first. Each manager’s notes are between you, that manager and your director; your other managers can’t read them, and admins never can.' : 'Notes from your 1x1s with your manager. Your department’s director may also read agent 1x1s. Admins cannot read them.') + '</p></div>' +
      (M.threads.length ? '<form data-form="ooSearch" class="row noprint" style="gap:6px"><input name="q" type="search" placeholder="Search" value="' + esc(OO.q) + '" style="width:200px;height:36px" aria-label="Search your 1x1s"></form>' : '') + '</header>' +
    M.threads.filter((t) => t.held).map((t) => '<div class="banner info" style="margin-bottom:12px">Your 1x1 with <b>' + esc(t.with.name) + '</b> is waiting for your new team to get a manager. You can still read all of it. ' + esc(t.with.name.split(' ')[0]) + ' no longer sees it, and nobody writes in it until your team has a manager; then it goes to them.</div>').join('') +
    '<div id="ooShadow" class="noprint"></div>' +   // Manager shadow: letting a teammate help, the 1x1s you help with, Practice
    (many ? '<div class="teamtabs noprint"><button data-act="ooWho" data-id=""' + (OO.who ? '' : ' class="on"') + '>Everyone</button>' + M.threads.map((t) => '<button data-act="ooWho" data-id="' + t.id + '"' + (OO.who === t.id ? ' class="on"' : '') + '>' + esc(t.with.name) + (t.unread ? ' <span class="nbadge">' + t.unread + '</span>' : '') + '</button>').join('') + '</div>' : '') +
    (!M.threads.length ? '<div class="card pad emptyc"><span class="emptyart">' + ic('oneones') + '</span><p class="sub">No 1x1s yet. When your manager starts one with you, it shows up here.</p></div>' :
      '<div class="oosolo"><section class="oothread">' +
      (OO.q ? '' : M.threads.filter((t) => (!OO.who || t.id === OO.who) && (t.next || t.canAgent)).map((t) => ooAgNextHtml(t.next, t.id, 'You', t.canAgent, many ? t.with.name : t.with.name)).join('')) +
      (OO.q ? '' : M.threads.filter((t) => !OO.who || t.id === OO.who).map((t) => careMonth(t.care, many ? t.with.name : '')).join('')) +
      (OO.q ? '' : M.threads.filter((t) => !OO.who || t.id === OO.who).map((t) => ooGoalsHtml({ role: 'agent' }, t.goals || [], { from: t.archive ? 'before you moved' : many ? t.with.name : '' })).join('')) +
      (OO.q ? '' : fus.map((t) => { const open = t.followups.filter((f) => !f.done), done = t.followups.filter((f) => f.done);
        return '<section class="card pad oofus"><div class="between" style="align-items:baseline"><h3>' + ic('checkc') + ' Follow-ups' + (many ? ' from ' + esc(t.with.name) : '') + (open.length ? ' <span class="muted">' + open.length + ' open</span>' : '') + '</h3><span class="muted" style="font-size:12px">From your manager, read-only</span></div>' +
          (open.length ? '<ul class="oofulist">' + open.map(fuRow).join('') + '</ul>' : '<p class="sub" style="margin:6px 0 0;font-size:13px">Nothing open.</p>') + (done.length ? '<details class="oofudone"><summary>Done in the last 30 days (' + done.length + ')</summary><ul class="oofulist">' + done.map(fuRow).join('') + '</ul></details>' : '') + '</section>'; }).join('')) +
      (entries.length ? entries.map((e) => { const dt = parse(e.date), t = byId.get(e.thread);
        return '<div class="tn-day">' + WD[dt.getDay()] + ', ' + MONTHS[dt.getMonth()] + ' ' + dt.getDate() + (dt.getFullYear() !== new Date().getFullYear() ? ', ' + dt.getFullYear() : '') + (e.unseen ? '<span class="new-flag">New</span>' : '') + '</div>' +
          (!e.html ? '' : '<article class="card tn-post"><div class="tn-meta"><span class="whoav">' + av(wrote(t, e), 'sm') + '<span><b>' + esc(wrote(t, e)) + (e.shadows ? ' &amp; ' + e.shadows.map((n) => shName(n, e.shadows)).join(', ') : '') + '</b> <span class="ootag">' + esc(tag(t, e)) + '</span>' + (e.updated_by ? ' · last edited ' + when(e.updated_at) : '') + '</span></span><span class="pill noprint">Read-only</span></div><div class="tn-body rich">' + meMention(e.html) + '</div></article>') +
          (e.agent ? ooAgDay(e, e.thread, 'You') : e.html && !e.handed && t.canAgent ? '<div class="ooagask noprint"><button class="btn sm" data-act="ooAgWrite" data-th="' + e.thread + '" data-kind="day" data-date="' + e.date + '">' + ic('pencil') + ' Respond to these notes</button></div>' : '') +
          careBlock(e.care, e.thread, false, e.care && e.care.handed ? e.care.by || 'an earlier manager' : many ? t.with.name : '') +
          (e.agentCare ? ooAgCare(e, e.thread, 'You') : e.care && !e.care.pending && !e.care.draft && !e.care.handed && t.canAgent ? '<div class="ooagask noprint"><button class="btn sm" data-act="ooAgWrite" data-th="' + e.thread + '" data-kind="care" data-date="' + e.date + '">' + ic('pencil') + ' Respond to this review</button></div>' : ''); }).join('')
        : '<div class="card pad emptyc"><span class="emptyart">' + ic('oneones') + '</span><p class="sub">' + (OO.q ? 'Nothing matches.' : 'No notes yet. Your manager’s notes from your 1x1s will show up here.') + '</p></div>') + '</section></div>'));
  paintBadges(); dropComposer();
  if (window.CDSHADOW) window.CDSHADOW.oneOnesPaint(M).catch(() => {});
  for (const t of M.threads) { const mine = M.entries.filter((e) => e.thread === t.id && e.id); if (mine.length) markSeen('/api/oneones/' + t.id + '/seen', mine); }
}
ACT.ooWho = (b) => { OO.who = b.dataset.id ? +b.dataset.id : null; route(); };
ACT.ooPick = async (b) => {
  OO.q = '';
  if (b.dataset.id) { location.hash = '#/oneones/' + b.dataset.id; return; }
  b.disabled = true; try { const r = await api('POST', '/api/oneones', { agentId: +b.dataset.uid }); location.hash = '#/oneones/' + r.id; } catch (e) { b.disabled = false; toast(e.message); }
};
ACT.ooOpen = (b) => { OO.q = ''; location.hash = '#/oneones/' + b.dataset.id; };
FORM.ooStart = async (d) => { if (!d.agentId) throw new Error('Choose someone.'); const r = await api('POST', '/api/oneones', { agentId: +d.agentId }); location.hash = '#/oneones/' + r.id; };
FORM.ooSearch = (d) => { OO.q = d.q.trim(); route(); };
ACT.ooDrop = async (b) => { const n = +b.dataset.n; if (!(await ask('Delete your 1x1 with ' + b.dataset.name + '?' + (n ? ' All ' + n + ' day' + (n === 1 ? '' : 's') + ' of notes will be removed for both of you.' : '') + ' This can’t be undone.', 'Delete 1x1', true))) return; try { await api('DELETE', '/api/oneones/' + OO.cur); OO.cur = null; toast('1x1 with ' + b.dataset.name + ' deleted.'); await loadNav(); location.hash = '#/oneones'; route(); } catch (e) { toast(e.message); } };
// deleting a 1x1 day: it waits in that 1x1's recycle bin (its manager's) for 30 days, with its CARE review
ACT.ooDel = async (b) => {
  const id = OO.cur; let r; try { r = await api('DELETE', '/api/oneones/' + id + '/entries/' + b.dataset.id); } catch (e) { return toast(e.message); }
  route();
  toast('Those notes moved to the recycle bin.', r.bin ? { label: 'Undo', fn: async () => { try { await api('POST', '/api/oneones/' + id + '/bin/' + r.bin + '/restore'); toast('Put back.'); route(); } catch (e) { toast(e.message); } } } : undefined);
};
window.addEventListener('hashchange', () => { if (!/^#\/(team-notes|oneones)/.test(location.hash)) { if (CP.dirty) saveDraft(); dropComposer(); } });

