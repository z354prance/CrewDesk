'use strict';
// Files (a module): real folders at three levels, shown under one Files page with a switch at the top.
//  - Team files: a team's space, on when its manager (or director) turns on the "Files" module for the team.
//  - Department files: a department's space, turned on by its director, visible to every team in the department.
//  - My files: each person's private space, turned on by that person under Account.
// Who can do what (stage 1; per-folder access and sharing come next):
//  - Team: its manager (and full-cover shares) do everything; agents on the team see everything and add files, and
//    change or delete their own uploads; the director and "notes and attendance" shares read. The team's manager and
//    the director empty the team's recycle bin.
//  - Department: the director does everything (and empties its bin); managers and agents on its teams read.
//  - My files: only the owner.
//  - Admins never see names or contents, only sizes. There are no links that work without signing in.
// Storage: each file's bytes are kept once, by their SHA-256, through `store` (the local disk: data/files/<sha>); a
// Nextcloud store can replace it behind the same calls later.
module.exports = function setupFiles(x) {
  const homeFirst = x.homeFirst;   // the person's own team first (server.js)
  const { db, q, now, route, personTeams, bad, deny, HttpError, audit, getSetting, setSetting, teamLevel, visibleTeams, tx, DATA_DIR, requireAdmin, MODS } = x;
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib'), { pdfText } = require('./pdftext.js');   // PDFs' words, for Search everything

  db.exec(`
  CREATE TABLE IF NOT EXISTS file_spaces(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('team','dept','user','lead')),
    team_id INTEGER UNIQUE REFERENCES teams(id) ON DELETE SET NULL, department_id INTEGER UNIQUE REFERENCES departments(id) ON DELETE SET NULL,
    user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE, enabled INTEGER NOT NULL DEFAULT 0, quota INTEGER, created_at INTEGER NOT NULL,
    lead_dept_id INTEGER UNIQUE REFERENCES departments(id) ON DELETE SET NULL);
  CREATE TABLE IF NOT EXISTS file_nodes(id INTEGER PRIMARY KEY, space_id INTEGER NOT NULL REFERENCES file_spaces(id) ON DELETE CASCADE,
    parent_id INTEGER REFERENCES file_nodes(id), kind TEXT NOT NULL CHECK(kind IN ('folder','file')), name TEXT NOT NULL,
    sha TEXT, size INTEGER NOT NULL DEFAULT 0, mime TEXT, view TEXT, adds TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL,
    deleted_at INTEGER, deleted_by INTEGER, bin_top INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS file_nodes_parent ON file_nodes(space_id, parent_id);
  CREATE INDEX IF NOT EXISTS file_nodes_bin ON file_nodes(space_id, deleted_at);
  CREATE TABLE IF NOT EXISTS file_versions(id INTEGER PRIMARY KEY, node_id INTEGER NOT NULL REFERENCES file_nodes(id) ON DELETE CASCADE,
    sha TEXT NOT NULL, size INTEGER NOT NULL, mime TEXT, created_by INTEGER, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS file_versions_node ON file_versions(node_id, created_at);
  CREATE TABLE IF NOT EXISTS file_people(node_id INTEGER NOT NULL REFERENCES file_nodes(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    can TEXT NOT NULL CHECK(can IN ('view','edit')), PRIMARY KEY(node_id, user_id));
  CREATE INDEX IF NOT EXISTS file_people_user ON file_people(user_id);
  CREATE TABLE IF NOT EXISTS file_pins(node_id INTEGER PRIMARY KEY REFERENCES file_nodes(id) ON DELETE CASCADE, space_id INTEGER NOT NULL, pinned_by INTEGER, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS file_follows(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, node_id INTEGER NOT NULL REFERENCES file_nodes(id) ON DELETE CASCADE,
    seen_at INTEGER NOT NULL, PRIMARY KEY(user_id, node_id));
  CREATE TABLE IF NOT EXISTS file_opens(node_id INTEGER NOT NULL REFERENCES file_nodes(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, times INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(node_id, user_id));
  `);

  // Leadership files (Nov 12): a fourth kind of space, one per department, for its director and the managers of its teams.
  // Older databases get it by rebuilding file_spaces once (a CHECK can't be changed in place), with foreign keys off so
  // nothing that points at a space is touched; every row and id is kept.
  if (!/'lead'/.test((q("SELECT sql FROM sqlite_master WHERE type='table' AND name='file_spaces'").get() || {}).sql || '')) {
    const cols = q('PRAGMA table_info(file_spaces)').all().map((c) => c.name).filter((c) => c !== 'lead_dept_id').join(',');
    db.exec('PRAGMA foreign_keys=OFF');
    try {
      db.exec('BEGIN');
      db.exec(`CREATE TABLE file_spaces_new(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('team','dept','user','lead')),
        team_id INTEGER UNIQUE REFERENCES teams(id) ON DELETE SET NULL, department_id INTEGER UNIQUE REFERENCES departments(id) ON DELETE SET NULL,
        user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE, enabled INTEGER NOT NULL DEFAULT 0, quota INTEGER, created_at INTEGER NOT NULL,
        lead_dept_id INTEGER UNIQUE REFERENCES departments(id) ON DELETE SET NULL)`);
      db.exec(`INSERT INTO file_spaces_new(${cols}) SELECT ${cols} FROM file_spaces; DROP TABLE file_spaces; ALTER TABLE file_spaces_new RENAME TO file_spaces;`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys=ON'); }
  }

  // ---------- settings (admin) ----------
  const GB = 1024 ** 3, MB = 1024 ** 2;
  const BLOCKED = 'exe,bat,cmd,com,scr,pif,msi,msp,ps1,psm1,vbs,vbe,js,jse,wsf,wsh,hta,cpl,jar,sh,reg,lnk,dll,app,dmg,apk';
  const blockedList = () => getSetting('files_blocked', BLOCKED).split(',').map((s) => s.trim().toLowerCase().replace(/^\./, '')).filter(Boolean);
  const cfg = () => ({
    on: MODS.allowed('files'),
    maxFile: +getSetting('files_max_file', String(200 * MB)),
    userQuota: +getSetting('files_user_quota', String(2 * GB)),
    teamQuota: +getSetting('files_team_quota', String(10 * GB)),
    deptQuota: +getSetting('files_dept_quota', String(20 * GB)),
    blocked: blockedList(),
  });
  const BIN_DAYS = 30, KEEP_VERSIONS = 10, VERSION_DAYS = 30;

  // ---------- storage: bytes by SHA-256 ----------
  const FILE_DIR = path.join(DATA_DIR, 'files'), TMP_DIR = path.join(DATA_DIR, 'files-tmp');
  fs.mkdirSync(FILE_DIR, { recursive: true }); fs.mkdirSync(TMP_DIR, { recursive: true });
  // where the bytes live (CrewDesk's disk or Nextcloud) and virus scanning: server/filestore.js
  const FS = require('./filestore.js')({ db, q, now, HttpError, getSetting, setSetting, DATA_DIR, enc: (t) => x.enc(t), dec: (t) => x.dec(t), SIDE: x.SIDE, CRYPT: x.CRYPT, AR: x.AR });
  // an upload, streamed to a temporary file while counting and hashing
  function receive(req, max) {
    return new Promise((ok, no) => {
      const tmp = path.join(TMP_DIR, crypto.randomBytes(12).toString('hex')), out = fs.createWriteStream(tmp), h = crypto.createHash('sha256');
      let size = 0, failed = false, head = Buffer.alloc(0), crc = 0;
      const fail = (e) => { if (failed) return; failed = true; out.destroy(); req.destroy(); fs.rmSync(tmp, { force: true }); no(e); };
      req.on('data', (c) => { size += c.length; if (size > max) return fail(new HttpError(413, 'That file is larger than ' + fmtBytes(max) + ', the most one file can be.')); h.update(c); crc = zlib.crc32(c, crc); if (head.length < 4100) head = Buffer.concat([head, c.subarray(0, 4100)]); });
      req.on('error', fail); out.on('error', fail);
      out.on('finish', () => { if (!failed) ok({ tmp, size, sha: h.digest('hex'), head, crc: crc >>> 0 }); });
      req.pipe(out);
    });
  }
  const fmtBytes = (n) => (n >= GB ? (n / GB).toFixed(n >= 10 * GB ? 0 : 1) + ' GB' : n >= MB ? Math.round(n / MB) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  // what a file really is, from its first bytes: only these are ever shown inside the page
  function sniff(head, name) {
    const h = head.subarray(0, 16).toString('hex'), s = (a, b) => head.subarray(a, b).toString('latin1'), ext = (name.match(/\.([a-z0-9]{1,8})$/i) || [])[1]?.toLowerCase();
    if (h.startsWith('89504e47')) return 'image/png';
    if (h.startsWith('ffd8ff')) return 'image/jpeg';
    if (h.startsWith('47494638')) return 'image/gif';
    if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'image/webp';
    if (s(0, 5) === '%PDF-') return 'application/pdf';
    if (s(4, 8) === 'ftyp') return ['m4a', 'mp3'].includes(ext) ? 'audio/mp4' : 'video/mp4';
    if (h.startsWith('1a45dfa3')) return 'video/webm';
    if (s(0, 3) === 'ID3' || h.startsWith('fffb') || h.startsWith('fff3')) return 'audio/mpeg';
    if (s(0, 4) === 'OggS') return 'audio/ogg';
    if (s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE') return 'audio/wav';
    if (['txt', 'csv', 'md', 'log', 'json', 'tsv'].includes(ext) && !head.includes(0)) { try { new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, Math.min(head.length, 4000))); return 'text/plain'; } catch {} }
    return 'application/octet-stream';
  }
  const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain', 'video/mp4', 'video/webm', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav']);

  // ---------- spaces and who can do what ----------
  const COL = { team: 'team_id', dept: 'department_id', user: 'user_id', lead: 'lead_dept_id' };
  const spaceById = (id) => q('SELECT * FROM file_spaces WHERE id=?').get(+id);
  function spaceFor(kind, id, create) {
    let s = q('SELECT * FROM file_spaces WHERE ' + COL[kind] + '=?').get(id);
    if (!s && create) {
      const sid = q('INSERT INTO file_spaces(kind,' + COL[kind] + ',created_at) VALUES(?,?,?)').run(kind, id, now()).lastInsertRowid;
      s = spaceById(sid);
    }
    return s;
  }
  // a team's space is on while its Files module is; a department's always exists for its director, and each of its teams
  // sees it while the director has that team's Department files module on; My files has its owner's switch
  const isEnabled = (s) => !!s && cfg().on && (s.kind === 'team' ? !!s.team_id && MODS.isOn(s.team_id, 'files') : s.kind === 'dept' ? !!s.department_id : s.kind === 'lead' ? !!s.lead_dept_id : !!s.enabled);
  const quotaOf = (s) => (s.quota != null ? s.quota : s.kind === 'team' ? cfg().teamQuota : s.kind === 'dept' || s.kind === 'lead' ? cfg().deptQuota : cfg().userQuota);
  // Leadership files: the department's director runs them (like a team's manager); the managers who own a team in the
  // department are its members (like a team's agents). Never agents, never admins.
  const leadsDept = (user, deptId) => user.role === 'manager' && !!q('SELECT 1 FROM teams WHERE department_id=? AND owner_id=?').get(deptId, user.id);
  // everything that takes space: files (in the bin too) and their old versions
  const usageOf = (spaceId) => q("SELECT COALESCE(SUM(size),0) n FROM file_nodes WHERE space_id=? AND kind='file'").get(spaceId).n + q('SELECT COALESCE(SUM(v.size),0) n FROM file_versions v JOIN file_nodes f ON f.id=v.node_id WHERE f.space_id=?').get(spaceId).n;
  const binBytes = (spaceId) => q("SELECT COALESCE(SUM(size),0) n FROM file_nodes WHERE space_id=? AND kind='file' AND deleted_at IS NOT NULL").get(spaceId).n;
  const onTeam = (user, teamId) => !!user.person_id && personTeams(user.person_id).includes(teamId);   // home or extra team
  // on a team in the department (its manager or an agent) whose Department files module the director turned on
  const inDept = (user, deptId) => MODS.allowed('deptfiles') && (!!q("SELECT 1 FROM teams t JOIN team_modules m ON m.team_id=t.id AND m.module='deptfiles' WHERE t.department_id=? AND t.owner_id=?").get(deptId, user.id) ||
    (!!user.person_id && !!q("SELECT 1 FROM team_people tp JOIN teams t ON t.id=tp.team_id JOIN team_modules m ON m.team_id=t.id AND m.module='deptfiles' WHERE tp.person_id=? AND t.department_id=?").get(user.person_id, deptId)));
  // a person's standing in a space: 'owner', 'manage', 'director' (reads everything, and empties a team's bin),
  // 'read' (a share with notes and attendance: reads everything), 'member' (an agent on the team, or anyone in the
  // department for department files: what they see and add follows the folder settings), or null
  function role(user, s) {
    if (!s) return null;
    if (s.kind === 'user') return s.user_id === user.id ? 'owner' : null;
    if (user.role === 'admin') return null;
    if (s.kind === 'lead') { const d = s.lead_dept_id && q('SELECT director_id FROM departments WHERE id=?').get(s.lead_dept_id); return d && user.role === 'director' && d.director_id === user.id ? 'manage' : s.lead_dept_id && leadsDept(user, s.lead_dept_id) ? 'member' : null; }
    if (s.kind === 'dept') { const d = s.department_id && q('SELECT director_id FROM departments WHERE id=?').get(s.department_id); return d && d.director_id === user.id ? 'manage' : s.department_id && inDept(user, s.department_id) ? 'member' : null; }
    const lvl = teamLevel(user, s.team_id);
    if (lvl === 'owner' || lvl === 'edit') return 'manage';
    if (lvl === 'director') return 'director';
    if (lvl === 'view') return 'read';
    return user.role === 'agent' && onTeam(user, s.team_id) ? 'member' : null;
  }
  const chain = (node) => { const out = []; let n = node; for (let i = 0; n && i < 64; i++) { out.push(n); n = n.parent_id ? q('SELECT * FROM file_nodes WHERE id=?').get(n.parent_id) : null; } return out; };   // the node, its folder, that folder's folder...
  const shareOf = (user, nodes) => { if (!nodes.length || !stillWith(user, spaceById(nodes[0].space_id))) return null; for (const n of nodes) { const p = q('SELECT can FROM file_people WHERE node_id=? AND user_id=?').get(n.id, user.id); if (p) return { can: p.can, at: n.id }; } return null; };
  // folder settings (team and department files): the nearest folder with its own setting decides.
  //   view: 'team' (everyone in the team or department), 'managers' (team: its managers; department: its managers),
  //         'people' (the people chosen on that folder);  adds: 'team' (everyone who can see it) or 'lead' (only who runs it)
  const DEFAULT_ADDS = { team: 'team', dept: 'lead', lead: 'team' };
  function rules(s, nodes) {
    const v = nodes.find((n) => n.kind === 'folder' && n.view), a = nodes.find((n) => n.kind === 'folder' && n.adds);
    return { view: v ? v.view : 'team', viewAt: v || null, adds: a ? a.adds : DEFAULT_ADDS[s.kind] };
  }
  const isDeptManager = (user, s) => s.kind === 'dept' && user.role === 'manager' && !!q("SELECT 1 FROM teams t JOIN team_modules m ON m.team_id=t.id AND m.module='deptfiles' WHERE t.department_id=? AND t.owner_id=?").get(s.department_id, user.id);
  // what this person can do with a node (or with the top of a space, when node is null): { see, add, change, manage }
  function access(user, s, node) {
    const r = role(user, s), nodes = node ? chain(node) : [], folderish = !node || node.kind === 'folder';
    if (r === 'owner' || r === 'manage') return { see: true, add: folderish, change: true, manage: true, role: r };
    if (r === 'director' || r === 'read') return { see: true, add: false, change: false, manage: false, role: r };
    if (s.kind === 'user') {   // someone else's My files: only what's shared with them
      const sh = nodes.length ? shareOf(user, nodes) : null;
      return sh ? { see: true, add: sh.can === 'edit' && folderish, change: sh.can === 'edit' && sh.at !== node.id, manage: false, role: 'shared', share: sh.can, shareAt: sh.at } : { see: false };
    }
    if (r !== 'member') return { see: false };
    const rl = rules(s, nodes);
    const see = rl.view === 'team' || (rl.view === 'managers' && isDeptManager(user, s)) || (rl.view === 'people' && !!q('SELECT 1 FROM file_people WHERE node_id=? AND user_id=?').get(rl.viewAt.id, user.id));
    const add = see && folderish && rl.adds === 'team';
    return { see, add, change: see && !!node && node.created_by === user.id && (node.kind === 'file' || rl.adds === 'team'), manage: false, role: r };
  }
  const binCan = (user, s) => ['owner', 'manage'].includes(role(user, s)) || (s.kind === 'team' && role(user, s) === 'director');   // who empties the bin
  const nodeById = (id) => q('SELECT * FROM file_nodes WHERE id=?').get(+id);
  function need(user, nodeId, what, inBin) {
    const n = nodeById(nodeId); if (!n || (!inBin && n.deleted_at)) bad('That file or folder isn’t here any more.');
    const s = spaceById(n.space_id); if (!isEnabled(s)) deny();
    const a = access(user, s, n); if (!a[what]) deny();
    return { n, s, a };
  }
  const spaceOpen = (id) => { const s = spaceById(id); if (!isEnabled(s)) deny(); return s; };   // where folderFor() then checks the person may add
  function spaceNeed(user, spaceId, what) {
    const s = spaceById(spaceId); if (!isEnabled(s)) deny();
    const a = access(user, s, null); if (!a[what]) deny();
    return { s, a };
  }
  const nameOf = (id) => (id ? (q('SELECT name FROM users WHERE id=?').get(id) || {}).name || 'Someone' : null);
  const out = (n, a) => ({ id: n.id, kind: n.kind, name: n.name, size: n.size, mime: n.mime, inline: n.kind === 'file' && INLINE.has(n.mime), parent: n.parent_id,
    created_by: nameOf(n.created_by), created_at: n.created_at, updated_by: nameOf(n.updated_by), updated_at: n.updated_at,
    versions: n.kind === 'file' ? q('SELECT COUNT(*) c FROM file_versions WHERE node_id=?').get(n.id).c : 0,
    can: a ? { change: !!a.change, add: !!a.add, manage: !!a.manage } : undefined, deleted_at: n.deleted_at || undefined, deleted_by: n.deleted_at ? nameOf(n.deleted_by) : undefined,
    items: n.kind === 'folder' ? q('SELECT COUNT(*) c FROM file_nodes WHERE parent_id=? AND deleted_at IS NULL').get(n.id).c : undefined,
    view: n.view || undefined, adds: n.adds || undefined, people: q('SELECT COUNT(*) c FROM file_people WHERE node_id=?').get(n.id).c || undefined,
    pinned: n.kind === 'file' && !!q('SELECT 1 FROM file_pins WHERE node_id=?').get(n.id) || undefined });
  const children = (spaceId, parentId) => q('SELECT * FROM file_nodes WHERE space_id=? AND ' + (parentId ? 'parent_id=?' : 'parent_id IS NULL') + ' AND deleted_at IS NULL ORDER BY kind DESC, name COLLATE NOCASE').all(...(parentId ? [spaceId, parentId] : [spaceId]));
  const cleanName = (v) => {
    const s = String(v ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\]/g, '').replace(/\s+/g, ' ').trim();
    if (!s || s === '.' || s === '..') bad('Give it a name.'); if (s.length > 200) bad('That name is too long.'); return s;
  };
  const extOf = (name) => ((String(name).match(/\.([^.\s]{1,12})$/) || [])[1] || '').toLowerCase();
  function checkType(name) { const e = extOf(name); if (e && cfg().blocked.includes(e)) bad('“' + name + '” can’t be uploaded: .' + e + ' files are blocked here because they can run programs. Ask an admin if you need one.'); }
  const sibling = (spaceId, parentId, name, except) => q('SELECT * FROM file_nodes WHERE space_id=? AND ' + (parentId ? 'parent_id=?' : 'parent_id IS NULL') + ' AND deleted_at IS NULL AND name=? COLLATE NOCASE AND id<>?').get(...(parentId ? [spaceId, parentId] : [spaceId]), name, except || 0);
  const subtree = (id) => { const ids = [id]; for (let i = 0; i < ids.length; i++) for (const c of q('SELECT id FROM file_nodes WHERE parent_id=?').all(ids[i])) ids.push(c.id); return ids; };
  const label = (s) => (s.kind === 'team' ? (s.team_id && (q('SELECT name FROM teams WHERE id=?').get(s.team_id) || {}).name) || 'Former team' : s.kind === 'dept' ? (s.department_id && (q('SELECT name FROM departments WHERE id=?').get(s.department_id) || {}).name) || 'Former department'
    : s.kind === 'lead' ? (s.lead_dept_id && (q('SELECT name FROM departments WHERE id=?').get(s.lead_dept_id) || {}).name) || 'Former department' : 'My files');
  const spaceOut = (user, s) => { const a = access(user, s, null); return { id: s.id, kind: s.kind, team: s.team_id, department: s.kind === 'lead' ? s.lead_dept_id : s.department_id, name: label(s), quota: quotaOf(s), used: usageOf(s.id), bin: binBytes(s.id), can: { add: !!a.add, manage: !!a.manage, bin: binCan(user, s) }, role: a.role || null }; };
  const audTeam = (s) => (s.kind === 'team' ? s.team_id : null);

  // ---------- the levels this person has, and turning them on ----------
  const myTeamIds = (user) => { const ids = new Set(visibleTeams(user).map((t) => t.id)); for (const id of personTeams(user.person_id)) ids.add(id); return [...ids]; };
  function levels(user) {
    const c = cfg(); if (!c.on) return { on: false };
    const me = user.role === 'admin' ? null : spaceFor('user', user.id), teams = [], depts = [];
    for (const tid of myTeamIds(user)) { if (!MODS.isOn(tid, 'files')) continue; const s = spaceFor('team', tid, true); if (role(user, s)) teams.push([tid, spaceOut(user, s)]); }
    const dids = new Set(q('SELECT id FROM departments WHERE director_id=?').all(user.id).map((d) => d.id));
    for (const t of q('SELECT DISTINCT department_id d FROM teams WHERE department_id IS NOT NULL').all()) if (inDept(user, t.d)) dids.add(t.d);
    for (const did of dids) {
      const d = q('SELECT id, name, director_id FROM departments WHERE id=?').get(did); if (!d) continue;
      const s = spaceFor('dept', did, d.director_id === user.id);
      if (s && isEnabled(s) && role(user, s)) depts.push(spaceOut(user, s));
    }
    // Leadership files: the departments this person directs, or owns a team in (managers); made the first time they look
    const leads = [];
    if (user.role === 'director' || user.role === 'manager') {
      const lids = user.role === 'director' ? q('SELECT id FROM departments WHERE director_id=?').all(user.id) : q('SELECT DISTINCT department_id AS id FROM teams WHERE owner_id=? AND department_id IS NOT NULL').all(user.id);
      for (const d of lids) { const s = spaceFor('lead', d.id, true); if (s && isEnabled(s) && role(user, s)) leads.push(spaceOut(user, s)); }
    }
    return { leads: leads.sort((a, b) => a.name.localeCompare(b.name)), on: true, shared: user.role === 'admin' ? 0 : sharedWithMe(user).length, me: user.role === 'admin' ? null : me && isEnabled(me) ? spaceOut(user, me) : { enabled: false, quota: c.userQuota }, teams: homeFirst(user, teams.sort((a, b) => a[1].name.localeCompare(b[1].name)), (p) => p[0]).map((p) => p[1]), depts, maxFile: c.maxFile, blocked: c.blocked };
  }
  route('GET', '/api/files', ({ user }) => levels(user));
  route('POST', '/api/files/me/enable', ({ user, body }) => {
    if (!cfg().on) bad('Files are turned off on this CrewDesk.'); if (user.role === 'admin') deny();
    const s = spaceFor('user', user.id, true); q('UPDATE file_spaces SET enabled=? WHERE id=?').run(body && body.on ? 1 : 0, s.id);
    audit(user.id, body && body.on ? 'files.my_on' : 'files.my_off'); return levels(user);
  });

  // ---------- browsing ----------
  route('GET', '/api/files/space/:id', ({ user, params, url }) => {
    const fid = +url.searchParams.get('folder') || null, term = (url.searchParams.get('q') || '').trim().slice(0, 100);
    const s = spaceById(params.id); if (!isEnabled(s)) deny();
    const a = access(user, s, null); if (!a.see && !fid) deny();   // someone with a share only reaches the folders shared with them
    let folder = null, fa = a;
    if (fid) { const r = need(user, fid, 'see'); if (r.n.space_id !== s.id || r.n.kind !== 'folder') bad('That folder isn’t here any more.'); folder = r.n; fa = r.a; }
    let items;
    if (term) { const like = '%' + term.replace(/[\\%_]/g, (c) => '\\' + c) + '%'; items = q("SELECT * FROM file_nodes WHERE space_id=? AND deleted_at IS NULL AND name LIKE ? ESCAPE '\\' ORDER BY kind DESC, name COLLATE NOCASE LIMIT 300").all(s.id, like); }
    else items = children(s.id, folder && folder.id);
    const path_ = (n) => chain(n).slice(1).reverse().map((p) => p.name).join(' / ');
    if (term && !a.see) items = [];
    if (folder) q('UPDATE file_follows SET seen_at=? WHERE user_id=? AND node_id=?').run(now(), user.id, folder.id);   // opening a followed folder clears its badge
    let crumbs = folder ? chain(folder).reverse().map((n) => ({ id: n.id, name: n.name })) : [];
    if (fa.role === 'shared') crumbs = crumbs.slice(crumbs.findIndex((c) => c.id === fa.shareAt));   // only from what was shared down
    return { space: fa.role === 'shared' ? { id: s.id, kind: 'shared', name: 'Shared by ' + nameOf(s.user_id), can: {} } : spaceOut(user, s), folder: folder ? out(folder, fa) : null, crumbs, shared: fa.role === 'shared' ? { can: fa.share } : undefined,
      items: items.map((n) => ({ n, a: access(user, s, n) })).filter((x) => x.a.see).map(({ n, a: na }) => ({ ...out(n, na), where: term ? path_(n) : undefined })), can: { add: !!fa.add, manage: !!fa.manage }, search: term || undefined,
      following: folder ? !!q('SELECT 1 FROM file_follows WHERE user_id=? AND node_id=?').get(user.id, folder.id) : undefined, canOpens: opensCan(user, s) };
  });
  // ---------- pinned files, following folders, recently changed, who opened, storage warnings, picking a file ----------
  // pinned: a team's manager pins files to the top of its Team notes page; a director pins department files to the department notes
  route('POST', '/api/files/node/:id/pin', ({ user, params, body }) => {
    const { n, s } = need(user, params.id, 'see'); if (s.kind === 'user' || role(user, s) !== 'manage' || n.kind !== 'file') deny();
    if (body && body.on) { if (q('SELECT COUNT(*) c FROM file_pins WHERE space_id=?').get(s.id).c >= 12) bad('You can pin up to 12 files. Unpin one first.'); q('INSERT OR IGNORE INTO file_pins(node_id,space_id,pinned_by,at) VALUES(?,?,?,?)').run(n.id, s.id, user.id, now()); }
    else q('DELETE FROM file_pins WHERE node_id=?').run(n.id);
    return { ok: true };
  });
  route('GET', '/api/files/pins', ({ user, url }) => {
    const tid = +url.searchParams.get('team') || null, did = +url.searchParams.get('dept') || null, lid = +url.searchParams.get('lead') || null;
    const s = tid ? spaceFor('team', tid) : did ? spaceFor('dept', did) : lid ? spaceFor('lead', lid) : null;   // lead: pinned to Leadership notes
    if (!s || !isEnabled(s)) return { pins: [], can: false };
    const rows = q('SELECT n.* FROM file_pins p JOIN file_nodes n ON n.id=p.node_id WHERE p.space_id=? AND n.deleted_at IS NULL ORDER BY p.at').all(s.id).filter((n) => access(user, s, n).see);
    return { pins: rows.map((n) => ({ id: n.id, name: n.name, size: n.size, mime: n.mime, inline: INLINE.has(n.mime) })), space: s.id, can: role(user, s) === 'manage' };
  });
  // following a folder: a badge until you open it again
  route('POST', '/api/files/node/:id/follow', ({ user, params, body }) => {
    const { n } = need(user, params.id, 'see'); if (n.kind !== 'folder') bad('Only folders can be followed.');
    if (body && body.on) q('INSERT INTO file_follows(user_id,node_id,seen_at) VALUES(?,?,?) ON CONFLICT(user_id,node_id) DO UPDATE SET seen_at=excluded.seen_at').run(user.id, n.id, now());
    else q('DELETE FROM file_follows WHERE user_id=? AND node_id=?').run(user.id, n.id);
    return { ok: true };
  });
  function followed(user) {   // followed folders with something new from someone else since they were last opened
    const out_ = [];
    for (const f of q('SELECT f.node_id, f.seen_at FROM file_follows f JOIN file_nodes n ON n.id=f.node_id WHERE f.user_id=? AND n.deleted_at IS NULL').all(user.id)) {
      const n = nodeById(f.node_id), s = spaceById(n.space_id); if (!isEnabled(s) || !access(user, s, n).see) continue;
      const fresh = subtree(n.id).slice(1).map(nodeById).filter((x) => x.kind === 'file' && !x.deleted_at && x.updated_at > f.seen_at && x.updated_by !== user.id && access(user, s, x).see).length;
      if (fresh) out_.push({ folder: n.id, name: n.name, space: s.id, count: fresh });
    }
    return out_;
  }
  // storage warnings at 80% and 95%, for the people who can free up space
  function warnings(user) {
    const L = levels(user); if (!L.on) return [];
    return [].concat(L.me && L.me.id ? [L.me] : [], L.teams, L.depts.filter((d) => d.id), L.leads || []).filter((x) => x.can && x.can.bin && x.quota && x.used / x.quota >= 0.8)
      .map((x) => ({ space: x.id, name: x.kind === 'user' ? 'My files' : x.name + (x.kind === 'dept' ? ' department files' : x.kind === 'lead' ? ' leadership files' : ' files'), pct: Math.round((x.used / x.quota) * 100), used: x.used, quota: x.quota }));
  }
  route('GET', '/api/files/updates', ({ user }) => (cfg().on ? { followed: followed(user), warnings: warnings(user) } : { followed: [], warnings: [] }));
  // recently changed: what was added or updated in a space in the last 7 days
  route('GET', '/api/files/space/:id/recent', ({ user, params }) => {
    const { s } = spaceNeed(user, params.id, 'see');
    const rows = q("SELECT * FROM file_nodes WHERE space_id=? AND kind='file' AND deleted_at IS NULL AND updated_at>? ORDER BY updated_at DESC LIMIT 200").all(s.id, now() - 7 * 864e5).filter((n) => access(user, s, n).see).slice(0, 60);
    return { items: rows.map((n) => ({ ...out(n, access(user, s, n)), where: chain(n).slice(1).reverse().map((p) => p.name).join(' / ') })) };
  });
  // who opened this: the team's managers (team files), the director (department files), the owner (My files); never admins
  const opensCan = (user, s) => (s.kind === 'user' ? role(user, s) === 'owner' : role(user, s) === 'manage');
  route('GET', '/api/files/node/:id/opens', ({ user, params }) => {
    const { n, s } = need(user, params.id, 'see'); if (!opensCan(user, s)) deny();
    return { opens: q('SELECT o.first_at, o.last_at, o.times, u.name FROM file_opens o JOIN users u ON u.id=o.user_id WHERE o.node_id=? ORDER BY o.last_at DESC').all(n.id) };
  });
  // picking a file to link from team notes or a 1x1 (Attach from Files): files this person can see, newest first
  route('GET', '/api/files/pick', ({ user, url }) => {
    const L = levels(user); if (!L.on) return { items: [] };
    const term = (url.searchParams.get('q') || '').trim().slice(0, 100), like = '%' + term.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const spaces = [].concat(L.me && L.me.id ? [L.me] : [], L.teams, L.depts.filter((d) => d.id), L.leads || []), out_ = [];
    for (const x of spaces) {
      const s = spaceById(x.id);
      for (const n of q("SELECT * FROM file_nodes WHERE space_id=? AND kind='file' AND deleted_at IS NULL AND name LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 100").all(s.id, like))
        if (access(user, s, n).see) out_.push({ id: n.id, name: n.name, size: n.size, inline: INLINE.has(n.mime), updated_at: n.updated_at, from: x.kind === 'user' ? 'My files' : x.name, where: chain(n).slice(1).reverse().map((p) => p.name).join(' / ') });
    }
    return { items: out_.sort((a, b) => b.updated_at - a.updated_at).slice(0, 60) };
  });

  // what other people have shared with me from their My files
  const sharedWithMe = (user) => q(`SELECT n.*, p.can AS share FROM file_people p JOIN file_nodes n ON n.id=p.node_id JOIN file_spaces s ON s.id=n.space_id
      WHERE p.user_id=? AND n.deleted_at IS NULL AND s.kind='user' AND s.enabled=1 AND s.user_id<>? ORDER BY n.updated_at DESC`).all(user.id, user.id).filter((n) => stillWith(user, spaceById(n.space_id)));
  route('GET', '/api/files/shared', ({ user }) => {
    if (!cfg().on) deny();
    return { items: sharedWithMe(user).map((n) => { const sp = spaceById(n.space_id); return { ...out(n, access(user, sp, n)), space: sp.id, from: nameOf(sp.user_id), share: n.share }; }) };
  });

  // ---------- who can see a folder (team and department files), and sharing (My files) ----------
  const candidates = (s) => (s.kind === 'lead'   // Leadership files: the managers of the department's teams
    ? q("SELECT DISTINCT u.id, u.name FROM teams t JOIN users u ON u.id=t.owner_id AND u.disabled=0 AND u.role='manager' WHERE t.department_id=? ORDER BY u.name").all(s.lead_dept_id)
    : s.kind === 'team'
    ? q("SELECT u.id, u.name FROM team_people tp JOIN users u ON u.person_id=tp.person_id AND u.disabled=0 AND u.role='agent' WHERE tp.team_id=? ORDER BY u.name").all(s.team_id)
    : q(`SELECT DISTINCT u.id, u.name FROM users u WHERE u.disabled=0 AND u.role IN ('agent','manager') AND (u.id IN (SELECT owner_id FROM teams WHERE department_id=?) OR u.person_id IN (SELECT p.id FROM people p JOIN teams t ON t.id=p.team_id WHERE t.department_id=? AND p.deleted=0)) ORDER BY u.name`).all(s.department_id, s.department_id));
  // the people someone may share their My files with: anyone they work with (never admins)
  function colleagues(user) {
    const teams = new Set(myTeamIds(user)), ids = new Map();
    for (const t of teams) {
      for (const r of q('SELECT u.id, u.name, u.role FROM team_people tp JOIN users u ON u.person_id=tp.person_id AND u.disabled=0 WHERE tp.team_id=?').all(t)) ids.set(r.id, r);
      const tm = q('SELECT owner_id, director_id FROM teams WHERE id=?').get(t);
      for (const uid of [tm && tm.owner_id, tm && tm.director_id]) if (uid) { const r = q('SELECT id, name, role FROM users WHERE id=? AND disabled=0').get(uid); if (r) ids.set(r.id, r); }
    }
    for (const t of q('SELECT id FROM teams WHERE owner_id=? OR director_id=?').all(user.id, user.id)) {   // the people on teams they run
      for (const r of q('SELECT u.id, u.name, u.role FROM team_people tp JOIN users u ON u.person_id=tp.person_id AND u.disabled=0 WHERE tp.team_id=?').all(t.id)) ids.set(r.id, r);
    }
    ids.delete(user.id); for (const [k, v] of ids) if (v.role === 'admin') ids.delete(k);
    return [...ids.values()].map((v) => ({ id: v.id, name: v.name })).sort((a, b) => a.name.localeCompare(b.name));
  }
  // a share from someone's My files holds only while the two still work together (the same people the owner could share
  // with today), and never for an admin. It isn't removed: it works again if they're coworkers again.
  function stillWith(user, s) {
    if (!user || !s || s.kind !== 'user' || user.role === 'admin') return false;
    const owner = q('SELECT * FROM users WHERE id=? AND disabled=0').get(s.user_id);
    return !!owner && owner.role !== 'admin' && colleagues(owner).some((p) => p.id === user.id);
  }
  function mayManageAccess(user, n, s) { return s.kind === 'user' ? role(user, s) === 'owner' : role(user, s) === 'manage' && n.kind === 'folder'; }
  route('GET', '/api/files/node/:id/access', ({ user, params }) => {
    const { n, s } = need(user, params.id, 'see'); if (!mayManageAccess(user, n, s)) deny();
    const people = q('SELECT p.user_id AS id, p.can, u.name FROM file_people p JOIN users u ON u.id=p.user_id WHERE p.node_id=? ORDER BY u.name').all(n.id);
    const up = n.parent_id ? rules(s, chain(nodeById(n.parent_id))) : { view: 'team', adds: DEFAULT_ADDS[s.kind], viewAt: null };
    return { kind: s.kind, item: { id: n.id, kind: n.kind, name: n.name }, view: n.view || null, adds: n.adds || null, people,
      inherited: s.kind === 'user' ? null : { view: up.view, adds: up.adds, from: up.viewAt ? up.viewAt.name : null }, options: s.kind === 'user' ? colleagues(user) : candidates(s) };
  });
  route('PUT', '/api/files/node/:id/access', ({ user, params, body }) => {
    const { n, s } = need(user, params.id, 'see'); if (!mayManageAccess(user, n, s)) deny();
    const b = body || {}, ok = new Set((s.kind === 'user' ? colleagues(user) : candidates(s)).map((c) => c.id));
    const people = [...new Map((Array.isArray(b.people) ? b.people : []).slice(0, 500).map((p) => [+p.id, { id: +p.id, can: s.kind === 'user' && p.can === 'edit' ? 'edit' : 'view' }])).values()];
    for (const p of people) if (!ok.has(p.id)) bad(s.kind === 'user' ? 'You can only share with people you work with.' : s.kind === 'lead' ? 'Choose managers in this department.' : 'Choose people in this ' + (s.kind === 'team' ? 'team' : 'department') + '.');
    let view = null, adds = null;
    if (s.kind !== 'user') {
      view = b.view == null || b.view === '' ? null : (s.kind === 'lead' ? ['team', 'people'] : ['team', 'managers', 'people']).includes(b.view) ? b.view : bad('Choose who can see this folder.');
      adds = b.adds == null || b.adds === '' ? null : ['team', 'lead'].includes(b.adds) ? b.adds : bad('Choose who can add files.');
      if (view !== 'people') people.length = 0;
    }
    tx(() => { q('UPDATE file_nodes SET view=?, adds=? WHERE id=?').run(view, adds, n.id); q('DELETE FROM file_people WHERE node_id=?').run(n.id); for (const p of people) q('INSERT INTO file_people(node_id,user_id,can) VALUES(?,?,?)').run(n.id, p.id, p.can); });
    audit(user.id, s.kind === 'user' ? 'files.shared' : 'files.access_changed', { team: audTeam(s), detail: { people: people.length } });   // counts only
    return { ok: true };
  });

  // every folder in a space (for Move)
  route('GET', '/api/files/space/:id/folders', ({ user, params }) => {
    const { s } = spaceNeed(user, params.id, 'see'), all = q("SELECT * FROM file_nodes WHERE space_id=? AND kind='folder' AND deleted_at IS NULL ORDER BY name COLLATE NOCASE").all(s.id);
    return { folders: all.filter((f) => access(user, s, f).add).map((f) => ({ id: f.id, path: chain(f).reverse().map((x) => x.name).join(' / ') })).sort((x, y) => x.path.localeCompare(y.path)), top: !!access(user, s, null).add };   // only folders they can put things in
  });

  // ---------- making and changing things ----------
  function folderFor(user, s, parentId) {   // where something new goes; checks the person may add there
    if (!parentId) { const a = access(user, s, null); if (!a.add) deny(); return null; }
    const r = need(user, parentId, 'add'); if (r.n.space_id !== s.id || r.n.kind !== 'folder') bad('Choose a folder in this space.'); return r.n;
  }
  function mkFolder(user, s, parent, name) {
    const ex = sibling(s.id, parent && parent.id, name); if (ex) { if (ex.kind === 'folder') return ex; bad('There’s already a file called ' + name + ' here.'); }
    const id = q("INSERT INTO file_nodes(space_id,parent_id,kind,name,created_by,created_at,updated_by,updated_at) VALUES(?,?,'folder',?,?,?,?,?)").run(s.id, parent ? parent.id : null, name, user.id, now(), user.id, now()).lastInsertRowid;
    return nodeById(id);
  }
  route('POST', '/api/files/space/:id/folder', ({ user, params, body }) => {
    const s = spaceOpen(params.id), parent = folderFor(user, s, body.parent), name = cleanName(body.name);
    if (sibling(s.id, parent && parent.id, name)) bad('Something called ' + name + ' is already here.');
    const n = mkFolder(user, s, parent, name); audit(user.id, 'files.folder_added', { team: audTeam(s) });
    return { item: out(n, access(user, s, n)) };
  });
  // upload: the body is the file itself; ?parent=&name=&path=sub/folder (a folder dropped in keeps its shape)
  route('POST', '/api/files/space/:id/upload', { stream: true }, async ({ user, params, url, req }) => {
    const s = spaceOpen(params.id), parent = folderFor(user, s, +url.searchParams.get('parent') || null);
    const name = cleanName(url.searchParams.get('name'));
    const sub = String(url.searchParams.get('path') || '').split('/').map((p) => p.trim()).filter(Boolean).slice(0, 20);
    const res = await saveUpload(user, s, parent, sub, name, req, false);
    return { item: out(res.node, access(user, s, res.node)), replaced: !!res.replaced, same: !!res.same };
  });
  // the upload itself: size and room checked, scanned, then saved (the same name again keeps the old one as a version).
  // force: Website builds saving into its own folder (it has checked who may), so whoever uploaded the last copy doesn't matter
  async function saveUpload(user, s, parent, sub, name, req, force) {
    const c = cfg(); checkType(name);
    const len = +req.headers['content-length'];
    if (len > c.maxFile) throw new HttpError(413, name + ' is larger than ' + fmtBytes(c.maxFile) + ', the most one file can be.');
    if (len && usageOf(s.id) + len > quotaOf(s)) throw new HttpError(413, 'There isn’t room for ' + name + '. ' + label(s) + ' is using ' + fmtBytes(usageOf(s.id)) + ' of ' + fmtBytes(quotaOf(s)) + '. Empty the recycle bin or delete old versions to make space.');
    const got = await receive(req, c.maxFile);
    try {
      if (usageOf(s.id) + got.size > quotaOf(s)) throw new HttpError(413, 'There isn’t room for ' + name + ' in ' + label(s) + '.');
      const found = await FS.scan(got.tmp, { user: user.id, space: s.id, size: got.size });   // the upload waits for the scanner, when there is one
      if (found) { audit(user.id, 'files.quarantined', { team: audTeam(s), detail: { bytes: got.size } }); throw new HttpError(422, '“' + name + '” looks harmful (' + found + '), so it wasn’t saved. It’s been set aside for an admin to look at.'); }
      const mime = sniff(got.head, name);
      const res = tx(() => {
        for (const part of sub) parent = mkFolder(user, s, parent, cleanName(part));
        const ex = sibling(s.id, parent && parent.id, name);
        if (ex && ex.kind === 'folder') bad('There’s already a folder called ' + name + ' here.');
        if (ex) {   // same name: the old file becomes a version
          if (!force && !access(user, s, ex).change) bad('There’s already a file called ' + name + ' here, and you can’t replace it. Rename yours and try again.');
          if (ex.sha === got.sha) return { node: ex, same: true };
          q('INSERT INTO file_versions(node_id,sha,size,mime,created_by,created_at) VALUES(?,?,?,?,?,?)').run(ex.id, ex.sha, ex.size, ex.mime, ex.updated_by, ex.updated_at);
          q('UPDATE file_nodes SET sha=?, size=?, mime=?, updated_by=?, updated_at=? WHERE id=?').run(got.sha, got.size, mime, user.id, now(), ex.id);
          setImmediate(() => indexText().catch(() => {}));
          return { node: nodeById(ex.id), replaced: true };
        }
        const id = q("INSERT INTO file_nodes(space_id,parent_id,kind,name,sha,size,mime,created_by,created_at,updated_by,updated_at) VALUES(?,?,'file',?,?,?,?,?,?,?,?)").run(s.id, parent ? parent.id : null, name, got.sha, got.size, mime, user.id, now(), user.id, now()).lastInsertRowid;
        setImmediate(() => indexText().catch(() => {}));   // its words, for Search everything
        return { node: nodeById(id) };
      });
      FS.put(got.tmp, got.sha, got.size, got.crc);
      audit(user.id, res.replaced ? 'files.new_version' : 'files.uploaded', { team: audTeam(s), detail: { bytes: got.size } });   // sizes only: no names
      return res;
    } catch (e) { fs.rmSync(got.tmp, { force: true }); throw e; }
  }
  route('PATCH', '/api/files/node/:id', ({ user, params, body }) => {
    const { n, s } = need(user, params.id, 'change');
    let parentId = n.parent_id, name = n.name;
    if (body.name != null) name = cleanName(body.name);
    if (body.parent !== undefined) {   // moving: somewhere you can add, in the same space, never into itself
      const dest = folderFor(user, s, body.parent ? +body.parent : null); parentId = dest ? dest.id : null;
      if (dest && subtree(n.id).includes(dest.id)) bad('A folder can’t go inside itself.');
    }
    if (sibling(s.id, parentId, name, n.id)) bad('Something called ' + name + ' is already there.');
    q('UPDATE file_nodes SET name=?, parent_id=?, updated_by=?, updated_at=? WHERE id=?').run(name, parentId, user.id, now(), n.id);
    audit(user.id, body.parent !== undefined ? 'files.moved' : 'files.renamed', { team: audTeam(s) });
    return { item: out(nodeById(n.id), access(user, s, nodeById(n.id))) };
  });
  route('POST', '/api/files/node/:id/copy', ({ user, params, body }) => {
    const { n, s } = need(user, params.id, 'see'), dest = folderFor(user, s, body.parent ? +body.parent : null);
    const ids = subtree(n.id).filter((id) => !nodeById(id).deleted_at), bytes = ids.reduce((a, id) => a + nodeById(id).size, 0);
    if (usageOf(s.id) + bytes > quotaOf(s)) bad('There isn’t room for a copy in ' + label(s) + '.');
    if (dest && ids.includes(dest.id)) bad('A folder can’t be copied into itself.');
    let name = n.name; for (let i = 2; sibling(s.id, dest && dest.id, name); i++) name = n.name.replace(/(\.[^.]+)?$/, (e) => ' (' + (i === 2 ? 'copy' : 'copy ' + (i - 1)) + ')' + (e || ''));
    const top = tx(() => {
      const map = new Map();
      for (const id of ids) {
        const o = nodeById(id), pid = id === n.id ? (dest ? dest.id : null) : map.get(o.parent_id);
        map.set(id, q('INSERT INTO file_nodes(space_id,parent_id,kind,name,sha,size,mime,view,adds,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(s.id, pid, o.kind, id === n.id ? name : o.name, o.sha, o.size, o.mime, o.view, o.adds, user.id, now(), user.id, now()).lastInsertRowid);
      }
      return nodeById(map.get(n.id));
    });
    audit(user.id, 'files.copied', { team: audTeam(s) });
    return { item: out(top, access(user, s, top)) };
  });

  // ---------- recycle bin ----------
  route('DELETE', '/api/files/node/:id', ({ user, params }) => {
    const { n, s, a } = need(user, params.id, 'change');
    const ids = subtree(n.id);
    if (!a.manage && n.kind === 'folder' && ids.some((id) => { const o = nodeById(id); return !o.deleted_at && o.created_by !== user.id; })) bad('That folder has other people’s files in it. Ask a manager to delete it.');
    tx(() => { for (const id of ids) q('UPDATE file_nodes SET deleted_at=COALESCE(deleted_at,?), deleted_by=COALESCE(deleted_by,?) WHERE id=?').run(now(), user.id, id); q('UPDATE file_nodes SET bin_top=1 WHERE id=?').run(n.id); });
    audit(user.id, 'files.deleted', { team: audTeam(s) });
    return { ok: true };
  });
  route('GET', '/api/files/space/:id/bin', ({ user, params }) => {
    const { s } = spaceNeed(user, params.id, 'see');
    const rows = q('SELECT * FROM file_nodes WHERE space_id=? AND bin_top=1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC').all(s.id)
      .filter((n) => binCan(user, s) || (access(user, s, n).see && n.deleted_by === user.id));
    return { items: rows.map((n) => ({ ...out(n, null), size: subtree(n.id).reduce((t, id) => t + nodeById(id).size, 0), purgeAt: n.deleted_at + BIN_DAYS * 864e5 })), days: BIN_DAYS, can: { empty: binCan(user, s) }, used: usageOf(s.id), bin: binBytes(s.id) };
  });
  route('POST', '/api/files/node/:id/restore', ({ user, params }) => {
    const n = nodeById(params.id); if (!n || !n.deleted_at || !n.bin_top) bad('That isn’t in the recycle bin.');
    const s = spaceById(n.space_id); if (!isEnabled(s)) deny();
    if (!(binCan(user, s) || (access(user, s, n).see && n.deleted_by === user.id))) deny();
    const p = n.parent_id ? nodeById(n.parent_id) : null, parentId = p && !p.deleted_at ? p.id : null;   // its folder was deleted too: back to the top
    let name = n.name; for (let i = 2; sibling(s.id, parentId, name, n.id); i++) name = n.name.replace(/(\.[^.]+)?$/, (e) => ' (restored' + (i > 2 ? ' ' + (i - 1) : '') + ')' + (e || ''));
    tx(() => { for (const id of subtree(n.id)) { const o = nodeById(id); if (o.deleted_at === n.deleted_at) q('UPDATE file_nodes SET deleted_at=NULL, deleted_by=NULL, bin_top=0 WHERE id=?').run(id); } q('UPDATE file_nodes SET parent_id=?, name=? WHERE id=?').run(parentId, name, n.id); });
    audit(user.id, 'files.restored', { team: audTeam(s) });
    return { ok: true, movedToTop: !!n.parent_id && !parentId };
  });
  function purge(ids) { for (const id of ids.slice().reverse()) { q('DELETE FROM file_versions WHERE node_id=?').run(id); q('DELETE FROM file_people WHERE node_id=?').run(id); q('DELETE FROM file_nodes WHERE id=?').run(id); } }
  route('DELETE', '/api/files/node/:id/purge', ({ user, params }) => {
    const n = nodeById(params.id); if (!n || !n.deleted_at) bad('That isn’t in the recycle bin.');
    const s = spaceById(n.space_id); if (!isEnabled(s) || !binCan(user, s)) deny();
    tx(() => purge(subtree(n.id))); audit(user.id, 'files.purged', { team: audTeam(s) }); sweepBlobs();
    return { ok: true };
  });
  route('POST', '/api/files/space/:id/bin/empty', ({ user, params }) => {
    const { s } = spaceNeed(user, params.id, 'see'); if (!binCan(user, s)) deny();
    tx(() => { for (const n of q('SELECT id FROM file_nodes WHERE space_id=? AND bin_top=1 AND deleted_at IS NOT NULL').all(s.id)) purge(subtree(n.id)); });
    audit(user.id, 'files.bin_emptied', { team: audTeam(s) }); sweepBlobs();
    return { ok: true };
  });

  // ---------- versions ----------
  route('GET', '/api/files/node/:id/versions', ({ user, params }) => {
    const { n } = need(user, params.id, 'see'); if (n.kind !== 'file') bad('Only files have versions.');
    return { current: { size: n.size, by: nameOf(n.updated_by), at: n.updated_at }, versions: q('SELECT * FROM file_versions WHERE node_id=? ORDER BY created_at DESC').all(n.id).map((v) => ({ id: v.id, size: v.size, by: nameOf(v.created_by), at: v.created_at })), keep: { count: KEEP_VERSIONS, days: VERSION_DAYS } };
  });
  route('POST', '/api/files/node/:id/versions/:vid/restore', ({ user, params }) => {
    const { n, s } = need(user, params.id, 'change'), v = q('SELECT * FROM file_versions WHERE id=? AND node_id=?').get(+params.vid, n.id); if (!v) bad('That version isn’t here any more.');
    tx(() => {   // the current one becomes a version, so restoring can be undone
      q('INSERT INTO file_versions(node_id,sha,size,mime,created_by,created_at) VALUES(?,?,?,?,?,?)').run(n.id, n.sha, n.size, n.mime, n.updated_by, n.updated_at);
      q('UPDATE file_nodes SET sha=?, size=?, mime=?, updated_by=?, updated_at=? WHERE id=?').run(v.sha, v.size, v.mime, user.id, now(), n.id);
      q('DELETE FROM file_versions WHERE id=?').run(v.id);
    });
    audit(user.id, 'files.version_restored', { team: audTeam(s) });
    return { ok: true };
  });

  route('POST', '/api/files/space/:id/versions/clear', ({ user, params }) => {   // frees space: removes every old version in the space
    const { s } = spaceNeed(user, params.id, 'see'); if (!binCan(user, s)) deny();
    const r = q('DELETE FROM file_versions WHERE node_id IN (SELECT id FROM file_nodes WHERE space_id=?)').run(s.id);
    audit(user.id, 'files.versions_cleared', { team: audTeam(s), detail: { versions: Number(r.changes) } }); sweepBlobs();
    return { removed: Number(r.changes) };
  });

  // ---------- getting files out ----------
  async function send(req, res, n, inline) {
    if (!FS.has(n.sha)) throw new HttpError(404, 'That file’s contents are missing. Restore it from a backup.');
    const show = inline && INLINE.has(n.mime), type = show ? (n.mime === 'text/plain' ? 'text/plain; charset=utf-8' : n.mime) : 'application/octet-stream';
    const st = { size: FS.sizeOf(n.sha) }, head = {
      'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', 'Referrer-Policy': 'no-referrer',
      'Content-Disposition': (show ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(n.name),
      // nothing in a stored file ever runs as part of CrewDesk; PDFs need the browser's viewer, everything else is sandboxed
      'Content-Security-Policy': n.mime === 'application/pdf' && show ? "default-src 'none'; object-src 'self'; frame-ancestors 'self'" : "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'self'",
    };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {   // seeking in audio and video
      let a = m[1] ? +m[1] : st.size - +m[2], b = m[1] && m[2] ? +m[2] : st.size - 1; b = Math.min(b, st.size - 1);
      if (!(a >= 0 && a <= b)) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      const part = await FS.open(n.sha, { start: a, end: b });
      res.writeHead(206, { ...head, 'Content-Range': 'bytes ' + a + '-' + b + '/' + st.size, 'Content-Length': b - a + 1 });
      part.on('error', () => res.destroy()); return part.pipe(res);
    }
    const src = await FS.open(n.sha); res.writeHead(200, { ...head, 'Content-Length': st.size }); src.on('error', () => res.destroy()); src.pipe(res);
  }
  route('GET', '/api/files/node/:id/download', { raw: true }, async ({ user, params, req, res, url }) => {
    const { n } = need(user, params.id, 'see'); if (n.kind !== 'file') bad('Download a folder as a zip.');
    const vid = +url.searchParams.get('version'), v = vid ? q('SELECT * FROM file_versions WHERE id=? AND node_id=?').get(vid, n.id) : null; if (vid && !v) bad('That version isn’t here any more.');
    q('INSERT INTO file_opens(node_id,user_id,first_at,last_at) VALUES(?,?,?,?) ON CONFLICT(node_id,user_id) DO UPDATE SET last_at=excluded.last_at, times=times+1').run(n.id, user.id, now(), now());   // for "Who opened this"
    await send(req, res, v ? { ...n, sha: v.sha, size: v.size, mime: v.mime } : n, url.searchParams.get('inline') === '1');   // earlier versions too: their type was checked when they were uploaded
  });
  // a folder as a .zip (stored, not compressed: quick on a small server, and most office files are compressed already)
  // a .zip of files and folders (stored, not compressed: quick on a small server, and most office files are compressed already)
  async function sendZip(res, list, zipName, user, s) {
    const total = list.reduce((a, f) => a + (f.size || 0), 0);
    if (total > 4 * GB - 64 * MB || list.length > 60000) bad('That’s too much for one zip. Download the folders one at a time.');
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(zipName + '.zip'), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const w = (b) => (res.write(b) ? Promise.resolve() : new Promise((r) => res.once('drain', r)));
    const dos = (t) => { const d = new Date(t || now()); return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; };
    let off = 0; const central = [];
    for (const f of list) {
      const nameB = Buffer.from(f.name, 'utf8'), t = dos(f.at), crc = f.dir ? 0 : await FS.crcOf(f.sha), size = f.dir ? 0 : f.size;
      const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8); h.writeUInt16LE(t.time, 10); h.writeUInt16LE(t.date, 12);
      h.writeUInt32LE(crc, 14); h.writeUInt32LE(size, 18); h.writeUInt32LE(size, 22); h.writeUInt16LE(nameB.length, 26); h.writeUInt16LE(0, 28);
      await w(h); await w(nameB);
      if (!f.dir) { const r = await FS.open(f.sha); await new Promise((ok, no) => { r.on('data', (c) => { if (!res.write(c)) { r.pause(); res.once('drain', () => r.resume()); } }); r.on('end', ok); r.on('error', no); }); }
      const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10); c.writeUInt16LE(t.time, 12); c.writeUInt16LE(t.date, 14);
      c.writeUInt32LE(crc, 16); c.writeUInt32LE(size, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(nameB.length, 28); c.writeUInt32LE(f.dir ? 0x10 : 0, 38); c.writeUInt32LE(off, 42);
      central.push(Buffer.concat([c, nameB])); off += 30 + nameB.length + size;
    }
    const cd = Buffer.concat(central), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(central.length, 8); e.writeUInt16LE(central.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
    await w(cd); res.end(e);
    audit(user.id, 'files.zip_downloaded', { team: audTeam(s), detail: { files: list.filter((f) => !f.dir).length } });
  }
  const zipWalk = (user, s, node, prefix, list) => { for (const c of children(s.id, node.id)) { if (!access(user, s, c).see) continue; const p = prefix + c.name; if (c.kind === 'folder') { list.push({ name: p + '/', dir: true }); zipWalk(user, s, c, p + '/', list); } else list.push({ name: p, sha: c.sha, size: c.size, at: c.updated_at }); } };
  route('GET', '/api/files/node/:id/zip', { raw: true }, async ({ user, params, res }) => {
    const { n, s } = need(user, params.id, 'see'); if (n.kind !== 'folder') bad('Only folders download as a zip.');
    const list = []; zipWalk(user, s, n, '', list); await sendZip(res, list, n.name, user, s);
  });
  // several things at once (select mode): ?ids=1,2,3, all from one space
  route('GET', '/api/files/zip', { raw: true }, async ({ user, url, res }) => {
    const ids = [...new Set(String(url.searchParams.get('ids') || '').split(',').map(Number).filter((v) => v > 0))].slice(0, 2000);
    if (!ids.length) bad('Choose what to download.');
    const got = ids.map((id) => need(user, id, 'see')), s = got[0].s; if (got.some((g) => g.s.id !== s.id)) bad('Choose things from one place at a time.');
    const list = [], used = new Set();
    for (const { n } of got) {
      let name = n.name; for (let i = 2; used.has(name.toLowerCase()); i++) name = n.name.replace(/(\.[^.]+)?$/, (e) => ' (' + i + ')' + (e || '')); used.add(name.toLowerCase());
      if (n.kind === 'folder') { list.push({ name: name + '/', dir: true }); zipWalk(user, s, n, name + '/', list); } else list.push({ name, sha: n.sha, size: n.size, at: n.updated_at });
    }
    await sendZip(res, list, label(s).replace(/[^\w .-]+/g, '') + ' files', user, s);
  });

  // ---------- admin: settings and sizes only (never names or contents) ----------
  route('GET', '/api/admin/files', ({ user }) => {
    requireAdmin(user);
    const c = cfg(), spaces = q('SELECT * FROM file_spaces').all().filter((s) => isEnabled(s) || usageOf(s.id) > 0).map((s) => ({ id: s.id, kind: s.kind,
      name: s.kind === 'user' ? (q('SELECT name FROM users WHERE id=?').get(s.user_id) || {}).name + ' (My files)' : label(s) + (s.kind === 'dept' ? ' (department)' : s.kind === 'lead' ? ' (leadership)' : ''), on: isEnabled(s), used: usageOf(s.id), quota: quotaOf(s), custom: s.quota != null }));
    let bytes = 0; for (const f of fs.readdirSync(FILE_DIR)) { try { bytes += fs.statSync(path.join(FILE_DIR, f)).size; } catch {} }   // copies on this disk
    return { ...c, storage: FS.status(), quarantined: FS.quarantine().length, blockedDefault: BLOCKED.split(','), spaces: spaces.sort((a, b) => b.used - a.used), onDisk: bytes, binDays: BIN_DAYS, keepVersions: KEEP_VERSIONS, versionDays: VERSION_DAYS };
  });
  route('PATCH', '/api/admin/files', ({ user, body }) => {
    requireAdmin(user); const b = body || {};
    const num = (v, lo, hi, what) => { const n = Math.round(+v); if (!(n >= lo && n <= hi)) bad(what + ' must be between ' + fmtBytes(lo) + ' and ' + fmtBytes(hi) + '.'); return n; };
    if (b.maxFile != null) setSetting('files_max_file', String(num(b.maxFile, MB, 10 * GB, 'The largest file')));
    if (b.userQuota != null) setSetting('files_user_quota', String(num(b.userQuota, 10 * MB, 10000 * GB, 'My files')));
    if (b.teamQuota != null) setSetting('files_team_quota', String(num(b.teamQuota, 100 * MB, 10000 * GB, 'Team files')));
    if (b.deptQuota != null) setSetting('files_dept_quota', String(num(b.deptQuota, 100 * MB, 10000 * GB, 'Department files')));
    if (b.blocked != null) {
      const list = [...new Set((Array.isArray(b.blocked) ? b.blocked : String(b.blocked).split(/[\s,]+/)).map((s) => String(s).trim().toLowerCase().replace(/^\./, '')).filter(Boolean))];
      if (list.some((e) => !/^[a-z0-9]{1,12}$/.test(e))) bad('List file types like exe, bat, js: letters and numbers only.');
      setSetting('files_blocked', list.join(','));
    }
    audit(user.id, 'settings.files', { detail: { maxFile: b.maxFile, userQuota: b.userQuota, teamQuota: b.teamQuota, deptQuota: b.deptQuota, blocked: b.blocked != null } });
    return { ok: true };
  });
  // where files are kept: CrewDesk's disk or Nextcloud (the move runs in the background, both ways)
  route('GET', '/api/admin/files/storage', ({ user }) => { requireAdmin(user); return FS.status(); });
  route('POST', '/api/admin/files/storage/nextcloud', async ({ user, body }) => { requireAdmin(user); const r = await FS.connect(body || {}); audit(user.id, 'settings.files_nextcloud', { detail: { on: true } }); return r; });
  route('POST', '/api/admin/files/storage/local', ({ user }) => { requireAdmin(user); audit(user.id, 'settings.files_nextcloud', { detail: { on: false } }); return FS.disconnect(); });
  route('POST', '/api/admin/files/storage/forget', ({ user }) => { requireAdmin(user); return FS.forgetNextcloud(); });
  route('POST', '/api/admin/files/storage/retry', ({ user }) => { requireAdmin(user); return FS.retry(); });
  // virus scanning (a clamd next to CrewDesk), and what it set aside: dates, sizes and findings only
  route('GET', '/api/admin/files/scan', async ({ user }) => { requireAdmin(user); return { ...(await FS.scanStatus()), quarantine: FS.quarantine().map((r) => ({ id: r.id, at: r.at, size: r.size, finding: r.finding, where: r.space_id && spaceById(r.space_id) ? label(spaceById(r.space_id)) : '' })) }; });
  route('PUT', '/api/admin/files/scan', async ({ user, body }) => {
    requireAdmin(user); const b = body || {};
    if (b.builtin !== undefined) { setSetting('files_clamav_builtin', b.builtin ? '1' : '0'); x.SIDE.avSync(); }   // the scanner inside CrewDesk
    if (b.address !== undefined) {   // another clamd, by address (for setups that already run one)
      const addr = String(b.address || '').trim(); if (addr && !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(addr)) bad('Enter the scanner’s address like clamav:3310.');
      setSetting('files_clamav', addr);
    }
    if (b.onDown) setSetting('files_clamav_down', b.onDown === 'refuse' ? 'refuse' : 'allow');
    audit(user.id, 'settings.files_scan', { detail: { builtin: b.builtin, address: b.address !== undefined } }); return FS.scanStatus();
  });
  // "Update now": check for new virus definitions straight away (the built-in scanner; it also checks 4 times a day)
  route('POST', '/api/admin/files/scan/update', async ({ user }) => {
    requireAdmin(user); if (getSetting('files_clamav_builtin', '0') !== '1') bad('Turn on virus scanning first.');
    const r = await x.SIDE.avUpdate(); if (!r.started) bad(r.msg);
    audit(user.id, 'settings.files_scan_update'); return r;
  });
  route('DELETE', '/api/admin/files/scan/quarantine/:id', ({ user, params }) => { requireAdmin(user); FS.dropQuarantine(params.id); return { ok: true }; });
  route('PATCH', '/api/admin/files/space/:id', ({ user, params, body }) => {
    requireAdmin(user);
    const s = spaceById(params.id); if (!s) bad('That space isn’t here any more.');
    const quota = body.quota == null || body.quota === '' ? null : Math.round(+body.quota); if (quota != null && !(quota >= 10 * MB)) bad('Give it at least 10 MB.');
    q('UPDATE file_spaces SET quota=? WHERE id=?').run(quota, s.id); audit(user.id, 'settings.files_space', { detail: { quota } });
    return { ok: true };
  });

  // ---------- housekeeping (nightly) ----------
  function sweepBlobs() {   // bytes nothing points to any more (an hour's grace covers uploads still being saved)
    const live = new Set(q('SELECT sha FROM file_nodes WHERE sha IS NOT NULL').all().map((r) => r.sha).concat(q('SELECT sha FROM file_versions').all().map((r) => r.sha), ...KEEP.map((f) => f())));
    let removed = 0;
    for (const sha of FS.allShas()) { if (live.has(sha)) continue; const b = q('SELECT at FROM file_blobs WHERE sha=?').get(sha); if (b && now() - b.at > 3600e3) { FS.forget(sha); removed++; } }
    const known = new Set(FS.allShas());
    for (const f of fs.readdirSync(FILE_DIR)) { const base = x.AR.baseName(f); if (live.has(base) || known.has(base)) continue; try { if (now() - fs.statSync(path.join(FILE_DIR, f)).mtimeMs > 3600e3) { fs.rmSync(path.join(FILE_DIR, f), { force: true }); removed++; } } catch {} }   // strays
    for (const f of fs.readdirSync(TMP_DIR)) { try { if (now() - fs.statSync(path.join(TMP_DIR, f)).mtimeMs > 24 * 3600e3) fs.rmSync(path.join(TMP_DIR, f), { force: true }); } catch {} }
    return removed;
  }
  function nightly() {
    const old = now() - BIN_DAYS * 864e5, vOld = now() - VERSION_DAYS * 864e5;
    let bin = 0, vers = 0;
    tx(() => {
      for (const n of q('SELECT id FROM file_nodes WHERE bin_top=1 AND deleted_at IS NOT NULL AND deleted_at<?').all(old)) { purge(subtree(n.id)); bin++; }
      for (const f of q('SELECT DISTINCT node_id FROM file_versions').all()) {   // keep the newest 10, and anything from the last 30 days
        const vs = q('SELECT id, created_at FROM file_versions WHERE node_id=? ORDER BY created_at DESC').all(f.node_id);
        vs.forEach((v, i) => { if (i >= KEEP_VERSIONS && v.created_at < vOld) { q('DELETE FROM file_versions WHERE id=?').run(v.id); vers++; } });
      }
    });
    q('DELETE FROM file_opens WHERE last_at<?').run(now() - 365 * 864e5);
    return { bin, versions: vers, blobs: sweepBlobs() };
  }
  // ---------- when teams and departments go ----------
  // a deleted team's files become a folder named after it in its department's files (turned on if needed);
  // a team with no department: they wait 30 days in a recycle bin of their own, then go
  function moveSpaceInto(from, to, folderName) {
    let name = folderName; for (let i = 2; sibling(to.id, null, name); i++) name = folderName + ' (' + i + ')';
    const folder = q("INSERT INTO file_nodes(space_id,parent_id,kind,name,created_at,updated_at) VALUES(?,NULL,'folder',?,?,?)").run(to.id, name, now(), now()).lastInsertRowid;
    q('UPDATE file_nodes SET parent_id=? WHERE space_id=? AND parent_id IS NULL AND id<>?').run(folder, from.id, folder);
    q('UPDATE file_nodes SET space_id=? WHERE space_id=?').run(to.id, from.id);
    q('DELETE FROM file_spaces WHERE id=?').run(from.id);
    return folder;
  }
  function binAll(s) { const t = now(); for (const n of q('SELECT id FROM file_nodes WHERE space_id=? AND parent_id IS NULL AND deleted_at IS NULL').all(s.id)) { for (const id of subtree(n.id)) q('UPDATE file_nodes SET deleted_at=COALESCE(deleted_at,?) WHERE id=?').run(t, id); q('UPDATE file_nodes SET bin_top=1 WHERE id=?').run(n.id); } }
  function teamDeleted(teamId) {
    const s = spaceFor('team', teamId); if (!s) return null;
    const t = q('SELECT name, department_id FROM teams WHERE id=?').get(teamId);
    const hasFiles = !!q('SELECT 1 FROM file_nodes WHERE space_id=? LIMIT 1').get(s.id);
    if (!hasFiles) { q('DELETE FROM file_spaces WHERE id=?').run(s.id); return null; }
    if (t && t.department_id) { const d = spaceFor('dept', t.department_id, true); moveSpaceInto(s, d, t.name); return 'department'; }
    q('UPDATE file_spaces SET team_id=NULL WHERE id=?').run(s.id); binAll(s); return 'bin';
  }
  function deptDeleted(deptId) {
    const s = spaceFor('dept', deptId); if (s) { q('UPDATE file_spaces SET department_id=NULL, enabled=0 WHERE id=?').run(s.id); binAll(s); }
    const l = spaceFor('lead', deptId); if (l) { q('UPDATE file_spaces SET lead_dept_id=NULL, enabled=0 WHERE id=?').run(l.id); binAll(l); }   // a 30-day bin, like the department's own
  }
  // nightly backups: the files' bytes are kept by name (their SHA-256), so a backup can hard-link them
  const backupInto = (dir) => { fs.mkdirSync(dir, { recursive: true }); for (const f of fs.readdirSync(FILE_DIR)) { if (!/^[0-9a-f]{64}(\.enc)?$/.test(f)) continue; const src = path.join(FILE_DIR, f), dst = path.join(dir, f); try { fs.linkSync(src, dst); } catch { try { fs.copyFileSync(src, dst); } catch {} } } };
  const hasMyFiles = (uid) => { const s = spaceFor('user', uid); return s ? q("SELECT COUNT(*) c FROM file_nodes WHERE space_id=? AND kind='file'").get(s.id).c : 0; };

  // search across everything: file and folder names this person can see (their spaces, and what's shared with them)
  function searchNames(user, like, take) {
    const L = levels(user); if (!L.on) return [];
    const spaces = [].concat(L.me && L.me.id ? [L.me] : [], L.teams, L.depts.filter((d) => d.id), L.leads || []), res = [];
    for (const x of spaces) {
      const s = spaceById(x.id);
      for (const n of q("SELECT * FROM file_nodes WHERE space_id=? AND deleted_at IS NULL AND name LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT ?").all(s.id, like, take * 3))
        if (access(user, s, n).see) res.push({ id: n.id, kind: n.kind, name: n.name, space: s.id, folder: n.kind === 'folder' ? n.id : n.parent_id, where: (x.kind === 'user' ? 'My files' : x.kind === 'lead' ? x.name + ' leadership' : x.name) + chain(n).slice(1).reverse().map((p) => ' / ' + p.name).join(''), at: n.updated_at });
    }
    for (const n of sharedWithMe(user)) if (likeMatch(n.name, like)) res.push({ id: n.id, kind: n.kind, name: n.name, space: 'shared', folder: n.kind === 'folder' ? n.id : null, where: 'Shared with me', at: n.updated_at });
    return res.sort((a, b) => b.at - a.at).slice(0, take);
  }
  // ---------- the words inside documents, for Search everything (Nov 22) ----------
  // Word (.docx), PDF (server/pdftext.js; not scanned ones), plain text, Markdown and CSV files: their text, held in memory only (never written to the database or to
  // disk, so Files kept encrypted stay encrypted at rest), keyed by contents. Filled in the background a few files at a time
  // after a start and after each upload. A file over 10 MB, or one that can't be read, isn't searched inside.
  const TEXT_EXT = new Set(['docx', 'pdf', 'txt', 'md', 'markdown', 'csv']), TEXT_MAX = 10 * 1024 * 1024, TEXT_KEEP = 200000, TEXT = new Map(), TEXT_SKIP = new Set();
  let textBusy = false, textAgain = false;
  // one member of a zip (a .docx is one): stored or deflated
  function unzipOne(buf, want) {
    const sig = Buffer.from([0x50, 0x4b, 0x05, 0x06]), e = buf.lastIndexOf(sig); if (e < 0) return null;
    let p = buf.readUInt32LE(e + 16); const count = buf.readUInt16LE(e + 10);
    for (let i = 0; i < count && p + 46 <= buf.length; i++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) return null;
      const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
      if (buf.toString('utf8', p + 46, p + 46 + nlen) === want) {
        const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28), data = buf.subarray(start, start + csize);
        return method === 0 ? data : method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: 64 * 1024 * 1024 }) : null;
      }
      p += 46 + nlen + xlen + clen;
    }
    return null;
  }
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function textOf(name, buf) {
    const ext = extOf(name);
    if (ext === 'docx') { const xml = unzipOne(buf, 'word/document.xml'); if (!xml) return null;
      return xml.toString('utf8').replace(/<\/w:p>/g, '\n').replace(/<w:(tab|br)\/>/g, ' ').replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|apos);/g, (m, k) => ENT[k]).replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)); }
    if (ext === 'pdf') { const t = pdfText(buf); return t ? t : null; }   // a scanned or encrypted PDF has nothing to find
    return buf.toString('utf8');
  }
  async function indexText() {
    if (textBusy) { textAgain = true; return; } textBusy = true;
    try {
      do {
        textAgain = false;
        for (const n of q("SELECT DISTINCT sha, name FROM file_nodes WHERE kind='file' AND deleted_at IS NULL AND sha IS NOT NULL AND size<=?").all(TEXT_MAX)) {
          if (TEXT.has(n.sha) || TEXT_SKIP.has(n.sha) || !TEXT_EXT.has(extOf(n.name))) continue;
          try {
            if (!FS.has(n.sha)) { TEXT_SKIP.add(n.sha); continue; }
            const chunks = []; for await (const c of await FS.open(n.sha)) chunks.push(c);
            const t = textOf(n.name, Buffer.concat(chunks)); if (t == null) TEXT_SKIP.add(n.sha); else TEXT.set(n.sha, t.replace(/\s+/g, ' ').slice(0, TEXT_KEEP));
          } catch { TEXT_SKIP.add(n.sha); }
          await new Promise((r) => setImmediate(r));   // a little at a time
        }
      } while (textAgain);
    } finally { textBusy = false; }
  }
  setTimeout(() => indexText().catch(() => {}), 20e3).unref();
  setInterval(() => indexText().catch(() => {}), 10 * 60e3).unref();
  // files whose text has the words, among the files this person can open: { id, name, space, folder, where, at, text }
  function searchText(user, low, take) {
    const L = levels(user); if (!L.on || !TEXT.size) return [];
    const spaces = [].concat(L.me && L.me.id ? [L.me] : [], L.teams, L.depts.filter((d) => d.id), L.leads || []), res = [], seen = new Set();
    const hit = (n) => { const t = n.sha && TEXT.get(n.sha); return t && t.toLowerCase().includes(low) ? t : null; };
    for (const x of spaces) {
      const s = spaceById(x.id);
      for (const n of q("SELECT * FROM file_nodes WHERE space_id=? AND kind='file' AND deleted_at IS NULL AND sha IS NOT NULL ORDER BY updated_at DESC").all(s.id)) {
        if (res.length > take * 3) break; const t = hit(n); if (!t || seen.has(n.id) || !access(user, s, n).see) continue; seen.add(n.id);
        res.push({ id: n.id, name: n.name, space: s.id, folder: n.parent_id, where: (x.kind === 'user' ? 'My files' : x.kind === 'lead' ? x.name + ' leadership' : x.name) + chain(n).slice(1).reverse().map((p) => ' / ' + p.name).join(''), at: n.updated_at, text: t });
      }
    }
    for (const n of sharedWithMe(user)) { const t = n.kind === 'file' && hit(n); if (t && !seen.has(n.id)) res.push({ id: n.id, name: n.name, space: 'shared', folder: null, where: 'Shared with me', at: n.updated_at, text: t }); }
    return res.sort((a, b) => b.at - a.at).slice(0, take);
  }
  const likeMatch = (name, like) => name.toLowerCase().includes(like.slice(1, -1).replace(/\\(.)/g, '$1').toLowerCase());
  // ---------- for Website builds (server/builds.js): it checks who may, these do the storing ----------
  const KEEP = [];   // other modules' lists of bytes they still use (website snapshots), so the nightly sweep keeps them
  const teamOn = (teamId) => isEnabled(spaceFor('team', teamId));
  // a build's zip, saved in the team's files under Website builds / <site>; that top folder starts as "managers only"
  async function saveForBuild(user, teamId, folders, name, req) {
    const s = spaceFor('team', teamId, true); if (!isEnabled(s)) throw new HttpError(400, 'Turn on Files for this team first (Team overview › Actions › Modules).');
    const top = tx(() => { const ex = sibling(s.id, null, folders[0]); if (ex && ex.kind === 'folder') return ex; const n = mkFolder(user, s, null, cleanName(folders[0])); q("UPDATE file_nodes SET view='managers' WHERE id=?").run(n.id); return nodeById(n.id); });
    const res = await saveUpload(user, s, top, folders.slice(1), cleanName(name), req, true);
    return { id: res.node.id, name: res.node.name, size: res.node.size, replaced: !!res.replaced, same: !!res.same };
  }
  // a picture (a website snapshot, or a screenshot someone uploads): kept by its SHA-256 like any file, outside the folders
  function saveBytes(buf) {
    const sha = crypto.createHash('sha256').update(buf).digest('hex'), tmp = path.join(TMP_DIR, crypto.randomBytes(12).toString('hex'));
    fs.writeFileSync(tmp, buf); FS.put(tmp, sha, buf.length, zlib.crc32(buf) >>> 0); return { sha, size: buf.length };
  }
  async function receivePicture(req, user, max) {
    const got = await receive(req, max);
    try {
      const mime = sniff(got.head, 'x.jpg'); if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) bad('Choose a picture: a .jpg, .png or .webp file.');
      if (await FS.scan(got.tmp, { user: user.id, space: null, size: got.size })) bad('That picture looks harmful, so it wasn’t saved.');
      FS.put(got.tmp, got.sha, got.size, got.crc); return { sha: got.sha, size: got.size, mime };
    } catch (e) { fs.rmSync(got.tmp, { force: true }); throw e; }
  }
  const readBytes = (sha) => x.AR.readSync(FILE_DIR, sha);   // small pictures, for team backups (plain or encrypted here)   // small pictures, for team backups
  const nodeInfo = (id) => { const n = nodeById(id); return n ? { id: n.id, name: n.name, size: n.size, deleted: !!n.deleted_at, updated_at: n.updated_at } : null; };
  async function sendNode(req, res, id) { const n = nodeById(id); if (!n || n.kind !== 'file' || n.deleted_at) throw new HttpError(404, 'That file was deleted from Files.'); await send(req, res, n, false); }
  async function sendBlob(res, sha, mime) {
    if (!sha || !FS.has(sha)) throw new HttpError(404, 'That picture is missing.');
    const src = await FS.open(sha);
    res.writeHead(200, { 'Content-Type': mime || 'image/jpeg', 'Content-Length': FS.sizeOf(sha), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    src.on('error', () => res.destroy()); src.pipe(res);
  }
  // a file someone can open right now (for links in Messages): its name, or null when they can't see it
  const canOpen = (user, id) => { try { const n = nodeById(id); if (!user || !n || n.deleted_at || n.kind !== 'file') return null; const s = spaceById(n.space_id); if (!s || !isEnabled(s) || !access(user, s, n).see) return null; return { id: n.id, name: n.name, inline: INLINE.has(n.mime), size: n.size }; } catch { return null; } };
  return { canOpen, searchNames, searchText, indexText, FILE_DIR, FS, nightly, sweepBlobs, teamDeleted, deptDeleted, backupInto, hasMyFiles, KEEP, teamOn, saveForBuild, saveBytes, readBytes, receivePicture, nodeInfo, sendNode, sendBlob, _test: { sniff, access, extOf } };
};
