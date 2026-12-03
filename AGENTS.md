# Working on CrewDesk (notes for AI assistants and developers)

CrewDesk is a small self-hosted web app for a support crew: attendance on a rolling 6-month window, team and
department notes, private 1x1s, schedules and team status, files, chat, games and a personal calendar/notes planner
with CalDAV sync. Read `docs/ARCHITECTURE.md` before changing anything structural, and `docs/DECISIONS.md` before
changing how a feature behaves (it says what was decided and why, and which ideas were turned down). This file is the
list of rules.

## Ground rules

- **No dependencies.** Plain Node.js 24 (`node:http`, `node:sqlite`, `node:crypto`), vanilla browser JS, no build
  step, no npm packages, no CDNs. Keep it that way unless the owner agrees otherwise.
  `package.json` and `Procfile` exist only to give source-building hosts a start command and the Node version:
  never add `dependencies` to it.
- **Strict Content Security Policy** (`server/server.js`, `SEC_HEADERS`): `script-src 'self'`, `img-src 'self' data:`,
  `connect-src 'self'`. No inline `<script>`, no `eval`/`new Function`, no `blob:` images, no outside URLs.
  Inline `style="..."` attributes are allowed.
- **Cache busting:** after changing anything in `server/public/`, bump every `?v=YYYYMMDDNN` in
  `server/public/index.html` (all tags share one value), or browsers keep serving the old files.
- **Database changes upgrade in place.** Tables are created with `CREATE TABLE IF NOT EXISTS` at startup and new
  columns added with an existence check (see `addCol`, the `director_id` / `department_id` migrations). Never
  require a manual migration, and never drop user data. A SQLite `CHECK` change needs a table rebuild (see the
  `users` rebuild for the `director` role).
- **One set of names across the `app*.js` files.** The front end is split by area (`app.js` basics first, then
  `app-attendance`, `app-account`, `app-admin`, `app-planner`, `app-notes`, `app-home`, and `app-main` last with routing
  and start-up). They're plain scripts with no wrapper, so they share every top-level name: a second top-level
  `function name()` in any of them silently replaces the first (that once broke the Calendar page), and a repeated
  `const` stops the page loading. `tests/static.test.js` checks both, and the load order in `index.html`. Code that runs
  as a file loads may only use names from files before it; everything else runs later, from `boot()`. Add a new screen
  to the file for its area. `files.js` and `noteimport.js` are wrapped and use `window.CD` instead.
- **Icons, not emoji,** in the interface: `icon(name)` for the sidebar and `ic(name)` inline (both from `ICONS` in `app.js`).
  Emoji stay only where people write (the editor's emoji picker). Empty pages use `.emptyc` with an `.emptyart` drawing.
- **One look everywhere** (`tests/consistency.test.js` checks most of it):
  - Icons are `ic()` icons only, never typed characters (`✕ ▶ ▲ ▼ ☰ ▦ ⋯ ✓ +`); add a missing one to `ICONS` in `app.js`.
  - No browser pop-ups: use `ask()` (yes/no) or `askText({ title, ... })` (a line of text) instead of `confirm()`/`prompt()`.
  - Buttons: write classes as `btn sm primary` / `btn sm danger`. Delete and Remove are red: `ibtn del` (icon only, in lists),
    `btn danger` (modal footers), `btn sm danger` (in a row) or `linkbtn danger` (small text link). Cancel is `type="button"`.
    Modals say Cancel and Save for forms, Close for read-only views, Done only when changes already applied.
  - A whole page or card with nothing in it is `emptyBlock(icon, html)`; a small "none" line inside a list may stay `<p class="empty">`.
  - Times come from `timeOf()` ("2pm"), dates from `nice()` / `monDay()`; never `toLocale…String` for display (`en-CA` for an ISO date key is fine).
  - Status colors are the tokens `--ok-*`, `--bad-*`, `--warn-*`, `--hot-*`, `--amber`; no new hex in rules. Type sizes are whole pixels
    (11, 12, 13, 14, 15, 16, 18, 20, 22, 24); radii are `var(--r-*)`; inline spacing steps are 4, 8, 12, 16, 20.
- **Undo instead of "Are you sure?"** for anything that can be put back (a personal note, an event, a reminder, a file to the bin,
  a status): do it, then `toast(msg, { label: 'Undo', fn })`. Keep `ask()` for what can't be undone or affects others.
- **Escape everything** that goes into HTML with `esc()`. Rich text from users goes through the server-side
  sanitizer in `server/teamnotes.js` (`sanitize`), never straight to the page.
- **Colors come from the theme variables** (`--accent`, `--accent-h`, `--accent-soft`, `--accent-deep`, `--primary`,
  `--nav`, `--navlink`, `--brand1/2`, status `--c0`…`--c3`), never a fixed blue, so the color themes and the
  colorblind setting reach new screens. The themes are in `app.css`; their ids must match `PALETTES` in `server.js`
  and `app-account.js` (`tests/personalize.test.js` checks).
- **Keep the User guide current.** Its text is `server/public/guide.js` (topics tagged by role and by feature in use;
  `?` links on page titles come from `helpLink(id)` in `app-main.js`). When you add or change a feature, update its topic,
  using the button and page names exactly as the app shows them, and add a line to `news`. `tests/guide.test.js` checks it.
- **Writing style for the UI:** plain, friendly sentences; American English; times like "2pm", dates like
  "Mon, Nov 2". Error messages say what to do next.

## Privacy and permission rules (do not weaken)

- **Roles:** `agent` < `manager` < `director` < `admin`, but admin is a separate back-end role, not "more access".
- **Admins never see team data:** no attendance, team notes, 1x1s or team dashboards. They manage accounts, teams
  and who is on them, departments, holidays, storage, backups and the activity log. `teamLevel()` returns null for
  admins; keep it that way.
- **1x1s** are visible only to the manager and agent in the thread, plus the director of the agent's department
  (read-only). An agent can have a thread with each manager whose team they're on (home team and extra teams, `myAgents()` marks the extra ones `cross`); one manager never reads another's
  thread, the agent reads them all in one line (`/api/oneones/mine`), and the director gets the nested overview (`/api/director/oneones`, no contents). Only the thread's manager writes (entries and follow-ups), with two exceptions: a shadow the agent let in (`oneone_grants`), and, in a director's 1x1 with one of their managers (`isPeer()`), the manager adds their own notes to each session (`oneone_mgrnotes`, `/api/oneones/:id/mynotes`) and both work the follow-ups; the director's notes stay the director's. Admins never see 1x1s. 1x1 contents, follow-ups included, never go into the
  audit log (log the action only, with no names or text).
- **Attendance across teams:** a team's attendance stays with its manager and the director, except that managers in a
  department (and its director) see the department's **pre-planned** time off (name, team, hours) in the Calendar's
  **Department time off** layer (`/api/pto/dept`, `server/pto.js`). Never other categories, notes or reasons; never agents
  or admins. Agents only ever see how much room is left on a day under the PTO limits (`/api/people/:id/pto-days`), no names.
- **Planner data** (personal calendar, notes) is visible only to its owner. The one exception is **invites**
  (`server/invites.js`): the owner chooses people (anyone with an account, never admins) who then see that event's title,
  times, repeat and meeting link with "Invited by <owner>", never its details, notes or alerts. The owner sees each
  invitee's answer; invitees don't see each other. Nothing about invites is audited, and admins never see them.
- **Planner time zones:** each event's clock times are in its own zone (`cal_events.tz`; null is the server's `TZ`, as before zones).
  `/api/cal` moves every event into the viewer's zone (`zoneView`/`viewOccurrences` in `server.js`; repeating events one occurrence at
  a time); saving from the app stores it in the person's zone. CalDAV and calendar files name each event's own zone; events coming in
  from phones and files are stored in the server's zone.
- **Single sign-on** (`server/sso.js`) only proves who someone is; roles stay in CrewDesk. **Nothing is ever matched by
  name** (decided Nov 17): on a first sign-in the person either signs in to their CrewDesk account once (username, password,
  and two-step code when it has one: `passwordSignIn()`/`totpCheck()` in server.js) to link it, or gets a new agent account
  with no team, whether or not Self sign-up is on. An account already linked to another identity is refused, never replaced.
  The one exception (Nov 17): an account made by mistake with **I'm new** (`strayOf()`: no password, agent, no team, no data of
  any kind) gives its link up when the person links from Account while signed in to their real account; the empty account is
  then removed (`sso.stray_removed`). There is no admin merge.
  The choice is held 15 minutes in memory under an `at_ssolink` cookie; nothing is saved until they choose. After linking,
  the provider alone signs them in (two-step codes are its job). Admins see who is linked and can unlink (Undo restores only
  what was just removed); an admin can never create a link, which would be a way into someone's account. It keeps password
  sign-in working, except when an admin turns on **only through single sign-on** (`sso_only`, `passwordBlocked()` in
  sso.js, checked in `passwordSignIn()`, decided Nov 25): then a linked account that isn't an admin can't sign in with its
  password or unlink itself (an admin can unlink it); admins keep their password; calendar app passwords keep working;
  turning single sign-on off brings every password back. It and must keep checking the id_token's signature, issuer, audience, expiry and nonce, plus state and PKCE.
