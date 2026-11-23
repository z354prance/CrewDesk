'use strict';
// A shorter sidebar: pages that belong together are one link with tabs inside (Team notes, Today, Bulletin, Calendar,
// Notes), the links scroll between a pinned top and bottom, and long settings pages are in tabs. Also: every color in
// app.css is a variable, Home cards fit what they show, and repeated Activity lines are grouped.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'server', 'public', f), 'utf8');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

test('the sidebar has one link for each group of related pages', () => {
  const nav = between(pub('app-notes.js'), 'const navNotesLinks', '// ---------- team notes page'), side = between(pub('app.js'), 'function sideHtml', 'function shell');
  for (const gone of ["'#/lead-notes', 'Leadership notes", "'#/cards', 'Cards", "'#/status', 'Team status", "'#/schedule'", "'#/shared-notes'"]) assert.ok(!nav.includes(gone), gone + ' is a tab now');
  assert.ok(!side.includes("'#/checklists'") && side.includes("a('#/notes', 'Notes', 'notes', 'notes')"), 'Planner: Calendar (with Checklists) and Notes');
  assert.match(nav, /'Team notes <span class="nbadge" id="bTeam" hidden><\/span>', 'teamnotes', 'leadnotes'\)/, 'Team notes wears the Leadership notes icon');
  assert.ok(nav.includes("a('#/me', 'My attendance'") && nav.includes("'<div class=\"grp\"><p>Tools</p>'"), 'names match the pages');
  const alias = pub('app.js').match(/const NAV_ALIAS = (\{[^}]+\})/)[1];
  assert.deepEqual(new Function('return ' + alias)(), { snotes: 'notes', checklists: 'calendar', leadnotes: 'teamnotes', cards: 'bulletin', status: 'today', schedules: 'today' }, 'each tab lights up its link');
});

test('the tabs inside each combined page', () => {
  const notes = pub('app-notes.js'), app = pub('app.js');
  assert.match(notes, /ls\.length && \['lead', '#\/lead-notes', 'Leadership', lu\]/, 'Leadership is a Team notes tab, only with leadership notes to read');
  assert.match(notes, /shell\(nav, notesSwitch\(lead \? 'lead' : 'dept'\)/, 'on the Department and Leadership pages too');
  assert.match(app, /\['calendar', '#\/calendar', 'Calendar'\], \['checklists', '#\/checklists', 'Checklists'\]/);
  assert.match(app, /\['personal', '#\/notes', 'Personal'\], S\.nav && S\.nav\.snotes && S\.nav\.snotes\.length && \['shared', '#\/shared-notes', 'Shared'\]/, 'Shared only when a team uses Shared notes');
  assert.ok(pub('checklists.js').includes("planSwitch('checklists')") && pub('app-planner.js').includes("planSwitch('calendar')") && pub('app-planner.js').includes("notesKind('personal')") && pub('app-main.js').includes("notesKind('shared')"));
  assert.match(app, /S\.nav\.cards && \['cards', '#\/cards', 'Cards'\]/, 'Cards is a Bulletin tab');
  assert.ok(pub('cards.js').includes("bullTabs('cards')") && pub('bulletin.js').includes('bullTabs(B.tab, n)'));
  // Today: leads and agents each get their own tabs; Week and Coverage only when the team uses Schedules
  const tt = between(app, 'function todayTabs', '// a lead’s History');
  assert.ok(tt.includes("sch && ['week'") && tt.includes("sch && ['coverage'") && tt.includes("['settings'") && tt.includes("'My week'") && tt.includes("'My history'"));
  assert.ok(!/\['settings'[^\]]*\]\]\s*:\s*\[[^\n]*settings/.test(tt), 'agents get no Settings tab');
  assert.ok(pub('schedules.js').includes("histSwitch(team.id, 'plan')") && pub('schedules.js').includes("histSwitch(team.id, 'time')"), 'Scheduled vs actual is History › Against the plan');
  assert.match(pub('status.js'), /todayTabs\(team\.id, false, ST\.tab === 'board' \? 'now' : 'history'\)/);
  assert.match(pub('app.js'), /\(h === '#\/lead-notes' && \(S\.nav\.leads \|\| \[\]\)\.length\)/, 'the L shortcut still works without its own link');
});

test('the sidebar links scroll between a pinned top and bottom', () => {
  const app = pub('app.js'), css = pub('app.css');
  assert.ok(app.includes('<div class="sidelinks" id="sideLinks">') && app.includes("'</div>' + '<form class=\"sidesearch bottom\""), 'search and the name block sit outside the scrolling links');
  assert.match(css, /nav\.side \.sidelinks\{flex:1 1 auto;min-height:0;overflow-y:auto/);
  assert.match(app, /titleChip\(active\); sideFade\(\);/, 'the fade is set after each page');
});

test('Account and Storage & backups are in tabs', () => {
  const acc = pub('app-account.js'), adm = pub('app-admin.js'), main = pub('app-main.js');
  assert.match(acc, /\['', 'Profile'\], \['security', 'Sign-in & security'\], \['look', 'Look'\], \['calendars', 'Calendars'\]/);
  assert.match(main, /#\\\/account\(\?:\\\/\(security\|look\|calendars\)\)\?\$/);
  assert.match(adm, /\['', 'Space'\], \['backups', 'Backups'\], \['files', 'Files'\], \['keeping', 'Keeping & encryption'\]/);
  assert.match(main, /isAdmin\(\) && \(r = m\(\/\^#\\\/admin\\\/storage\(\?:\\\/\(backups\|files\|keeping\)\)\?\$\/\)\)/, 'Storage tabs are for admins only');
  assert.ok(adm.includes('href="#/admin/storage/backups">Storage › Backups</a>'), 'Health links to the tab it summarizes');
});

test('every color in app.css comes from a variable', () => {
  const css = pub('app.css').split('\n').filter((l) => !l.startsWith('@font-face'));
  const bad = css.map((l, i) => [i + 1, l.replace(/--[\w-]+:[^;}]*/g, '')]).filter(([, l]) => /#[0-9a-f]{3,8}\b/i.test(l));
  assert.deepEqual(bad.map(([n, l]) => n + ': ' + l.slice(0, 80)), []);
});

test('Home cards nobody resized fit what they show; Activity groups repeats; no emoji left in these strings', () => {
  const home = pub('app-home.js');
  assert.match(home, /layoutTimeline\(\); fitTiles\(\);/);
  assert.match(home, /const homeAuto = \(L, k\) => !\(L\.size\[k\]/, 'a size someone chose is kept');
  assert.match(home, /if \(!isDir\(\)\) sections\.push\(\{ k: 'coverage'[^\n]*weekSummary\(R, true\)/, 'Last week sits inside My team for a manager');
  const adm = pub('app-admin.js'), groups = new Function('describe', between(adm, 'function actGroups', 'const actRow') + 'return actGroups;')((h) => h.action);
  const g = groups([{ who: 'A', action: 'x', at: 3 }, { who: 'A', action: 'x', at: 2 }, { who: 'B', action: 'x', at: 1 }, { who: 'A', action: 'x', at: 0 }]);
  assert.deepEqual(g.map((x) => [x.who, x.at.length]), [['A', 2], ['B', 1], ['A', 1]], 'only runs in a row are grouped');
  assert.ok(!pub('app-planner.js').includes("'🔔 '") && !pub('app-notes.js').includes('e.g. 🕑'));
});
