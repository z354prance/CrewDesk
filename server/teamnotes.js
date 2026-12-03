'use strict';
// Team notes: a per-team page with a static header (logo + blurb), pinned reminders that expire,
// and one shared entry per day. Readers: everyone on the team plus managers with access.
// Writers: managers who can manage the team, plus agents they pick as note takers.
module.exports = function setupTeamNotes(x) {
  const homeFirst = x.homeFirst;   // the person's own team first (server.js)
  const { VERS, SH, db, q, now, route, personTeams, teamLevel, canManageTeam, visibleTeams, shareFor, audit, bad, deny, isDate, HttpError, DATA_DIR } = x;
  const fs = require('fs'), path = require('path'), crypto = require('crypto');
  db.exec(`
  CREATE TABLE IF NOT EXISTS note_images(id INTEGER PRIMARY KEY, scope TEXT NOT NULL, scope_id INTEGER NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL, created_by INTEGER, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS note_images_scope ON note_images(scope, scope_id);
  CREATE TABLE IF NOT EXISTS team_board(team_id INTEGER PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
    blurb TEXT NOT NULL DEFAULT '', logo BLOB, logo_type TEXT, logo_ver INTEGER NOT NULL DEFAULT 0, updated_by INTEGER, updated_at INTEGER);
  CREATE TABLE IF NOT EXISTS team_notes(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, date TEXT NOT NULL,
    html TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, contributors TEXT NOT NULL DEFAULT '[]',
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL, UNIQUE(team_id, date));
  CREATE TABLE IF NOT EXISTS team_note_takers(team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    granted_by INTEGER, granted_at INTEGER NOT NULL, PRIMARY KEY(team_id, user_id));
  CREATE TABLE IF NOT EXISTS team_note_seen(note_id INTEGER NOT NULL REFERENCES team_notes(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, version INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(note_id, user_id));
  CREATE TABLE IF NOT EXISTS team_note_reacts(note_id INTEGER NOT NULL REFERENCES team_notes(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, emoji TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(note_id, user_id, emoji));
  CREATE TABLE IF NOT EXISTS team_note_mentions(note_id INTEGER NOT NULL REFERENCES team_notes(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, PRIMARY KEY(note_id, user_id));
  CREATE TABLE IF NOT EXISTS team_reminders(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, html TEXT NOT NULL, until TEXT NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS team_notes_date ON team_notes(team_id, date);
  `);
  // a team's daily template: the layout new days start from (headings, stat pills, a table), set by whoever manages the notes
  for (const [col, def] of [['template', "TEXT NOT NULL DEFAULT ''"], ['template_by', 'INTEGER'], ['template_at', 'INTEGER']]) if (!q('PRAGMA table_info(team_board)').all().some((c) => c.name === col)) db.exec('ALTER TABLE team_board ADD COLUMN ' + col + ' ' + def);
  const REACTIONS = ['👍', '🎉', '✅', '❤️', '😂', '🙏'];
  const pad = (n) => String(n).padStart(2, '0');
  const localDay = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const localToday = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };   // container runs on America/Chicago
  // Changing the date of saved notes moves them (the same row, so reactions, mentions and "seen" go along). Refused when the
  // other day already has notes, or someone saved these while they were open. Empty rows on the other day are cleared first.
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayName = (d) => { const [y, m, dd] = d.split('-').map(Number), x = new Date(Date.UTC(y, m - 1, dd)); return DOW[x.getUTCDay()] + ', ' + MON[m - 1] + ' ' + dd; };
  function moveDay(table, col, scopeId, user, body) {
    const from = body && body.from, to = body && body.to;
    if (!isDate(from) || !isDate(to)) bad('Choose a date.');
    if (from === to) bad('Pick a different date.');
    const cur = q(`SELECT * FROM ${table} WHERE ${col}=? AND date=?`).get(scopeId, from);
    if (!cur) throw new HttpError(404, 'Those notes aren’t there anymore. Close the editor and open them again.');
    if (body.version != null && +body.version !== cur.version) throw new HttpError(409, (cur.updated_by ? nameOf(cur.updated_by) : 'Someone') + ' saved these notes while you had them open. Close the editor, open them again, then change the date.');
    const there = q(`SELECT id, html FROM ${table} WHERE ${col}=? AND date=?`).get(scopeId, to);
    if (there && String(there.html).trim()) throw new HttpError(409, 'There are already notes for ' + dayName(to) + '. Open that day to add to them, or remove them first.', { taken: true });
    db.exec('BEGIN');
    try {
      if (there) q(`DELETE FROM ${table} WHERE id=?`).run(there.id);
      q(`UPDATE ${table} SET date=?, version=version+1, updated_by=?, updated_at=? WHERE id=?`).run(to, user.id, now(), cur.id);
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    return q(`SELECT * FROM ${table} WHERE id=?`).get(cur.id);
  }
  // ---------- drafts: "Save as draft" in Team, Department and Leadership notes ----------
  // A draft is one person's unposted version of one day's notes (scope 'team', 'dept' or 'lead'; scope_id is the team or
  // the department). Only its author ever sees it: never the rest of the team, a director, a shadow's manager or an admin.
  // Posting replaces the day's notes like any save and removes the draft. A draft stays only while its author can still
  // write those notes: once they can't (moved off the team, no longer a note taker), it's removed the next time anyone
  // opens those notes, and by an hourly sweep. Drafts never go in the audit log or a team's data export.
  db.exec(`CREATE TABLE IF NOT EXISTS note_drafts(scope TEXT NOT NULL, scope_id INTEGER NOT NULL, date TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, html TEXT NOT NULL, base INTEGER, updated_at INTEGER NOT NULL,
    PRIMARY KEY(scope, scope_id, date, user_id))`);
  const DRAFT_WRITE = {};   // scope -> (user, scopeId) => true while they can write those notes; filled in by each space below
  const DRAFTS = {
    get(scope, id, date, uid) { const r = q('SELECT html, base, updated_at FROM note_drafts WHERE scope=? AND scope_id=? AND date=? AND user_id=?').get(scope, id, date, uid); return r ? { html: r.html, base: r.base, at: r.updated_at } : null; },
    mine: (scope, id, uid) => q('SELECT date, updated_at AS at FROM note_drafts WHERE scope=? AND scope_id=? AND user_id=? ORDER BY date DESC').all(scope, id, uid),
    drop: (scope, id, date, uid) => q('DELETE FROM note_drafts WHERE scope=? AND scope_id=? AND date=? AND user_id=?').run(scope, id, date, uid),
    // the mover's own draft follows the day when they move its notes (moving bumps the version, so its base follows too)
    move(scope, id, from, to, uid, oldV, newV) {
      if (q('SELECT 1 FROM note_drafts WHERE scope=? AND scope_id=? AND date=? AND user_id=?').get(scope, id, to, uid)) return;
      q('UPDATE note_drafts SET date=?, base=CASE WHEN base=? THEN ? ELSE base END WHERE scope=? AND scope_id=? AND date=? AND user_id=?').run(to, oldV, newV, scope, id, from, uid);
    },
  };
  function pruneDrafts(scope, scopeId) {   // drop drafts whose author can no longer write there (one team or department, or all)
    const rows = scope ? q('SELECT DISTINCT scope, scope_id, user_id FROM note_drafts WHERE scope=? AND scope_id=?').all(scope, scopeId) : q('SELECT DISTINCT scope, scope_id, user_id FROM note_drafts').all();
    for (const r of rows) {
      const u = q('SELECT * FROM users WHERE id=?').get(r.user_id); let ok = false;
      try { ok = !!(u && !u.disabled && DRAFT_WRITE[r.scope] && DRAFT_WRITE[r.scope](u, r.scope_id)); } catch { ok = false; }
      if (!ok) q('DELETE FROM note_drafts WHERE scope=? AND scope_id=? AND user_id=?').run(r.scope, r.scope_id, r.user_id);
    }
  }
  setInterval(() => { try { pruneDrafts(); } catch (e) { console.error('note drafts sweep failed', e); } }, 3600e3).unref();
  // PUT and DELETE <base>/:id/notes/draft for one space; open(user, id) -> { id, members: Set of ids, img } for a writer, or throws
  function draftRoutes(base, scope, open) {
    route('PUT', base + '/:id/notes/draft', ({ user, params, body }) => {   // { date, html, base }: base is the version of the posted notes it started from
      const s = open(user, params.id), b = body || {}; if (!isDate(b.date)) bad('Choose a date.');
      const c = sanitize(String(b.html || ''), s.members, s.img);
      if (!c.text.trim() && !/<(img|table|hr)/.test(c.html)) bad('Write something first.');
      const v = Number.isInteger(b.base) ? b.base : null;
      q('INSERT INTO note_drafts(scope,scope_id,date,user_id,html,base,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(scope,scope_id,date,user_id) DO UPDATE SET html=excluded.html, base=excluded.base, updated_at=excluded.updated_at')
        .run(scope, s.id, b.date, user.id, c.html, v, now());
      return { draft: DRAFTS.get(scope, s.id, b.date, user.id) };
    });
    route('DELETE', base + '/:id/notes/draft', ({ user, params, url }) => {   // ?date=: returns what was removed, for Undo
      const s = open(user, params.id), d = url.searchParams.get('date'); if (!isDate(d)) bad('Choose a date.');
      const was = DRAFTS.get(scope, s.id, d, user.id); DRAFTS.drop(scope, s.id, d, user.id);
      return { draft: was };
    });
  }
  // repeating reminders (repeat: '' once, 'weekdays', or 'w0'..'w6' for one day a week, Sunday first); no end date is 9999-12-31
  if (!q('PRAGMA table_info(team_reminders)').all().some((c) => c.name === 'repeat')) db.exec("ALTER TABLE team_reminders ADD COLUMN repeat TEXT NOT NULL DEFAULT ''");
  const NO_END = '9999-12-31', dowOf = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
  const remToday = (r, day) => !r.repeat || (r.repeat === 'weekdays' ? dowOf(day) >= 1 && dowOf(day) <= 5 : r.repeat === 'w' + dowOf(day));

  // ---------- who can do what ----------
  function members(teamId) {   // people on the team who have a sign-in (agents on it as an extra team too), plus the team's owner
    const rows = q(`SELECT u.id, u.name, u.username FROM team_people tp JOIN users u ON u.person_id=tp.person_id AND u.disabled=0 WHERE tp.team_id=? ORDER BY u.name`).all(teamId);
    const t = q('SELECT owner_id FROM teams WHERE id=?').get(teamId);
    if (t && t.owner_id && !rows.some((r) => r.id === t.owner_id)) { const o = q('SELECT id, name, username FROM users WHERE id=? AND disabled=0').get(t.owner_id); if (o) rows.push(o); }
    return rows;
  }
  function access(user, teamId) {
    if (user.role === 'admin') return { read: false };
    const team = q('SELECT id, name, owner_id FROM teams WHERE id=?').get(+teamId); if (!team) return { read: false };
    const lvl = teamLevel(user, team.id);
    const member = !!user.person_id && personTeams(user.person_id).includes(team.id);   // their home team or an extra team
    const manage = canManageTeam(lvl);
    const taker = member && !!q('SELECT 1 FROM team_note_takers WHERE team_id=? AND user_id=?').get(team.id, user.id);
    const share = user.role === 'manager' ? shareFor(user.id, team.id) : null, agentRead = !share && agentShare(user, team.id);   // shared by its manager or director
    // a shadow with Team notes at Read-write writes the day's notes; with Drafts first, their saves wait for the manager
    const sh = member && !manage && !taker && SH ? SH.level(user, team.id, 'notes') : null, shadow = !!sh && sh.level === 'write';
    return { team, read: !!lvl || member || !!share || agentRead, write: manage || taker || !!share || shadow, manage, taker, member, share, agentRead, shadow, shadowDrafts: shadow && sh.drafts };
  }
  // an agent reads another team's notes when it's shared with their own manager, with "their agents can read" on
  function agentShare(user, teamId) {
    if (user.role !== 'agent' || !user.person_id) return false;
    const mine = q('SELECT t.id, t.owner_id FROM people p JOIN teams t ON t.id=p.team_id WHERE p.id=? AND p.deleted=0').get(user.person_id);
    if (!mine || !mine.owner_id || mine.id === teamId) return false;
    const a = shareFor(mine.owner_id, teamId); return !!(a && a.agents);
  }
  const need = (user, teamId, what) => { const a = access(user, teamId); if (!a[what]) deny(); return a; };
  function noteTeams(user) {
    if (user.role === 'admin') return [];   // teams whose notes this person can read; "shared" marks the ones that reach them through sharing
    const ids = new Map(), today = localToday();
    visibleTeams(user).forEach((t) => ids.set(t.id, t.level === 'view' || t.level === 'edit'));   // managers' and directors' teams (admins run the back end only)
    for (const id of personTeams(user.person_id)) ids.set(id, false);   // home team and extra teams
    if (user.role === 'manager') for (const a of q('SELECT team_id FROM team_access WHERE user_id=? AND (until IS NULL OR until>=?)').all(user.id, today)) if (!ids.has(a.team_id)) ids.set(a.team_id, true);
    if (user.role === 'agent' && user.person_id) {
      const mine = q('SELECT t.id, t.owner_id FROM people p JOIN teams t ON t.id=p.team_id WHERE p.id=? AND p.deleted=0').get(user.person_id);
      if (mine && mine.owner_id) for (const a of q('SELECT team_id FROM team_access WHERE user_id=? AND agents=1 AND (until IS NULL OR until>=?)').all(mine.owner_id, today)) if (!ids.has(a.team_id)) ids.set(a.team_id, true);
    }
    return homeFirst(user, [...ids].map(([id, shared]) => { const t = q('SELECT id, name FROM teams WHERE id=?').get(id); return t && { ...t, shared }; }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)));
  }

  // ---------- safe HTML: keep formatting, drop everything else ----------
  const TAGS = { img: 0, audio: 0, p: 1, div: 1, br: 0, b: 1, strong: 1, i: 1, em: 1, u: 1, s: 1, strike: 1, ul: 1, ol: 1, li: 1, h2: 1, h3: 1, h4: 1, blockquote: 1, a: 1, span: 1, mark: 1, font: 1, hr: 0, sub: 1, sup: 1, table: 1, caption: 1, thead: 1, tbody: 1, tr: 1, th: 1, td: 1 };
  const CSS_OK = { color: 1, 'background-color': 1, 'font-weight': 1, 'font-style': 1, 'text-decoration': 1, 'text-decoration-line': 1, 'text-align': 1 };
  const COLOR_VALUE = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{3,20})$/i;
  const decodeAttr = (v) => v.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function cleanStyle(style) {
    const out = [];
    for (const decl of String(style).split(';')) {
      const i = decl.indexOf(':'); if (i < 0) continue;
      const k = decl.slice(0, i).trim().toLowerCase(), v = decl.slice(i + 1).trim().replace(/\s*!important$/i, '');
      if (!CSS_OK[k] || /[<>"'\\]|url\s*\(|expression|javascript/i.test(v)) continue;
      if ((k === 'color' || k === 'background-color') && !COLOR_VALUE.test(v)) continue;
      if (k === 'font-weight' && !/^(bold|bolder|normal|[1-9]00)$/i.test(v)) continue;
      if (k === 'font-style' && !/^(italic|normal)$/i.test(v)) continue;
      if (k.startsWith('text-decoration') && !/^(underline|line-through|none|underline line-through)$/i.test(v)) continue;
      if (k === 'text-align' && !/^(left|right|center)$/i.test(v)) continue;
      out.push(k + ':' + v);
    }
    return out.join(';');
  }
  // tick or untick item i of a note's to-do lists: every <li> whose list is a <ul class="todo">, counted in page order
  // (the same order the browser counts them in). The html is already clean, so its tags are exactly as the sanitizer wrote them.
  function tickTodo(html, i, done) {
    let n = -1, hit = false; const stack = [];
    const out = String(html).replace(/<ul class="todo">|<ul\b[^>]*>|<ol\b[^>]*>|<\/ul>|<\/ol>|<li(?: class="done")?>/g, (m) => {
      if (m.startsWith('<ul') || m.startsWith('<ol')) { stack.push(m === '<ul class="todo">'); return m; }
      if (m === '</ul>' || m === '</ol>') { stack.pop(); return m; }
      if (!stack[stack.length - 1] || ++n !== i) return m;
      hit = true; return done ? '<li class="done">' : '<li>';
    });
    return hit ? out : null;
  }
  function sanitize(html, memberIds, imgBase) {   // imgBase: '/api/teams/5/images/' etc.; pictures from anywhere else are dropped
    html = String(html || '').slice(0, 300000);
    const out = [], stack = [], mentions = new Set();
    const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|(<)/g;
    let m, skip = 0;   // skip: inside <script>/<style> etc.
    while ((m = re.exec(html))) {
      if (m[0].startsWith('<!--')) continue;
      if (m[5]) { if (!skip) out.push('&lt;'); continue; }
      if (m[4] != null) { if (!skip) out.push(m[4].replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/>/g, '&gt;')); continue; }
      const close = !!m[1], tag = m[2].toLowerCase(), attrs = m[3] || '';
      if (['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'noscript', 'title', 'head', 'xml'].includes(tag)) { skip += close ? -1 : (/\/\s*$/.test(attrs) ? 0 : 1); if (skip < 0) skip = 0; continue; }
      if (skip || !(tag in TAGS)) continue;
      if (close) { const i = stack.lastIndexOf(tag); if (i >= 0) { while (stack.length > i) out.push('</' + stack.pop() + '>'); } continue; }
      const a = {}; attrs.replace(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g, (_, k, __, v1, v2, v3) => { a[k.toLowerCase()] = decodeAttr(v1 ?? v2 ?? v3 ?? ''); return ''; });
      let keep = '';
      if (tag === 'img') {
        const src = (a.src || '').trim();
        if (!imgBase || !src.startsWith(imgBase) || !/^\d+$/.test(src.slice(imgBase.length))) continue;
        const w = /(?:^|;)\s*width\s*:\s*(\d{1,3})%/i.exec(a.style || ''), pct = w ? +w[1] : 0;   // resized in the editor: a share of the width, nothing else
        out.push('<img src="' + escAttr(src) + '" alt="' + escAttr((a.alt || '').slice(0, 200)) + '"' + (pct >= 10 && pct < 100 ? ' style="width:' + pct + '%"' : '') + '>'); continue;
      }
      if (tag === 'audio') {   // a call recording: only in a 1x1, and only that 1x1's own
        const src = (a.src || '').trim(), base = imgBase && /^\/api\/oneones\/\d+\/images\/$/.test(imgBase) ? imgBase.replace(/images\/$/, 'audio/') : null;
        if (!base || !src.startsWith(base) || !/^\d+$/.test(src.slice(base.length))) continue;
        out.push('<audio controls controlslist="nodownload" preload="none" src="' + escAttr(src) + '"></audio>'); continue;   // no Download in the player's menu
      }
      if (a.style) { const st = cleanStyle(a.style); if (st) keep += ' style="' + escAttr(st) + '"'; }
      if (tag === 'font' && a.color && COLOR_VALUE.test(a.color)) keep += ' style="color:' + escAttr(a.color) + '"';
      if (tag === 'a') {
        const h = (a.href || '').trim();
        if (/^(https?:|mailto:)/i.test(h)) keep += ' href="' + escAttr(h) + '" target="_blank" rel="noopener noreferrer"';
        else if (/^\/api\/files\/node\/\d+\/download(\?inline=1)?$/.test(h)) keep += ' href="' + h + '" class="filelink"' + (h.endsWith('inline=1') ? ' target="_blank" rel="noopener"' : '');   // Attach from Files: opens only for people who can already see the file
      }
      if (tag === 'span' && a.class) {
        const cls = a.class.split(/\s+/).filter((c) => ['stat', 'mention'].includes(c) || /^stat-(green|red|orange|blue|purple|gray|ch-(email|sms|voicemail|outbound|inbound|livechat|callback))$/.test(c));   // stat pills; the ch- ones are Agent metrics channels (Week's numbers)
        if (cls.includes('mention')) { const uid = +a['data-user']; if (memberIds && memberIds.has(uid)) { keep += ' data-user="' + uid + '"'; mentions.add(uid); } else cls.splice(cls.indexOf('mention'), 1); }
        if (cls.length) keep += ' class="' + cls.join(' ') + '"';
      }
      if (tag === 'ul' && a.class && a.class.split(/\s+/).includes('todo')) keep += ' class="todo"';   // a to-do list: each item ticks off
      if (tag === 'li' && a.class && a.class.split(/\s+/).includes('done')) keep += ' class="done"';
      if (tag === 'table' && a.class) {   // tables can be drawn as a chart: chart-bar / chart-line / chart-pie, and chart-only hides the numbers
        const cls = a.class.split(/\s+/).filter((c) => /^chart-(bar|line|pie|only)$/.test(c));
        if (cls.length) keep += ' class="' + cls.join(' ') + '"';
      }
      if ((tag === 'td' || tag === 'th') && (+a.colspan > 1 || +a.rowspan > 1)) { if (+a.colspan > 1) keep += ' colspan="' + Math.min(20, +a.colspan | 0) + '"'; if (+a.rowspan > 1) keep += ' rowspan="' + Math.min(200, +a.rowspan | 0) + '"'; }
      const t = tag === 'font' ? 'span' : tag;
      out.push('<' + t + keep + '>');
      if (TAGS[tag]) stack.push(t);
    }
    while (stack.length) out.push('</' + stack.pop() + '>');
    const clean = out.join('');
    const text = clean.replace(/<\/t[dh]>/g, ' ').replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr|\/caption)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').trim();
    return { html: clean, text, mentions: [...mentions] };
  }

  // ---------- data out ----------
  const json = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
  const nameOf = (id) => (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || 'Someone';
  const TT = { notes: 'team_notes', seen: 'team_note_seen', reacts: 'team_note_reacts', mentions: 'team_note_mentions' };
  function noteOut(n, user, canSeeList, T = TT) {
    const sk = T === TT ? 'tnote' : T.scope === 'dept' ? 'dnote' : null, shadows = sk && SH ? SH.markedNames(sk, n.id) : [];   // who wrote in it as a manager's shadow
    const reacts = q('SELECT emoji, user_id FROM ' + T.reacts + ' WHERE note_id=? ORDER BY at').all(n.id);
    const by = {}; for (const r of reacts) (by[r.emoji] ||= []).push(r.user_id);
    const seenAll = q('SELECT s.user_id, s.at, s.version, u.name, u.role FROM ' + T.seen + ' s JOIN users u ON u.id=s.user_id WHERE s.note_id=?').all(n.id);
    const mine = seenAll.find((s) => s.user_id === user.id), seen = seenAll.filter((s) => s.role !== 'admin');   // admins reading don't count as the team having seen it
    return { id: n.id, date: n.date, html: n.html, version: n.version, history: VERS.count(T === TT ? 'team' : T.scope, n.id), created_at: n.created_at, updated_at: n.updated_at,
      updated_by: n.updated_by ? nameOf(n.updated_by) : null, contributors: json(n.contributors, []).map(nameOf),
      reactions: REACTIONS.filter((e) => by[e]).map((e) => ({ emoji: e, count: by[e].length, mine: by[e].includes(user.id), names: by[e].map(nameOf) })),
      seenCount: seen.filter((s) => s.user_id !== n.updated_by).length,
      seen: canSeeList ? seen.map((s) => ({ name: s.name, at: s.at, current: s.version >= n.version })) : undefined,
      unseen: !mine || mine.version < n.version,
      mentionsMe: !!q('SELECT 1 FROM ' + T.mentions + ' WHERE note_id=? AND user_id=?').get(n.id, user.id), ...(shadows.length ? { shadows } : {}) };
  }
  function teamUnread(user, teamId) {   // notes from the last 30 days not yet seen (or changed since)
    const since = new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10);
    let count = 0, mention = false;
    for (const n of q(`SELECT n.id, n.version, n.updated_by, s.version AS seen FROM team_notes n LEFT JOIN team_note_seen s ON s.note_id=n.id AND s.user_id=? WHERE n.team_id=? AND n.date>=? AND n.html<>''`).all(user.id, teamId, since)) {
      if (n.updated_by === user.id) continue;
      if (n.seen == null || n.seen < n.version) { count++; if (q('SELECT 1 FROM team_note_mentions WHERE note_id=? AND user_id=?').get(n.id, user.id)) mention = true; }
    }
    return { count, mention };
  }
  function unreadFor(user) {   // for the sidebar badge: all of their teams together, and their department notes
    let count = 0, mention = false;
    for (const t of noteTeams(user)) { const u = teamUnread(user, t.id); count += u.count; mention = mention || u.mention; }
    for (const d of myDepts(user)) { const u = deptUnread(user, d.id); count += u.count; mention = mention || u.mention; }
    return { count, mention };
  }

  // ---------- routes ----------
  route('GET', '/api/team-notes', ({ user }) => {
    const today = localToday();
    const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const monday = d.toISOString().slice(0, 10);
    return { teams: noteTeams(user).map((t) => { let w = false; try { w = !!need(user, t.id, 'read').write; } catch {}
      const row = q('SELECT t.owner_id, u.name AS owner, dp.name AS department FROM teams t LEFT JOIN users u ON u.id=t.owner_id LEFT JOIN departments dp ON dp.id=t.department_id WHERE t.id=?').get(t.id) || {}, b = q('SELECT logo_ver FROM team_board WHERE team_id=? AND logo IS NOT NULL').get(t.id);
      const sh = t.shared ? (() => { const a = need(user, t.id, 'read'); const by = q('SELECT o.name FROM teams tm LEFT JOIN users o ON o.id=tm.owner_id WHERE tm.id=?').get(t.id) || {};
        return a.share ? { level: a.share.level, until: a.share.until, owner: by.name || null } : { readOnly: true, owner: by.name || null }; })() : null;
      return { ...t, shared: sh, write: w, todayWritten: !!q("SELECT 1 FROM team_notes WHERE team_id=? AND date=? AND html<>''").get(t.id, today),
        owner: row.owner || null, department: row.department || null, logo: b ? '/api/teams/' + t.id + '/logo?v=' + b.logo_ver : null,
        last: (q("SELECT MAX(date) d FROM team_notes WHERE team_id=? AND html<>'' AND date<=?").get(t.id, today) || {}).d || null,
        week: q("SELECT COUNT(*) c FROM team_notes WHERE team_id=? AND html<>'' AND date BETWEEN ? AND ?").get(t.id, monday, today).c,
        unread: teamUnread(user, t.id) }; }), unread: unreadFor(user), today, monday };
  });
  route('GET', '/api/teams/:id/notes', ({ user, params, url }) => {
    const a = need(user, params.id, 'read'), t = a.team;
    pruneDrafts('team', t.id);
    const board = q('SELECT blurb, logo_ver, logo_h, logo IS NOT NULL AS has_logo, updated_at FROM team_board WHERE team_id=?').get(t.id) || { blurb: '', logo_ver: 0, has_logo: 0 };
    const today = localToday();
    const reminders = q('SELECT id, html, until, repeat, created_by FROM team_reminders WHERE team_id=? AND until>=? ORDER BY until, id').all(t.id, today)
      .filter((r) => a.write || remToday(r, today)).map((r) => ({ ...r, until: r.until === NO_END ? null : r.until, today: remToday(r, today), by: nameOf(r.created_by) }));   // writers see every one; the rest see today's
    const s = (url.searchParams.get('q') || '').trim().slice(0, 100), before = url.searchParams.get('before'), around = url.searchParams.get('around');
    let notes;
    if (s) {
      const like = '%' + s.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
      notes = q("SELECT * FROM team_notes WHERE team_id=? AND text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT 60").all(t.id, like);
    } else if (around && isDate(around)) {
      notes = q('SELECT * FROM team_notes WHERE team_id=? AND date<=? ORDER BY date DESC LIMIT 15').all(t.id, around).reverse()
        .concat(q('SELECT * FROM team_notes WHERE team_id=? AND date>? ORDER BY date ASC LIMIT 5').all(t.id, around)).sort((x1, x2) => x2.date.localeCompare(x1.date));
    } else if (/^\d{4}-\d{2}$/.test(url.searchParams.get('month') || '')) {
      const ym = url.searchParams.get('month'); notes = q("SELECT * FROM team_notes WHERE team_id=? AND substr(date,1,7)=? ORDER BY date").all(t.id, ym);
    } else notes = q('SELECT * FROM team_notes WHERE team_id=? AND date<? ORDER BY date DESC LIMIT 20').all(t.id, before && isDate(before) ? before : '9999-12-31');
    notes = notes.filter((n) => n.html);
    const older = notes.length ? !!q('SELECT 1 FROM team_notes WHERE team_id=? AND date<? AND html<>\'\'').get(t.id, notes[notes.length - 1].date) : false;
    const mem = members(t.id);
    return { team: { id: t.id, name: t.name }, access: { write: a.write, manage: a.manage, taker: a.taker, shareAdmin: ['owner', 'director'].includes(teamLevel(user, t.id)), shared: a.share ? { level: a.share.level, until: a.share.until, owner: nameOf((q('SELECT owner_id FROM teams WHERE id=?').get(t.id) || {}).owner_id) } : a.agentRead ? { readOnly: true, owner: nameOf((q('SELECT owner_id FROM teams WHERE id=?').get(t.id) || {}).owner_id) } : null }, today,
      board: { blurb: board.blurb, logo: board.has_logo ? '/api/teams/' + t.id + '/logo?v=' + board.logo_ver : null, logoH: board.logo_h || null },
      reminders, notes: notes.map((n) => noteOut(n, user, a.manage)), older, reactions: REACTIONS,
      members: mem.map((m) => ({ id: m.id, name: m.name, username: m.username })), memberCount: mem.length,
      takers: a.manage ? q('SELECT user_id FROM team_note_takers WHERE team_id=?').all(t.id).map((r) => r.user_id) : undefined,
      drafts: a.write ? DRAFTS.mine('team', t.id, user.id) : [] };   // only ever your own
  });
  route('GET', '/api/teams/:id/notes/day', ({ user, params, url }) => {   // one day's entry, for the editor
    const a = need(user, params.id, 'write'), d = url.searchParams.get('date'); if (!isDate(d)) bad('Choose a date.');
    const n = q('SELECT * FROM team_notes WHERE team_id=? AND date=?').get(a.team.id, d);
    const prev = q("SELECT html, date FROM team_notes WHERE team_id=? AND date<? AND html<>'' ORDER BY date DESC LIMIT 1").get(a.team.id, d);
    const tp = q("SELECT template, template_by, template_at FROM team_board WHERE team_id=? AND template<>''").get(a.team.id);
    return { note: n ? { html: n.html, version: n.version, updated_by: n.updated_by ? nameOf(n.updated_by) : null, updated_at: n.updated_at } : null, previous: prev || null,
      template: tp ? { html: tp.template, by: tp.template_by ? nameOf(tp.template_by) : null, at: tp.template_at } : null, canTemplate: a.manage,
      draft: DRAFTS.get('team', a.team.id, d, user.id) };
  });
  route('POST', '/api/teams/:id/notes/todo', ({ user, params, body }) => {   // { date, i, done }: tick a to-do item on the page
    const a = need(user, params.id, 'write'), b = body || {}; if (!isDate(b.date) || !Number.isInteger(b.i) || b.i < 0) bad('Choose an item.');
    if (a.shadowDrafts) bad('Your manager reviews what you write here, so tick it in the editor.');
    const cur = q('SELECT * FROM team_notes WHERE team_id=? AND date=?').get(a.team.id, b.date); if (!cur) deny();
    const html = tickTodo(cur.html, b.i, !!b.done); if (html == null) bad('That item isn’t there any more. Reload the page.');
    VERS.keep('team', cur, user.id, false);
    q('UPDATE team_notes SET html=?, version=version+1, updated_by=?, updated_at=? WHERE id=?').run(html, user.id, now(), cur.id);
    if (a.shadow) SH.did(user, a.team.id, 'notes', { mark: ['tnote', cur.id], link: '#/team-notes/' + a.team.id + '?d=' + b.date });
    return { ok: true };
  });
  // Earlier versions of one day's notes: whoever reads the team's notes reads them; a restore goes through the normal save
  route('GET', '/api/teams/:id/notes/history', ({ user, params, url }) => {
    const a = need(user, params.id, 'read'), d = url.searchParams.get('date'); if (!isDate(d)) bad('Choose a date.');
    const n = q('SELECT id FROM team_notes WHERE team_id=? AND date=?').get(a.team.id, d);
    return { versions: n ? VERS.list('team', n.id) : [], canRestore: !!a.write };
  });
  route('PUT', '/api/teams/:id/notes/template', ({ user, params, body }) => {   // { html }; empty removes it
    const a = need(user, params.id, 'manage'), t = a.team, c = sanitize(String((body && body.html) || ''), new Set(members(t.id).map((m) => m.id)), '/api/teams/' + t.id + '/images/');
    const html = c.text.trim() || /<(img|table)/.test(c.html) ? c.html : '';
    q('INSERT INTO team_board(team_id) VALUES(?) ON CONFLICT(team_id) DO NOTHING').run(t.id);
    q('UPDATE team_board SET template=?, template_by=?, template_at=? WHERE team_id=?').run(html, html ? user.id : null, html ? now() : null, t.id);
    audit(user.id, html ? 'team.notes_template_saved' : 'team.notes_template_removed', { team: t.id });
    return { template: html ? { html, by: nameOf(user.id), at: now() } : null };
  });
  route('PUT', '/api/teams/:id/notes/day', ({ user, params, body }) => {
    const a = need(user, params.id, 'write'), t = a.team;
    if (!isDate(body.date)) bad('Choose a date.');
    const ids = new Set(members(t.id).map((m) => m.id)), c = sanitize(body.html, ids, '/api/teams/' + t.id + '/images/');
    const cur = q('SELECT * FROM team_notes WHERE team_id=? AND date=?').get(t.id, body.date);
    if (a.shadowDrafts) {   // Drafts first: it waits for the manager, who publishes (or sends it back)
      if (!c.text.trim() && !/<(img|table|hr)/.test(c.html)) bad('Write something first.');
      const sent = SH.draft(user, t.id, 'tnote', { date: body.date, html: c.html, base: cur ? cur.version : 0 }); DRAFTS.drop('team', t.id, body.date, user.id);
      return { draft: sent };
    }
    // one shared entry per day: refuse to overwrite someone else's newer save unless asked to
    if (cur && !body.force && +body.version !== cur.version) {
      const e = new HttpError(409, (cur.updated_by ? nameOf(cur.updated_by) : 'Someone') + ' saved this day\u2019s notes while you were editing.'); e.extra = { current: { html: cur.html, version: cur.version, updated_by: nameOf(cur.updated_by) } }; throw e;
    }
    let id;
    if (cur) {
      VERS.keep('team', cur, user.id, !!body.restore);   // what it said before, for Earlier versions
      const contrib = json(cur.contributors, []); if (!contrib.includes(user.id)) contrib.push(user.id);
      q('UPDATE team_notes SET html=?, text=?, version=version+1, contributors=?, updated_by=?, updated_at=? WHERE id=?').run(c.html, c.text, JSON.stringify(contrib), user.id, now(), cur.id); id = cur.id;
    } else id = q('INSERT INTO team_notes(team_id,date,html,text,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(t.id, body.date, c.html, c.text, JSON.stringify([user.id]), user.id, now(), user.id, now()).lastInsertRowid;
    q('DELETE FROM team_note_mentions WHERE note_id=?').run(id);
    for (const uid of c.mentions) q('INSERT OR IGNORE INTO team_note_mentions(note_id,user_id) VALUES(?,?)').run(id, uid);
    const n = q('SELECT * FROM team_notes WHERE id=?').get(id);
    q('INSERT INTO team_note_seen(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(id, user.id, n.version, now());
    audit(user.id, cur ? 'team.notes_edited' : 'team.notes_added', { team: t.id, detail: { date: body.date } });
    DRAFTS.drop('team', t.id, body.date, user.id);   // posted: their draft of this day is done
    if (a.shadow) SH.did(user, t.id, 'notes', { mark: ['tnote', id], link: '#/team-notes/' + t.id + '?d=' + body.date });
    return { note: noteOut(n, user, a.manage) };
  });
  DRAFT_WRITE.team = (u, id) => access(u, id).write;
  draftRoutes('/api/teams', 'team', (user, id) => { const a = need(user, id, 'write'); return { id: a.team.id, members: new Set(members(a.team.id).map((m) => m.id)), img: '/api/teams/' + a.team.id + '/images/' }; });
  // bulk import of past notes from a document (the browser reads the file and splits it into days)
  route('POST', '/api/teams/:id/notes/import', ({ user, params, body }) => {
    const a = need(user, params.id, 'manage'), t = a.team, mode = ['skip', 'append', 'replace'].includes(body.mode) ? body.mode : 'skip';
    const list = Array.isArray(body.entries) ? body.entries : []; if (!list.length) bad('There are no days to import.'); if (list.length > 2000) bad('That is more than 2,000 days. Split the file and import it in parts.');
    const ids = new Set(members(t.id).map((m) => m.id)), seen = new Set(), res = { added: 0, appended: 0, replaced: 0, skipped: 0 };
    for (const e of list) if (!isDate(e && e.date)) bad('Every day needs a valid date.');
    db.exec('BEGIN');
    try {
      for (const e of list) {
        if (seen.has(e.date)) { res.skipped++; continue; } seen.add(e.date);
        const c = sanitize(e.html, ids, '/api/teams/' + t.id + '/images/'); if (!c.text && !/<(img|hr)/.test(c.html)) { res.skipped++; continue; }
        const cur = q('SELECT * FROM team_notes WHERE team_id=? AND date=?').get(t.id, e.date);
        let id;
        if (cur && cur.html && cur.html.trim() && mode === 'skip') { res.skipped++; continue; }
        if (cur) {
          const html = mode === 'append' && cur.html.trim() ? cur.html + '<p><br></p>' + c.html : c.html, cc = sanitize(html, ids, '/api/teams/' + t.id + '/images/');
          VERS.keep('team', cur, user.id, true); const contrib = json(cur.contributors, []); if (!contrib.includes(user.id)) contrib.push(user.id);
          q('UPDATE team_notes SET html=?, text=?, version=version+1, contributors=?, updated_by=?, updated_at=? WHERE id=?').run(cc.html, cc.text, JSON.stringify(contrib), user.id, now(), cur.id); id = cur.id;
          if (mode === 'append' && cur.html.trim()) res.appended++; else res.replaced++;
          q('DELETE FROM team_note_mentions WHERE note_id=?').run(id); for (const uid of cc.mentions) q('INSERT OR IGNORE INTO team_note_mentions(note_id,user_id) VALUES(?,?)').run(id, uid);
        } else {
          id = q('INSERT INTO team_notes(team_id,date,html,text,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(t.id, e.date, c.html, c.text, JSON.stringify([user.id]), user.id, now(), user.id, now()).lastInsertRowid;
          for (const uid of c.mentions) q('INSERT OR IGNORE INTO team_note_mentions(note_id,user_id) VALUES(?,?)').run(id, uid);
          res.added++;
        }
        // imported history shouldn't light up everyone's "new" badge: mark it seen for the team
        const v = q('SELECT version FROM team_notes WHERE id=?').get(id).version;
        for (const uid of [...ids, user.id]) q('INSERT INTO team_note_seen(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(id, uid, v, now());
      }
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    audit(user.id, 'team.notes_imported', { team: t.id, detail: res });
    return res;
  });
  route('POST', '/api/teams/:id/notes/move', ({ user, params, body }) => {   // { from, to, version }
    const a = need(user, params.id, 'write'), t = a.team;
    if (a.shadowDrafts) bad('Your manager reviews what you write here, so ask them to change the date.');
    const n = moveDay('team_notes', 'team_id', t.id, user, body); DRAFTS.move('team', t.id, body.from, body.to, user.id, n.version - 1, n.version);
    q('INSERT INTO team_note_seen(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(n.id, user.id, n.version, now());
    audit(user.id, 'team.notes_moved', { team: t.id, detail: { from: body.from, to: body.to } });
    if (a.shadow) SH.did(user, t.id, 'notes', { mark: ['tnote', n.id], link: '#/team-notes/' + t.id + '?d=' + n.date });
    return { note: noteOut(n, user, a.manage) };
  });
  route('DELETE', '/api/teams/:id/notes/:nid', ({ user, params }) => {
    const a = need(user, params.id, 'manage'), n = q('SELECT * FROM team_notes WHERE id=? AND team_id=?').get(+params.nid, a.team.id) || deny();
    q('DELETE FROM team_notes WHERE id=?').run(n.id); audit(user.id, 'team.notes_deleted', { team: a.team.id, detail: { date: n.date } }); return { ok: true };
  });
  route('POST', '/api/teams/:id/notes/seen', ({ user, params, body }) => {
    const a = need(user, params.id, 'read');
    for (const nid of (Array.isArray(body.ids) ? body.ids : []).slice(0, 100)) {
      const n = q('SELECT id, version FROM team_notes WHERE id=? AND team_id=?').get(+nid, a.team.id); if (!n) continue;
      q('INSERT INTO team_note_seen(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=MAX(version,excluded.version), at=CASE WHEN version<excluded.version THEN excluded.at ELSE at END').run(n.id, user.id, n.version, now());
    }
    return { unread: unreadFor(user) };
  });
  route('POST', '/api/teams/:id/notes/:nid/react', ({ user, params, body }) => {
    const a = need(user, params.id, 'read'), n = q('SELECT * FROM team_notes WHERE id=? AND team_id=?').get(+params.nid, a.team.id) || deny();
    if (!REACTIONS.includes(body.emoji)) bad('Pick a reaction.');
    if (q('SELECT 1 FROM team_note_reacts WHERE note_id=? AND user_id=? AND emoji=?').get(n.id, user.id, body.emoji)) q('DELETE FROM team_note_reacts WHERE note_id=? AND user_id=? AND emoji=?').run(n.id, user.id, body.emoji);
    else q('INSERT INTO team_note_reacts(note_id,user_id,emoji,at) VALUES(?,?,?,?)').run(n.id, user.id, body.emoji, now());
    return { note: noteOut(n, user, a.manage) };
  });
  // header: blurb + logo (managers only)
  route('PUT', '/api/teams/:id/board', ({ user, params, body }) => {
    const a = need(user, params.id, 'manage'), t = a.team;
    q('INSERT INTO team_board(team_id) VALUES(?) ON CONFLICT(team_id) DO NOTHING').run(t.id);
    if (body.blurb != null) q('UPDATE team_board SET blurb=?, updated_by=?, updated_at=? WHERE team_id=?').run(sanitize(body.blurb, new Set(), '/api/teams/' + t.id + '/images/').html, user.id, now(), t.id);
    if (body.logoH !== undefined) q('UPDATE team_board SET logo_h=? WHERE team_id=?').run(logoH(body.logoH), t.id);
    if (body.logo === null) q('UPDATE team_board SET logo=NULL, logo_type=NULL, logo_ver=logo_ver+1 WHERE team_id=?').run(t.id);
    else if (typeof body.logo === 'string') {
      const m = body.logo.match(/^data:(image\/(png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/); if (!m) bad('Upload a PNG, JPEG, WebP or GIF image.');
      const buf = Buffer.from(m[3], 'base64'); if (buf.length > 2.5e6) bad('That image is too large (2.5 MB max).');
      const magic = buf.subarray(0, 12).toString('hex');
      const real = magic.startsWith('89504e47') ? 'image/png' : magic.startsWith('ffd8ff') ? 'image/jpeg' : magic.startsWith('47494638') ? 'image/gif' : (magic.startsWith('52494646') && buf.subarray(8, 12).toString() === 'WEBP') ? 'image/webp' : null;
      if (!real) bad('That file isn\u2019t a supported image.');
      q('UPDATE team_board SET logo=?, logo_type=?, logo_ver=logo_ver+1, updated_by=?, updated_at=? WHERE team_id=?').run(buf, real, user.id, now(), t.id);
    }
    audit(user.id, 'team.notes_header_changed', { team: t.id, detail: { logo: body.logo === undefined ? undefined : body.logo ? 'replaced' : 'removed' } });
    return { ok: true };
  });
  route('GET', '/api/teams/:id/logo', { raw: true }, ({ user, params, res }) => {
    const a = need(user, params.id, 'read'), b = q('SELECT logo, logo_type FROM team_board WHERE team_id=?').get(a.team.id);
    if (!b || !b.logo) throw new HttpError(404, 'No logo.');
    res.writeHead(200, { 'Content-Type': b.logo_type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Length': b.logo.length });
    res.end(Buffer.from(b.logo));
  });
  // pictures inside notes: stored here, served only to people who can read that team's notes or that 1x1
  // ----- picture storage: one file per distinct picture (named by its SHA-256), rows say who may see it -----
  // Files never change once written, so nightly backups can hard-link them instead of copying.
  // the header picture's height in pixels (60 to 600; NULL = automatic), set by dragging its bottom edge on the notes page.
  // (logo_size, a width percent, was used for an hour on Nov 18 and is no longer read.)
  for (const c of ['logo_size', 'logo_h']) if (!q('PRAGMA table_info(team_board)').all().some((x) => x.name === c)) db.exec('ALTER TABLE team_board ADD COLUMN ' + c + ' INTEGER');
  const logoH = (v) => { const n = Math.round(+v); return n >= 60 && n <= 600 ? n : null; };
  const IMG_DIR = path.join(DATA_DIR, 'images'); fs.mkdirSync(IMG_DIR, { recursive: true });
  // the files themselves go through server/atrest.js: encrypted (name + ".enc") while encryption is on, read either way
  const AR = x.AR;
  for (const [col, ddl] of [['file', 'TEXT'], ['size', 'INTEGER'], ['sha', 'TEXT']]) if (!q('PRAGMA table_info(note_images)').all().some((c) => c.name === col)) db.exec('ALTER TABLE note_images ADD COLUMN ' + col + ' ' + ddl);
  db.exec('CREATE INDEX IF NOT EXISTS note_images_sha ON note_images(scope, scope_id, sha)');
  const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav' };   // the audio ones are call recordings in 1x1s
  const writeImgFile = (buf, mime) => {
    const sha = crypto.createHash('sha256').update(buf).digest('hex'), file = sha + '.' + EXT[mime];
    AR.writeSync(IMG_DIR, file, buf);
    return { sha, file };
  };
  function saveImg(scope, scopeId, buf, mime, userId) {
    const { sha, file } = writeImgFile(buf, mime);
    const same = q('SELECT id FROM note_images WHERE scope=? AND scope_id=? AND sha=?').get(scope, scopeId, sha);   // the same picture again: reuse it
    if (same) return same.id;
    return q("INSERT INTO note_images(scope,scope_id,mime,data,file,size,sha,created_by,created_at) VALUES(?,?,?,X'',?,?,?,?,?)").run(scope, scopeId, mime, file, buf.length, sha, userId, now()).lastInsertRowid;
  }
  // move pictures saved before this change out of the database (once)
  {
    const old = q("SELECT id, mime, data FROM note_images WHERE file IS NULL AND length(data) > 0").all();
    for (const r of old) { const buf = Buffer.from(r.data), { sha, file } = writeImgFile(buf, r.mime); q("UPDATE note_images SET file=?, size=?, sha=?, data=X'' WHERE id=?").run(file, buf.length, sha, r.id); }
    if (old.length) { db.exec('VACUUM'); console.log('moved ' + old.length + ' pictures out of the database'); }
  }
  // pictures no post points to any more (removed while editing, skipped days on import...). A grace period keeps
  // pictures that are only in someone's unsaved draft.
  // call recordings are kept 90 days from the upload (decided Nov 18: all of them, CARE days included), then removed; the
  // day's notes stay, with a line where the player was. Runs with the nightly picture cleanup, which then clears the file.
  const AUDIO_DAYS = 90, AUDIO_GONE = '<em>Call recording removed after ' + AUDIO_DAYS + ' days.</em>';
  function pruneAudio() {
    const old = q("SELECT id, scope_id FROM note_images WHERE scope='oneone' AND mime LIKE 'audio/%' AND created_at<?").all(now() - AUDIO_DAYS * 86400e3);
    for (const r of old) {
      const re = new RegExp('<audio\\b[^>]*\\ssrc="/api/oneones/' + r.scope_id + '/audio/' + r.id + '"[^>]*>(?:</audio>)?', 'g');
      for (const e of q('SELECT id, html FROM oneone_entries WHERE thread_id=? AND html LIKE ?').all(r.scope_id, '%/audio/' + r.id + '"%')) q('UPDATE oneone_entries SET html=? WHERE id=?').run(e.html.replace(re, AUDIO_GONE), e.id);   // the version stays: nothing new to read
      q('DELETE FROM note_images WHERE id=?').run(r.id);
    }
    return old.length;
  }
  function cleanupImages(graceDays = 7, dryRun = false) {
    if (!dryRun) { try { pruneAudio(); } catch (e) { console.error('recording cleanup failed', e); } }
    const used = new Set(), cut = now() - graceDays * 86400e3, re = /\/api\/(?:teams\/\d+\/(?:shared-notes\/)?images|oneones\/\d+\/(?:images|audio)|departments\/\d+\/images|leadnotes\/\d+\/images|notes\/images)\/(\d+)/g;
    for (const sql of ['SELECT data AS h FROM notes_removed', 'SELECT body AS h FROM notes', 'SELECT body AS h FROM snotes', 'SELECT html AS h FROM team_notes', 'SELECT blurb AS h FROM team_board', 'SELECT template AS h FROM team_board', 'SELECT html AS h FROM oneone_entries', 'SELECT media AS h FROM care_reviews', 'SELECT html AS h FROM team_reminders', 'SELECT html AS h FROM dept_notes', 'SELECT blurb AS h FROM dept_board', 'SELECT html AS h FROM lead_notes', 'SELECT blurb AS h FROM lead_board']) for (const r of q(sql).all()) for (const m of String(r.h || '').matchAll(re)) used.add(+m[1]);
    try { for (const r of q('SELECT pic FROM card_signs WHERE pic IS NOT NULL').all()) used.add(r.pic); } catch {}   // pictures on cards (cards.js)
    const gone = q('SELECT id, file, size FROM note_images WHERE created_at < ?').all(cut).filter((r) => !used.has(r.id));
    if (!dryRun && gone.length) { const del = db.prepare('DELETE FROM note_images WHERE id=?'); db.exec('BEGIN'); try { for (const r of gone) del.run(r.id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } }
    // files on disk that no row uses any more (a file can be shared by several rows)
    const keep = new Set(q('SELECT file FROM note_images WHERE file IS NOT NULL').all().map((r) => r.file)); if (dryRun) for (const r of gone) keep.delete(r.file);
    let files = 0, bytes = 0;
    for (const f of fs.readdirSync(IMG_DIR)) {
      const full = path.join(IMG_DIR, f), st = fs.statSync(full);
      if (keep.has(AR.baseName(f)) || st.mtimeMs > cut) continue;
      files++; bytes += st.size; if (!dryRun) fs.rmSync(full, { force: true });
    }
    return { pictures: gone.length, files, bytes };
  }
  function imageStats() {
    let files = 0, bytes = 0; for (const f of fs.readdirSync(IMG_DIR)) { if (f.endsWith('.tmp') || f.includes('.plain-')) continue; files++; bytes += fs.statSync(path.join(IMG_DIR, f)).size; }
    const teams = q("SELECT t.id, t.name, COUNT(*) n, SUM(i.size) bytes FROM note_images i JOIN teams t ON t.id=i.scope_id WHERE i.scope='team' GROUP BY t.id ORDER BY bytes DESC").all();
    const oo = q("SELECT COUNT(*) n, COALESCE(SUM(size),0) bytes FROM note_images WHERE scope='oneone'").get();   // 1x1s: totals only, no names
    const toOptimize = q("SELECT COUNT(*) n, COALESCE(SUM(size),0) bytes FROM note_images WHERE scope='team' AND mime IN ('image/png','image/jpeg')").get();
    return { files, bytes, teams, oneones: oo, toOptimize, unused: cleanupImages(7, true) };
  }
  const imgIn = (body) => {
    const m = String(body.data || '').match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/); if (!m) bad('Add a PNG, JPEG, WebP or GIF picture.');
    const buf = Buffer.from(m[2], 'base64'); if (buf.length > 3.5e6) bad('That picture is too large (3.5 MB max).');
    const h = buf.subarray(0, 12).toString('hex');
    const mime = h.startsWith('89504e47') ? 'image/png' : h.startsWith('ffd8ff') ? 'image/jpeg' : h.startsWith('47494638') ? 'image/gif' : (h.startsWith('52494646') && buf.subarray(8, 12).toString() === 'WEBP') ? 'image/webp' : null;
    if (!mime) bad('That file isn\u2019t a supported picture.'); return { buf, mime };
  };
  const imgOut = (res, row) => {
    if (!row) throw new HttpError(404, 'Picture not found.');
    const head = { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' };
    if (row.file) {
      const size = AR.sizeOf(IMG_DIR, row.file); if (size == null) throw new HttpError(404, 'Picture not found.');
      const src = AR.open(IMG_DIR, row.file); res.writeHead(200, { ...head, 'Content-Length': size }); src.on('error', () => res.destroy()); return src.pipe(res);
    }
    res.writeHead(200, { ...head, 'Content-Length': row.data.length }); res.end(Buffer.from(row.data));   // not moved to a file yet
  };
  route('POST', '/api/teams/:id/images', ({ user, params, body }) => {
    const a = need(user, params.id, 'write'), { buf, mime } = imgIn(body);
    return { url: '/api/teams/' + a.team.id + '/images/' + saveImg('team', a.team.id, buf, mime, user.id) };
  });
  route('GET', '/api/teams/:id/images/:iid', { raw: true }, ({ user, params, res }) => {
    const a = need(user, params.id, 'read');
    imgOut(res, q("SELECT mime, file, data FROM note_images WHERE id=? AND scope='team' AND scope_id=?").get(+params.iid, a.team.id));
  });
  route('POST', '/api/oneones/:id/images', ({ user, params, body }) => {
    const t = threadFor(user, params.id); if (!canWriteDay(user, t)) deny();
    const { buf, mime } = imgIn(body);
    return { url: '/api/oneones/' + t.id + '/images/' + saveImg('oneone', t.id, buf, mime, user.id) };
  });
  // ---------- call recordings in a 1x1 ----------
  // The manager (or a shadow the agent let in) attaches an audio file to the day's notes; it plays right in the 1x1 for
  // exactly the people who can read that 1x1: the agent, the manager, the director, never an admin. Stored next to the
  // pictures (note_images, scope 'oneone'), so it follows the 1x1 when the agent moves and is cleaned up once nothing
  // links to it. Kept 90 days (pruneAudio). Not in backups.
  const AUDIO_MAX = 50 * 1024 * 1024;
  const audioType = (b) => { const h = b.subarray(0, 4).toString('hex'), s = (x, y) => b.subarray(x, y).toString('latin1');
    return s(0, 3) === 'ID3' || /^fff[23ab]/.test(h) ? 'audio/mpeg' : s(4, 8) === 'ftyp' ? 'audio/mp4' : s(0, 4) === 'OggS' ? 'audio/ogg' : s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE' ? 'audio/wav' : null; };
  route('POST', '/api/oneones/:id/audio', { stream: true }, async ({ user, params, req }) => {
    const t = threadFor(user, params.id); if (!canWriteDay(user, t)) deny();
    if (+req.headers['content-length'] > AUDIO_MAX) throw new HttpError(413, 'That recording is larger than 50 MB, the most one can be.');
    const buf = await new Promise((ok, no) => { const parts = []; let n = 0;
      req.on('data', (c) => { n += c.length; if (n > AUDIO_MAX) { req.destroy(); return no(new HttpError(413, 'That recording is larger than 50 MB, the most one can be.')); } parts.push(c); });
      req.on('end', () => ok(Buffer.concat(parts))); req.on('error', no); });
    const mime = audioType(buf); if (!mime) bad('Choose an audio file: .mp3, .m4a, .wav or .ogg.');
    return { url: '/api/oneones/' + t.id + '/audio/' + saveImg('oneone', t.id, buf, mime, user.id) };
  });
  route('GET', '/api/oneones/:id/audio/:aid', { raw: true }, ({ user, params, req, res }) => {
    const t = threadFor(user, params.id), row = q("SELECT mime, file FROM note_images WHERE id=? AND scope='oneone' AND scope_id=? AND mime LIKE 'audio/%'").get(+params.aid, t.id);
    const size = row && row.file ? AR.sizeOf(IMG_DIR, row.file) : null; if (size == null) throw new HttpError(404, 'Recording not found.'); const st = { size };
    const head = { 'Content-Type': row.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes', 'Content-Security-Policy': "default-src 'none'; sandbox" };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {   // skipping around in the recording
      const a = m[1] ? +m[1] : st.size - +m[2], b = Math.min(m[1] && m[2] ? +m[2] : st.size - 1, st.size - 1);
      if (!(a >= 0 && a <= b)) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      const part = AR.open(IMG_DIR, row.file, { start: a, end: b }); res.writeHead(206, { ...head, 'Content-Range': 'bytes ' + a + '-' + b + '/' + st.size, 'Content-Length': b - a + 1 }); part.on('error', () => res.destroy()); return part.pipe(res);
    }
    const src = AR.open(IMG_DIR, row.file); res.writeHead(200, { ...head, 'Content-Length': st.size }); src.on('error', () => res.destroy()); src.pipe(res);
  });
  route('GET', '/api/oneones/:id/images/:iid', { raw: true }, ({ user, params, res }) => {
    const t = threadFor(user, params.id);
    imgOut(res, q("SELECT mime, file, data FROM note_images WHERE id=? AND scope='oneone' AND scope_id=?").get(+params.iid, t.id));
  });
  route('GET', '/api/admin/images', ({ user }) => {
    if (user.role !== 'admin') deny();
    return { images: q("SELECT id, scope_id AS team, mime, size FROM note_images WHERE scope='team' AND mime IN ('image/png','image/jpeg') ORDER BY size DESC").all() };
  });
  route('POST', '/api/admin/images/:id/replace', ({ user, params, body }) => {
    if (user.role !== 'admin') deny();
    const row = q("SELECT * FROM note_images WHERE id=? AND scope='team'").get(+params.id); if (!row) deny();
    const { buf, mime } = imgIn(body); if (buf.length >= (row.size || Infinity)) return { kept: true, size: row.size };
    const { sha, file } = writeImgFile(buf, mime);
    q('UPDATE note_images SET mime=?, file=?, size=?, sha=? WHERE id=?').run(mime, file, buf.length, sha, row.id);   // same address, smaller file; the old file goes at the next cleanup
    return { kept: false, before: row.size, size: buf.length };
  });
  // note takers (managers pick agents on the team)
  route('PUT', '/api/teams/:id/note-takers', ({ user, params, body }) => {
    const a = need(user, params.id, 'manage'), t = a.team, mem = new Set(members(t.id).map((m) => m.id));
    const want = (Array.isArray(body.userIds) ? body.userIds : []).map(Number).filter((id) => mem.has(id));
    q('DELETE FROM team_note_takers WHERE team_id=?').run(t.id);
    for (const id of want) q('INSERT INTO team_note_takers(team_id,user_id,granted_by,granted_at) VALUES(?,?,?,?)').run(t.id, id, user.id, now());
    audit(user.id, 'team.note_takers_changed', { team: t.id, detail: { count: want.length } });
    return { takers: want };
  });
  // reminders that expire (managers and note takers)
  route('POST', '/api/teams/:id/reminders', ({ user, params, body }) => {
    const a = need(user, params.id, 'write'), c = sanitize(body.html, new Set(members(a.team.id).map((m) => m.id)));
    if (!c.text) bad('Write the reminder.'); if (c.html.length > 5000) bad('Keep reminders short.');
    const repeat = ['', 'weekdays', 'w0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6'].includes(body.repeat || '') ? body.repeat || '' : bad('Pick how often it repeats.');
    const until = repeat && !body.until ? NO_END : body.until;
    if (!isDate(until) || until < localToday()) bad('Choose when it should disappear (today or later).');
    const r = q('INSERT INTO team_reminders(team_id,html,until,repeat,created_by,created_at) VALUES(?,?,?,?,?,?)').run(a.team.id, c.html, until, repeat, user.id, now());
    audit(user.id, 'team.reminder_added', { team: a.team.id, detail: { until: body.until } });
    return { id: r.lastInsertRowid };
  });
  route('DELETE', '/api/teams/:id/reminders/:rid', ({ user, params }) => {
    const a = need(user, params.id, 'write'), r = q('SELECT * FROM team_reminders WHERE id=? AND team_id=?').get(+params.rid, a.team.id) || deny();
    if (!a.manage && r.created_by !== user.id) deny();
    q('DELETE FROM team_reminders WHERE id=?').run(r.id); return { ok: true };
  });

  // ---------- 1x1 notes: private between one manager and one agent ----------
  db.exec(`
  CREATE TABLE IF NOT EXISTS oneone_threads(id INTEGER PRIMARY KEY, manager_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, UNIQUE(manager_id, agent_id));
  CREATE TABLE IF NOT EXISTS oneone_entries(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES oneone_threads(id) ON DELETE CASCADE, date TEXT NOT NULL,
    html TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, contributors TEXT NOT NULL DEFAULT '[]',
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL, UNIQUE(thread_id, date));
  CREATE TABLE IF NOT EXISTS oneone_seen(entry_id INTEGER NOT NULL REFERENCES oneone_entries(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, version INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(entry_id, user_id));
  `);
  db.exec('CREATE INDEX IF NOT EXISTS oneone_threads_agent ON oneone_threads(agent_id)');
  if (!q('PRAGMA table_info(oneone_entries)').all().some((c) => c.name === 'handed_at')) db.exec('ALTER TABLE oneone_entries ADD COLUMN handed_at INTEGER');   // written before the agent moved teams: read-only from then on (see ooHandover)
  if (!q('PRAGMA table_info(oneone_threads)').all().some((c) => c.name === 'skip_week')) db.exec('ALTER TABLE oneone_threads ADD COLUMN skip_week TEXT');   // Monday of a week the manager chose to skip
  if (!q('PRAGMA table_info(oneone_threads)').all().some((c) => c.name === 'rhythm')) db.exec('ALTER TABLE oneone_threads ADD COLUMN rhythm TEXT');   // how often they meet: week (or empty), 2weeks, month. The manager's only.
  // follow-ups: things to come back to, kept at the top of the 1x1 until the manager ticks them off (never in the audit log)
  db.exec(`CREATE TABLE IF NOT EXISTS oneone_followups(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES oneone_threads(id) ON DELETE CASCADE, text TEXT NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL, done_at INTEGER, done_by INTEGER, deleted_at INTEGER);
  CREATE INDEX IF NOT EXISTS oneone_followups_thread ON oneone_followups(thread_id);`);
  // a director's 1x1 with a manager (Nov 16): the manager keeps their own notes on each session (prep before, a response after),
  // one per date, and can edit them any time. Only the two of them see them; never admins. seen_v: the version the director has read.
  db.exec(`CREATE TABLE IF NOT EXISTS oneone_mgrnotes(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES oneone_threads(id) ON DELETE CASCADE, date TEXT NOT NULL,
    html TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, seen_v INTEGER NOT NULL DEFAULT 0, updated_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(thread_id, date))`);
  // agents a manager may start 1x1s with: people with a sign-in on teams the manager can manage
  // who someone can hold 1x1s with: a manager, the agents on their teams; a director, the managers of their teams
  function myAgents(user) {
    if (user.role === 'director') return q(`SELECT DISTINCT u.id, u.name, u.username, (SELECT group_concat(name, ', ') FROM teams WHERE owner_id=u.id AND director_id=?) AS team FROM teams t JOIN users u ON u.id=t.owner_id AND u.disabled=0 AND u.id<>? WHERE t.director_id=? ORDER BY u.name`).all(user.id, user.id, user.id);
    if (user.role !== 'manager') return [];
    const teams = visibleTeams(user).filter((t) => t.level === 'owner');   // never through a share
    // the agents on the teams they run: their own (home team) first, then cross-trained agents on it as an extra team (`cross`, with their home team's name)
    const out = []; for (const t of teams) for (const m of q(`SELECT u.id, u.name, u.username, tm.name AS team, tp.home AS isHome, h.name AS homeTeam FROM team_people tp JOIN people p ON p.id=tp.person_id AND p.deleted=0
      JOIN users u ON u.person_id=p.id AND u.disabled=0 JOIN teams tm ON tm.id=tp.team_id JOIN teams h ON h.id=p.team_id WHERE tp.team_id=? AND (tp.home=1 OR u.role='agent') ORDER BY tp.home DESC`).all(t.id)) {
      if (m.id === user.id) continue;
      const have = out.find((o) => o.id === m.id);
      if (!have) out.push({ id: m.id, name: m.name, username: m.username, team: m.team, cross: !m.isHome, home: m.isHome ? null : m.homeTeam });
      else if (m.isHome && have.cross) Object.assign(have, { team: m.team, cross: false, home: null });   // on one of my teams as their home team: not cross-trained for me
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  // the agent's director: the director of the team the agent is on now
  const directorOf = (agentId) => { const r = q('SELECT t.director_id FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 JOIN teams t ON t.id=p.team_id WHERE u.id=?').get(agentId); return r ? r.director_id : null; };
  // an agent's own earlier 1x1s, kept after a move to another department: manager_id is the agent. Only they read it; nobody writes.
  const isArchive = (t) => t.manager_id === t.agent_id;
  const isDirectorFor = (user, t) => user.role === 'director' && !isArchive(t) && t.manager_id !== user.id && t.agent_id !== user.id && directorOf(t.agent_id) === user.id;
  // only the two people, plus the agent's director; never admins or anyone else
  // ----- Manager shadow: a teammate lets a shadow help with their 1x1s (decided Nov 12: the one widening of the 1x1 rule, and only
  // by the agent's own choice). Offered only while the manager has 1x1s on for that shadow; the grant is for one thread (the agent's
  // 1x1 with the manager the shadow is shadowing), lasts the time the agent picked, and the agent can stop it any time. While it
  // lasts the shadow reads and writes that thread's entries and follow-ups; their entries are labeled. Never admins.
  db.exec(`CREATE TABLE IF NOT EXISTS oneone_grants(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES oneone_threads(id) ON DELETE CASCADE, shadow_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    granted_by INTEGER NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, stopped_at INTEGER);
    CREATE INDEX IF NOT EXISTS oneone_grants_thread ON oneone_grants(thread_id, shadow_id);`);
  const homeOf = (uid) => (q('SELECT p.team_id FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 WHERE u.id=?').get(uid) || {}).team_id || null;
  // a shadow this thread can be opened to: on the agent's home team, shadowing that team's manager (the thread's manager), with 1x1s on
  function shadowOk(shadow, t) {
    if (!SH || !shadow || shadow.role !== 'agent' || shadow.disabled || shadow.id === t.agent_id) return false;
    const team = homeOf(t.agent_id); if (!team || homeOf(shadow.id) !== team) return false;
    const tm = q('SELECT owner_id FROM teams WHERE id=?').get(team); if (!tm || tm.owner_id !== t.manager_id) return false;
    return SH.can(shadow, team, 'oneones', 'write');
  }
  const liveGrant = (threadId, shadowId) => q('SELECT * FROM oneone_grants WHERE thread_id=? AND shadow_id=? AND stopped_at IS NULL AND ends_at>? ORDER BY id DESC LIMIT 1').get(threadId, shadowId, now());
  const shadowGrant = (user, t) => (user.role === 'agent' && t.agent_id !== user.id ? (() => { const g = liveGrant(t.id, user.id); return g && shadowOk(user, t) ? g : null; })() : null);
  // A held 1x1 (decided Nov 18): the agent moved inside the department to a team that has no manager yet. The manager who wrote
  // it no longer sees it and nobody writes in it; the agent (and the director) still read it. held_dept is that department.
  // As soon as the agent's home team in that department has a manager, it's handed to them like any move (earlier days
  // read-only); if that manager is the one who wrote it, it's simply theirs again. If the agent ends up in another
  // department instead, it becomes the agent's own Earlier 1x1s. heldSweep() settles this before anyone opens a 1x1.
  if (!q('PRAGMA table_info(oneone_threads)').all().some((c) => c.name === 'held_dept')) db.exec('ALTER TABLE oneone_threads ADD COLUMN held_dept INTEGER');
  const isHeld = (t) => t.held_dept != null;
  function heldSettle(t, T) {   // T: the agent's home team now. Returns what Undo needs, or null when nothing changed.
    if (!T) return null;
    if ((T.department_id == null ? null : T.department_id) !== t.held_dept) return { oo: ooHandover(t.agent_id, t.manager_id, t.agent_id) };
    if (!T.owner_id) return null;
    if (T.owner_id === t.manager_id) { q('UPDATE oneone_threads SET held_dept=NULL WHERE id=?').run(t.id); return { held: { id: t.id, was: t.held_dept } }; }
    return { oo: ooHandover(t.agent_id, t.manager_id, T.owner_id) };
  }
  function heldSweep() {
    const rows = q('SELECT * FROM oneone_threads WHERE held_dept IS NOT NULL').all(); if (!rows.length) return;
    const run = () => { for (const t of rows) { const home = homeOf(t.agent_id); heldSettle(t, home ? q('SELECT * FROM teams WHERE id=?').get(home) : null); } };
    if (db.isTransaction) run(); else tx2(run);
  }
  const threadFor = (user, id) => { if (user.role === 'admin') deny(); heldSweep(); const t = q('SELECT * FROM oneone_threads WHERE id=?').get(+id); if (!t || (isHeld(t) && t.manager_id === user.id) || (t.manager_id !== user.id && t.agent_id !== user.id && !isDirectorFor(user, t) && !shadowGrant(user, t))) deny(); return t; };
  const personalThreads = (user) => user.role === 'admin' ? [] : (heldSweep(), q('SELECT * FROM oneone_threads WHERE (manager_id=? AND held_dept IS NULL) OR agent_id=?').all(user.id, user.id))
    .concat(user.role === 'agent' ? q('SELECT DISTINCT t.* FROM oneone_grants g JOIN oneone_threads t ON t.id=g.thread_id WHERE g.shadow_id=? AND g.stopped_at IS NULL AND g.ends_at>?').all(user.id, now()).filter((t) => shadowGrant(user, t)) : []);
  const canWriteThread = (user, t) => t.manager_id === user.id && !isArchive(t) && !isHeld(t);   // only the manager writes; the agent and the director read
  const canWriteDay = (user, t) => !isHeld(t) && ((t.manager_id === user.id && !isArchive(t)) || !!shadowGrant(user, t));
  const HANDED = 'These notes are from before the move to this team, so they can’t be changed.';   // the day's entry and follow-ups: also a shadow the agent let in
  // a director's 1x1 with one of their managers: the manager adds their own notes to each session and works the follow-ups too.
  // Never manager/agent 1x1s, and never a level above directors.
  const roleOf = (uid) => (q('SELECT role FROM users WHERE id=?').get(uid) || {}).role;
  const isPeer = (t) => roleOf(t.manager_id) === 'director' && roleOf(t.agent_id) === 'manager';
  const peerManager = (user, t) => t.agent_id === user.id && isPeer(t);
  const canFollow = (user, t) => canWriteDay(user, t) || peerManager(user, t);   // add, tick off and change follow-ups
  // CARE reviews: a scored call or email review that sits in a day of an agent's 1x1 (care.js)
  const CARE = require('./care.js')({ ...x, threadFor, canWriteDay, isPeer, isDirectorFor, homeOf, nameOf, json, localToday });
  // the agent's own words: topics for the next 1x1, one entry per day, a response to a CARE review (oneone-agent.js)
  const AG = require('./oneone-agent.js')({ ...x, threadFor, isArchive, isPeer, isHeld, localDay, localToday, careFor: (t, u) => CARE.forThread(t, u) });
  // each day's entry from the agent rides with that day; a day with only the agent's words shows too (not in a search)
  function withAgent(t, user, entries, sq) {
    const A = AG.forThread(t, user); let added = false; const byDate = new Map(entries.map((e) => [e.date, e]));
    for (const [d, a] of A.days) { const e = byDate.get(d); if (e) { if (a.day) e.agent = a.day; if (a.care) e.agentCare = a.care; }
      else if (!sq) { const o = { id: null, date: d, html: '', contributors: [], ...(a.day ? { agent: a.day } : {}), ...(a.care ? { agentCare: a.care } : {}) }; entries.push(o); byDate.set(d, o); added = true; } }
    if (added) entries.sort((a, b) => b.date.localeCompare(a.date));
    return A.next;
  }
  const notesOut = (n, user) => (n && n.html ? { id: n.id, html: n.html, version: n.version, updated_at: n.updated_at, unseen: user.id !== undefined && roleOf(user.id) === 'director' && n.seen_v < n.version, seen: n.seen_v >= n.version } : null);
  const mgrUnread = (t, user) => (t.manager_id === user.id && isPeer(t) ? q("SELECT COUNT(*) c FROM oneone_mgrnotes WHERE thread_id=? AND html<>'' AND seen_v<version").get(t.id).c : 0);
  const openFollowups = (threadId) => q('SELECT COUNT(*) c FROM oneone_followups WHERE thread_id=? AND done_at IS NULL AND deleted_at IS NULL').get(threadId).c;
  // open ones, then the last 30 days of ticked-off ones
  const followupsOf = (threadId) => { const t = q('SELECT * FROM oneone_threads WHERE id=?').get(threadId), peer = !!t && isPeer(t);
    return q('SELECT id, text, created_at, created_by, done_at FROM oneone_followups WHERE thread_id=? AND deleted_at IS NULL AND (done_at IS NULL OR done_at>?) ORDER BY done_at IS NOT NULL, COALESCE(done_at, 0) DESC, created_at, id').all(threadId, now() - 30 * 86400e3)
      .map((f) => ({ id: f.id, text: f.text, at: f.created_at, done: f.done_at || null, ...(peer ? { by: f.created_by ? nameOf(f.created_by) : null, mine: f.created_by === t.agent_id ? 'manager' : 'director' } : {}) })); };
  // the last day a 1x1 was held: the latest day with notes, or with a finished CARE review (decided Nov 18: saving a CARE
  // review counts as holding the 1x1, even with no notes that day). Feeds "1x1 due" on Home, the lists and the director's view.
  const lastHeld = (id) => { const e = q("SELECT MAX(date) d FROM oneone_entries WHERE thread_id=? AND html<>''").get(id).d, c = q("SELECT MAX(date) d FROM care_reviews WHERE thread_id=? AND state='done' AND removed_at IS NULL").get(id).d; return e && c ? (e > c ? e : c) : e || c || null; };
  const lastRow = (id) => { const d = lastHeld(id); return d ? { date: d } : undefined; };
  // ---------- 1x1 rhythm (decided Nov 22): how often a manager meets each agent, and whether a 1x1 is due. For the manager only;
  // the agent sees nothing new. Weekly is the default and works as before (due each week until held or skipped). Every two
  // weeks or every month: the next one is due in the week that falls 14 days or a month after the last one held, and is overdue
  // once that week has passed. Never held: due now.
  const RHYTHMS = ['week', '2weeks', 'month'];
  const dstr = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const monOf = (s) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dstr(d); };
  function ooDue(t, last) {
    const rh = RHYTHMS.includes(t.rhythm) ? t.rhythm : 'week', today = localToday(), wk = monOf(today);
    if (!last) return { rhythm: rh, state: t.skip_week === wk ? 'skipped' : 'due', next: null };
    if (rh === 'week') {
      const prev = (() => { const d = new Date(wk + 'T12:00:00'); d.setDate(d.getDate() - 7); return dstr(d); })();
      return { rhythm: rh, next: null, state: last >= wk ? 'done' : t.skip_week === wk ? 'skipped' : last < prev ? 'overdue' : 'due' };
    }
    const n = new Date(last + 'T12:00:00'); if (rh === '2weeks') n.setDate(n.getDate() + 14); else { const day = n.getDate(); n.setDate(1); n.setMonth(n.getMonth() + 1); n.setDate(Math.min(day, new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate())); }
    const next = dstr(n), nwk = monOf(next);
    if (last >= wk) return { rhythm: rh, next, state: 'done' };
    if (wk < nwk) return { rhythm: rh, next, state: 'later' };
    if (t.skip_week === wk) return { rhythm: rh, next, state: 'skipped' };
    return { rhythm: rh, next, state: nwk === wk ? 'due' : 'overdue' };
  }
  function threadSummary(t, user) {
    if (isArchive(t)) { const last = q("SELECT date FROM oneone_entries WHERE thread_id=? AND html<>'' ORDER BY date DESC LIMIT 1").get(t.id); return { id: t.id, role: 'agent', archive: true, with: { id: 0, name: 'Earlier 1x1s', username: '', role: 'manager' }, last: last ? last.date : null, unread: 0, followups: 0 }; }
    if (isDirectorFor(user, t)) {   // a director looking in: shown as the agent's 1x1 with their manager
      const ag = q('SELECT id, name, username FROM users WHERE id=?').get(t.agent_id), mg = q('SELECT id, name, username FROM users WHERE id=?').get(t.manager_id);
      const last = lastRow(t.id);
      const pid = (q('SELECT person_id FROM users WHERE id=?').get(t.agent_id) || {}).person_id || null;
      return { id: t.id, role: 'director', with: ag, manager: mg, personId: pid, last: last ? last.date : null, unread: 0, followups: openFollowups(t.id), ...(isHeld(t) ? { held: true } : {}) };
    }
    if (t.manager_id !== user.id && t.agent_id !== user.id) {   // a shadow the agent let in: shown as the agent's 1x1, with when it ends
      const ag = q('SELECT id, name, username, role FROM users WHERE id=?').get(t.agent_id), g = shadowGrant(user, t), last = lastRow(t.id);
      const unread = q(`SELECT COUNT(*) c FROM oneone_entries e LEFT JOIN oneone_seen s ON s.entry_id=e.id AND s.user_id=? WHERE e.thread_id=? AND e.html<>'' AND e.updated_by<>? AND (s.version IS NULL OR s.version<e.version)`).get(user.id, t.id, user.id).c;
      return { id: t.id, role: 'shadow', with: ag, manager: q('SELECT id, name FROM users WHERE id=?').get(t.manager_id), last: last ? last.date : null, unread, followups: openFollowups(t.id), until: g ? g.ends_at : null };
    }
    const other = q('SELECT id, name, username, role FROM users WHERE id=?').get(t.manager_id === user.id ? t.agent_id : t.manager_id);
    const last = lastRow(t.id);
    const unread = q(`SELECT COUNT(*) c FROM oneone_entries e LEFT JOIN oneone_seen s ON s.entry_id=e.id AND s.user_id=? WHERE e.thread_id=? AND e.html<>'' AND e.updated_by<>? AND (s.version IS NULL OR s.version<e.version)`).get(user.id, t.id, user.id).c;
    const prep = t.manager_id === user.id && last ? q("SELECT text FROM oneone_entries WHERE thread_id=? AND date=?").get(t.id, last.date) : null;
    const peer = isPeer(t), mlast = peer ? (q("SELECT date FROM oneone_mgrnotes WHERE thread_id=? AND html<>'' ORDER BY date DESC LIMIT 1").get(t.id) || {}).date : null;
    return { id: t.id, role: t.manager_id === user.id ? 'manager' : 'agent', peer, with: other, last: [last ? last.date : null, mlast].filter(Boolean).sort().pop() || null, unread: unread + mgrUnread(t, user) + (t.manager_id === user.id ? AG.unseen(t) : 0), followups: openFollowups(t.id), ...(t.manager_id === user.id && !peer ? { goalsDue: goalsDue(t.id) } : {}), skipWeek: t.manager_id === user.id ? t.skip_week || null : undefined, due: t.manager_id === user.id ? ooDue(t, [last ? last.date : null, mlast].filter(Boolean).sort().pop() || null) : undefined, lastText: prep ? String(prep.text || '').replace(/\s*\n+\s*/g, ' · ').replace(/[ \t]+/g, ' ').trim().slice(0, 220) : undefined };
  }
  function oneoneUnread(user) { return personalThreads(user).reduce((n, t) => n + threadSummary(t, user).unread, 0); }
  route('GET', '/api/oneones', ({ user }) => ({
    threads: personalThreads(user).map((t) => threadSummary(t, user)).sort((a, b) => (b.last || '').localeCompare(a.last || '') || a.with.name.localeCompare(b.with.name)),
    canStart: myAgents(user).map((a) => ({ id: a.id, name: a.name, username: a.username, team: a.team, cross: !!a.cross, home: a.home || null })),
  }));
  // An agent's own 1x1s as one line: every manager who holds 1x1s with them (their home team's and any extra team's), newest
  // first, each entry tagged with who wrote it. Only their own threads, so nothing here that the single-thread pages wouldn't show.
  route('GET', '/api/oneones/mine', ({ user, url }) => {
    if (user.role === 'admin') deny();
    const sq = (url.searchParams.get('q') || '').trim().slice(0, 100), like = '%' + sq.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const mineTeams = user.person_id ? personTeams(user.person_id) : [];
    const threads = q('SELECT * FROM oneone_threads WHERE agent_id=?').all(user.id).map((t) => {
      const m = isArchive(t) ? { id: 0, name: 'Earlier 1x1s', role: 'manager' } : q('SELECT id, name, username, role FROM users WHERE id=?').get(t.manager_id) || { id: t.manager_id, name: 'Someone', role: 'manager' };
      const teams = mineTeams.length ? q('SELECT id, name FROM teams WHERE owner_id=? AND id IN (' + mineTeams.map(() => '?').join(',') + ') ORDER BY name COLLATE NOCASE').all(m.id, ...mineTeams) : [];
      return { t, sum: threadSummary(t, user), with: m, team: teams.map((x) => x.name).join(', '), home: teams.some((x) => x.id === mineTeams[0]) };
    });
    const entries = [];
    for (const x of threads) for (const e of (sq ? q("SELECT * FROM oneone_entries WHERE thread_id=? AND html<>'' AND text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT 60").all(x.t.id, like) : q("SELECT * FROM oneone_entries WHERE thread_id=? AND html<>'' ORDER BY date DESC LIMIT 60").all(x.t.id)))
      entries.push({ ...entryOut(e, user), thread: x.t.id });
    for (const x of threads) for (const [d, r] of CARE.forThread(x.t, user)) {   // each day's CARE review rides with its notes; a day with only a review shows too
      const e = entries.find((y) => y.thread === x.t.id && y.date === d);
      if (e) e.care = r; else if (!sq) entries.push({ id: null, date: d, html: '', contributors: [], updated_at: r.at, thread: x.t.id, care: r });
    }
    for (const x of threads) {   // the agent's own words on each day, and topics still waiting for the next 1x1
      const mine = entries.filter((e) => e.thread === x.t.id), before = mine.length; x.next = withAgent(x.t, user, mine, sq);
      for (const e of mine.slice(before)) { e.thread = x.t.id; e.updated_at = (e.agent || e.agentCare).at; entries.push(e); }
    }
    entries.sort((a, b) => b.date.localeCompare(a.date) || b.updated_at - a.updated_at);
    return { today: localToday(), threads: threads.map((x) => ({ id: x.t.id, with: x.with, ...(isArchive(x.t) ? { archive: true } : {}), ...(isHeld(x.t) ? { held: true } : {}),   // held: waiting for the new team to get a manager
       team: x.team, home: x.home, last: x.sum.last, unread: x.sum.unread, followups: isArchive(x.t) ? [] : followupsOf(x.t.id), goals: isPeer(x.t) ? [] : goalsOf(x.t.id, user), care: isArchive(x.t) ? null : CARE.monthOf(x.t, user), next: x.next, canAgent: !isArchive(x.t) && !isPeer(x.t) && !isHeld(x.t) })).sort((a, b) => (b.home - a.home) || a.with.name.localeCompare(b.with.name)),
      entries: entries.slice(0, 120) };
  });
  // A director's 1x1 tab, nested so a big department stays short: each team, its manager (the director's own 1x1 with them) and,
  // one level in, that manager's 1x1s with the team's agents (read-only for the director, as always).
  route('GET', '/api/director/oneones', ({ user }) => {
    if (user.role !== 'director') deny();
    const today = localToday(), d0 = new Date(today + 'T12:00:00'), wk = (() => { const d = new Date(d0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); })();
    const lastOf = (id) => lastHeld(id);
    const teams = visibleTeams(user).filter((t) => t.level === 'director').map((t) => {
      const row = q('SELECT owner_id FROM teams WHERE id=?').get(t.id), mgr = row && row.owner_id && row.owner_id !== user.id ? q('SELECT id, name FROM users WHERE id=? AND disabled=0').get(row.owner_id) : null;
      const mine = mgr ? q('SELECT * FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(user.id, mgr.id) : null;
      const agents = q(`SELECT u.id, u.name, tp.home AS isHome, h.name AS homeTeam FROM team_people tp JOIN people p ON p.id=tp.person_id AND p.deleted=0 JOIN users u ON u.person_id=p.id AND u.disabled=0 AND u.role='agent'
        JOIN teams h ON h.id=p.team_id WHERE tp.team_id=? ORDER BY tp.home DESC, u.name COLLATE NOCASE`).all(t.id).map((a) => {
        const th = mgr ? q('SELECT * FROM oneone_threads WHERE agent_id=? AND manager_id=?').get(a.id, mgr.id) : null, ok = th && isDirectorFor(user, th), last = ok ? lastOf(th.id) : null;
        return { id: a.id, name: a.name, cross: !a.isHome, home: a.isHome ? null : a.homeTeam, threadId: ok ? th.id : null, last, followups: ok ? openFollowups(th.id) : 0, status: !ok ? 'none' : last && last >= wk ? 'done' : th.skip_week === wk ? 'skipped' : 'due' };
      });
      return { id: t.id, name: t.name, manager: mgr, mine: mine ? { id: mine.id, last: lastOf(mine.id), followups: openFollowups(mine.id), status: lastOf(mine.id) && lastOf(mine.id) >= wk ? 'done' : mine.skip_week === wk ? 'skipped' : 'due' } : null, agents };
    });
    return { week: wk, today, teams: teams.sort((a, b) => a.name.localeCompare(b.name)) };
  });
  // a director's view of how their teams are keeping up: this week's 1x1s (done / skipped / due) and team notes
  route('GET', '/api/director/status', ({ user }) => {
    if (user.role !== 'director') deny();
    const today = localToday(), d0 = new Date(today + 'T12:00:00'), wk = (() => { const d = new Date(d0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); })();
    let workdays = 0; for (const d = new Date(wk + 'T12:00:00'); d <= d0; d.setDate(d.getDate() + 1)) if (d.getDay() > 0 && d.getDay() < 6) workdays++;
    const teams = visibleTeams(user).filter((t) => t.level === 'director').map((t) => {
      const agents = q(`SELECT u.id, u.name, p.id AS person_id FROM people p JOIN users u ON u.person_id=p.id AND u.disabled=0 AND u.role='agent' WHERE p.team_id=? AND p.deleted=0 ORDER BY u.name`).all(t.id).map((a) => {
        const th = q('SELECT * FROM oneone_threads WHERE agent_id=? AND manager_id<>? ORDER BY (manager_id=?) DESC, id DESC').get(a.id, user.id, t.owner_id || 0);
        const last = th ? lastHeld(th.id) : null;
        const status = !th ? 'none' : last && last >= wk ? 'done' : th.skip_week === wk ? 'skipped' : 'due';
        return { id: a.id, name: a.name, personId: a.person_id, threadId: th ? th.id : null, last, status };
      });
      const days = q("SELECT COUNT(DISTINCT date) n FROM team_notes WHERE team_id=? AND date BETWEEN ? AND ? AND html<>''").get(t.id, wk, today).n;
      const todayDone = !!q("SELECT 1 FROM team_notes WHERE team_id=? AND date=? AND html<>''").get(t.id, today);
      const n = (k) => agents.filter((a) => a.status === k).length;
      return { id: t.id, name: t.name, oo: { done: n('done'), skipped: n('skipped'), due: n('due'), none: n('none'), agents }, notes: { today: todayDone, days, of: workdays } };
    });
    return { week: wk, today, teams };
  });
  route('GET', '/api/oneones/with/:uid', ({ user, params }) => {
    if (user.role === 'admin') return { threads: [] };
    heldSweep(); const rows = q('SELECT * FROM oneone_threads WHERE agent_id=?').all(+params.uid).filter((t) => (t.manager_id === user.id && !isHeld(t)) || isDirectorFor(user, t));
    return { threads: rows.map((t) => threadSummary(t, user)) };
  });
  route('POST', '/api/oneones', ({ user, body }) => {
    const agent = myAgents(user).find((a) => a.id === +body.agentId); if (!agent) bad(user.role === 'director' ? 'Directors hold 1x1s with the managers of their teams.' : 'Choose someone on a team you manage.');
    q('INSERT OR IGNORE INTO oneone_threads(manager_id,agent_id,created_at) VALUES(?,?,?)').run(user.id, agent.id, now());
    const t = q('SELECT * FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(user.id, agent.id);
    audit(user.id, 'oneone.started');   // no names: who has 1x1s with whom stays between them
    return { id: t.id };
  });
  const entryOut = (e, user) => { const s = q('SELECT version FROM oneone_seen WHERE entry_id=? AND user_id=?').get(e.id, user.id);
    const shadows = SH ? SH.markedNames('oo', e.id) : [];
    return { id: e.id, date: e.date, ...(e.handed_at ? { handed: true } : {}), html: e.html, version: e.version, history: VERS.count('oneone', e.id), updated_at: e.updated_at, updated_by: e.updated_by ? nameOf(e.updated_by) : null, contributors: json(e.contributors, []).map(nameOf), ...(shadows.length ? { shadows } : {}),
      unseen: e.updated_by !== user.id && (!s || s.version < e.version), otherSeen: !!q('SELECT 1 FROM oneone_seen s JOIN oneone_entries x ON x.id=s.entry_id JOIN oneone_threads t ON t.id=x.thread_id WHERE s.entry_id=? AND s.user_id<>? AND s.user_id IN (t.manager_id, t.agent_id) AND s.version>=?').get(e.id, user.id, e.version) }; };   // a director reading doesn't count as seen
  route('GET', '/api/oneones/:id', ({ user, params, url }) => {
    const t = threadFor(user, params.id), sq = (url.searchParams.get('q') || '').trim().slice(0, 100);
    const rows = sq ? q("SELECT * FROM oneone_entries WHERE thread_id=? AND text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT 60").all(t.id, '%' + sq.replace(/[\\%_]/g, (c) => '\\' + c) + '%')
      : q("SELECT * FROM oneone_entries WHERE thread_id=? AND html<>'' ORDER BY date DESC LIMIT 60").all(t.id);
    let entries = rows.filter((r) => r.html).map((e) => entryOut(e, user));
    if (isPeer(t)) {   // the manager's notes go with each session; a date with only theirs (prep) shows too
      const like = '%' + sq.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
      const notes = sq ? q("SELECT * FROM oneone_mgrnotes WHERE thread_id=? AND html<>'' AND text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT 60").all(t.id, like) : q("SELECT * FROM oneone_mgrnotes WHERE thread_id=? AND html<>'' ORDER BY date DESC LIMIT 60").all(t.id);
      const byDate = new Map(entries.map((e) => [e.date, e]));
      for (const n of notes) { const e = byDate.get(n.date) || (sq ? null : q("SELECT * FROM oneone_entries WHERE thread_id=? AND date=? AND html<>''").get(t.id, n.date));
        if (e && !byDate.has(n.date)) { const o = entryOut(e, user); byDate.set(n.date, o); entries.push(o); }
        if (byDate.has(n.date)) byDate.get(n.date).notes = notesOut(n, user); else { const o = { id: null, date: n.date, html: '', contributors: [], notes: notesOut(n, user) }; byDate.set(n.date, o); entries.push(o); } }
      entries.sort((a, b) => b.date.localeCompare(a.date));
    }
    const care = CARE.forThread(t, user);   // each day's CARE review rides with its notes; a day with only a review shows too
    if (care.size) { const byDate = new Map(entries.map((e) => [e.date, e])); let added = false;
      for (const [d, r] of care) { if (byDate.has(d)) byDate.get(d).care = r; else if (!sq) { entries.push({ id: null, date: d, html: '', contributors: [], care: r }); added = true; } }
      if (added) entries.sort((a, b) => b.date.localeCompare(a.date)); }
    const agentNext = withAgent(t, user, entries, sq);
    return { thread: threadSummary(t, user), today: localToday(), entries, followups: followupsOf(t.id), goals: isPeer(t) ? [] : goalsOf(t.id, user), care: CARE.monthOf(t, user), agentNext,
      canAgent: t.agent_id === user.id && !isArchive(t) && !isPeer(t) };
  });
  route('GET', '/api/oneones/:id/day', ({ user, params, url }) => {
    const t = threadFor(user, params.id); if (!canWriteDay(user, t)) deny();   // the manager (or a shadow the agent let in) writes; the agent reads
    const d = url.searchParams.get('date'); if (!isDate(d)) bad('Choose a date.');
    const e = q('SELECT * FROM oneone_entries WHERE thread_id=? AND date=?').get(t.id, d);
    const prev = q("SELECT html, date FROM oneone_entries WHERE thread_id=? AND date<? AND html<>'' ORDER BY date DESC LIMIT 1").get(t.id, d);
    return { note: e ? { html: e.html, version: e.version, updated_by: e.updated_by ? nameOf(e.updated_by) : null } : null, previous: prev || null };
  });
  // bulk import of past 1x1 notes (the browser reads the document and splits it into days)
  route('POST', '/api/oneones/:id/import', ({ user, params, body }) => {
    const t = threadFor(user, params.id); if (!canWriteThread(user, t)) deny();
    const mode = ['skip', 'append', 'replace'].includes(body.mode) ? body.mode : 'skip';
    const list = Array.isArray(body.entries) ? body.entries : []; if (!list.length) bad('There are no days to import.'); if (list.length > 2000) bad('That is more than 2,000 days. Split the file and import it in parts.');
    for (const e of list) if (!isDate(e && e.date)) bad('Every day needs a valid date.');
    const pair = new Set([t.manager_id, t.agent_id]), seen = new Set(), res = { added: 0, appended: 0, replaced: 0, skipped: 0 };
    db.exec('BEGIN');
    try {
      for (const e of list) {
        if (seen.has(e.date)) { res.skipped++; continue; } seen.add(e.date);
        const c = sanitize(e.html, pair, '/api/oneones/' + t.id + '/images/'); if (!c.text && !/<(img|audio)/.test(c.html)) { res.skipped++; continue; }
        const cur = q('SELECT * FROM oneone_entries WHERE thread_id=? AND date=?').get(t.id, e.date);
        if (cur && cur.handed_at) { res.skipped++; continue; }   // from before the move: left alone
        let id;
        if (cur && cur.html && cur.html.trim() && mode === 'skip') { res.skipped++; continue; }
        if (cur) {
          const add = mode === 'append' && cur.html.trim(), cc = add ? sanitize(cur.html + '<p><br></p>' + c.html, pair, '/api/oneones/' + t.id + '/images/') : c;
          VERS.keep('oneone', cur, user.id, true); const contrib = json(cur.contributors, []); if (!contrib.includes(user.id)) contrib.push(user.id);
          q('UPDATE oneone_entries SET html=?, text=?, version=version+1, contributors=?, updated_by=?, updated_at=? WHERE id=?').run(cc.html, cc.text, JSON.stringify(contrib), user.id, now(), cur.id); id = cur.id;
          if (add) res.appended++; else res.replaced++;
        } else {
          id = q('INSERT INTO oneone_entries(thread_id,date,html,text,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(t.id, e.date, c.html, c.text, JSON.stringify([user.id]), user.id, now(), user.id, now()).lastInsertRowid;
          res.added++;
        }
        const v = q('SELECT version FROM oneone_entries WHERE id=?').get(id).version;   // history isn't "new" for either of them
        for (const uid of pair) q('INSERT INTO oneone_seen(entry_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(entry_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(id, uid, v, now());
      }
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    audit(user.id, 'oneone.imported', { detail: res });   // counts only, no names or content
    return res;
  });
  // earlier versions of one 1x1 day: the 1x1's own readers (threadFor: the manager and agent, the director read-only,
  // a shadow the agent let in, and only the agent after a move to another department). Never admins, never logged.
  route('GET', '/api/oneones/:id/history', ({ user, params, url }) => {
    const t = threadFor(user, params.id), d = url.searchParams.get('date'); if (!isDate(d)) bad('Choose a date.');
    const e = q('SELECT id, handed_at FROM oneone_entries WHERE thread_id=? AND date=?').get(t.id, d);
    return { versions: e ? VERS.list('oneone', e.id) : [], canRestore: canWriteDay(user, t) && !(e && e.handed_at) };
  });
  route('PUT', '/api/oneones/:id/day', ({ user, params, body }) => {
    const t = threadFor(user, params.id); if (!canWriteDay(user, t)) deny();   // read-only for the agent
    if (!isDate(body.date)) bad('Choose a date.');
    const c = sanitize(body.html, new Set([t.manager_id, t.agent_id]), '/api/oneones/' + t.id + '/images/');
    const cur = q('SELECT * FROM oneone_entries WHERE thread_id=? AND date=?').get(t.id, body.date);
    if (cur && cur.handed_at) bad(HANDED);
    if (cur && !body.force && +body.version !== cur.version) { const e = new HttpError(409, nameOf(cur.updated_by) + ' saved this day’s notes while you were editing.'); e.extra = { current: { html: cur.html, version: cur.version, updated_by: nameOf(cur.updated_by) } }; throw e; }
    let id;
    if (cur) { VERS.keep('oneone', cur, user.id, !!body.restore); const contrib = json(cur.contributors, []); if (!contrib.includes(user.id)) contrib.push(user.id); q('UPDATE oneone_entries SET html=?, text=?, version=version+1, contributors=?, updated_by=?, updated_at=? WHERE id=?').run(c.html, c.text, JSON.stringify(contrib), user.id, now(), cur.id); id = cur.id; }
    else id = q('INSERT INTO oneone_entries(thread_id,date,html,text,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(t.id, body.date, c.html, c.text, JSON.stringify([user.id]), user.id, now(), user.id, now()).lastInsertRowid;
    const e = q('SELECT * FROM oneone_entries WHERE id=?').get(id);
    q('INSERT INTO oneone_seen(entry_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(entry_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(id, user.id, e.version, now());
    if (c.text || /<(img|audio)/.test(c.html)) AG.attach(t.id, body.date);   // the agent's topics for this 1x1 join the day
    audit(user.id, cur ? 'oneone.edited' : 'oneone.added', { detail: { date: body.date } });   // no content, no names: just that it happened
    if (t.manager_id !== user.id) { SH.mark('oo', id, user.id); SH.log(homeOf(t.agent_id), user.id, 'oneone', '#/oneones/' + t.id); }   // a shadow: labeled; the manager sees that it happened
    return { entry: entryOut(e, user) };
  });
  route('POST', '/api/oneones/:id/move', ({ user, params, body }) => {   // { from, to, version }
    const t = threadFor(user, params.id); if (!canWriteDay(user, t)) deny();
    if (q('SELECT 1 FROM oneone_entries WHERE thread_id=? AND date IN (?,?) AND handed_at IS NOT NULL').get(t.id, String(body && body.from), String(body && body.to))) bad(HANDED);
    const e = moveDay('oneone_entries', 'thread_id', t.id, user, body);
    CARE.moved(t.id, body.from, body.to); AG.moved(t.id, body.from, body.to, ['day', 'care']);
    q('INSERT INTO oneone_seen(entry_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(entry_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at').run(e.id, user.id, e.version, now());
    audit(user.id, 'oneone.moved', { detail: { from: body.from, to: body.to } });   // no content, no names
    if (t.manager_id !== user.id) { SH.mark('oo', e.id, user.id); SH.log(homeOf(t.agent_id), user.id, 'oneone', '#/oneones/' + t.id); }
    return { entry: entryOut(e, user) };
  });
  route('DELETE', '/api/oneones/:id/entries/:eid', ({ user, params }) => {
    const t = threadFor(user, params.id); if (!canWriteThread(user, t)) deny();
    const e = q('SELECT * FROM oneone_entries WHERE id=? AND thread_id=?').get(+params.eid, t.id) || deny();
    if (e.handed_at) bad(HANDED);
    const bin = ooStash(t, e, user); return { ok: true, bin };   // waits in the recycle bin (the manager's) for 30 days, with its CARE review
  });
  route('DELETE', '/api/oneones/:id', ({ user, params }) => {
    const t = threadFor(user, params.id); if (t.manager_id !== user.id || isArchive(t)) deny();   // only the manager who started it; the agent can't
    if (q('SELECT 1 FROM oneone_entries WHERE thread_id=? AND handed_at IS NOT NULL').get(t.id)) bad('This 1x1 has notes from before the move to your team, so it can’t be deleted.');
    q('DELETE FROM oneone_seen WHERE entry_id IN (SELECT id FROM oneone_entries WHERE thread_id=?)').run(t.id);
    CARE.dropThread(t.id); q("DELETE FROM notes_removed WHERE scope='oneone' AND scope_id=?").run(t.id); q('DELETE FROM oneone_followups WHERE thread_id=?').run(t.id); q('DELETE FROM oneone_goal_notes WHERE thread_id=?').run(t.id); q('DELETE FROM oneone_goals WHERE thread_id=?').run(t.id); q('DELETE FROM oneone_mgrnotes WHERE thread_id=?').run(t.id); q('DELETE FROM oneone_entries WHERE thread_id=?').run(t.id); q("DELETE FROM note_images WHERE scope='oneone' AND scope_id=?").run(t.id); q('DELETE FROM oneone_threads WHERE id=?').run(t.id);
    audit(user.id, 'oneone.deleted');   // no names, same as when it was started
    return { ok: true };
  });
  route('PUT', '/api/oneones/:id/rhythm', ({ user, params, body }) => {   // { rhythm: 'week' | '2weeks' | 'month' }: the thread's manager only
    const t = threadFor(user, params.id); if (t.manager_id !== user.id || isArchive(t)) deny();
    const rh = String((body && body.rhythm) || ''); if (!RHYTHMS.includes(rh)) bad('Choose how often you meet.');
    q('UPDATE oneone_threads SET rhythm=? WHERE id=?').run(rh === 'week' ? null : rh, t.id);
    return threadSummary(q('SELECT * FROM oneone_threads WHERE id=?').get(t.id), user);
  });
  route('POST', '/api/oneones/:id/skip', ({ user, params, body }) => {   // manager marks this week's 1x1 as skipped (or undoes it)
    const t = threadFor(user, params.id); if (t.manager_id !== user.id) deny();
    if (body.skip && !isDate(body.week)) bad('Choose a week.');
    q('UPDATE oneone_threads SET skip_week=? WHERE id=?').run(body.skip ? body.week : null, t.id);
    return threadSummary(q('SELECT * FROM oneone_threads WHERE id=?').get(t.id), user);
  });
  // ---------- goals in an agent's 1x1 (agreed Nov 19): longer-running than a follow-up. The thread's manager sets up to five
  // open goals, each with a target date, and adds dated progress notes; a goal ends as done or dropped. The agent and the
  // director read them. A shadow the agent let in reads them and may add progress notes (labeled), nothing else. Never in a
  // director's 1x1 with a manager. They go wherever the 1x1 goes (a move, held, the agent's own earlier 1x1s), and only the
  // action is ever logged: no titles, no text, no names.
  db.exec(`CREATE TABLE IF NOT EXISTS oneone_goals(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES oneone_threads(id) ON DELETE CASCADE, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
      due TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open', created_by INTEGER, created_at INTEGER NOT NULL, ended_at INTEGER, ended_by INTEGER, deleted_at INTEGER);
    CREATE INDEX IF NOT EXISTS oneone_goals_thread ON oneone_goals(thread_id);
    CREATE TABLE IF NOT EXISTS oneone_goal_notes(id INTEGER PRIMARY KEY, goal_id INTEGER NOT NULL, thread_id INTEGER NOT NULL REFERENCES oneone_threads(id) ON DELETE CASCADE, text TEXT NOT NULL,
      by_id INTEGER, by_shadow INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, deleted_at INTEGER);
    CREATE INDEX IF NOT EXISTS oneone_goal_notes_goal ON oneone_goal_notes(goal_id);`);
  const GOAL_MAX = 5, GOAL_SOON = 7;
  const goalsOf = (threadId, user) => q("SELECT * FROM oneone_goals WHERE thread_id=? AND deleted_at IS NULL ORDER BY state<>'open', CASE WHEN state='open' THEN due END, ended_at DESC, id").all(threadId).map((g) => ({ id: g.id, title: g.title, detail: g.detail, due: g.due, state: g.state, at: g.created_at, ended: g.ended_at,
    notes: q('SELECT * FROM oneone_goal_notes WHERE goal_id=? AND deleted_at IS NULL ORDER BY at, id').all(g.id).map((n) => ({ id: n.id, text: n.text, at: n.at, by: n.by_id ? nameOf(n.by_id) : null, ...(n.by_shadow ? { shadow: true } : {}), ...(user && n.by_id === user.id ? { mine: true } : {}) })) }));
  const openGoals = (threadId) => q("SELECT COUNT(*) c FROM oneone_goals WHERE thread_id=? AND state='open' AND deleted_at IS NULL").get(threadId).c;
  const goalsDue = (threadId) => q("SELECT due FROM oneone_goals WHERE thread_id=? AND state='open' AND deleted_at IS NULL AND due<=? ORDER BY due").all(threadId, localDay(now() + GOAL_SOON * 86400e3)).map((g) => ({ due: g.due, late: g.due < localToday() }));   // within a week of its date, or past it: a pill on the agent's card on the manager's 1x1s page (never Home: decided Nov 19)
  const canGoal = (user, t) => canWriteThread(user, t) && !isPeer(t);   // set, change, finish, drop: the thread's manager only
  const canGoalNote = (user, t) => !isPeer(t) && !isArchive(t) && canWriteDay(user, t);   // progress notes: the manager, or a shadow the agent let in
  const goalLine = (v, max, empty) => { const x = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); if (!x && empty) bad(empty); if (x.length > max) bad('Keep it under ' + max + ' characters.'); return x; };
  const goalDue = (v) => { if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) bad('Pick a target date.'); return v; };
  const goalRow = (t, gid) => q('SELECT * FROM oneone_goals WHERE id=? AND thread_id=? AND deleted_at IS NULL').get(+gid, t.id) || deny();
  route('POST', '/api/oneones/:id/goals', ({ user, params, body }) => {   // { title, due, detail }
    const t = threadFor(user, params.id), B = body || {}; if (!canGoal(user, t)) deny();
    if (openGoals(t.id) >= GOAL_MAX) bad('Five open goals is the most. Finish or drop one first.');
    const title = goalLine(B.title, 120, 'Give the goal a short title.'), due = goalDue(B.due); if (due < localToday()) bad('Pick a target date from today on.');
    q('INSERT INTO oneone_goals(thread_id,title,detail,due,created_by,created_at) VALUES(?,?,?,?,?,?)').run(t.id, title, goalLine(B.detail, 600), due, user.id, now());
    audit(user.id, 'oneone.goal_added');
    return { goals: goalsOf(t.id, user) };
  });
  route('PATCH', '/api/oneones/:id/goals/:gid', ({ user, params, body }) => {   // { title, due, detail } and/or { state: 'open'|'done'|'dropped' } and/or { removed }
    const t = threadFor(user, params.id), B = body || {}; if (!canGoal(user, t)) deny();
    const g = B.removed === false ? (q('SELECT * FROM oneone_goals WHERE id=? AND thread_id=?').get(+params.gid, t.id) || deny()) : goalRow(t, params.gid);
    if (B.title != null || B.due != null || B.detail != null) q('UPDATE oneone_goals SET title=?, due=?, detail=? WHERE id=?').run(B.title != null ? goalLine(B.title, 120, 'Give the goal a short title.') : g.title, B.due != null ? goalDue(B.due) : g.due, B.detail != null ? goalLine(B.detail, 600) : g.detail, g.id);
    if (B.state != null) { if (!['open', 'done', 'dropped'].includes(B.state)) bad('Bad state.');
      if (B.state === 'open' && g.state !== 'open' && openGoals(t.id) >= GOAL_MAX) bad('Five open goals is the most. Finish or drop one first.');
      q('UPDATE oneone_goals SET state=?, ended_at=?, ended_by=? WHERE id=?').run(B.state, B.state === 'open' ? null : now(), B.state === 'open' ? null : user.id, g.id); }
    if (B.removed != null) { if (!B.removed && g.state === 'open' && g.deleted_at && openGoals(t.id) >= GOAL_MAX) bad('Five open goals is the most. Finish or drop one first.');
      q('UPDATE oneone_goals SET deleted_at=? WHERE id=?').run(B.removed ? now() : null, g.id); }   // kept so Undo works
    audit(user.id, B.removed ? 'oneone.goal_removed' : 'oneone.goal_changed');
    return { goals: goalsOf(t.id, user) };
  });
  route('POST', '/api/oneones/:id/goals/:gid/notes', ({ user, params, body }) => {   // { text }: a progress note
    const t = threadFor(user, params.id); if (!canGoalNote(user, t)) deny();
    const g = goalRow(t, params.gid); if (g.state !== 'open') bad('That goal is finished. Reopen it to add to it.');
    if (q('SELECT COUNT(*) c FROM oneone_goal_notes WHERE goal_id=? AND deleted_at IS NULL').get(g.id).c >= 200) bad('That goal has a lot of notes already.');
    q('INSERT INTO oneone_goal_notes(goal_id,thread_id,text,by_id,by_shadow,at) VALUES(?,?,?,?,?,?)').run(g.id, t.id, goalLine(body && body.text, 300, 'Write the progress note first.'), user.id, t.manager_id === user.id ? 0 : 1, now());
    audit(user.id, 'oneone.goal_note');
    return { goals: goalsOf(t.id, user) };
  });
  route('PATCH', '/api/oneones/:id/goals/:gid/notes/:nid', ({ user, params, body }) => {   // { removed }: the manager any note, a shadow only their own
    const t = threadFor(user, params.id); if (!canGoalNote(user, t)) deny();
    const g = goalRow(t, params.gid), n = q('SELECT * FROM oneone_goal_notes WHERE id=? AND goal_id=?').get(+params.nid, g.id) || deny();
    if (t.manager_id !== user.id && n.by_id !== user.id) deny();
    q('UPDATE oneone_goal_notes SET deleted_at=? WHERE id=?').run(body && body.removed === false ? null : now(), n.id);
    audit(user.id, 'oneone.goal_note_removed');
    return { goals: goalsOf(t.id, user) };
  });
  // a team backup: goals ride with the 1x1 (like follow-ups); coming back, a goal is added unless the same one is already there
  const goalsExport = (threadId) => q('SELECT * FROM oneone_goals WHERE thread_id=? AND deleted_at IS NULL ORDER BY id').all(threadId).map((g) => ({ title: g.title, detail: g.detail, due: g.due, state: g.state, created_at: g.created_at, ended_at: g.ended_at,
    notes: q('SELECT text, at, by_shadow FROM oneone_goal_notes WHERE goal_id=? AND deleted_at IS NULL ORDER BY at, id').all(g.id) }));
  function goalsImport(threadId, list, userId) {
    for (const g of Array.isArray(list) ? list : []) {
      if (!g || typeof g.title !== 'string' || !g.title.trim() || typeof g.due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(g.due)) continue;
      const title = g.title.replace(/\s+/g, ' ').trim().slice(0, 120), at = +g.created_at > 0 ? +g.created_at : now(), state = ['done', 'dropped'].includes(g.state) ? g.state : 'open';
      if (q('SELECT 1 FROM oneone_goals WHERE thread_id=? AND title=? AND created_at=? AND deleted_at IS NULL').get(threadId, title, at)) continue;
      const id = q('INSERT INTO oneone_goals(thread_id,title,detail,due,state,created_by,created_at,ended_at,ended_by) VALUES(?,?,?,?,?,?,?,?,?)').run(threadId, title, String(g.detail || '').slice(0, 600), g.due, state, userId, at, state === 'open' ? null : (+g.ended_at > 0 ? +g.ended_at : now()), state === 'open' ? null : userId).lastInsertRowid;
      for (const n of Array.isArray(g.notes) ? g.notes.slice(0, 200) : []) if (n && typeof n.text === 'string' && n.text.trim()) q('INSERT INTO oneone_goal_notes(goal_id,thread_id,text,by_id,by_shadow,at) VALUES(?,?,?,?,?,?)').run(id, threadId, n.text.replace(/\s+/g, ' ').trim().slice(0, 300), userId, n.by_shadow ? 1 : 0, +n.at > 0 ? +n.at : at);
    }
  }
  // follow-ups: only the thread's manager adds, ticks off or removes them; the agent and the director read them
  const followupText = (v) => { const x = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); if (!x) bad('Write the follow-up first.'); if (x.length > 300) bad('Keep a follow-up under 300 characters.'); return x; };
  route('POST', '/api/oneones/:id/followups', ({ user, params, body }) => {
    const t = threadFor(user, params.id); if (!canFollow(user, t)) deny();
    if (openFollowups(t.id) >= 50) bad('That’s a lot of open follow-ups. Tick some off first.');
    q('INSERT INTO oneone_followups(thread_id,text,created_by,created_at) VALUES(?,?,?,?)').run(t.id, followupText(body && body.text), user.id, now());
    audit(user.id, 'oneone.followup_added');   // no text, no names
    return { followups: followupsOf(t.id) };
  });
  route('PATCH', '/api/oneones/:id/followups/:fid', ({ user, params, body }) => {   // { done } and/or { text } and/or { removed }
    const t = threadFor(user, params.id); if (!canFollow(user, t)) deny();
    const f = q('SELECT * FROM oneone_followups WHERE id=? AND thread_id=?').get(+params.fid, t.id) || deny(), B = body || {};
    if (peerManager(user, t) && f.created_by !== user.id && (B.text != null || B.removed != null)) throw new HttpError(403, 'You can tick off your director’s follow-ups, but only they change or remove them.');
    if (B.text != null) q('UPDATE oneone_followups SET text=? WHERE id=?').run(followupText(B.text), f.id);
    if (B.done != null) q('UPDATE oneone_followups SET done_at=?, done_by=? WHERE id=?').run(B.done ? now() : null, B.done ? user.id : null, f.id);
    if (B.removed != null) q('UPDATE oneone_followups SET deleted_at=? WHERE id=?').run(B.removed ? now() : null, f.id);   // kept a little while so Undo works
    audit(user.id, B.removed ? 'oneone.followup_removed' : 'oneone.followup_changed');
    return { followups: followupsOf(t.id) };
  });
  route('POST', '/api/oneones/:id/seen', ({ user, params, body }) => {
    const t = threadFor(user, params.id);
    for (const eid of (Array.isArray(body.ids) ? body.ids : []).slice(0, 100)) {
      const e = q('SELECT id, version FROM oneone_entries WHERE id=? AND thread_id=?').get(+eid, t.id); if (!e) continue;
      q('INSERT INTO oneone_seen(entry_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(entry_id,user_id) DO UPDATE SET version=MAX(version,excluded.version), at=excluded.at').run(e.id, user.id, e.version, now());
    }
    AG.markSeen(t, user, body.agent);   // the manager has read the agent's words
    if (t.manager_id === user.id && isPeer(t)) for (const nid of (Array.isArray(body.notes) ? body.notes : []).slice(0, 100)) q('UPDATE oneone_mgrnotes SET seen_v=version WHERE id=? AND thread_id=?').run(+nid, t.id);
    return { unread: oneoneUnread(user) };
  });
  // ----- the manager's own notes in their 1x1 with their director (one per date; prep before or a response after) -----
  route('GET', '/api/oneones/:id/mynotes', ({ user, params, url }) => {
    const t = threadFor(user, params.id); if (!peerManager(user, t)) deny();
    const d = url.searchParams.get('date'); if (!isDate(d)) bad('Choose a date.');
    const n = q('SELECT * FROM oneone_mgrnotes WHERE thread_id=? AND date=?').get(t.id, d);
    const prev = q("SELECT html, date FROM oneone_mgrnotes WHERE thread_id=? AND date<? AND html<>'' ORDER BY date DESC LIMIT 1").get(t.id, d);
    return { note: n && n.html ? { html: n.html, version: n.version, updated_by: user.name } : null, previous: prev || null };
  });
  route('PUT', '/api/oneones/:id/mynotes', ({ user, params, body }) => {   // { date, html, version, force }; empty html removes them
    const t = threadFor(user, params.id); if (!peerManager(user, t)) deny();
    const B = body || {}; if (!isDate(B.date)) bad('Choose a date.');
    const c = sanitize(B.html, new Set([t.manager_id, t.agent_id]), '/api/oneones/' + t.id + '/images/');
    const cur = q('SELECT * FROM oneone_mgrnotes WHERE thread_id=? AND date=?').get(t.id, B.date);
    if (cur && cur.html && !B.force && B.version != null && +B.version !== cur.version) { const e = new HttpError(409, 'You saved these notes in another window while you were editing.'); e.extra = { current: { html: cur.html, version: cur.version, updated_by: user.name } }; throw e; }
    const empty = !c.text && !/<(img|table)/.test(c.html);
    if (empty) { if (cur) q('DELETE FROM oneone_mgrnotes WHERE id=?').run(cur.id); audit(user.id, 'oneone.mgrnotes_removed', { detail: { date: B.date } }); return { notes: null, entry: { version: 0 } }; }
    if (cur) q('UPDATE oneone_mgrnotes SET html=?, text=?, version=version+1, updated_by=?, updated_at=? WHERE id=?').run(c.html, c.text, user.id, now(), cur.id);
    else q('INSERT INTO oneone_mgrnotes(thread_id,date,html,text,updated_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(t.id, B.date, c.html, c.text, user.id, now(), now());
    audit(user.id, cur ? 'oneone.mgrnotes_edited' : 'oneone.mgrnotes_added', { detail: { date: B.date } });   // no content, no names
    const n = q('SELECT * FROM oneone_mgrnotes WHERE thread_id=? AND date=?').get(t.id, B.date);
    return { notes: notesOut(n, user), entry: { version: n.version } };
  });
  route('POST', '/api/oneones/:id/mynotes/move', ({ user, params, body }) => {   // { from, to, version }
    const t = threadFor(user, params.id); if (!peerManager(user, t)) deny();
    const n = moveDay('oneone_mgrnotes', 'thread_id', t.id, { id: user.id }, body);
    audit(user.id, 'oneone.mgrnotes_moved', { detail: { from: body.from, to: body.to } });
    return { notes: notesOut(n, user) };
  });
  // ----- Manager shadow: the agent's choice to let a shadow help with this 1x1 -----
  const GRANT_DAYS = [1, 7, 14, 30];
  const grantOut = (g) => ({ id: g.id, shadow: { id: g.shadow_id, name: nameOf(g.shadow_id) }, until: g.ends_at, at: g.starts_at });
  // Decided Nov 18: the offer isn't there all the time any more. The manager asks a particular agent to let the shadow
  // into their 1x1 (oneone_asks); the agent gets a notice and says yes (for a set time) or no. It's still only the agent
  // who lets anyone in, and they can stop it any time. After a no, the manager can ask again a week later.
  db.exec(`CREATE TABLE IF NOT EXISTS oneone_asks(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES oneone_threads(id) ON DELETE CASCADE, shadow_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    by_id INTEGER NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open', answered_at INTEGER);
    CREATE INDEX IF NOT EXISTS oneone_asks_thread ON oneone_asks(thread_id, shadow_id);`);
  const ASK_AGAIN_MS = 7 * 86400e3;
  const lastAsk = (threadId, shadowId) => q('SELECT * FROM oneone_asks WHERE thread_id=? AND shadow_id=? ORDER BY id DESC LIMIT 1').get(threadId, shadowId);
  const openAsk = (threadId, shadowId) => { const a = lastAsk(threadId, shadowId); return a && a.state === 'open' ? a : null; };
  const shadowCands = (t) => { const team = homeOf(t.agent_id); return team && SH ? q("SELECT u.* FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 AND p.team_id=? WHERE u.role='agent' AND u.disabled=0 AND u.id<>?").all(team, t.agent_id).filter((u) => shadowOk(u, t)) : []; };
  // the agent's 1x1 window: who their manager has asked them to let in, and who's in now
  route('GET', '/api/oneones/:id/shadow', ({ user, params }) => {
    const t = threadFor(user, params.id); if (t.agent_id !== user.id || !SH) return { offer: [], grants: [] };
    const cands = shadowCands(t), grants = cands.map((u) => liveGrant(t.id, u.id)).filter(Boolean);
    return { offer: cands.filter((u) => openAsk(t.id, u.id) || grants.some((g) => g.shadow_id === u.id)).map((u) => { const a = openAsk(t.id, u.id); return { id: u.id, name: u.name, ...(a ? { asked: a.at, by: nameOf(a.by_id) } : {}) }; }), grants: grants.map(grantOut), days: GRANT_DAYS };
  });
  // the agent's notices: requests waiting for their answer
  route('GET', '/api/oneones/asks', ({ user }) => ({ asks: user.role !== 'agent' ? [] : q("SELECT a.* FROM oneone_asks a JOIN oneone_threads t ON t.id=a.thread_id WHERE t.agent_id=? AND a.state='open' ORDER BY a.at").all(user.id)
    .filter((a) => { const t = q('SELECT * FROM oneone_threads WHERE id=?').get(a.thread_id), sh = q('SELECT * FROM users WHERE id=?').get(a.shadow_id); return t && openAsk(t.id, a.shadow_id) && shadowOk(sh, t); })
    .map((a) => ({ id: a.id, thread: a.thread_id, by: nameOf(a.by_id), shadow: nameOf(a.shadow_id), at: a.at })) }));
  route('POST', '/api/oneones/:id/shadow/decline', ({ user, params, body }) => {   // { shadowId }: the agent says no
    const t = threadFor(user, params.id); if (t.agent_id !== user.id) deny();
    const a = openAsk(t.id, +(body && body.shadowId)); if (!a) bad('There’s nothing to answer.');
    q("UPDATE oneone_asks SET state='no', answered_at=? WHERE id=?").run(now(), a.id); audit(user.id, 'oneone.shadow_declined');
    return { ok: true };
  });
  // the manager's side, in their 1x1 with the agent: who is shadowing with 1x1s on, and where each request stands
  const askOut = (t, u) => { const g = liveGrant(t.id, u.id), a = lastAsk(t.id, u.id), wait = a && a.state === 'no' && now() - a.answered_at < ASK_AGAIN_MS ? a.answered_at + ASK_AGAIN_MS : null;
    return { id: u.id, name: u.name, state: g ? 'in' : a && a.state === 'open' ? 'asked' : a && a.state === 'no' ? 'no' : 'none', ...(g ? { until: g.ends_at } : {}), ...(a && !g && a.state !== 'yes' ? { at: a.state === 'open' ? a.at : a.answered_at } : {}), canAsk: !g && !(a && a.state === 'open') && !wait, ...(wait ? { again: wait } : {}) }; };
  route('GET', '/api/oneones/:id/shadow-ask', ({ user, params }) => { const t = threadFor(user, params.id); if (t.manager_id !== user.id || isPeer(t) || isArchive(t)) return { shadows: [] }; return { shadows: shadowCands(t).map((u) => askOut(t, u)) }; });
  route('POST', '/api/oneones/:id/shadow-ask', ({ user, params, body }) => {   // { shadowId } or { shadowId, withdraw: true }
    const t = threadFor(user, params.id); if (t.manager_id !== user.id || isPeer(t) || isArchive(t)) deny();
    const sh = shadowCands(t).find((u) => u.id === +(body && body.shadowId)); if (!sh) bad('They can’t help with 1x1s right now.');
    if (body.withdraw) { const a = openAsk(t.id, sh.id); if (a) q("UPDATE oneone_asks SET state='withdrawn', answered_at=? WHERE id=?").run(now(), a.id); return { shadow: askOut(t, sh) }; }
    const o = askOut(t, sh); if (o.state === 'in') bad(nameOf(t.agent_id) + ' already lets them help.'); if (o.state === 'asked') return { shadow: o };
    if (!o.canAsk) bad(nameOf(t.agent_id).split(' ')[0] + ' said no. You can ask again after a week.');
    q('INSERT INTO oneone_asks(thread_id,shadow_id,by_id,at) VALUES(?,?,?,?)').run(t.id, sh.id, user.id, now()); audit(user.id, 'oneone.shadow_asked');   // no names, no content
    return { shadow: askOut(t, sh) };
  });
  route('POST', '/api/oneones/:id/shadow', ({ user, params, body }) => {   // { shadowId, days }
    const t = threadFor(user, params.id); if (t.agent_id !== user.id) throw new HttpError(403, 'Only you choose who helps with your 1x1s.');
    const sh = q('SELECT * FROM users WHERE id=?').get(+(body && body.shadowId)); if (!sh || !shadowOk(sh, t)) bad('They can’t help with 1x1s right now.');
    const days = +(body && body.days); if (!GRANT_DAYS.includes(days)) bad('Pick how long: 1 day, 1 week, 2 weeks or 30 days.');
    const asked = openAsk(t.id, sh.id); if (!asked && !liveGrant(t.id, sh.id)) bad('Your manager hasn’t asked for this.');   // only on the manager’s request (or to change how long)
    if (asked) q("UPDATE oneone_asks SET state='yes', answered_at=? WHERE id=?").run(now(), asked.id);
    q('UPDATE oneone_grants SET stopped_at=? WHERE thread_id=? AND shadow_id=? AND stopped_at IS NULL').run(now(), t.id, sh.id);
    const id = q('INSERT INTO oneone_grants(thread_id,shadow_id,granted_by,starts_at,ends_at) VALUES(?,?,?,?,?)').run(t.id, sh.id, user.id, now(), now() + days * 864e5).lastInsertRowid;
    SH.log(homeOf(t.agent_id), sh.id, 'grant'); audit(user.id, 'oneone.shadow_granted');   // no names, no content
    return { grant: grantOut(q('SELECT * FROM oneone_grants WHERE id=?').get(id)) };
  });
  route('POST', '/api/oneones/:id/shadow/stop', ({ user, params, body }) => {   // { grantId, undo }
    const t = threadFor(user, params.id); if (t.agent_id !== user.id) deny();
    const g = q('SELECT * FROM oneone_grants WHERE id=? AND thread_id=?').get(+(body && body.grantId), t.id); if (!g) deny();
    if (body.undo) { if (g.ends_at <= now() || !shadowOk(q('SELECT * FROM users WHERE id=?').get(g.shadow_id), t)) bad('That can’t be put back now.'); q('UPDATE oneone_grants SET stopped_at=NULL WHERE id=?').run(g.id); }
    else { q('UPDATE oneone_grants SET stopped_at=? WHERE id=? AND stopped_at IS NULL').run(now(), g.id); SH.log(homeOf(t.agent_id), g.shadow_id, 'grant_stop'); }
    audit(user.id, body.undo ? 'oneone.shadow_restored' : 'oneone.shadow_stopped');
    return { ok: true };
  });
  if (SH) {
    // shadowing ends, or the manager turns 1x1s off for them: every grant to them on that team ends with it
    SH.onEnd((teamId, shadowId) => { q('UPDATE oneone_grants SET stopped_at=? WHERE shadow_id=? AND stopped_at IS NULL').run(now(), shadowId); q("UPDATE oneone_asks SET state='withdrawn', answered_at=? WHERE shadow_id=? AND state='open'").run(now(), shadowId); });
    SH.setGrants({ mine: (user) => q('SELECT * FROM oneone_grants WHERE shadow_id=? AND stopped_at IS NULL AND ends_at>? ORDER BY ends_at').all(user.id, now())
      .filter((g) => { const t = q('SELECT * FROM oneone_threads WHERE id=?').get(g.thread_id); return t && shadowOk(user, t); })
      .map((g) => ({ thread: g.thread_id, name: nameOf((q('SELECT agent_id FROM oneone_threads WHERE id=?').get(g.thread_id) || {}).agent_id), ends: new Date(g.ends_at).toLocaleDateString('en-CA') })) });
  }

  // ----- Practice 1x1s: a shadow practices writing 1x1s; only they and the manager (once sent for feedback) read them -----
  // About a made-up situation or a teammate (the teammate never sees it). Never in the audit log beyond the action. Kept while
  // shadowing is on and for 90 days after.
  db.exec(`CREATE TABLE IF NOT EXISTS practice_1x1(id INTEGER PRIMARY KEY, shadow_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    about_id INTEGER, title TEXT NOT NULL DEFAULT '', html TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    submitted_at INTEGER, feedback TEXT, feedback_by INTEGER, feedback_at INTEGER, feedback_seen INTEGER NOT NULL DEFAULT 0, removed_at INTEGER);
    CREATE INDEX IF NOT EXISTS practice_shadow ON practice_1x1(shadow_id);`);
  function practiceFor(user, id) {   // { p, mine, lead }
    const p = q('SELECT * FROM practice_1x1 WHERE id=? AND removed_at IS NULL').get(+id); if (!p) throw new HttpError(404, 'That practice 1x1 isn’t here any more.');
    if (p.shadow_id === user.id) return { p, mine: true, lead: false };
    if (p.submitted_at && user.role === 'manager' && teamLevel(user, p.team_id) === 'owner') return { p, mine: false, lead: true };
    deny();
  }
  const practiceOut = (p, user, full) => ({ id: p.id, title: p.title, about: p.about_id ? nameOf(p.about_id) : null, aboutId: p.about_id || null, by: nameOf(p.shadow_id), at: p.updated_at, created: p.created_at,
    submitted: p.submitted_at || null, feedback: p.feedback || null, feedbackBy: p.feedback_by ? nameOf(p.feedback_by) : null, feedbackAt: p.feedback_at || null, newFeedback: p.shadow_id === user.id && !!p.feedback && !p.feedback_seen,
    snip: (p.text || '').replace(/\s+/g, ' ').trim().slice(0, 140), ...(full ? { html: p.html, care: CARE.practice.out(p.id, p.shadow_id === user.id) } : {}) });
  const practiceCan = (user) => { const t = SH && SH.teamFor(user, 'practice', 'write'); return t || null; };
  const teammates = (user, teamId) => q("SELECT u.id, u.name FROM users u JOIN people p ON p.id=u.person_id AND p.deleted=0 AND p.team_id=? WHERE u.role='agent' AND u.disabled=0 AND u.id<>? ORDER BY u.name COLLATE NOCASE").all(teamId, user.id);
  route('GET', '/api/practice', ({ user }) => {
    if (user.role !== 'agent') return { practice: [], can: false };
    const t = practiceCan(user);
    return { can: !!t, teammates: t ? teammates(user, t) : [], manager: t ? nameOf((q('SELECT owner_id FROM teams WHERE id=?').get(t) || {}).owner_id) : null,
      practice: q('SELECT * FROM practice_1x1 WHERE shadow_id=? AND removed_at IS NULL ORDER BY updated_at DESC').all(user.id).map((p) => practiceOut(p, user)) };
  });
  route('GET', '/api/practice/:id', ({ user, params }) => {
    const { p, mine, lead } = practiceFor(user, params.id);
    if (mine && p.feedback && !p.feedback_seen) q('UPDATE practice_1x1 SET feedback_seen=1 WHERE id=?').run(p.id);
    return { practice: practiceOut(p, user, true), mine, lead, canEdit: mine && !!practiceCan(user), teammates: mine && practiceCan(user) ? teammates(user, p.team_id) : [] };
  });
  const cleanPractice = (user, teamId, b) => {
    const c = sanitize(String((b && b.html) || ''), new Set(), '/api/practice/none/'), title = String((b && b.title) || '').trim().slice(0, 120);
    const about = b && b.aboutId ? +b.aboutId : null; if (about && !teammates(user, teamId).some((x) => x.id === about)) bad('Choose a teammate, or leave it as a made-up situation.');
    return { c, title, about };
  };
  route('POST', '/api/practice', ({ user, body }) => {
    const t = practiceCan(user); if (!t) throw new HttpError(403, 'Practice 1x1s are on while your manager has them on for you.');
    if (q('SELECT COUNT(*) c FROM practice_1x1 WHERE shadow_id=? AND removed_at IS NULL').get(user.id).c >= 200) bad('That’s a lot of practice. Remove some old ones first.');
    const { c, title, about } = cleanPractice(user, t, body);
    const id = q('INSERT INTO practice_1x1(shadow_id,team_id,about_id,title,html,text,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(user.id, t, about, title, c.html, c.text, now(), now()).lastInsertRowid;
    audit(user.id, 'shadow.practice_added', { team: t });   // no text, no names
    return { id };
  });
  route('PUT', '/api/practice/:id', ({ user, params, body }) => {
    const { p, mine } = practiceFor(user, params.id); if (!mine || !practiceCan(user)) deny();
    const { c, title, about } = cleanPractice(user, p.team_id, body);
    q('UPDATE practice_1x1 SET about_id=?, title=?, html=?, text=?, updated_at=? WHERE id=?').run(about, title, c.html, c.text, now(), p.id);
    return { practice: practiceOut(q('SELECT * FROM practice_1x1 WHERE id=?').get(p.id), user, true) };
  });
  // a practice CARE review: the shadow scores a call or an email with the team's rubric, for practice only
  const practiceWrite = (user, id) => { const { p, mine } = practiceFor(user, id); if (!mine || !practiceCan(user)) deny(); return p; };
  route('GET', '/api/practice/:id/care', ({ user, params }) => CARE.practice.get(practiceWrite(user, params.id)));
  route('PUT', '/api/practice/:id/care', ({ user, params, body }) => CARE.practice.put(practiceWrite(user, params.id), user, body || {}));
  route('DELETE', '/api/practice/:id/care', ({ user, params }) => { CARE.practice.remove(practiceWrite(user, params.id).id); return { ok: true }; });
  route('POST', '/api/practice/:id/care/restore', ({ user, params }) => { const p = practiceWrite(user, params.id); CARE.practice.restore(p.id); return { review: CARE.practice.out(p.id, true) }; });
  route('POST', '/api/practice/:id/submit', ({ user, params }) => {
    const { p, mine } = practiceFor(user, params.id); if (!mine || !practiceCan(user)) deny();
    if (!p.text.trim()) bad('Write the practice 1x1 first.');
    q('UPDATE practice_1x1 SET submitted_at=?, feedback_seen=0 WHERE id=?').run(now(), p.id);
    SH.log(p.team_id, user.id, 'practice', '#/oneones/practice/' + p.id); audit(user.id, 'shadow.practice_submitted', { team: p.team_id });
    return { ok: true };
  });
  route('POST', '/api/practice/:id/feedback', ({ user, params, body }) => {
    const { p, lead } = practiceFor(user, params.id); if (!lead) deny();
    const f = String((body && body.feedback) || '').trim().slice(0, 4000); if (!f) bad('Write your feedback first.');
    q('UPDATE practice_1x1 SET feedback=?, feedback_by=?, feedback_at=?, feedback_seen=0 WHERE id=?').run(f, user.id, now(), p.id);
    SH.log(p.team_id, p.shadow_id, 'practice_feedback', '#/oneones/practice/' + p.id); audit(user.id, 'shadow.practice_feedback', { team: p.team_id });
    return { practice: practiceOut(q('SELECT * FROM practice_1x1 WHERE id=?').get(p.id), user, true) };
  });
  route('DELETE', '/api/practice/:id', ({ user, params }) => {
    const { p, mine } = practiceFor(user, params.id); if (!mine) deny();
    q('UPDATE practice_1x1 SET removed_at=? WHERE id=?').run(now(), p.id); return { ok: true };
  });
  route('POST', '/api/practice/:id/restore', ({ user, params }) => {
    const p = q('SELECT * FROM practice_1x1 WHERE id=? AND shadow_id=? AND removed_at IS NOT NULL').get(+params.id, user.id); if (!p) bad('Nothing to put back.');
    q('UPDATE practice_1x1 SET removed_at=NULL WHERE id=?').run(p.id); return { ok: true };
  });
  if (SH) SH.setPractice({
    waiting: (user, teams) => q(`SELECT * FROM practice_1x1 WHERE team_id IN (${teams.map(() => '?').join(',')}) AND submitted_at IS NOT NULL AND removed_at IS NULL AND (feedback_at IS NULL OR feedback_at<submitted_at) ORDER BY submitted_at`).all(...teams).map((p) => practiceOut(p, user)),
    mine: (user) => ({ feedback: q('SELECT * FROM practice_1x1 WHERE shadow_id=? AND removed_at IS NULL AND feedback IS NOT NULL AND feedback_seen=0 ORDER BY feedback_at DESC').all(user.id).map((p) => ({ ...practiceOut(p, user), feedback: p.feedback })) }),
    prune: () => { q("DELETE FROM practice_1x1 WHERE (removed_at IS NOT NULL AND removed_at<?) OR (updated_at<? AND shadow_id NOT IN (SELECT user_id FROM shadow WHERE active=1))").run(now() - 864e5, now() - 90 * 864e5);
      q('DELETE FROM practice_care WHERE practice_id NOT IN (SELECT id FROM practice_1x1)').run(); },   // its practice CARE review goes with it
  });

  // ----- extra information for Home: reminders, shout-outs, and a catch-up after time off -----
  const isoDaysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  route('GET', '/api/home-extra', ({ user, url }) => {
    const teams = noteTeams(user), ids = teams.map((t) => t.id), ph = ids.map(() => '?').join(','), today = localToday(), week = isoDaysAgo(6);
    const reminders = ids.length ? q(`SELECT r.id, r.html, r.until, r.repeat, r.team_id, t.name AS team FROM team_reminders r JOIN teams t ON t.id=r.team_id WHERE r.team_id IN (${ph}) AND r.until>=? ORDER BY r.until, r.id`).all(...ids, today).filter((r) => remToday(r, today)) : [];   // Home: only today's
    const mentions = ids.length ? q(`SELECT n.id, n.date, n.team_id, t.name AS team FROM team_note_mentions m JOIN team_notes n ON n.id=m.note_id JOIN teams t ON t.id=n.team_id WHERE m.user_id=? AND n.team_id IN (${ph}) AND n.date>=? AND n.date<=? ORDER BY n.date DESC`).all(user.id, ...ids, week, today) : [];
    const mgr = teams.filter((t) => access(user, t.id).manage).map((t) => t.id);
    const shout = mgr.length ? q(`SELECT u.id, u.name, COUNT(*) AS n FROM team_note_mentions m JOIN team_notes n ON n.id=m.note_id JOIN users u ON u.id=m.user_id WHERE n.team_id IN (${mgr.map(() => '?').join(',')}) AND n.date>=? AND n.date<=? GROUP BY u.id ORDER BY n DESC, u.name LIMIT 8`).all(...mgr, week, today) : [];
    let away = null; const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (isDate(from) && isDate(to) && from <= to && ids.length) {
      away = {
        notes: q(`SELECT COUNT(*) c FROM team_notes WHERE team_id IN (${ph}) AND date BETWEEN ? AND ? AND html<>''`).get(...ids, from, to).c,
        mentions: q(`SELECT COUNT(*) c FROM team_note_mentions m JOIN team_notes n ON n.id=m.note_id WHERE m.user_id=? AND n.team_id IN (${ph}) AND n.date BETWEEN ? AND ?`).get(user.id, ...ids, from, to).c,
        reminders: reminders.length,
      };
    }
    return { reminders, mentions, shout, away };
  });
  // ----- the weekly summary on Home (managers and directors): last week's team notes, 1x1s and new files, per team -----
  // Counts and dates only; attendance comes from the team data Home already has. Only teams this person runs or oversees.
  route('GET', '/api/home/week', ({ user, url }) => {
    if (!['manager', 'director'].includes(user.role)) return { teams: [], oneones: [] };
    const from = url.searchParams.get('from'); if (!isDate(from)) bad('Give the Monday the week starts on.');
    const d = new Date(from + 'T12:00:00'); d.setDate(d.getDate() + 6); const to = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const t0 = new Date(from + 'T00:00:00').getTime(), t1 = new Date(to + 'T00:00:00').getTime() + 86400e3;
    const teams = visibleTeams(user).filter((t) => t.level === 'owner' || t.level === 'director').map((t) => {
      const notes = q("SELECT date FROM team_notes WHERE team_id=? AND date BETWEEN ? AND ? AND html<>'' ORDER BY date").all(t.id, from, to).map((r) => r.date);
      let files = 0; try { files = q("SELECT COUNT(*) c FROM file_nodes n JOIN file_spaces s ON s.id=n.space_id WHERE s.team_id=? AND n.kind='file' AND n.deleted_at IS NULL AND n.created_at>=? AND n.created_at<?").get(t.id, t0, t1).c; } catch {}
      return { id: t.id, name: t.name, notes, files };
    });
    const oneones = q('SELECT t.id, u.name, (SELECT MAX(date) FROM oneone_entries e WHERE e.thread_id=t.id) AS last, (SELECT COUNT(*) FROM oneone_entries e WHERE e.thread_id=t.id AND e.date BETWEEN ? AND ?) AS week, t.skip_week, (SELECT COUNT(*) FROM oneone_followups f WHERE f.thread_id=t.id AND f.done_at IS NULL AND f.deleted_at IS NULL AND f.created_at<?) AS oldfu FROM oneone_threads t JOIN users u ON u.id=t.agent_id WHERE t.manager_id=? AND t.held_dept IS NULL AND u.disabled=0 ORDER BY u.name')
      .all(from, to, now() - 14 * 86400e3, user.id).map((r) => ({ name: r.name, last: r.last, met: r.week > 0, skipped: r.skip_week === from, oldFollowups: r.oldfu }));   // follow-ups open 2+ weeks: a count only
    return { from, to, teams, oneones };
  });
  // ---------- department notes and leadership notes ----------
  // One code path, two spaces (noteSpace): Department notes (dept_*, /api/departments/:id/notes) are read by the department's
  // agents too; Leadership notes (lead_*, /api/leadnotes/:id/notes) are only for the director and the managers who own a team
  // in the department. Admins never see either.
  function noteSpace(T) {
  // ---------- department notes: the notes for a department's (monthly) all-hands ----------
  // Work like team notes, minus reminders and note takers. Every manager with a team in the department and its
  // director read and write them (header and imports too); agents on its teams read them. Admins never see them.
  db.exec(`
  CREATE TABLE IF NOT EXISTS ${T.notes}(id INTEGER PRIMARY KEY, department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE, date TEXT NOT NULL,
    html TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, contributors TEXT NOT NULL DEFAULT '[]',
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL, UNIQUE(department_id, date));
  CREATE TABLE IF NOT EXISTS ${T.seen}(note_id INTEGER NOT NULL REFERENCES ${T.notes}(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, version INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(note_id, user_id));
  CREATE TABLE IF NOT EXISTS ${T.reacts}(note_id INTEGER NOT NULL REFERENCES ${T.notes}(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, emoji TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(note_id, user_id, emoji));
  CREATE TABLE IF NOT EXISTS ${T.mentions}(note_id INTEGER NOT NULL REFERENCES ${T.notes}(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, PRIMARY KEY(note_id, user_id));
  CREATE TABLE IF NOT EXISTS ${T.board}(department_id INTEGER PRIMARY KEY REFERENCES departments(id) ON DELETE CASCADE,
    blurb TEXT NOT NULL DEFAULT '', logo BLOB, logo_type TEXT, logo_ver INTEGER NOT NULL DEFAULT 0, updated_by INTEGER, updated_at INTEGER);
  CREATE INDEX IF NOT EXISTS ${T.notes}_date ON ${T.notes}(department_id, date);
  `);
  if (!q(`PRAGMA table_info(${T.board})`).all().some((c) => c.name === 'logo_h')) db.exec(`ALTER TABLE ${T.board} ADD COLUMN logo_h INTEGER`);
  function myDepts(user) {   // departments whose notes this person reads
    if (user.role === 'admin') return [];
    const ids = new Set();
    if (user.role === 'director') for (const d of q('SELECT id FROM departments WHERE director_id=?').all(user.id)) ids.add(d.id);
    if (user.role === 'manager') for (const t of q('SELECT DISTINCT department_id AS id FROM teams WHERE owner_id=? AND department_id IS NOT NULL').all(user.id)) ids.add(t.id);
    if (T.agents && user.role === 'agent' && user.person_id) { const r = q('SELECT t.department_id AS id FROM people p JOIN teams t ON t.id=p.team_id WHERE p.id=? AND p.deleted=0').get(user.person_id); if (r && r.id) ids.add(r.id); }
    return [...ids].map((id) => q('SELECT id, name, director_id FROM departments WHERE id=?').get(id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  }
  function deptAccess(user, deptId) {
    const d = q('SELECT * FROM departments WHERE id=?').get(+deptId); if (!d || user.role === 'admin') return { read: false };
    const director = user.role === 'director' && d.director_id === user.id;
    const manager = user.role === 'manager' && !!q('SELECT 1 FROM teams WHERE owner_id=? AND department_id=?').get(user.id, d.id);
    const agent = T.agents && user.role === 'agent' && !!user.person_id && !!q('SELECT 1 FROM people p JOIN teams t ON t.id=p.team_id WHERE p.id=? AND p.deleted=0 AND t.department_id=?').get(user.person_id, d.id);
    const write = director || manager;
    // a shadow with Department notes at Read-write (an agent whose home team is in this department) writes, but never manages
    const home = agent && SH ? SH.homeTeamOf(user) : null, sh = home && T.scope === 'dept' ? SH.level(user, home, 'dnotes') : null, shadow = !!sh && sh.level === 'write';
    return { dept: d, read: write || agent, write: write || shadow, manage: write, shadow: shadow ? home : null, shadowDrafts: shadow && sh.drafts };
  }
  const dneed = (user, id, what) => { const a = deptAccess(user, id); if (!a[what]) deny(); return a; };
  function deptMembers(deptId) {   // everyone who reads them: agents with a sign-in on its teams (not in the leaders' space), their managers, the director
    const agents = T.agents ? `SELECT u.id, u.name, u.username FROM people p JOIN teams t ON t.id=p.team_id JOIN users u ON u.person_id=p.id AND u.disabled=0 WHERE t.department_id=? AND p.deleted=0 AND u.role='agent'
      UNION ` : '';   // the leaders' space leaves agents out
    const rows = q(agents + `SELECT u.id, u.name, u.username FROM teams t JOIN users u ON u.id=t.owner_id AND u.disabled=0 AND u.role='manager' WHERE t.department_id=?
      UNION SELECT u.id, u.name, u.username FROM departments d JOIN users u ON u.id=d.director_id AND u.disabled=0 WHERE d.id=? ORDER BY 2`).all(...(T.agents ? [deptId] : []), deptId, deptId);
    return rows;
  }
  function deptUnread(user, deptId) {
    const since = new Date(Date.now() - 90 * 86400e3).toISOString().slice(0, 10);   // monthly meetings: look back a little further
    let count = 0, mention = false;
    for (const n of q(`SELECT n.id, n.version, n.updated_by, s.version AS seen FROM ${T.notes} n LEFT JOIN ${T.seen} s ON s.note_id=n.id AND s.user_id=? WHERE n.department_id=? AND n.date>=? AND n.html<>''`).all(user.id, deptId, since)) {
      if (n.updated_by === user.id) continue;
      if (n.seen == null || n.seen < n.version) { count++; if (q(`SELECT 1 FROM ${T.mentions} WHERE note_id=? AND user_id=?`).get(n.id, user.id)) mention = true; }
    }
    return { count, mention };
  }
  const dimg = (id) => `${T.api}/` + id + '/images/';
  route('GET', `${T.list}`, ({ user }) => ({
    departments: myDepts(user).map((d) => { const a = deptAccess(user, d.id), b = q(`SELECT logo_ver FROM ${T.board} WHERE department_id=? AND logo IS NOT NULL`).get(d.id);
      return { id: d.id, name: d.name, write: a.write, logo: b ? `${T.api}/` + d.id + '/logo?v=' + b.logo_ver : null, director: d.director_id ? nameOf(d.director_id) : null,
        last: (q(`SELECT MAX(date) d FROM ${T.notes} WHERE department_id=? AND html<>''`).get(d.id) || {}).d || null, unread: deptUnread(user, d.id) }; }),
  }));
  route('GET', `${T.api}/:id/notes`, ({ user, params, url }) => {
    const a = dneed(user, params.id, 'read'), d = a.dept;
    pruneDrafts(T.scope, d.id);
    const board = q(`SELECT blurb, logo_ver, logo_h, logo IS NOT NULL AS has_logo FROM ${T.board} WHERE department_id=?`).get(d.id) || { blurb: '', logo_ver: 0, has_logo: 0 };
    const s = (url.searchParams.get('q') || '').trim().slice(0, 100), before = url.searchParams.get('before'), around = url.searchParams.get('around');
    let notes;
    if (s) { const like = '%' + s.replace(/[\\%_]/g, (c) => '\\' + c) + '%'; notes = q(`SELECT * FROM ${T.notes} WHERE department_id=? AND text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT 60`).all(d.id, like); }
    else if (around && isDate(around)) notes = q(`SELECT * FROM ${T.notes} WHERE department_id=? AND date<=? ORDER BY date DESC LIMIT 15`).all(d.id, around).reverse().concat(q(`SELECT * FROM ${T.notes} WHERE department_id=? AND date>? ORDER BY date ASC LIMIT 5`).all(d.id, around)).sort((x1, x2) => x2.date.localeCompare(x1.date));
    else if (/^\d{4}-\d{2}$/.test(url.searchParams.get('month') || '')) notes = q(`SELECT * FROM ${T.notes} WHERE department_id=? AND substr(date,1,7)=? ORDER BY date`).all(d.id, url.searchParams.get('month'));
    else notes = q(`SELECT * FROM ${T.notes} WHERE department_id=? AND date<? ORDER BY date DESC LIMIT 20`).all(d.id, before && isDate(before) ? before : '9999-12-31');
    notes = notes.filter((n) => n.html);
    const older = notes.length ? !!q(`SELECT 1 FROM ${T.notes} WHERE department_id=? AND date<? AND html<>''`).get(d.id, notes[notes.length - 1].date) : false;
    const mem = deptMembers(d.id);
    return { dept: { id: d.id, name: d.name }, team: { id: d.id, name: d.name }, kind: T.scope, access: { write: a.write, manage: a.manage }, today: localToday(),
      board: { blurb: board.blurb, logo: board.has_logo ? `${T.api}/` + d.id + '/logo?v=' + board.logo_ver : null, logoH: board.logo_h || null },
      reminders: [], notes: notes.map((n) => noteOut(n, user, a.manage, T)), older, reactions: REACTIONS,
      members: mem.map((m) => ({ id: m.id, name: m.name, username: m.username })), memberCount: mem.length,
      drafts: a.write ? DRAFTS.mine(T.scope, d.id, user.id) : [] };   // only ever your own
  });
  route('POST', `${T.api}/:id/notes/todo`, ({ user, params, body }) => {   // { date, i, done }: tick a to-do item on the page
    const a = dneed(user, params.id, 'write'), b = body || {}; if (!isDate(b.date) || !Number.isInteger(b.i) || b.i < 0) bad('Choose an item.');
    if (a.shadowDrafts) bad('Your manager reviews what you write here, so tick it in the editor.');
    const cur = q(`SELECT * FROM ${T.notes} WHERE department_id=? AND date=?`).get(a.dept.id, b.date); if (!cur) deny();
    const html = tickTodo(cur.html, b.i, !!b.done); if (html == null) bad('That item isn’t there any more. Reload the page.');
    VERS.keep(T.scope, cur, user.id, false);
    q(`UPDATE ${T.notes} SET html=?, version=version+1, updated_by=?, updated_at=? WHERE id=?`).run(html, user.id, now(), cur.id);
    if (a.shadow) SH.did(user, a.shadow, 'dnotes', { mark: ['dnote', cur.id], link: '#/dept-notes/' + a.dept.id });
    return { ok: true };
  });
  route('GET', `${T.api}/:id/notes/history`, ({ user, params, url }) => {   // earlier versions: whoever reads these notes
    const a = dneed(user, params.id, 'read'), dt = url.searchParams.get('date'); if (!isDate(dt)) bad('Choose a date.');
    const n = q(`SELECT id FROM ${T.notes} WHERE department_id=? AND date=?`).get(a.dept.id, dt);
    return { versions: n ? VERS.list(T.scope, n.id) : [], canRestore: !!a.write };
  });
  route('GET', `${T.api}/:id/notes/day`, ({ user, params, url }) => {
    const a = dneed(user, params.id, 'write'), dt = url.searchParams.get('date'); if (!isDate(dt)) bad('Choose a date.');
    const n = q(`SELECT * FROM ${T.notes} WHERE department_id=? AND date=?`).get(a.dept.id, dt);
    const prev = q(`SELECT html, date FROM ${T.notes} WHERE department_id=? AND date<? AND html<>'' ORDER BY date DESC LIMIT 1`).get(a.dept.id, dt);
    return { note: n ? { html: n.html, version: n.version, updated_by: n.updated_by ? nameOf(n.updated_by) : null, updated_at: n.updated_at } : null, previous: prev || null,
      draft: DRAFTS.get(T.scope, a.dept.id, dt, user.id) };
  });
  function deptSave(user, d, date, c, cur, restore) {   // one entry per meeting date
    let id;
    if (cur) { VERS.keep(T.scope, cur, user.id, !!restore); const contrib = json(cur.contributors, []); if (!contrib.includes(user.id)) contrib.push(user.id); q(`UPDATE ${T.notes} SET html=?, text=?, version=version+1, contributors=?, updated_by=?, updated_at=? WHERE id=?`).run(c.html, c.text, JSON.stringify(contrib), user.id, now(), cur.id); id = cur.id; }
    else id = q(`INSERT INTO ${T.notes}(department_id,date,html,text,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`).run(d.id, date, c.html, c.text, JSON.stringify([user.id]), user.id, now(), user.id, now()).lastInsertRowid;
    q(`DELETE FROM ${T.mentions} WHERE note_id=?`).run(id); for (const uid of c.mentions) q(`INSERT OR IGNORE INTO ${T.mentions}(note_id,user_id) VALUES(?,?)`).run(id, uid);
    return id;
  }
  route('PUT', `${T.api}/:id/notes/day`, ({ user, params, body }) => {
    const a = dneed(user, params.id, 'write'), d = a.dept; if (!isDate(body.date)) bad('Choose a date.');
    const c = sanitize(body.html, new Set(deptMembers(d.id).map((m) => m.id)), dimg(d.id)), cur = q(`SELECT * FROM ${T.notes} WHERE department_id=? AND date=?`).get(d.id, body.date);
    if (a.shadowDrafts) {   // Drafts first: it waits for the manager
      if (!c.text.trim() && !/<(img|table|hr)/.test(c.html)) bad('Write something first.');
      const sent = SH.draft(user, a.shadow, 'dnote', { dept: d.id, date: body.date, html: c.html, base: cur ? cur.version : 0 }); DRAFTS.drop(T.scope, d.id, body.date, user.id);
      return { draft: sent };
    }
    if (cur && !body.force && +body.version !== cur.version) { const e = new HttpError(409, (cur.updated_by ? nameOf(cur.updated_by) : 'Someone') + ' saved these meeting notes while you were editing.'); e.extra = { current: { html: cur.html, version: cur.version, updated_by: nameOf(cur.updated_by) } }; throw e; }
    const id = deptSave(user, d, body.date, c, cur, body.restore), n = q(`SELECT * FROM ${T.notes} WHERE id=?`).get(id);
    q(`INSERT INTO ${T.seen}(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at`).run(id, user.id, n.version, now());
    audit(user.id, cur ? `${T.log}_edited` : `${T.log}_added`, { detail: { department: d.id, date: body.date } });
    DRAFTS.drop(T.scope, d.id, body.date, user.id);   // posted: their draft of this day is done
    if (a.shadow) SH.did(user, a.shadow, 'dnotes', { mark: ['dnote', id], link: '#/dept-notes/' + d.id });
    return { note: noteOut(n, user, a.manage, T) };
  });
  DRAFT_WRITE[T.scope] = (u, id) => deptAccess(u, id).write;
  draftRoutes(T.api, T.scope, (user, id) => { const d = dneed(user, id, 'write').dept; return { id: d.id, members: new Set(deptMembers(d.id).map((m) => m.id)), img: dimg(d.id) }; });
  route('POST', `${T.api}/:id/notes/import`, ({ user, params, body }) => {
    const a = dneed(user, params.id, 'manage'), d = a.dept, mode = ['skip', 'append', 'replace'].includes(body.mode) ? body.mode : 'skip';
    const list = Array.isArray(body.entries) ? body.entries : []; if (!list.length) bad('There are no meetings to import.'); if (list.length > 2000) bad('That is more than 2,000 entries. Split the file and import it in parts.');
    for (const e of list) if (!isDate(e && e.date)) bad('Every entry needs a valid date.');
    const ids = new Set(deptMembers(d.id).map((m) => m.id)), seen = new Set(), res = { added: 0, appended: 0, replaced: 0, skipped: 0 };
    db.exec('BEGIN');
    try {
      for (const e of list) {
        if (seen.has(e.date)) { res.skipped++; continue; } seen.add(e.date);
        const c = sanitize(e.html, ids, dimg(d.id)); if (!c.text && !/<(img|hr|table)/.test(c.html)) { res.skipped++; continue; }
        const cur = q(`SELECT * FROM ${T.notes} WHERE department_id=? AND date=?`).get(d.id, e.date);
        if (cur && cur.html && cur.html.trim() && mode === 'skip') { res.skipped++; continue; }
        const add = cur && mode === 'append' && cur.html.trim(), cc = add ? sanitize(cur.html + '<p><br></p>' + c.html, ids, dimg(d.id)) : c;
        const id = deptSave(user, d, e.date, cc, cur, true); if (!cur) res.added++; else if (add) res.appended++; else res.replaced++;
        const v = q(`SELECT version FROM ${T.notes} WHERE id=?`).get(id).version;   // history isn't "new" for anyone
        for (const uid of [...ids, user.id]) q(`INSERT INTO ${T.seen}(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at`).run(id, uid, v, now());
      }
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    audit(user.id, `${T.log}_imported`, { detail: { department: d.id, ...res } });
    return res;
  });
  route('POST', `${T.api}/:id/notes/move`, ({ user, params, body }) => {   // { from, to, version }
    const a = dneed(user, params.id, 'write'), d = a.dept;
    if (a.shadowDrafts) bad('Your manager reviews what you write here, so ask them to change the date.');
    const n = moveDay(T.notes, 'department_id', d.id, user, body); DRAFTS.move(T.scope, d.id, body.from, body.to, user.id, n.version - 1, n.version);
    q(`INSERT INTO ${T.seen}(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=excluded.version, at=excluded.at`).run(n.id, user.id, n.version, now());
    audit(user.id, `${T.log}_moved`, { detail: { department: d.id, from: body.from, to: body.to } });
    if (a.shadow) SH.did(user, a.shadow, 'dnotes', { mark: ['dnote', n.id], link: '#/dept-notes/' + d.id });
    return { note: noteOut(n, user, a.manage, T) };
  });
  route('DELETE', `${T.api}/:id/notes/:nid`, ({ user, params }) => {
    const a = dneed(user, params.id, 'manage'), n = q(`SELECT * FROM ${T.notes} WHERE id=? AND department_id=?`).get(+params.nid, a.dept.id) || deny();
    q(`DELETE FROM ${T.notes} WHERE id=?`).run(n.id); audit(user.id, `${T.log}_deleted`, { detail: { department: a.dept.id, date: n.date } }); return { ok: true };
  });
  route('POST', `${T.api}/:id/notes/seen`, ({ user, params, body }) => {
    const a = dneed(user, params.id, 'read');
    for (const nid of (Array.isArray(body.ids) ? body.ids : []).slice(0, 100)) {
      const n = q(`SELECT id, version FROM ${T.notes} WHERE id=? AND department_id=?`).get(+nid, a.dept.id); if (!n) continue;
      q(`INSERT INTO ${T.seen}(note_id,user_id,version,at) VALUES(?,?,?,?) ON CONFLICT(note_id,user_id) DO UPDATE SET version=MAX(version,excluded.version), at=CASE WHEN version<excluded.version THEN excluded.at ELSE at END`).run(n.id, user.id, n.version, now());
    }
    return { unread: unreadFor(user) };
  });
  route('POST', `${T.api}/:id/notes/:nid/react`, ({ user, params, body }) => {
    const a = dneed(user, params.id, 'read'), n = q(`SELECT * FROM ${T.notes} WHERE id=? AND department_id=?`).get(+params.nid, a.dept.id) || deny();
    if (!REACTIONS.includes(body.emoji)) bad('Pick a reaction.');
    if (q(`SELECT 1 FROM ${T.reacts} WHERE note_id=? AND user_id=? AND emoji=?`).get(n.id, user.id, body.emoji)) q(`DELETE FROM ${T.reacts} WHERE note_id=? AND user_id=? AND emoji=?`).run(n.id, user.id, body.emoji);
    else q(`INSERT INTO ${T.reacts}(note_id,user_id,emoji,at) VALUES(?,?,?,?)`).run(n.id, user.id, body.emoji, now());
    return { note: noteOut(n, user, a.manage, T) };
  });
  route('PUT', `${T.api}/:id/board`, ({ user, params, body }) => {
    const a = dneed(user, params.id, 'manage'), d = a.dept;
    q(`INSERT INTO ${T.board}(department_id) VALUES(?) ON CONFLICT(department_id) DO NOTHING`).run(d.id);
    if (body.blurb != null) q(`UPDATE ${T.board} SET blurb=?, updated_by=?, updated_at=? WHERE department_id=?`).run(sanitize(body.blurb, new Set(), dimg(d.id)).html, user.id, now(), d.id);
    if (body.logoH !== undefined) q(`UPDATE ${T.board} SET logo_h=? WHERE department_id=?`).run(logoH(body.logoH), d.id);
    if (body.logo === null) q(`UPDATE ${T.board} SET logo=NULL, logo_type=NULL, logo_ver=logo_ver+1 WHERE department_id=?`).run(d.id);
    else if (typeof body.logo === 'string') {
      const m = body.logo.match(/^data:(image\/(png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/); if (!m) bad('Upload a PNG, JPEG, WebP or GIF image.');
      const buf = Buffer.from(m[3], 'base64'); if (buf.length > 2.5e6) bad('That image is too large (2.5 MB max).');
      const real = imgIn({ data: 'data:image/png;base64,' + m[3] }).mime;   // what the bytes are
      q(`UPDATE ${T.board} SET logo=?, logo_type=?, logo_ver=logo_ver+1, updated_by=?, updated_at=? WHERE department_id=?`).run(buf, real, user.id, now(), d.id);
    }
    audit(user.id, `${T.log}_header_changed`, { detail: { department: d.id } });
    return { ok: true };
  });
  route('GET', `${T.api}/:id/logo`, { raw: true }, ({ user, params, res }) => {
    const a = dneed(user, params.id, 'read'), b = q(`SELECT logo, logo_type FROM ${T.board} WHERE department_id=?`).get(a.dept.id);
    if (!b || !b.logo) throw new HttpError(404, 'No logo.');
    res.writeHead(200, { 'Content-Type': b.logo_type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Length': b.logo.length });
    res.end(Buffer.from(b.logo));
  });
  route('POST', `${T.api}/:id/images`, ({ user, params, body }) => {
    const a = dneed(user, params.id, 'write'), { buf, mime } = imgIn(body);
    return { url: dimg(a.dept.id) + saveImg(T.scope, a.dept.id, buf, mime, user.id) };
  });
  route('GET', `${T.api}/:id/images/:iid`, { raw: true }, ({ user, params, res }) => {
    const a = dneed(user, params.id, 'read');
    imgOut(res, q(`SELECT mime, file, data FROM note_images WHERE id=? AND scope='${T.scope}' AND scope_id=?`).get(+params.iid, a.dept.id));
  });
    return { myDepts, deptAccess, dneed, deptMembers, deptUnread, deptSave, dimg, T };
  }
  const DEPT_SPACE = noteSpace({ notes: 'dept_notes', seen: 'dept_note_seen', reacts: 'dept_note_reacts', mentions: 'dept_note_mentions', board: 'dept_board', api: '/api/departments', list: '/api/dept-notes', scope: 'dept', log: 'dept.notes', agents: true });
  const LEAD_SPACE = noteSpace({ notes: 'lead_notes', seen: 'lead_note_seen', reacts: 'lead_note_reacts', mentions: 'lead_note_mentions', board: 'lead_board', api: '/api/leadnotes', list: '/api/lead-notes', scope: 'lead', log: 'lead.notes', agents: false });
  const { myDepts, deptAccess, dneed, deptMembers, deptUnread } = DEPT_SPACE;
  // publishing a shadow's draft (the manager, from their review): written as the shadow, labeled. If the day changed since the
  // shadow started, their part goes below what's there instead of over it.
  function publishDay(T, key, scopeId, date, html, shadowId, base, ids, img) {
    const cur = q(`SELECT * FROM ${T}_notes WHERE ${key}=? AND date=?`).get(scopeId, date);
    const merged = cur && cur.html.trim() && cur.version !== base ? cur.html + '<p><br></p>' + html : html, c = sanitize(merged, ids, img);
    let id;
    if (cur) { VERS.keep(T, cur, shadowId, true); const contrib = json(cur.contributors, []); if (!contrib.includes(shadowId)) contrib.push(shadowId);
      q(`UPDATE ${T}_notes SET html=?, text=?, version=version+1, contributors=?, updated_by=?, updated_at=? WHERE id=?`).run(c.html, c.text, JSON.stringify(contrib), shadowId, now(), cur.id); id = cur.id; }
    else id = q(`INSERT INTO ${T}_notes(${key},date,html,text,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`).run(scopeId, date, c.html, c.text, JSON.stringify([shadowId]), shadowId, now(), shadowId, now()).lastInsertRowid;
    q(`DELETE FROM ${T}_note_mentions WHERE note_id=?`).run(id); for (const uid of c.mentions) q(`INSERT OR IGNORE INTO ${T}_note_mentions(note_id,user_id) VALUES(?,?)`).run(id, uid);
    return id;
  }
  if (SH) {
    SH.onPublish('tnote', (d, data) => {
      if (!isDate(data.date)) bad('Choose a date.');
      const id = publishDay('team', 'team_id', d.team_id, data.date, String(data.html || ''), d.user_id, +data.base || 0, new Set(members(d.team_id).map((m) => m.id)), '/api/teams/' + d.team_id + '/images/');
      SH.mark('tnote', id, d.user_id); return { link: '#/team-notes/' + d.team_id };
    });
    SH.onPublish('dnote', (d, data) => {
      if (!isDate(data.date) || !q('SELECT 1 FROM teams WHERE id=? AND department_id=?').get(d.team_id, +data.dept)) bad('That department’s notes aren’t this team’s any more.');
      const id = publishDay('dept', 'department_id', +data.dept, data.date, String(data.html || ''), d.user_id, +data.base || 0, new Set(deptMembers(+data.dept).map((m) => m.id)), DEPT_SPACE.dimg(+data.dept));
      SH.mark('dnote', id, d.user_id); return { link: '#/dept-notes/' + data.dept };
    });
  }
  route('GET', '/api/notes-unread', ({ user }) => ({ team: unreadFor(user), oneone: oneoneUnread(user) }));

  // ---------- removed days: Undo, and the recycle bin (team, department and leadership notes, and 1x1 days) ----------
  // A removed day waits in notes_removed for 30 days, with who had seen it, reactions and mentions (a 1x1 day: its CARE review too),
  // then goes for good. The toast's Undo puts a whole batch back within 10 minutes; after that, the Recycle bin restores a day at a time.
  // Who: whoever manages those notes; a 1x1's bin is only its manager's (never the agent, the director or admins). Not in backups.
  db.exec(`CREATE TABLE IF NOT EXISTS notes_removed(id INTEGER PRIMARY KEY, scope TEXT NOT NULL, scope_id INTEGER NOT NULL, batch TEXT NOT NULL, removed_by INTEGER, removed_at INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS notes_removed_batch ON notes_removed(batch);`);
  const UNDO_MS = 10 * 60e3, BIN_DAYS = 30, BIN_MS = BIN_DAYS * 86400e3, BIN_MAX = 500;
  const NOTE_KINDS = {
    team: { t: 'team_notes', key: 'team_id', pre: 'team_note_', who: (user, id) => need(user, id, 'manage').team.id, log: (n, id) => ['team.notes_removed', { team: id, detail: { count: n } }], back: (n, id) => ['team.notes_restored', { team: id, detail: { count: n } }] },
    dept: { t: 'dept_notes', key: 'department_id', pre: 'dept_note_', who: (user, id) => dneed(user, id, 'manage').dept.id, log: (n, id) => ['dept.notes_removed', { detail: { department: id, count: n } }], back: (n, id) => ['dept.notes_restored', { detail: { department: id, count: n } }] },
    lead: { t: 'lead_notes', key: 'department_id', pre: 'lead_note_', who: (user, id) => LEAD_SPACE.dneed(user, id, 'manage').dept.id, log: (n, id) => ['lead.notes_removed', { detail: { department: id, count: n } }], back: (n, id) => ['lead.notes_restored', { detail: { department: id, count: n } }] },
  };
  const sweepRemoved = () => {
    q('DELETE FROM notes_removed WHERE removed_at<?').run(now() - BIN_MS);
    q("DELETE FROM notes_removed WHERE (scope='team' AND scope_id NOT IN (SELECT id FROM teams)) OR (scope IN ('dept','lead') AND scope_id NOT IN (SELECT id FROM departments)) OR (scope='oneone' AND scope_id NOT IN (SELECT id FROM oneone_threads))").run();
  };
  const binTrim = (scope, id) => q('DELETE FROM notes_removed WHERE scope=? AND scope_id=? AND id NOT IN (SELECT id FROM notes_removed WHERE scope=? AND scope_id=? ORDER BY removed_at DESC, id DESC LIMIT ?)').run(scope, id, scope, id, BIN_MAX);
  const dayTitle = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const binList = (scope, id) => ({ days: BIN_DAYS, canEmpty: true, items: q('SELECT id, removed_by, removed_at, data FROM notes_removed WHERE scope=? AND scope_id=? AND removed_at>=? ORDER BY removed_at DESC, id DESC').all(scope, id, now() - BIN_MS)
    .map((r) => { const n = (json(r.data, {}) || {}).note || {}; return { id: r.id, title: n.date ? dayTitle(n.date) : 'Notes', snippet: String(n.text || '').replace(/\s+/g, ' ').trim().slice(0, 140) + (json(r.data, {}).care ? (n.text ? ' · ' : '') + 'CARE review' : ''), deletedAt: r.removed_at, by: r.removed_by ? nameOf(r.removed_by) : null, purgeAt: r.removed_at + BIN_MS }; }) });
  // put one removed day back as it was, unless someone has written that day again in the meantime
  function putBack(K, id, r) {
    const d = json(r.data, null), n = d && d.note; q('DELETE FROM notes_removed WHERE id=?').run(r.id); if (!n) return false;
    const cur = q('SELECT id, html FROM ' + K.t + ' WHERE ' + K.key + '=? AND date=?').get(id, n.date);
    if (cur && cur.html.trim()) return false;
    if (cur) q('DELETE FROM ' + K.t + ' WHERE id=?').run(cur.id);
    const free = !q('SELECT 1 FROM ' + K.t + ' WHERE id=?').get(n.id);
    const nid = q('INSERT INTO ' + K.t + '(id,' + K.key + ',date,html,text,version,contributors,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(free ? n.id : null, id, n.date, n.html, n.text, n.version, n.contributors, n.created_by, n.created_at, n.updated_by, n.updated_at).lastInsertRowid;
    for (const s of d.seen || []) q('INSERT OR IGNORE INTO ' + K.pre + 'seen(' + (K.seenKey || 'note_id') + ',user_id,version,at) VALUES(?,?,?,?)').run(nid, s.user_id, s.version, s.at);
    if (K.pre !== 'oneone_') { for (const s of d.reacts || []) q('INSERT OR IGNORE INTO ' + K.pre + 'reacts(note_id,user_id,emoji,at) VALUES(?,?,?,?)').run(nid, s.user_id, s.emoji, s.at);
      for (const s of d.mentions || []) q('INSERT OR IGNORE INTO ' + K.pre + 'mentions(note_id,user_id) VALUES(?,?)').run(nid, s.user_id); }
    if (d.care) CARE.putRow(d.care);
    return true;
  }
  const stash = (scope, K, id, note, user, batch) => {
    const data = K.pre === 'oneone_' ? { note, seen: q('SELECT * FROM oneone_seen WHERE entry_id=?').all(note.id), care: CARE.takeDay(id, note.date) }
      : { note, seen: q('SELECT * FROM ' + K.pre + 'seen WHERE note_id=?').all(note.id), reacts: q('SELECT * FROM ' + K.pre + 'reacts WHERE note_id=?').all(note.id), mentions: q('SELECT * FROM ' + K.pre + 'mentions WHERE note_id=?').all(note.id) };
    const rid = q('INSERT INTO notes_removed(scope,scope_id,batch,removed_by,removed_at,data) VALUES(?,?,?,?,?,?)').run(scope, id, batch, user.id, now(), JSON.stringify(data)).lastInsertRowid;
    q('DELETE FROM ' + K.t + ' WHERE id=?').run(note.id); return Number(rid);
  };
  const OO_KIND = { t: 'oneone_entries', key: 'thread_id', pre: 'oneone_', seenKey: 'entry_id' };
  function ooStash(t, e, user) { const rid = tx2(() => stash('oneone', OO_KIND, t.id, e, user, crypto.randomBytes(12).toString('hex'))); binTrim('oneone', t.id); return rid; }
  sweepRemoved(); setInterval(() => { try { sweepRemoved(); } catch { /* next time */ } }, 5 * 60e3).unref();
  for (const [scope, K] of Object.entries(NOTE_KINDS)) {
    const base = scope === 'team' ? '/api/teams/:id/notes' : scope === 'lead' ? '/api/leadnotes/:id/notes' : '/api/departments/:id/notes';
    // every day that has notes, newest first, for the "Remove days" list (whoever manages the notes)
    route('GET', base + '/days', ({ user, params }) => {
      const id = K.who(user, params.id);
      return { today: localToday(), days: q('SELECT id, date, text, updated_by, created_at FROM ' + K.t + ' WHERE ' + K.key + "=? AND html<>'' ORDER BY date DESC").all(id)
        .map((n) => ({ id: n.id, date: n.date, snip: (n.text || '').replace(/\s+/g, ' ').trim().slice(0, 140), by: n.updated_by ? nameOf(n.updated_by) : null, added: localDay(n.created_at) })) };
    });
    route('POST', base + '/remove', ({ user, params, body }) => {
      const id = K.who(user, params.id), ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger))];
      if (!ids.length) bad('Choose at least one day.'); if (ids.length > 2000) bad('That is more than 2,000 days. Remove them in parts.');
      const batch = crypto.randomBytes(12).toString('hex'); let n = 0;
      sweepRemoved();
      db.exec('BEGIN');
      try {
        for (const nid of ids) {
          const note = q('SELECT * FROM ' + K.t + ' WHERE id=? AND ' + K.key + '=?').get(nid, id); if (!note) continue;   // only this team's (or department's) days
          stash(scope, K, id, note, user, batch); n++;
        }
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
      if (!n) bad('Those days are already gone.');
      binTrim(scope, id);
      audit(user.id, ...K.log(n, id));   // a count only, never dates or text
      return { removed: n, batch, undoMinutes: UNDO_MS / 60e3 };
    });
    // Undo: puts the days back as they were, unless someone has written that day again in the meantime
    route('POST', base + '/restore', ({ user, params, body }) => {
      const id = K.who(user, params.id), rows = q('SELECT * FROM notes_removed WHERE batch=? AND scope=? AND scope_id=? AND removed_at>=?').all(String(body.batch || ''), scope, id, now() - UNDO_MS);
      if (!rows.length) bad('It’s too late to undo that. Look in the Recycle bin: removed days wait there for ' + BIN_DAYS + ' days.');
      const res = { restored: 0, skipped: 0 };
      db.exec('BEGIN');
      try {
        for (const r of rows) {
          if (putBack(K, id, r)) res.restored++; else res.skipped++;
        }
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
      audit(user.id, ...K.back(res.restored, id));
      return res;
    });
    // the recycle bin: removed days, for whoever manages these notes
    route('GET', base + '/bin', ({ user, params }) => binList(scope, K.who(user, params.id)));
    route('POST', base + '/bin/:rid/restore', ({ user, params }) => {
      const id = K.who(user, params.id), r = q('SELECT * FROM notes_removed WHERE id=? AND scope=? AND scope_id=?').get(+params.rid, scope, id) || deny();
      const ok = tx2(() => putBack(K, id, r)); if (!ok) bad('That day has notes again, so the old ones weren’t put back.');
      audit(user.id, ...K.back(1, id)); return { ok: true };
    });
    route('DELETE', base + '/bin/:rid', ({ user, params }) => { const id = K.who(user, params.id); if (!q('DELETE FROM notes_removed WHERE id=? AND scope=? AND scope_id=?').run(+params.rid, scope, id).changes) deny(); return { ok: true }; });
    route('DELETE', base + '/bin', ({ user, params }) => { const id = K.who(user, params.id); q('DELETE FROM notes_removed WHERE scope=? AND scope_id=?').run(scope, id); return { ok: true }; });
  }
  const tx2 = (fn) => { db.exec('BEGIN'); try { const v = fn(); db.exec('COMMIT'); return v; } catch (err) { db.exec('ROLLBACK'); throw err; } };
  // a 1x1's recycle bin: only its manager's
  const ooBin = (user, id) => { const t = threadFor(user, id); if (t.manager_id !== user.id) deny(); return t; };
  route('GET', '/api/oneones/:id/bin', ({ user, params }) => binList('oneone', ooBin(user, params.id).id));
  route('POST', '/api/oneones/:id/bin/:rid/restore', ({ user, params }) => {
    const t = ooBin(user, params.id), r = q("SELECT * FROM notes_removed WHERE id=? AND scope='oneone' AND scope_id=?").get(+params.rid, t.id) || deny();
    if (!tx2(() => putBack(OO_KIND, t.id, r))) bad('That day has notes again, so the old ones weren’t put back.');
    return { ok: true };
  });
  route('DELETE', '/api/oneones/:id/bin/:rid', ({ user, params }) => { const t = ooBin(user, params.id); if (!q("DELETE FROM notes_removed WHERE id=? AND scope='oneone' AND scope_id=?").run(+params.rid, t.id).changes) deny(); return { ok: true }; });
  route('DELETE', '/api/oneones/:id/bin', ({ user, params }) => { const t = ooBin(user, params.id); q("DELETE FROM notes_removed WHERE scope='oneone' AND scope_id=?").run(t.id); return { ok: true }; });

  // search across everything (/api/search, in server.js): only what this person can already read, by the same rules as each page
  function searchIn(user, like, take) {
    const out = { teamNotes: [], deptNotes: [], leadNotes: [], oneones: [] };
    if (user.role === 'admin') return out;
    for (const t of noteTeams(user)) for (const n of q("SELECT id, date, text FROM team_notes WHERE team_id=? AND text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT ?").all(t.id, like, take)) out.teamNotes.push({ team: t.id, where: t.name, date: n.date, text: n.text });
    for (const d of myDepts(user)) for (const n of q("SELECT id, date, text FROM dept_notes WHERE department_id=? AND text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT ?").all(d.id, like, take)) out.deptNotes.push({ dept: d.id, where: d.name, date: n.date, text: n.text });
    for (const d of LEAD_SPACE.myDepts(user)) for (const n of q("SELECT id, date, text FROM lead_notes WHERE department_id=? AND text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT ?").all(d.id, like, take)) out.leadNotes.push({ dept: d.id, where: d.name, date: n.date, text: n.text });
    const threads = personalThreads(user).concat(user.role === 'director' ? q('SELECT * FROM oneone_threads WHERE manager_id<>? AND agent_id<>?').all(user.id, user.id).filter((t) => isDirectorFor(user, t)) : []);
    for (const t of threads) {
      const names = q('SELECT id, name FROM users WHERE id IN (?,?)').all(t.manager_id, t.agent_id), nm = (id) => (names.find((u) => u.id === id) || {}).name || '';
      const where = t.manager_id === user.id ? nm(t.agent_id) : t.agent_id === user.id ? nm(t.manager_id) : nm(t.manager_id) + ' and ' + nm(t.agent_id);
      for (const e of q("SELECT date, text FROM oneone_entries WHERE thread_id=? AND text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT ?").all(t.id, like, take)) out.oneones.push({ thread: t.id, where, date: e.date, text: e.text });
      for (const f of q("SELECT created_at, text FROM oneone_followups WHERE thread_id=? AND deleted_at IS NULL AND text LIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT ?").all(t.id, like, take)) out.oneones.push({ thread: t.id, where, date: localDay(f.created_at), text: 'Follow-up: ' + f.text });
    }
    return out;
  }
  // ---------- when an agent moves (server/transfer.js): who holds their 1x1 ----------
  // Decided Nov 18. Same department: the receiving manager gets the agent's 1x1 history and the old manager no longer sees
  // it. Another department: only the agent keeps reading it (toUid = the agent: their own "Earlier 1x1s"). Either way the
  // old manager's thread is emptied into the other one and removed: its days, finished CARE reviews and follow-ups move
  // (earlier days and reviews are marked handed: read-only from then on), pictures follow, and what only the writer saw
  // (CARE drafts, the recycle bin, a shadow's access) is dropped. Returns what Undo needs: both threads as they were.
  const OO_TABLES = [['oneone_threads', 'id'], ['oneone_entries', 'thread_id'], ['oneone_followups', 'thread_id'], ['oneone_goals', 'thread_id'], ['oneone_goal_notes', 'thread_id'], ['care_reviews', 'thread_id'], ['oneone_grants', 'thread_id'], ['oneone_asks', 'thread_id'], ['oneone_agent', 'thread_id']];
  function ooHandover(agentUid, fromUid, toUid) {
    const old = q('SELECT * FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(fromUid, agentUid); if (!old || fromUid === toUid || fromUid === agentUid || isPeer(old)) return null;
    const had = q('SELECT * FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(toUid, agentUid), ids = [old.id].concat(had ? [had.id] : []), snap = { ids, made: null, rows: {}, imgs: q("SELECT id FROM note_images WHERE scope='oneone' AND scope_id=?").all(old.id).map((r) => r.id), old: old.id };
    for (const [tb, col] of OO_TABLES) snap.rows[tb] = [].concat(...ids.map((id) => q('SELECT * FROM ' + tb + ' WHERE ' + col + '=?').all(id)));
    snap.rows.oneone_seen = [].concat(...ids.map((id) => q('SELECT s.* FROM oneone_seen s JOIN oneone_entries e ON e.id=s.entry_id WHERE e.thread_id=?').all(id)));
    snap.rows.notes_removed = [].concat(...ids.map((id) => q("SELECT * FROM notes_removed WHERE scope='oneone' AND scope_id=?").all(id)));
    q('INSERT OR IGNORE INTO oneone_threads(manager_id,agent_id,created_at) VALUES(?,?,?)').run(toUid, agentUid, now());
    const nt = q('SELECT * FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(toUid, agentUid), t = now(); if (!had) snap.made = nt.id;
    const re = (html) => String(html || '').split('/api/oneones/' + old.id + '/images/').join('/api/oneones/' + nt.id + '/images/').split('/api/oneones/' + old.id + '/audio/').join('/api/oneones/' + nt.id + '/audio/'), who = nameOf(fromUid);
    for (const e of q('SELECT * FROM oneone_entries WHERE thread_id=?').all(old.id)) {
      const tg = q('SELECT * FROM oneone_entries WHERE thread_id=? AND date=?').get(nt.id, e.date);
      if (!tg) { q('UPDATE oneone_entries SET thread_id=?, html=?, handed_at=? WHERE id=?').run(nt.id, re(e.html), t, e.id); if (toUid !== agentUid) q('INSERT OR REPLACE INTO oneone_seen(entry_id,user_id,version,at) VALUES(?,?,?,?)').run(e.id, toUid, e.version, t); continue; }
      // both wrote on that day: the earlier notes go under the day's own
      if (e.html) { const contrib = [...new Set(json(tg.contributors, []).concat(json(e.contributors, [])))];
        q('UPDATE oneone_entries SET html=?, text=?, contributors=?, version=version+1 WHERE id=?').run(tg.html + '<p><strong>Earlier notes from ' + String(who).replace(/[&<>]/g, '') + ':</strong></p>' + re(e.html), (tg.text + '\n' + e.text).trim(), JSON.stringify(contrib), tg.id); }
      q('DELETE FROM oneone_seen WHERE entry_id=?').run(e.id); q('DELETE FROM oneone_entries WHERE id=?').run(e.id);
    }
    for (const r of q('SELECT * FROM care_reviews WHERE thread_id=?').all(old.id)) {
      if (r.state !== 'done' || r.removed_at || q('SELECT 1 FROM care_reviews WHERE thread_id=? AND date=?').get(nt.id, r.date)) q('DELETE FROM care_reviews WHERE id=?').run(r.id);   // drafts were the writer's alone
      else { q('UPDATE care_reviews SET thread_id=?, handed_at=? WHERE id=?').run(nt.id, t, r.id); CARE.handOver(r.id, re); }   // its call or email follows; a review waiting for the agent's score stops waiting
    }
    AG.handOver(old.id, nt.id, toUid === agentUid, t);   // the agent's own words go along (waiting topics, not into Earlier 1x1s)
    q('UPDATE oneone_followups SET thread_id=? WHERE thread_id=?').run(nt.id, old.id);
    q('UPDATE oneone_goals SET thread_id=? WHERE thread_id=?').run(nt.id, old.id); q('UPDATE oneone_goal_notes SET thread_id=? WHERE thread_id=?').run(nt.id, old.id);   // goals go with the 1x1
    q("UPDATE note_images SET scope_id=? WHERE scope='oneone' AND scope_id=?").run(nt.id, old.id);
    q("DELETE FROM notes_removed WHERE scope='oneone' AND scope_id=?").run(old.id); q('DELETE FROM oneone_grants WHERE thread_id=?').run(old.id); q('DELETE FROM oneone_asks WHERE thread_id=?').run(old.id); q('DELETE FROM oneone_mgrnotes WHERE thread_id=?').run(old.id);
    q('DELETE FROM oneone_threads WHERE id=?').run(old.id);
    return snap;
  }
  // moved inside the department to a team with no manager: held for the agent (see heldSweep). A shadow's access ends.
  function ooHold(agentUid, fromUid, deptId) {
    const t = q('SELECT * FROM oneone_threads WHERE manager_id=? AND agent_id=?').get(fromUid, agentUid); if (!t || deptId == null || fromUid === agentUid || isPeer(t)) return null;
    q('UPDATE oneone_threads SET held_dept=? WHERE id=?').run(deptId, t.id); q('UPDATE oneone_grants SET stopped_at=? WHERE thread_id=? AND stopped_at IS NULL').run(now(), t.id); q('DELETE FROM oneone_asks WHERE thread_id=?').run(t.id);
    return { id: t.id, was: t.held_dept };
  }
  const ooUnhold = (snap) => { if (snap) q('UPDATE oneone_threads SET held_dept=? WHERE id=?').run(snap.was, snap.id); };
  // the agent's held 1x1s, settled for the team they're on now (a move): what Undo needs
  const ooHeldMove = (agentUid, T) => q('SELECT * FROM oneone_threads WHERE agent_id=? AND held_dept IS NOT NULL').all(agentUid).map((t) => heldSettle(t, T)).filter(Boolean);
  function ooHandback(snap) {   // Undo: both threads go back to how they were
    if (!snap) return;
    for (const id of snap.ids.concat(snap.made ? [snap.made] : [])) {
      q('DELETE FROM oneone_seen WHERE entry_id IN (SELECT id FROM oneone_entries WHERE thread_id=?)').run(id);
      for (const [tb, col] of OO_TABLES.slice(1)) q('DELETE FROM ' + tb + ' WHERE ' + col + '=?').run(id);
      q("DELETE FROM notes_removed WHERE scope='oneone' AND scope_id=?").run(id); q('DELETE FROM oneone_threads WHERE id=?').run(id);
    }
    for (const tb of ['oneone_threads', 'oneone_entries', 'oneone_seen', 'oneone_followups', 'oneone_goals', 'oneone_goal_notes', 'care_reviews', 'oneone_grants', 'oneone_asks', 'oneone_agent', 'notes_removed']) for (const r of snap.rows[tb] || []) {
      const cols = Object.keys(r); q('INSERT OR REPLACE INTO ' + tb + '(' + cols.join(',') + ') VALUES(' + cols.map(() => '?').join(',') + ')').run(...cols.map((c) => r[c])); }
    for (const id of snap.imgs || []) q("UPDATE note_images SET scope_id=? WHERE id=? AND scope='oneone'").run(snap.old, id);
  }
  const readImg = (file) => AR.readSync(IMG_DIR, file);   // a picture's bytes (team backups)
  // the 1x1 prep view (server/prep.js): a manager's tool. The agent's own manager (who writes this 1x1), and the
  // director read-only. Never the agent, a shadow, a manager the team is shared with (they never open the 1x1) or admins.
  // Only an agent's 1x1 (never a director's with a manager), never Earlier 1x1s, never a held one for the manager who wrote it.
  function prepAccess(user, id) {
    const t = threadFor(user, id);
    if (isPeer(t) || isArchive(t) || roleOf(t.agent_id) !== 'agent') deny();
    const write = t.manager_id === user.id && !isHeld(t), dir = isDirectorFor(user, t); if (!write && !dir) deny();
    // the last 1x1 before today: the latest earlier day with notes. (A day with only a CARE review doesn't count here, though
    // it does for "1x1 due": reviews done between 1x1s are exactly what prep should show.)
    const today = localToday(), last = q("SELECT MAX(date) d FROM oneone_entries WHERE thread_id=? AND html<>'' AND date<?").get(t.id, today).d || null;
    return { t, write, today, last, goals: goalsOf(t.id, user).filter((g) => g.state === 'open'), care: [...CARE.forThread(t, user).values()].filter((r) => !r.draft) };
  }
  return { prepAccess, localDay, sanitize, access, unreadFor, IMG_DIR, readImg, cleanupImages, imageStats, saveImg, imgIn, imgOut, members, deptMembers, searchIn, leadMembers: LEAD_SPACE.deptMembers, CARE, ooHandover, ooHandback, ooHold, ooUnhold, ooHeldMove, goalsExport, goalsImport, AG };
};