- **Backups from Account** (`/api/me/export|import`, `server/teamdata.js`): a person only ever exports or imports their own
  things; a team backup needs `canManageTeam` (never admins) and carries only the exporter's own 1x1s: a manager's with
  the team's agents, or a director's with the team's manager (restored only by a director, onto that team's manager). A director
  backs up a whole department (`/api/departments/:id/backup`): teams matched by name, missing ones created in the
  department, never taking over a same-named team outside it.
  Imports add what's missing and never change or delete existing data. Imported pictures are checked by their bytes.
  People in a file are only ever matched to people on the team being restored (the roster first; then Schedules, Team status
  and Agent metrics only for those on it), and restored shifts are checked like ones planned on the grid. CalDAV sign-in
  (`server/dav.js`) checks the address's wrong-password count before the password, like the main sign-in.
  Audit entries for these hold counts only, and are hidden from the admin's log.
- **Department notes** (`/api/departments/:id/notes`, in `teamnotes.js`): every manager who owns a team in the
  department and its director read and write them (header and imports too); agents on its teams read them; nobody
  else, never admins. Audit entries `dept.notes.*` are hidden from the admin's log.
- **Team modules and Shared notes** (`server/modules.js`): a team's manager or its director turns a module on
  (`/api/teams/:id/modules`), and so can an admin, one team at a time in Teams & access (`/api/admin/teams/:id/modules`; never
  Department files); an admin can also turn a module off for everyone, and sees counts, never contents. Shared
  notes are read by the team's agents, its manager, its director (read-only) and managers it's shared with. Any agent on
  the team starts notes and changes or deletes their own (Undo puts their own back); the manager, agents they choose
  ("Who can write") and full-cover shares change any note, pin, keep templates, arrange folders, import and use the bin. Off means hidden, never deleted. Audit entries `snotes.*`
  hold no titles or text and are hidden from the admin's log. Route parameters are numbers only (`route()`), so module ids go in the body.
- **Files** (`server/files.js`, a module; front end `public/files.js`): Team files are on while the team's `files` module is;
  Department files always exist for the director, and each of the department's teams sees them while the director has
  that team's `deptfiles` module on (director only, one team at a time; the manager sees it locked); My files by each person (never admins). Team: its manager does
  everything, agents see, add and change their own uploads, the director reads and empties the bin. Department: the
  director runs it, the teams it's on for read. My files: owner only, plus people they share with (coworkers only, never admins;
  look or change). Folder settings (`view`: team/managers/people, `adds`: team/lead) follow down to inner folders;
  directors and whoever runs a space always see everything. Lists, search, zips and Move only show what someone can see. Admins see sizes only, never names or contents; `files.*`
  audit entries hold no names and are hidden from the admin's log. Every stored file is served with its own sandbox
  CSP and `nosniff`, and only sniffed types are shown inline. Blocked extensions are checked on upload (admin list).
  A deleted team's files move into its department's files (or a 30-day bin); never cascade-delete them.
  "Who opened this" (`file_opens`) is shown only to a team's managers, a department's director and a My files owner, never
  admins or agents. Links to files in team notes and 1x1s (`/api/files/node/N/download`, kept by the sanitizer) still
  check access on every open. Pins, follows and Recently changed only ever list files the viewer can see.
  **Leadership files** (`kind='lead'`, `file_spaces.lead_dept_id`, decided Nov 12): one per department; its director runs it (role `manage`)
  and the managers who own a team in the department are members (see, add, change their own; folder access is everyone or chosen managers);
  never agents (shadows included), managers outside it or admins. Pinned files show on Leadership notes (`/api/files/pins?lead=`).
  Bytes go through `server/filestore.js` only (local disk or Nextcloud as plain storage, by SHA-256). Moves both ways are
  verified (size on the way out, SHA-256 on the way back) and never delete the only copy; local copies stay 30 days after
  a move. Nextcloud addresses pointing at the server itself are refused unless `FILES_ALLOW_LOCAL=true`. With virus
  scanning on, uploads wait for it and anything flagged goes to `data/files-quarantine`, never into Files.
- **Helpers inside the image** (`server/sidecars.js`): ClamAV (clamd + freshclam, definitions in `data/clamav`) and the
  website snapshot helper (`helper/snapshot/server.js`, Chromium over the DevTools Protocol, no npm packages) ship in
  CrewDesk's Docker image and run as their own processes only while an admin has them on. They listen on 127.0.0.1
  only; the snapshot helper takes a fresh token at each start and opens public addresses only (every request the page
  makes is checked; `SNAPSHOT_ALLOW_PRIVATE=true` is for tests). `EXTRAS=no` builds the image without them.
- **Server settings** (`server/hostsettings.js`, on Health): the time zone, CrewDesk's address, proxies in front, backups
  kept and company certificates live in `app_settings`, so a host only has to give `PORT` and `DATA_DIR`. The matching
  environment variable still wins and locks the field. Read them through `HOME_TZ` / `homeTz()`, `baseUrl()`,
  `proxyHops()` and `KEEP`, never `process.env` directly. The audit row names which settings changed, never values.
  A new per-address limit (`rateLimit` / `rateFull` keyed by `clientIp`) wraps its number in `perAddr()`, so
  **Everyone reaches CrewDesk from the same address** raises it; per-account limits don't.
- **Encryption** (`server/encryption.js`, format in `server/cde.js`): anything that sends stored bytes away from the
  server (Nextcloud storage, off-site copies, Download a backup) encrypts with `CRYPT.active()` when it's on, and sends
  nothing at all while `CRYPT.on()` but the key is missing (never plain). Encrypted copies are read with `CRYPT.need()`.
  A plain copy is only removed after its encrypted one was read back and matched by SHA-256. The key lives in `KEY_DIR`,
  never in the data folder, the database, a backup or the audit log; nothing ever deletes a key.
  On this disk (`server/atrest.js`, crewdesk271): Files' contents and pictures are a plain `<name>` or an encrypted
  `<name>.enc`. Always go through `AR` (`where`, `open`, `readSync`, `writeSync`, `store`, `remove`, `plainFile`), never
  `path.join(FILE_DIR, sha)` or `IMG_DIR` directly, and never sniff the header (an upload can start with the magic bytes).
- **Health and off-site copies** (`server/health.js`, `server/offsite.js`): admins only. Health shows sizes, dates and
  states, never names or contents; the version (`server/version.txt`, written by the deploy script) goes to admins only
  (`/api/me` adds `admin` for admins, nothing for anyone else). The weekly restore check opens a throwaway copy of the
  newest backup and never touches live data. Off-site copies are plain (the owner's own Nextcloud; the point is that
  admins can't see team data inside CrewDesk, not secrecy of the backup); the Nextcloud password never comes back
  from the API.
- **Website builds** (`server/builds.js`, front end `public/builds.js`; team module `builds`): only an admin (`/api/admin/teams/:id/modules`)
  or the team's director turns it on; the team's manager sees it locked and runs it once it's on. Agents are the team's agents
  (Teams & access), nothing separate. An agent sees only their own builds in progress; completed builds are for everyone on the
  team (agents, manager, director), never other teams, managers it's shared with, or admins. Only the manager reassigns and
  changes timeline times (each change marked and undoable); the working agent hands off; directors read only. Zips go into the
  team's Files under "Website builds / <site>" (that folder starts as managers only) and are downloaded through the build, which
  checks access. Snapshots are kept by SHA-256 through `FILES.saveBytes` and listed in `FILES.KEEP` so the nightly sweep keeps
  them. `builds.*` audit entries hold no sites and are hidden from the admin's log.
- **Cards, sympathy** (Nov 17): the `sympathy` occasion is for a loss. Its title has no exclamation mark, its opening effect is `none`
  unless one is picked, the start form picks a quiet cover and reminds the starter that the whole department will know, and the
  server only accepts the `GENTLE` stickers on it. Every cover, sticker and effect name the server accepts must be drawn and named
  in `public/cards.js` (a test checks). White things in stickers use `skwh` so they stay light in dark mode.
- **Cards** (`server/cards.js`, front end `public/cards.js`; always on): a card for an agent is started by a manager of one of their teams or the
  director over them; a card for a manager by the director or another manager in the same department (Messages' circles); never for yourself,
  a director or by admins. The recipient's department signs (plus the starter). Before its `deliver_on` day (the recipient's own zone) a card is
  never sent to the recipient, not in lists, Home, the card or its pictures; from that day only the recipient sees it, and it leaves everyone
  else's lists. The starter and the director edit, open early or delete it and see who has signed. Pictures are `note_images` scope `card`, served
  only to whoever can open the card. Birthdays (month and day) are seen and set only by the person, the managers of their teams and their director
  (a manager's: their director). Admins never see cards or birthdays; `cards.*` audit entries hold no names or text and are hidden from the admin's log.
- **Team status** (`server/status.js`, front end `public/status.js`; team module `status`): only agents on the team set their
  own status, except that the team's manager (or their shadow with Read-write on Today) can set an agent on it as their home
  team to Offline, from a past time back to when their current status started (`POST /api/teams/:id/status/people/:uid/offline`,
  `st_forced`, Undo while the agent hasn't changed status since; never directors or admins; the audit log names nobody); the board (who's on what now) is for the team's agents, manager and director; history (totals, and each day as a timeline of changes, `spansOf()`) is the team's for the manager
  and director and only their own for an agent; never other teams, shares or admins. Base statuses (`available`, `away`, `break`,
  `lunch`, `offline`) always exist and can't be renamed or removed. Signing in sets Offline, and so does signing out or 10 minutes
  without a check-in (`/api/status/ping`); it stays Offline until the agent picks a status (a check-in never picks one). With Website builds on,
  every status change goes through `set()`, which pauses running builds on Away/Break/Lunch/Offline (reason `status:<name>`) and
  resumes only those on the way back (`BUILDS.statusPause/statusResume`). A status the manager added pauses too when its `st_types.pauses`
  is ticked (never the team's build status); it's read at each change, so a change to it applies from each agent's next status change. `status.*` audit entries are hidden from the admin's log.
  Notes on a day (`st_day_notes`, `/status/day-notes`): the agent writes on their own days (home team only), the team's manager on any of its agents' days; the agent, manager and
  director read them, each person removes only their own (soft, for Undo); never shares, admins or a shadow reading a teammate's days (a
  Today shadow sees the history without the notes), and the audit log holds no text. On Break or Lunch, `/api/status/me` carries the limit and the server's clock for the pill's countdown.
- **Schedules** (`server/schedules.js`, front end `public/schedules.js`; team module `schedules`, which keeps `status` on): the team's
  manager edits a draft (`sc_days` layer `draft`) and publishes it (layer `pub`); the director reads everything; an agent gets their own
  published days, and everyone's published days only when the manager turns on `sc_settings.team_view` (never a draft; time off
  there is pre-planned type and hours, anything else just Off, never notes). A manager's shadow (an agent) gets time off on the
  planning grid the same way, never an absence's type; only the manager and the director see what it is. Blocks use the team's Team status types. Spread breaks
  (`/schedule/spread`) changes the draft only and returns the days as they were, for Undo (`/schedule/restore`). Publishing notes the
  changed days per agent (`sc_notices`) and rewrites their "Work schedule" Calendar events (`cal_events.source = schedule:<team>`).
  Published shifts are Website builds' working hours (`SCHED.shift` in `hoursFor`). `/api/people/:id/shifts` gives a shift's hours (lunch
  not counted) for logging time off, to the agent, the team's manager and its director only (never a share). On the Team status board, `scheduled` is sent
  only to the manager, the director and the person themselves. `schedule.*` audit entries are hidden from the admin's log.
  Floating breaks and lunch (`sc_settings.floating`, team-wide, manager only): a shift of 6+ hours gets lunch and `float_breaks` breaks, 3–6 hours
  one break; lunch has a window (`lunch_after`/`lunch_before` minutes from the shift's ends). While it's on, planned Break and Lunch blocks are kept
  but ignored (now, Calendar, adherence, Spread breaks refused), and `breaksToday()` shows what's been taken to the same people as `scheduled`.
  Team status' default lunch is 30 minutes (teams still on 60 were moved once, marker `st_lunch30` in `app_settings`).
  Times: a team plans in its own zone (`sc_settings.tz`, default the server's `TZ`); stored minutes are clock times there. Each
  person's zone is `userTz()` (Account choice, else what their device last reported, else the server's). Anything shown to
  someone is converted to their zone; Website builds' hours stay in the server's zone (`atZ`/`wallZ`). Shifts go into the agent's
  Calendar in their own zone (`SCHED.resync` when it changes).
- **Messages** (`server/messages.js`, front end `public/messages.js`): on for the whole site unless an admin turns it off
  (`app_settings.messages`, Users & roles › Sign-in options). Off goes through `onCircles` (nobody can open, send or search; Bulletin,
  Cards and the Outage board use `circles()` and are unaffected); nothing is deleted by the switch, send-later messages wait
  (`sendDue` pauses), and the usual 30-day clean-up keeps running. It is not a team module. People talk with
  anyone in the same department (its director, the managers of its teams, their agents); a team without a department is its own
  circle. Only a chat's members read it: never directors who aren't in it, never admins (`circles()` is empty for admins).
  The name picker needs two letters and only returns people you can reach; there's no list of everyone. New group members see only
  messages after `since_id`; a removed member gets 403 on everything, the stream included. Only the group's starter (`owner_id`)
  removes people; it passes to the longest-standing member. Unpinned messages go after 30 days. A Team status dot is shown only to
  people who can see that team's board. Each team has a team channel (`kind='team'`) for its agents, manager and director only;
  `syncTeam()` adds and removes people as the team changes (on open, on the list, and every minute), nobody adds, removes, leaves or
  renames it, and only the manager and director pin there. @mentions only count people in the chat, never the writer.
  Attached files are Files node ids: you can only attach what you can open, and each viewer sees a file's name only if `FILES.canOpen()`
  says they can (the download checks again). Muting keeps a chat out of the unread total but mentions still count. Search
  (`MSG.search`) only covers chats you're in, from your `since_id`. `msg.*` audit entries hold no text, titles or names and are hidden from the admin's log.
- **Manager shadow** (`server/shadow.js`, front end `public/shadow.js`; 1x1 grants and practice 1x1s in `teamnotes.js`): a team's manager
  (its owner, never a share, a director or an admin) lets an agent on their **home team** help, per module: Off / Read / Read-write, and
  "Drafts first" under Read-write for Team notes, Department notes, Bulletin and Schedules (`shadow`, `shadow_mod`). Every check goes through
  `SH.level()/can()` next to the module's own rules; nothing goes through `teamLevel` (it stays null for agents). Never Leadership notes,
  never admin pages, never another person's status (Today Read-write changes settings only, and can't retire a status), never the shadow's own
  attendance through it, Agent metrics for their own team only. Drafts (`shadow_drafts`) are published by the manager as the shadow; what a
  shadow writes is marked (`shadow_marks`) and labeled "shadow" for good. The manager sees `shadow_log` (what and when, never text). 1x1s:
  **decided Nov 12, the one widening of the 1x1 rule**: only while the manager has 1x1s on for that shadow, the *agent* may grant them their
  own 1x1 thread with that manager for 1–30 days (`oneone_grants`), and stops it any time; it also ends when 1x1s or shadowing is turned off.
  **Decided Nov 18**: the offer isn't shown all the time. The thread's manager asks that agent (`oneone_asks`: open / yes / no / withdrawn);
  the agent gets a notice (Home, 1x1s) and can only grant while a request is open (or change a live grant). After a no, a week before asking again.
  Practice 1x1s (`practice_1x1`) are read only by the shadow and, once sent for feedback, the team's manager; never the director or admins.
  A practice 1x1 can hold one practice CARE review (`practice_care`, scored with the team's rubric through `CARE.practice`): the shadow's,
  shown to the manager only when finished and sent; never the teammate, a real 1x1, the CARE average or the audit log. Week's numbers in a
  practice editor go through `/api/metrics/weeks`, so only a shadow given Agent metrics gets them.
  The director sees who is shadowing (the chip). `shadow.*` and `oneone.shadow_*` audit entries hold no names or text.
- **Notes recycle bin** (`server/notebin.js`, `note_bin`): deleting a Personal or Shared note moves it to a bin for 30 days instead of removing it (a note with no title and no text isn't kept). A personal bin is the owner's alone (never managers, directors or admins). A team's bin is for the people who can write its Shared notes: they see it and restore; only the team's manager deletes for good or empties it. Restore keeps the old id when it's free and the old folder only if it still exists. The audit log gets `snotes.restored` / `snotes.purged` with no titles or text (personal notes aren't audited at all). Bins aren't part of team or department backups. Deleting a note offers an Undo toast that restores from the bin. Folders too: deleting a folder that holds notes or folders keeps a bin entry (`item='f'`: the folder row plus the ids of its notes and subfolders); an empty folder isn't kept. Restore (`folderKit.revive`) puts the folder back under its old parent if it still exists (else the top; a name clash gets "(2)"), then re-attaches only notes/subfolders still sitting in the old parent. Deleting a folder has no confirm, just Undo.
- **Crosstrain Matrix** (`server/crosstrain.js`, front end `public/crosstrain.js`, `xt_skills`/`xt_levels`; decided Nov 17; opened from a button on Team overview, not the sidebar): one list of
  skills per department and, for each agent on its teams (by attendance record, home team), a level: In training, Trained, Can train
  others, with the date. **Leads only:** the department's director and the managers who own a team in it read all of it and keep the
  skill list; an agent's own manager and the director set levels. Never agents, managers outside the department or admins,
  with one exception (decided Nov 17): a manager's shadow given the **Crosstrain Matrix** part sees their own home team's table
  (Read) and, with Read-write, sets teammates' levels (`by_shadow`, shown labeled; never their own row, the skill list or another team). A skill marked "every day" is checked on a team's schedule (`XT.uncovered()`, the `uncovered` and `crosstrain` fields of
  the grid, for the matrix's audience only: `XT.sees()`), only for skills someone on that team is Trained on; Coverage can count only
  the people Trained on one skill. `crosstrain.*` audit entries hold no names,
  skills or levels and are hidden from the admin's log. Backups: levels ride with a team's roster (the attendance part) and the
  skill list with a department backup; imports add what's missing and never change a level that's there.
- **Note drafts** (`note_drafts` in `server/teamnotes.js`; **Save as draft** in the editor, `app-notes.js`): one person's
  unposted version of one day in Team, Department or Leadership notes. **Only its author ever sees it**: never the other
  writers of those notes, the team, a director, a shadow's manager or an admin, and never the audit log or a team's data
  export. Posting (or a shadow's Drafts first send) removes it. It lasts only while its author can still write those notes:
  `pruneDrafts()` drops it on the next page load of those notes and in an hourly sweep. 1x1s don't have it.
- **The agent's own words in a 1x1** (`server/oneone-agent.js`, table `oneone_agent`; decided Dec 3): only the agent in the
  thread writes (`POST /api/oneones/:id/agent`): topics for the next 1x1 (date NULL until the manager next adds notes on or
  after the day they were written, then that day's entry), one entry per day (a response to that day's notes), and one
  response per finished CARE review. Nothing can be changed once posted; the agent can take it back for 2 minutes (Undo).
  Readers are the 1x1 rule unchanged (`threadFor`). New to the manager until seen (`seen_at`, part of their unread count).
  Moves follow `ooHandover`: dated entries become read-only history; waiting topics go to the new manager but never into the
  agent's own Earlier 1x1s. In team backups. Only the date goes in the audit log. Never in a director's 1x1 with a manager.
- **CARE reviews** (`server/care.js`, set up from `teamnotes.js` because it uses the 1x1 access helpers; starting rubrics in
  `server/care-rubric.js`; front end `public/care.js` (lazy, `window.CDCARE`) plus `careBlock()` in `app-notes.js`; tables
  `care_rubrics`/`care_reviews`; decided Nov 17): a scored review of one call, email, chat, ticket or website build inside a day of an **agent's** 1x1 (never a
  director's 1x1 with a manager), one per day. Four letters (C, A, R, E) scored 0 to 3; the final score is their average. It is
  written from the **CARE** button in the 1x1 editor, which opens a guide through the rubric. **Privacy is the 1x1 rule,
  unchanged:** `threadFor`/`canWriteDay` decide everything, so the two people in the thread, the director (read-only) and a
  shadow the agent let in (their reviews stay labeled, `by_shadow`); never admins. A draft shows only to who can write it.
  What a review says never goes in the audit log (`oneone.care_saved`/`oneone.care_removed` carry a date only). Rubrics are per
  department (Call, Email, Chat, ATSR for support tickets, and Website for builds; `KINDS` in care.js), edited by its director and the managers who own a team in it; every change is a new version and a
  review keeps the wording it was scored with (ticked lines are stored as text). A team outside a department uses the starting
  rubric and can't edit it. `GET /api/teams/:id/care` gives each agent's average final score for the **current month** for the
  Team overview column (off until ticked under Columns): only the team's own manager and its director, never a share, an agent
  or an admin. Reviews ride with 1x1s in team backups, move with their day, and go when the 1x1 is deleted.
  Extras (Nov 17): a **team with no department has its own rubric** (stored under `department_id = -teamId`; its manager edits
  it, `PUT /api/care/rubrics` takes `{ dept, kind, body }`); the four **score names** are part of the rubric body (`levels`)
  and can be renamed; a finished review saved on a day that already has notes bumps that day's version so it reads as **New**
  to the agent; `CARE.monthOf(t)` gives the current month's average and count for the line at the top of a 1x1 (same readers as
  the thread); **Week's numbers** in the editor (`weekNumsCheck()`/`ACT.weekNums` in app-notes.js) reads `GET /api/metrics/weeks?user=` (a 1x1: the
  agent's own last 12 weeks) or `?team=` (team notes: the team's totals, no names, nothing per agent). In a 1x1 it inserts a table by channel
  (tasks, a day, share, a Total row, then the median time); in team notes, stat pills. Either way each channel is a pill in its
  Agent metrics color (`stat-ch-*`, allowed by the sanitizer). Same access as Agent metrics, never the report average.
  Team totals in team notes are read by everyone who reads those notes: that's the writer's choice, like typing them (Nov 18).
  **The call or email** (Nov 24; `care_reviews.media`, `cleanMedia()`/`mediaOut()` in care.js): a link, an uploaded recording (a 1x1
  recording through `/api/oneones/:id/audio`: same readers, **kept 90 days**, not in backups) and, for an email, its pasted text and
  screenshots (1x1 pictures through `/api/oneones/:id/images`). Only this 1x1's own uploads are accepted. The pasted text lives as long as
  the review; screenshots are kept while the review uses them (the picture clean-up scans `media`); a move rewrites their URLs
  (`CARE.handOver`). Not in practice 1x1s.
  **Self-review** (Nov 24; `self_*` columns): finishing a review, the writer can tick **Ask … to score this … first** (`self_ask`). While
  it waits (`waiting()`: not handed over, not held, not an archive), the agent gets only which call it was (`pending`), never the
  letters, final score, comments, the rubric page's scores or that review in their **CARE this month** line (`monthOf(t, user)`). The
  agent scores it with the review's rubric version (`/care/self`, the thread's agent only); finishing makes **both final**: the
  writer's PUT and DELETE are refused (`locked()`), and everyone who reads the 1x1 sees the comparison. Only the writer's score counts
  in averages. **Show my review now** (`/care/show`, the writer) drops the ask and the agent's draft. A shadow the agent let in sees a
  waiting review like the manager. A move ends the wait (handed days are read-only); a finished self-score rides along, and in the
  manager's team backup. The audit log gets `oneone.care_self` / `oneone.care_shown` with a date only.
- **Team pulse** (`server/pulse.js`, front end `public/pulse.js` lazy as `window.CDPULSE`, the Home strip `pulseStrip()` in app-home.js;
  decided Nov 24): the team's **own manager** (owner; never a share, a shadow, a director or an admin) sends a pulse by hand
  (**Send pulse now**) or weekly (`pulse_settings`: a weekday and a half hour in the team's zone, `sc_settings.tz`; it never sends
  for a time from before it was set). It asks the agents with a sign-in whose home team it is; they answer once from a strip in
  the Home greeting (never Needs your attention: many people don't use that card), or skip (Undo while it's open). **Answers are
  final** and **carry no names**: `pulse_asked` only says asked/answered/skipped, and `pulse_answers` has no person and no time;
  the manager's page lists each question's answers on their own in A–Z order. A pulse shows with any number of answers. It's open
  for 7 days or until the next is sent. The director gets each team's scores and counts (`/api/director/pulse`), never the text.
  Never agents beyond their own form, shadows or admins. Answering and skipping aren't audited; `pulse.*` audit entries hold no
  text or names and are hidden from the admin's log. Team backups carry pulses (Team notes part) only for the team's own manager.
- **Your year in CrewDesk** (`server/recap.js`, front end `public/recap.js` lazy as `window.CDRECAP`, opened by
  `recapCheck()` in app-main.js; decided Nov 25): in January (the person's zone) their own look back at the year that just
  ended slides up once, over any page. Built on request only for the person asking and only from their own activity; never
  stored, never for admins, never shown to anyone else, never compared with anyone, nothing in the activity log. Only the
  button closes it, and closing it is for good (`recap_seen`, per person and year; no Undo, by the owner's choice). Not
  offered after Jan 31 or to someone who joined after the year ended. Never attendance, CARE, Agent metrics, Team pulse,
  time in each status or Crosstrain levels. No admin switch, no sound, no saving or sharing.
- **Commitments** (`server/commitments.js`, front end `public/commitments.js` lazy as `window.CDCOMMIT`, the Home strip
  `commitStrip()` in app-home.js, alerts `checkCommitAlerts()`/`cmRing()` in app-planner.js; decided Nov 24): a team module that
  needs Team status. An agent keeps their own (call back, email back, something else; a ticket code, a short note with long digit
  runs blanked so no phone numbers are kept, an optional account link (http(s) only), a due time, an optional alert). The team's **own manager** (owner only) sees every
  agent's, adds and changes them (labeled "added by" / "changed by") and hands one to a teammate (labeled "from"). Managers and
  directors keep their own, private to them, and can hand one down (a manager to an agent on their teams, a director to a manager
  of their teams); Undo within 10 minutes. Never a director for agents' lists, a shared manager, a shadow or an admin;
  `commitments.*` audit entries hold no ticket or text and are hidden from the admin's log. A commitment can wait on an
  outage going on now on a board its owner reads (`wait_incident`, `openFor()`/`incident()` in outage.js): due 1 hour after
  the fix, worked out from the outage on every read; Undo on the fix makes it wait again; after the Undo window it settles
  (`wait_fixed`). Its alert rings when the outage is fixed. The alert rings for whoever's list
  it's on, in the browser only (no push), and goes along when handed on. Done ones go after 7 days. Not in team backups.
- **Attendance math** (`calc()` in app.js; decided Nov 29): the Absent % (`rv`, true `tv`) counts only entries from the
  window's start up to the as-of day. Entries dated after it are `future`. **Projected** (`proj`) is `calc()` again as of the
  last entry dated ahead, so the window is the one that day (older entries dropped off, that window's holidays). It's only
  worked out for "now" (no asOf) and only shown to the agent on their own record (the tile and How this is calculated),
  never to their manager or director, and never on Team overview, Home or reports. There is no setting to count entries early (the old
  `includeFuture` is ignored and no longer saved).
- **Team tasks** (`server/tasks.js`, front end `public/tasks.js` lazy as `window.CDTASKS`, `taskPaint()` in app-home.js; decided
  Nov 29): a team module that needs Team status. Only the team's own manager (`teamLevel` 'owner') gives, changes and removes
  tasks (Undo), to agents whose home team it is; the person sees their own on Today (My tasks) and marks them done (Undo).
  The department's director reads the team's list. Never a shared manager, a shadow, another agent or an admin. A task stays
  with the team when its person moves (`gone` on the manager's list). Done ones go after 30 days. `tasks.*` audit entries
  hold no text and are hidden from the admin's log. Not in team backups.
- **Contact details** (`person_contacts`, `contactLevel()` in server.js; decided Nov 29): a phone extension, city and working
  hours on an attendance record. Only the team's own manager writes them (`PUT /api/people/:id/contact`); only that manager
  and the department's director get them (`contact` on `GET /api/people/:id`, and on `/api/org` for their own teams). Never
  the person (not even in their own export), teammates, a shared manager, a shadow or an admin. `contact.*` audit entries
  hold no values and are hidden from the admin's log.
- **Paydays** (`paydaysIn()` in server.js; decided Nov 29): one company-wide schedule, every 14 days from `payday_anchor`,
  which an admin sets on the Holidays page (`/api/admin/payday`). `/api/cal` returns `paydays` for its range; the Calendar
  marks them in Month, Week, List, Year and the day panel. A payday on a weekend or holiday stays on that day. Not in CalDAV.
- **Outage board** (`server/outage.js`, front end `public/outage.js`, `ob_*` tables; a **department** module, so its switch is `ob_dept`, and `modules.js` only has a `deptMod` entry for the admin switch and counts): readable by everyone in the department (director, managers who own a team in it, those teams' agents); `roleOf()` gives lead / crew / viewer. Leads (director and managers) turn it on, set Report an issue and history (7/14/30 days), and pick the Outage team (people or whole teams). Leads and the Outage team define services and set states; viewers only read and, when reports are on, report an issue. Reports are read and handled only by leads and the Outage team; an agent sees only their own. Off or not in the department is a 404/403; admins never see it (no admin page, `outage.*` audit entries hold no names or text and are hidden from the admin's log). One open incident per service. Planned maintenance ends itself (`sweep()` on reads and in `prune()`); times are converted server-side in the sender's zone. The Home card is first and can't be hidden, and only appears while something is out or planned within 24 hours. The department backup carries it with the notes part.
- **Leadership notes** (`/api/leadnotes/:id/notes`, `lead_*` tables; the same code as Department notes, `noteSpace()` in `teamnotes.js`): a department's director and the managers who own a team in it read and write them; never agents (even on its teams), managers outside it or admins. @mentions only reach those leaders. Pictures are `note_images` scope `lead`. `lead.notes*` audit entries are hidden from the admin's log. The director's department backup carries them (`leadNotes`, restored with the notes part unless `lead=0`, members = the leaders), and Catch up shows unread ones.
- **Managers on the schedule** (`plannedOf()` in `schedules.js`): the team's manager has a row (`mgr: true`, first in `agents`) planned like an agent's, on their first team with Schedules (`mgrHome`); their other teams show it read-only in `extras`. The director sees it; agents only through the whole-team view. Managers are left out of coverage, adherence, late starts, Spread breaks and schedule notices (those use `agentsOf`).
- **Three columns on Home** (`prefs.home3`, Account › Personalization, off to start): on a Home at least 1340px wide the grid gets a third column (`.dtiles.c3`, container query in app.css); a 2-column card takes two of the three. Edit layout stays on two columns, and the saved layout doesn't change.
- **Home layout** (`homeTiles()`/`homeSize()` in `app-home.js`): a CSS grid with fixed row units (`HOME_ROW`) packed `dense`; each card is 1–2 columns and 2–4 rows (1 for the reminders strip; `homeMinH()`) (`prefs.home.size`, checked by `cleanHome()`), scrolling inside. Edit layout moves cards by pointer drag and resizes from the corner. Older `half/full/short/tall/fold` lists are still read as fallbacks; there is no folding any more (decided Nov 12).
- **Games** (`server/play.js`, libraries `server/play-*.js`, front end `public/play.js`, lazy-loaded; team module `games`; the games and
  their rules are listed at the top of `server/play.js`, decisions in `docs/DECISIONS.md`): rooms a team plays in together, on their own page. **Never tied to Messages** (Zulip may replace it). A team's manager turns it on. Anyone on the
  team (its agents, home or extra, and its manager) opens a room and walks into the team's rooms; anyone else with the link **asks** and the opener decides; an outsider's view of a room
  is `{ outside, asked, canJoin }` and nothing else; **never admins**. **Rooms live in memory only** (`rooms` Map): nothing a game holds is stored, backed up or logged, scores go when the
  room closes (the opener, two idle hours, Games turned off, or a restart). The log gets `play.opened` and no more (hidden from the admin's log). Live: `/api/play/stream?room=N` only
  says "the room changed"; each tab then reads its own `view()`, so nobody is sent what they shouldn't see yet (other guesses, the rest of a story). A game is an entry in `GAMES`
  (`start`, `act`, `skip`, `left`, `view`): Closest guess and Story chain (stage 1), Trivia, Bluff the answer and Word grid (stage 2; in Word grid only the two
  clue-givers' `view()` carries `key` until the game ends; teams are random, and until the first clue the opener can `reshuffle`, which draws teams, clue-givers and the board again). Libraries: `play-data.js`, `play-trivia-1.js`/`-2.js` (10 categories × 60), `play-words.js` (200 bluff questions, 455 words), `play-draw.js` (337 things to draw, 60 sketch starters). Content is built in (no outside game's names, words or pictures; teams don't write questions).
  Stage 3 is the drawing board: **Draw and guess** (the word is in the `view()` of the artist and of people who got it; everyone else gets `hint`, the letters as dashes; wrong guesses show to the room, right ones only as "got it"; the turn is on a server clock, `until`, and `sync()` ends it the next time anyone reads the room) and **Sketch chain** (write, draw, describe…; `prev` is only the step before yours, without its author). A drawing is strokes `{ c: pen 0-5, w: width 0-2, p: [x, y…] }` on a 1000 × 625 board, checked by `cleanStroke()`/`cleanDrawing()`; pens are theme variables, so a drawing takes each viewer's theme. The client keeps the board being drawn on in `D`, holds repaints while the pen is down, and sends lines one at a time in order.
  Nothing about games goes on Home. A finished story or sketch chain is downloaded as a picture drawn in the browser.
- **Agent metrics** (`server/metrics.js`, front end `public/metrics.js`, lazy-loaded; team module `metrics`): the By Agent CSV from the weekly V2 Customer Service Standards and Outputs report (its Standards tab was dropped on Nov 11: the Standards export is refused, old `mx_std` rows stay unused until the year's limit prunes them). The team's manager and managers it's fully shared with (`teamLevel` `owner`/`edit`) see and import; the department's director reads every team's (`/api/metrics` is also the department view and Home card); never agents, other managers, `notes`/`attview` shares or admins. Agent rows are stored by attendance record (`person_id`) and shown by CrewDesk's names; Who's who choices are remembered per team (`mx_names`). The week comes from the file name. Import and Remove keep the week as it was in `mx_undo` for 10 minutes. A year of weeks is kept (`prune()` nightly). `metrics.*` audit entries hold no names or numbers and are hidden from the admin's log. Team backups carry it in the `builds` part. Decided Nov 11: managers and directors only; no Standards tab.
- **My metrics** (team module `mymetrics`, needs `metrics`; `GET /api/me/metrics` in `server/metrics.js`, page `#/my-metrics` and Home card `mymetrics` in `public/metrics.js`): an agent on the team sees **their own row only** (their week, the week before and their trend), never another agent's row or name and never the report average. Off until the team's manager or director turns it on. Admins, directors and managers get nothing from this route; a shadow's access stays as it is.
- **Holiday touches** (`public/fest.js`, wrapped as `window.CDFEST`; applied at the end of `shell()` and after the
  session refresh): around major holidays (3 days either side; New Year's Eve and Day are one), a hat drawn inside the
  sidebar logo's SVG, a scene inside the search form drawn just above it, and a pattern on the Home greeting. The holiday
  list follows the country of the person's zone (`ZONE_COUNTRY`). Decorations only, no team data. Art colors are classes
  (`f-red`...) backed by `--fest-*` variables in app.css. Always on, deliberately with no switch (the owner's easter egg).
  Tests: `tests/fest.test.js`.
- **Checklists** (`server/checklists.js`, front end `public/checklists.js` wrapped as `window.CDLISTS`; `#/checklists` under Planner; Nov 18): everyone's
  own lists with a schedule. **Planner data: owner-only** (every route checks `user_id`; never a manager, director or admin; nothing in the audit log;
  included in Download my data). `cl_lists.sched` is JSON: `any` (no schedule; Start over bumps `run`), `once` (optional date), `days` (weekdays, every
  1–8 weeks anchored on its start or the day it was made), `month` (day 1–31 or `last`), plus `due` (HH:MM), `start`, `end`; `paused` is a column.
  Ticks are per item and period (`cl_ticks`: the day, `once`, or `r<run>`), so a repeating list is unticked on its next day without any job.
  "Today" and "late" use the person's zone (`userTz`). Home card `lists` (on by default, everyone). Ticks go after 190 days, deleted lists after 30.
- **Quick game cards** (`server/games.js`, set up from `fun.js`; one table `fun_games(user_id, game, day, state, done, score, plays)`; `GET`/`POST /api/fun/<game>`; front end in `public/fun.js`; Nov 17): **Lights out**, **Mini minesweeper**, **Sliding tiles** and **Make the number** are one board a day, made from the date alone, the same for everyone, and always solvable (the server plays every move, so a mine's place is never sent until the game is over); **Typing sprint** and **Memory match** can be replayed and keep the day's best (the client reports the score; it's private, so it's only range-checked). Added Dec 1: **Word ladder** (`server/ladder.js`; one a day, start and end words 4–5 steps apart; the server checks every step against its four-letter word list), **Solitaire** (Klondike, draw one, dealt in the browser; wins, games and the fewest moves to win are kept) and **Merge tiles** (4×4, in the browser; the day's best score and biggest tile). The **One-minute breather** card is browser-only (breathe in 4, hold 2, out 6, five times) and stores nothing. **Scores are private** (decided Nov 17): each person sees only their own best, streak and days done. No boards, no badges, never admins, nothing in the audit log.
- **Sudoku** (`server/sudoku.js`, `fun_sudoku`, `GET/PUT /api/fun/sudoku`; a break card, Nov 17; 9×9 since Dec 1, it was 6×6 with 2×3 boxes): classic 9×9 with 3×3 boxes and 32 givens, **made from the date alone** so it's the same for everyone and nothing is stored but each person's own cells. Always exactly one solution (the generator checks). Never admins. No badges or boards yet.
- **Desk pet** (`server/pet.js`, `fun_pet`, `/api/fun/pet` + `/tick`, `/act`, `/restore`; front end `public/pet.js`, window.CDPET; a break card, Dec 1): one pet per person from twelve original doodles (cat, dog, bunny, fox, owl, raccoon, frog, penguin, blob, tiny dragon, potted plant, sasquatch), **only ever seen by its person** (never teammates, managers, directors or admins; nothing in the audit log). Needs (food/fun/energy; water/sun/rest for the plant) drop only while CrewDesk is open: the browser checks in once a minute and gaps over 150 seconds don't count, so it pauses while they're away. It never dies or runs away. Only their own clicks affect it (nothing from status or breaks). Grows Baby → Young (10 hours) → Grown (60 hours). It **roams every page** (on from the start; Call it home keeps it in its card): walks the bottom of the window and the tops of cards, hops between them, naps by the sidebar when asleep, plays its own trick now and then (the raccoon lights a tiny campfire); only the pet itself takes clicks (a click pets it). No sounds. Start over has Undo.
- **Home break cards** (`server/fun.js` + `server/fundata.js`, front end `public/fun.js` + `public/fun-data.js`, lazy-loaded only when one is on Home; all opt-in, in Add a card under Just for fun): Word of the day, This day in history, Riddle, Fun fact and Stretch break are built in. Daily trivia is one question a day for everyone; its board is this month’s right answers for the person’s department (or team without one), counting only people who have the Trivia card on Home and not hidden. Daily puzzle: a five-letter word, six tries, checked on the server. **Badges are private: only the person sees their own** (never managers, directors, teammates or admins); badges are tiers over stats (`TIERS` in server/fun.js: 104 for everyone, 124 for agents; key = stat-threshold, e.g. `tright-10`; first-version keys are renamed in place at startup); showing-up badges use only the agent’s own attendance from the last 6 months; once earned they stay. This month (agents only) is a small calendar of holidays, their days off and team events. Admins get none of these. Home layouts keep up to 60 card keys.
- **Department Break and Lunch** (`deptBreaks()` in `status.js`, the manager's "Count Break and Lunch across the whole department"): counts plus `who` (first name, team, since) for Break and Lunch only, for the teams in the count, to anyone who can see this team's board. Decided Nov 11 (it was counts only before). Never other statuses, never admins.
- **Search** (`/api/search` in `server.js`, with `searchIn` in `teamnotes.js`, `searchShared` in `modules.js`, `searchNames` in
  `files.js`): each kind of result comes only from what the page itself would show that person (the same team, department,
  1x1 and Files rules); planner results are the person's own. Admins get no team data. Add new content types here too.
- **Call recordings in 1x1s** (Nov 18): `POST /api/oneones/:id/audio` (a raw upload, 50 MB, mp3/m4a/wav/ogg by content; whoever can
  write the day) stores the file next to the pictures (`note_images`, scope `oneone`, an `audio/*` mime); `GET …/audio/:aid` plays it,
  with byte ranges, for exactly the people who can read that 1x1 (`threadFor`). The sanitizer keeps `<audio>` only in a 1x1 and only
  with that 1x1's own audio URL. Recordings follow the 1x1 on a move, are cleaned up like pictures once nothing links to them, are
  **kept 90 days** from upload (`pruneAudio()`, with the nightly picture cleanup; the notes keep a line where the player was; decided
  Nov 18, CARE days included) and are **not in backups**.
- **A 1x1 counts as held** on the latest day with notes **or a finished CARE review** (`lastHeld()` in teamnotes.js; decided Nov 18).
- **Notes headers** (team, department, Leadership): the picture runs across the top and the blurb sits under it (`.tn-head`, Nov 18). Its height is `logo_h` on the board tables (60 to 600 px, NULL = automatic; `PUT …/board { logoH }`), set by whoever manages the notes dragging the picture's bottom edge (`.tn-grip`); `logo_size` is a leftover column, not read.
- **Pictures in notes can be resized** (Nov 18): clicking a picture in the editor shows a corner handle to drag (`.rimgh`, `edImgGrip()`) and the `.rimg` bar with presets (`edImgBar()`); the size is `style="width:N%"` on the `<img>`, and the sanitizer keeps exactly that (10 to 99 percent), nothing else from the style.
- **Moves history** (Nov 19; `GET /api/moves/history`, Teams overview › Actions): **the department's director only** (never managers, agents or admins): moves into, out of or inside the department for six months, with who moved and placed them and any take-back. **Never a note**; a move out names the department, not the team they were placed on there. The Home "waiting to be placed" row carries `since` (the longest wait). A held 1x1 (`held_dept`) reaches the agent and the director as `held: true` and is labeled "Waiting for a manager". Health's **What CrewDesk sees** (`seenBy(req)`) is the admin's own request only: nothing stored.
- **Moving an agent** (`server/transfer.js`, table `person_moves`; decided Nov 18): the team's
  **own manager** (owner; never a share, a shadow or an admin through these routes) moves an agent to another team in the department
  (`POST /api/people/:id/transfer { teamId, note }`) or sends them to another department (`{ deptId, note }`), where its director or a
  manager who owns a team in it places them (`GET /api/moves/waiting`, `POST /api/moves/:id/place`). Immediate, no approval. The waiting
  list shows name, origin and note only, and a waiting person is never offered as a sign-up to claim (`waitingMove()` in server.js).
  - **Attendance follows the agent** (it sits on the person).
  - **1x1s (a privacy rule):** same department → the receiving manager gets the history and the old manager no longer sees it; another
    department → only the agent keeps reading it. Both are `ooHandover()` in teamnotes.js: the old manager's thread is emptied into
    the target thread (the new manager's, or the agent's own archive where `manager_id = agent_id`: `isArchive()`, read by the agent
    alone, written by nobody, never the director) and removed. Moved days and finished CARE reviews get `handed_at`: read-only from
    then on (edit, move, remove, import, CARE changes and deleting the 1x1 are refused). CARE drafts, the 1x1's recycle bin and a
    shadow's access don't move. Pictures follow (their URLs are rewritten to the new thread).
  - Also: shifts from today on leave the old team's schedule (`sc_days`, `sc_repeat`, `sc_defaults`), running builds go back to
    unassigned, a Manager shadow ends, extra teams that no longer fit go, Crosstrain levels are dropped when the department changes,
    status goes Offline.
  - **Undo** (`POST /api/moves/:id/undo`, the mover only): 10 minutes, or 24 hours (`WAIT_MS`) while the agent still waits to be placed (the sending
    manager's **Take back** on Home: a `sent` item in `/api/moves/notices`); it
    restores a snapshot kept on the move (`undo`, cleared afterwards). What the receiving manager wrote in the 1x1 meanwhile goes with it (decided Nov 18).
  - **Waiting to be placed** (`waitingOf()`): `/claim`, `/link` and a director's `/move` refuse them unless it's that department's own director
    placing them on one of its teams; an admin may. Either way the open move is marked placed (`placedBy()`).
  - **Taken off a team, put on one later** (decided Nov 18): nothing changes while they're on no team (`person_left` remembers the team, its
    department and manager). When they join a team (`/move`, `/claim`, `/link`), `joined()` runs the move rules from the team they left: same
    department, the new manager gets the 1x1; another department, only the agent keeps it; the same team, nothing. A deleted team counts too.
  - **Goals in a 1x1** (agreed Nov 19; `oneone_goals`, `oneone_goal_notes` in teamnotes.js, `/api/oneones/:id/goals`): only in an agent's 1x1, never a
    director's with a manager. The thread's manager sets (five open at most), changes, finishes, drops and reopens goals and writes progress notes; the
    agent and the director read; a shadow the agent let in reads and adds progress notes only (`by_shadow`, labeled). Nothing shows until a goal exists.
    They're in `OO_TABLES`, so they go with the 1x1 on a move, a hold and Undo. Never on Home (decided Nov 19): goals stay on the 1x1s page, where `goalsDue` on the manager's
    thread summary (within a week or past) puts a pill on the agent's card. The audit log gets the action only (`oneone.goal_*`). Decided against: agents writing goals or notes.
  - **A team with no manager** (decided Nov 18): a same-department move to one holds the 1x1 (`oneone_threads.held_dept`, `ooHold()`): the manager who
    wrote it no longer sees it, nobody writes, the agent and the director read. `heldSweep()` (before any 1x1 is opened) and `ooHeldMove()` (on a
    move) hand it to the home team's manager once there is one in that department, or make it the agent's own when they leave the department.
  - **My files shares** (`stillWith()` in files.js): a share only works while the owner could still share with that person, and never for an admin.
  - **The caller's address** (`clientIp()`): the entry the nearest proxy added to `X-Forwarded-For` (`TRUST_PROXY_HOPS`, default 1), never the first.
  - **An empty single sign-on account** (`strayOf()`) also has no files, checklists, messages or cards.
  - **Linking a sign-in to an attendance record** (`recordFree()`): never an admin's account, never a record someone else signs in to.
  - **Messages** (`pushMsg()`): a changed message is only pushed to members whose `since_id` is before it.
  - Notices on Home (`GET /api/moves/notices`): the receiving manager, the agent ("Your 1x1 history is now with …"), and a count for a
    department's leads with people to place. The older director/admin route (`/api/people/:id/move`) runs the same effects for a
    team-to-team move (`afterMove`), without Undo.
- **Extra teams** (cross-trained agents; `team_members`, view `team_people`, `/api/people/:id/extra-teams`): an agent's home team
  (`people.team_id`) keeps their attendance, person record, 1x1s and schedule. They can also be on up to two extra teams (`MAX_EXTRA`) in
  the home team's department, set by the home team's manager (its owner, never a share) or director, or an admin (who still never sees team data); an extra team's own manager can only take the agent off that one team. The home team changes through a director or an admin (`/api/people/:id/move`), or the home team's manager (see Moving an agent). An extra team gives the
  agent that team's notes, team channel, Files and Shared notes, through `personTeams()` and `team_people`; it never gives that team's
  manager `personAccess` (attendance stays on `people.team_id`). The view drops an extra row that no longer qualifies, and `pruneExtras()`
  deletes it after moves and department changes. `person.team_added` / `person.team_removed` hold the team only.
  Team status and Website builds: an extra team's board and builds include its extra agents (`boardOf` / `agentsOf` via `team_people`).
  Their one status still lives on the home team (`st_current.team_id`, set from the home team's list; limits, breaks and history stay
  there); the board shows it as the team's matching status with a `home` tag. `statusPause/statusResume` act on every team they're on.
  Schedules: only the home team plans them. An extra team's manager and director get `extras`, `extraPub` (published shift times only,
  moved into the team's zone, no blocks, never the draft) and `extraOff` (just "Off"); its agents see them in the team view, and an
  agent opens an extra team's schedule only while that team's `team_view` is on. Late starts use the home team's shift and status.
- **Sharing a team** (`/api/teams/:id/shares`): granted by the team's manager or its director, never admins, only to
  managers in the same department (any manager if the team has none). Levels `notes` / `attview` / `full`; never 1x1s
  at any level (`myAgents()` only counts teams someone owns). A share ends on its date, when it's stopped, or when the
  person stops being a manager; what they wrote stays.
- **Temporary passwords** (`/api/users/:id/temp-password`, `canResetPassword` in `server.js`): a manager for the agents on teams
  they own; a director for the agents and managers of their department's teams; never your own, never through a share. Directors
  are reset by admins (`/api/admin/users/:id/reset-password`). Admins keep printed one-time recovery codes (`recovery_codes`, stored
  as SHA-256; `/api/me/recovery`, `/api/recover` on the sign-in page, active admin accounts only, never turning a disabled account
  back on; disabling an admin or taking the role away deletes their codes; rate limited per network and per account, logged). A
  username nobody has "locks" after 5 wrong tries like a real one (`loginghost:` in `passwordSignIn()`), so the reply never
  confirms a username exists. Last resort on the machine itself: `server/recover-admin.js`. A temporary password is good for 7 days (`users.temp_until`,
  `TEMP_DAYS`/`tempExpired()` in `server.js`): after that sign-in and the first password change are refused until someone gives a new
  one; choosing a password clears it. Set it wherever `must_change=1` is set. `/api/temp-passwords` feeds Needs your attention:
  names only for people the viewer can give a new one to (`canResetPassword`); admins get a count.
- **Sign-in lasts 12 hours at most** (decided Nov 18; `SESSION_MAX_MS` in `server.js`): a full session ends 12 h after it was made, whatever the activity, and after 8 h idle as before. "Keep me signed in" is gone (`sessions.remember` stays in the table, always 0; older 30-day sessions end by the same rule). `/api/me` sends `signOutIn`, and the page toasts ten minutes before. CalDAV and feed tokens aren't sessions and are untouched.
- **Set to Offline time zone** (Nov 18): both windows have **Times are in** (the full zone list, starting on the manager's own, sticky while the page is open). It only changes how the browser reads and shows the typed times; the server still gets moments (`at`, `until` in ms).
- **Where you're signed in** (`/api/me/sessions`, Account): a person's own full sign-ins only (`sessions.ua` → `deviceOf()`,
  never the token or the raw browser string); ending another one is by `rowid` and never the one in use.
- **Auto repeat and holidays:** `holidaysIn(from, to)` in `server.js` (the Calendar's rules, `dav.holidayDate`) is passed to
  `schedules.js`; `autoRepeat()` leaves company holidays empty and the manager's grid gets `holidays` for the week.
- **The admin's activity log** (`ADMIN_AUDIT` in `server.js`) leaves out everything a team does. A new audit family for team
  activity (`shadow.*`, `bulletin.*`, `onboarding.*`, `pto.*`, …) must be added to it, with a test (`tests/adminlog.test.js`).
- **Profile pictures** (`/api/me/photo`, `/api/photos`, `user_photos`): optional, each person sets only their own; checked by
  their bytes (PNG, JPEG or WebP, 300 KB), served with a sandbox CSP to anyone signed in (never to people who aren't).
- **Managers' own status** (`mgr_presence`, `/api/presence/*`, in `server/status.js`): separate from Team status. A manager who turns sharing on sets Available, Away or Offline
  themselves; they start Offline at sign-in and go Offline on sign-out or after 10 minutes without a check-in. Seen by everyone in the department (its agents, managers and director; a team without a department is its own circle, like Messages); never admins.
- **Team and department events** (`team_events`, `/api/cal/team-events`): a team's manager posts to their team, a director to their department or its teams. `/api/cal` adds them, read-only, for the
  team's agents (extra teams too), manager and director, or everyone in the department, in the viewer's zone. They never become `cal_events` rows (planner data stays owner-only), aren't in CalDAV, and
  `teamevent.*` audit entries hold no titles and are hidden from the admin's log.
- **Bulletin knowledge check** (`bl_posts.quiz`, `bl_quiz`, `POST /api/bulletin/:id/answer`): must-read only; the right
  answers (`correct`) never go to readers, only to the poster and leads (`quizAnswers`, `quizStats`); passing marks it read.
- **PDF text** (`server/pdftext.js`): used only by Files' memory-only search index; never stored.
- **Outage calls** (`ob_calls`, `POST /api/outage/incidents/:id/call` and `/call/undo`): anyone who reads the board, on a live
  outage only; outputs carry only the total (`calls`), never who.
- **Weather card** (`server/weather.js`, `public/weather.js`): each person's browser fetches from the National Weather
  Service itself. The CSP adds exactly `connect-src https://api.weather.gov` and `img-src https://radar.weather.gov`, and
  only while the admin switch (`app_settings.weather`, on to start) is on; scripts stay `'self'`. The server only maps a
  ZIP to a point from `server/weather-zips.txt` (no calls out) and keeps it in the person's own prefs (`prefs.wx`).
- **Severe weather for leads** (`server/wxalerts.js`, `watch()`/`leadsBox()` in `public/weather.js`; decided Dec 3): an
  agent's browser checks for NWS **Warnings** at their Weather ZIP every 10 minutes while signed in and posts only each
  warning's name and end time (`POST /api/weather/warnings`). The ZIP never leaves the browser and the server still makes no
  outside call. Their home team's manager, its director and a manager's shadow given the Today board see it (on Today, or in
  Needs your attention for a team without Team status) until one of them acknowledges it for all (with Undo). Never other
  agents, other teams' leads or admins; nothing while Weather is off; not audited; agents can't opt out.
- **Glitter bombs** (`server/glitter.js`, `public/glitter.js`; decided Dec 3): a break card. Anyone sends anyone (never
  admins) an anonymous bomb with no note, 3 a day. The server never stores who sent one (`fun_glitter` is only `to_id`;
  `fun_glitter_sent` is a count per sender per day). It's pushed on the live connection (`glitter` event) and handed over
  once by `POST /api/fun/glitter/open`, which deletes it. Anyone can turn receiving off (`fun_glitter_off`). Not audited.
- **Calendar invites** (`cal_invites`, `server/invites.js`): set with `invitees` on `POST`/`PATCH /api/cal/events` (owner only); invitees answer
  (`/api/cal/invites/:id/answer`), set their own alerts and clear "Changed" (`seen_sig`). Removing someone or deleting the event leaves a
  one-time note (`cal_invite_gone`, `/api/cal/invites/canceled`). CalDAV serves them read-only as `invitations/`.
- **Notes for an event:** a personal note with `notes.event_ref` ('e:'/'t:'/'i:' + id) and `notes.event_on`; `POST /api/notes` with
  `eventRef`/`eventOn` checks the event is one the person sees and returns the existing note for that event and day.
- **Pictures in personal and shared notes** are kept like team notes' pictures (`note_images`, scope `note` by user, `snote` by team), not in Files:
  `/api/notes/images/N` (owner only) and `/api/teams/:id/shared-notes/images/N` (whoever reads the team's shared notes). `md()` only turns those addresses
  (and older Files links, `/api/files/node/N/download?inline=1`) into an `<img>`. `cleanupImages()` reads `notes.body` and `snotes.body`; personal and team
  backups carry them inside the file (`PICS` = teamdata's `pack`/`unpack`).
- **Note folders nest** (`folderKit()` in `server.js`, used for `note_folders` and `snote_folders`): up to 5 deep, no "/" in a name, deleting one moves its notes
  and folders up a level. Backups write a folder as its path ("A / B"). `POST /api/notes/move` and `/api/teams/:id/shared-notes/move` move many notes without
  changing "last edited". The folder pane is `fpHtml()` in `app-planner.js`, with an adapter per page in `FPA`.
- **Dev environment** (`server/devdemo.js`, admins only, `app_settings.dev_on`): a demo department (`departments.demo=1`) with demo accounts (`users.demo=1`),
  made through CrewDesk's own API with short-lived internal sessions. An admin opens a demo account only from Dev (`/api/admin/dev/open/:id`, demo accounts
  only, never a real one); that session carries `sessions.back_to` and `/api/dev/back` returns to the admin. `getSession()` refuses a demo account's session
  without `back_to` or while Dev is off, so demo accounts can't be signed into any other way. Demo people never share a team, department, Messages or lists
  with real people (`/api/director` accounts and share candidates are split by `demo`). Remove deletes the demo department, its teams and accounts.
- **Team and department events:** managers post to their team or their department; a department's events are changed by whoever posted them or its director.
- **Timers** (`user_timers`, `/api/me/timers`): each person's own, up to 12; nobody else reads them. The alarm is the browser's job (`timerRing` in `app-planner.js`).
- **Removing days of notes** (`/notes/days|remove|restore` for teams and departments, in `teamnotes.js`): whoever manages the notes removes one or many days; they wait
  in `notes_removed` with who had seen them, reactions and mentions. The batch Undo works for 10 minutes; after that each day waits **30 days in the Recycle bin** (`BIN_DAYS`, decided Nov 17: `GET base/notes/bin`, `POST …/bin/:rid/restore`, `DELETE …/bin/:rid`, `DELETE …/bin`, for whoever manages those notes; the window is `nbinOpen()` in app-planner.js), then goes for good. **A 1x1's bin** (`/api/oneones/:id/bin…`) is only for the thread's manager (whoever wrote the day): never the agent, the director, a shadow or an admin. A binned 1x1 day carries its CARE review (`CARE.takeDay`/`putRow`) and comes back with it. A restore never overwrites a day written again since. Audit entries hold a count only.
- **A manager's own team** (`POST /api/manager/teams`): a manager who owns no team creates one, in the department of the team their own record is on (none otherwise). Departments and deleting teams stay with directors and admins.
- **Deleting an account** (`POST /api/admin/users/:id/delete`): admins only, never their own or the last admin, and
  only with the username typed to confirm. Their planner, 1x1s and sign-in go; teams and departments they ran stay
  without a manager or director; their attendance record stays on the team unless the admin asks to erase it.
- **Feedback** (`server/feedback.js`): a development tool an admin turns on (`app_settings.feedback`, Users & roles › Sign-in options).
  While it's on, everyone signed in sees **Feedback** in the sidebar next to Dark mode and can send a description and one
  screenshot (checked by its bytes, PNG/JPEG/WebP, 3 MB; served to admins only with a sandbox CSP). This is the one place people knowingly
  send something to admins, so the dialog says plainly that admins read it, screenshot included. Only admins list, mark done or delete it
  (the Home **Feedback** card); a delete can be undone for 10 minutes. Admins can reply (`feedback_replies`, `/api/feedback/:id/replies`): only the person who sent it and admins read the conversation (`/api/feedback/mine` is the person's own); the person writes back until an admin marks it done, and an admin's reply opens it again unless sent with `done`. It never goes through Messages (admins still have none). `fbNew` on `/api/me` counts conversations with an unread admin reply. Live: a `feedback` event (`{ id }` only, never text) goes to every admin and the person who sent it, over the Messages stream or, for people without Messages (admins), `/api/live` (same stream map in messages.js, carries no message events); a tab opens only one of the two (`liveConnect()` in app-main.js). `feedback.*` audit entries hold no text.
- **The activity log keeps a year** (`AUDIT_DAYS` in `server.js`): older rows go in the nightly job and at start-up. That includes each attendance record's change history, which is longer than the 6-month window anyway.
- **Drift checks** (`tests/drift.test.js`): every `ic()`/`icon()` name exists in `ICONS` and every icon is used; every `A › B` menu path in a guide topic names text the app shows. News lines are history and aren't checked.
- **Managers', directors' and admins' own attendance is not tracked:** their records are hidden from rosters,
  averages and lists (`u.role='agent'` filters), not deleted.
- **Directors and departments are optional.** Everything must keep working with no departments at all.
- **Connected calendars were removed** (Nov 24, 2026): CrewDesk no longer reads other calendar servers. Its own calendar still syncs
  out to calendar apps over CalDAV (`server/dav.js`). The encryption key helpers moved to `server/secretkey.js`; an older database's
  `ext_cals` / `ext_events` rows (with their saved passwords) are emptied at start. Don't add a way to read other people's servers back.

## How to check your work

```sh
node --test                    # API, permission and code checks; starts its own throwaway servers
node scripts/browser-check.js  # every page in a browser, as each role (needs Playwright; see README)
DATA_DIR=./data-dev COOKIE_SECURE=false node server/server.js   # run locally on http://localhost:8080
```

- Add or update a test in `tests/` with every feature or fix, especially anything about who can see what.
- GitHub runs the suite and the browser check on every push (`.github/workflows/tests.yml`); keep both green. A new page
  or link is picked up by the browser check on its own. The whole-year run happens every Sunday in 8 shares
  (`--part N --of 8`).
- The tests run on a steady clock: today's date at 10am Chicago time (`tests/clock.js`, loaded by `helpers.js` into the test
  process and every test server). Use `Date`/`now()` in server code and never SQLite's `'now'`, so the clock applies.
  `CREWDESK_REAL_CLOCK=1 node --test` runs on the real time. `CREWDESK_TEST_DAY=2026-12-31 node --test` runs as if it were that day
  (still 10am Chicago): try a 1st of the month, late December and a clock-change day. `node scripts/test-year.js` runs the whole suite as each of the next 365 days (about four minutes a day, so overnight and then some); `--step 7` runs every 7th day plus month ends, clock changes and the new year; `--from`, `--days`, `--only` narrow it. In tests use `day(n)` from `helpers.js`
  (n days from today) instead of fixed dates, which age out of "recent" windows.
- Check new screens at desktop and phone width (about 390 px) and in dark mode.
- Run `node --check` on any JS file you edit.

## Deploying

CrewDesk runs in Docker (`docker-compose.yml`, see `DEPLOY.md`; Kubernetes in `deploy/k8s/`). Data lives in `data/`
(the database `crewdesk.db`, pictures, Files' contents, backups, `secret.key`) and the encryption key in `keys/`; neither
is ever committed. The database was once `absence.db` (the app was called Absence Tracker): `server/server.js` renames
it on start, and synced calendar events keep their `@absence-tracker` IDs on purpose (see `server/dav.js`).
