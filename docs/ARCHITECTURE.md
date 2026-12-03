# CrewDesk architecture

A map of how CrewDesk is put together, for developers and AI assistants. The rules to follow are in `AGENTS.md`.

## The pieces

```
server/server.js       HTTP server, sessions, permissions, attendance, users/teams/departments, planner, backups, restore, My department, an org chart (/api/org)
server/teamnotes.js    team notes (one rich page per team per day, with private drafts), 1x1s, pictures, the HTML sanitizer, director status
server/dav.js          CalDAV server: people's calendar apps sync with their CrewDesk planner (app passwords); invitations read-only
server/pdftext.js      The words in a PDF for Search everything (no dependencies): fonts' ToUnicode maps, object streams, Flate/ASCII85
server/weather.js      Weather card: the admin switch, a ZIP to a point (weather-zips.txt), the CSP's two NWS addresses
server/wxalerts.js     severe weather Warnings an agent's browser reports (name and end time only) for their leads, until Got it
server/weather-zips.txt  ZIP Code Tabulation Areas and a point in each (Census Bureau, public domain), for the Weather card
server/invites.js      Calendar invites: people invited to someone's own event (cal_invites), answers, their own alerts and suggested status, carried over when a series splits, canceled notes
server/secretkey.js    the key CrewDesk encrypts its saved secrets with (single sign-on client secret, Nextcloud passwords): data/secret.key or CALDAV_SECRET_KEY
server/sounds.js       the alert sounds by name (the browser makes them; its own copy is SOUND_NAMES in app-planner.js)
server/sso.js          single sign-on with Keycloak / any OpenID Connect provider (code flow + PKCE); the admin switch that has
                       linked accounts sign in only through it (passwordBlocked)
server/encryption.js   Storage & backups › Encryption: the key (KEY_DIR, outside the data folder), the recovery key, Import's key
server/cde.js          the encrypted file format (AES-256-GCM in 64 KiB pieces, any part readable on its own)
server/atrest.js       Files' contents and pictures on this disk, plain or <name>.enc; converts them (and their backups) in the background
server/hostsettings.js Health > Server settings: time zone, address, proxies in front, backups kept, company certificates (in place of environment variables)
server/health.js       Admin > Health: disk, the nightly backup and its weekly restore check, file storage, the helpers, the version; sizes and states only
server/versions.js     earlier versions of team, department and Leadership notes, 1x1 days and Shared notes (note_versions); each note's routes decide who reads them
server/retention.js    Storage & backups › What CrewDesk keeps: how long each kind of thing stays (tests/handoff-admin.test.js checks it against the code)
server/meters.js       Server load for Health: CPU, memory and network from the container's cgroup (v2 or v1), sampled every 5 s, 15 min in memory
server/sidecars.js     starts and watches the helpers inside the Docker image while an admin has them on: the website snapshot helper and ClamAV
server/snapshot.js     asks the snapshot helper (helper/snapshot/server.js, Chromium) for a full-page picture of a public website
server/filestore.js    where Files' bytes live: this disk (data/files/<sha256>) or Nextcloud
server/offsite.js      off-site copies of the nightly backups on Nextcloud, kept by the same daily/weekly/monthly rule
server/recover-admin.js run on the server when every admin is locked out: lists admins, gives one a temporary password (see DEPLOY.md)
server/teamdata.js     team and department backup & restore: JSON files with rosters, attendance, team notes, shared notes, 1x1s and pictures
server/modules.js      team modules a manager turns on per team (admin switch for everyone), and the Shared notes module
server/files.js        Files (a module): team, department, leadership and personal spaces, uploads, versions, recycle bin; bytes in data/files/<sha256>; the words inside documents for search (in memory only)
server/builds.js       Website builds (a team module an admin or the director turns on): builds, timeline, working hours, library, dashboard, an optional checklist per build type; zips via files.js
server/status.js       Team status (a team module): statuses, the board, history (st_log), automatic Offline, pauses/resumes builds
server/schedules.js    Schedules (a team module, keeps status on): sc_days draft/pub (an overnight shift is stored on its start day with end past 1440, up to 16h), publish → notices + Work schedule calendar events (with lunch and breaks in cal_events.shift_blocks), adherence, floating breaks, auto repeat and the change history of published weeks (sc_changes)
server/play.js         Games (a team module): rooms a team plays in together, kept in memory only; visitors ask to join; a small live stream per room
server/play-data.js    the built-in libraries for Games: number questions for Closest guess, opening lines for Story chain
server/play-trivia-1.js, play-trivia-2.js   Trivia: ten categories of sixty multiple-choice questions
server/play-words.js   Bluff the answer's questions and Word grid's words
server/play-draw.js    things to draw for Draw and guess, opening phrases for Sketch chain
server/play-more.js    prompts for Who wrote it? (light, nothing private), secret words by category for The outsider and Yes or no
server/play-rank.js    lists of five things for Rank it
server/play-order.js   dated events for In order
server/play-popular.js prompts for Popular answers
server/play-phrases.js phrases by category for Missing letters
server/metrics.js      Agent metrics (a team module): the weekly report's By Agent CSV, a week at a time; Who's who, Undo, a year kept;
                       My metrics (team module mymetrics): an agent's own row only
server/transfer.js     moving an agent to another team or department: what follows, who holds the 1x1, Undo, notices
server/pto.js          PTO limits and the Department time off calendar: Pre-planned hours only; a heads-up, never a block
server/bulletin.js     Bulletin: announcements with "read by" (or must read, with an optional knowledge check), polls, quick links, posts that go up later, the archive (team or department), and a new agent's onboarding checklist
server/checklists.js   Checklists: each person's own lists with a schedule (owner-only planner data), shown on their own Calendar
server/games.js        quick game cards: lights out, minesweeper, sliding tiles, make the number, word ladder (daily boards), typing sprint, memory match, solitaire, merge tiles; private scores
server/ladder.js       the word ladder's four-letter word list, and the day's start and end words (4 or 5 steps apart)
server/sudoku.js       the sudoku card's daily 9×9 grid, made from the date (one solution, same for everyone)
server/glitter.js      Glitter bomb break card: anonymous bombs (who sent one is never kept), 3 a day, anyone can turn them off
server/pet.js          the Desk pet break card: one pet per person, only ever theirs; time passes only while they have CrewDesk open
server/fun.js          Home break cards: daily trivia (department board, card holders only), the daily word puzzle, private badges
server/fundata.js      Their built-in trivia questions and puzzle words, and which one goes with a day
server/feedback.js     the Feedback button (an admin turns it on): description + screenshot, read by admins on Home
server/devdemo.js      the dev environment (admins): a made-up demo department, opened from Dev as its director, managers or agents.
                       It's made through CrewDesk's own API and fills every module; Remove deletes it all (tests/dev.test.js checks
                       that no table keeps a demo row)
server/messages.js     Messages (site-wide, an admin can turn it off; not a team module): chats, members, pins, messages sent later (`msg_later`), 30-day sweep, server-sent event stream (/api/messages/stream)
server/shadow.js       Manager shadow: per-agent module levels set by the team's manager, drafts the manager publishes, labels, Shadow activity
server/notebin.js      Notes recycle bin (Personal notes and Shared notes): `note_bin` holds a deleted note's whole row as JSON for 30 days; restore re-inserts it (same id when free, folder only if it still exists); deleted folders are kept too (`item='f'`, restored by `folderKit.revive`); nightly `prune()`. Not in backups
server/oneone-agent.js the agent's own words in a 1x1: topics for the next one, one entry per day, one response per CARE review
server/care.js         CARE reviews in 1x1s: department rubrics (`care_rubrics`, versioned), reviews (`care_reviews`) with what was reviewed (`media`) and the agent's own score (`self_*`), the month's average for Team overview
server/care-rubric.js  the Call, Email, Chat, ATSR and Website rubrics a department starts with
server/crosstrain.js   Crosstrain Matrix (leads only): a department's skills (`xt_skills`) and each agent's level on them (`xt_levels`, with a training plan on In training); `uncovered()` for the schedule
server/commitments.js  Commitments (a team module, needs Team status): what someone told a customer they'd do, the manager's view
                       of the team's, handing one on, managers' and directors' own lists (`commitments`); hourly sweep
server/tasks.js        Team tasks (a team module, needs Team status): one-off jobs a team's manager gives someone on the team, with a due
                       date (`team_tasks`); the director reads them; done ones kept 30 days (hourly sweep)
server/recap.js        Your year in CrewDesk: each person's own look back at the year that just ended, worked out on request in
                       January and never stored; `recap_seen` marks it closed for good
server/pulse.js        Team pulse: pulses a team's manager sends by hand or weekly (`pulses`, `pulse_settings`), who was asked and whether they answered or skipped (`pulse_asked`), and the answers with no person or time (`pulse_answers`); the director's scores
server/prep.js         1x1 prep (a manager's tool): what's happened since the last 1x1, worked out when opened; `prep_settings` (Break/Lunch section per team)
server/outage.js       Outage board (a department module, switch in `ob_dept`, not `team_modules`): services, incidents, updates, reports, customer call counts, Outage team, 7/14/30-day history, optional outage summaries
server/cards.js        Cards (always on): birthday and other cards, signatures (note + picture/GIF or sticker), birthdays; hidden from the recipient until the day
server/public/
  index.html           the one page; loads the scripts below with ?v= cache-busting tags
  app.js               front end, part 1: helpers, the attendance math, layout, search, sign-in (loaded first)
  app-attendance.js    team dashboards, director views, monthly report, a person's record, imports
  app-account.js       Account: password, two-step, personalization, own backups, SSO link, a pointer to calendar app sync
  app-admin.js         admin pages: users, sign-in options, teams, holidays, storage & backups, Health, activity
  app-planner.js       personal calendar (month, week, list and year views, paydays; keyboard shortcuts; dragging in week; shifts and My commitments layers; invites; notes for events), personal notes, alerts and their sounds
  app-notes.js         team and department notes, 1x1s, sharing, the rich-text editor and composer
  app-home.js          Home for every role, and Last week
  app-main.js          routing, team modules, shared notes, User guide, start-up (loaded last)
  app.css              all styles, light and dark (dark = :root[data-theme=dark]). Every color is a variable: the theme ones,
                       then a block of fixed ones (--x-…) right after them, so no rule names a color itself
  favicon.svg, apple-touch-icon.png   the tab and home-screen icons
  fonts/               Inter, served with the app (no outside links), and its license (Inter-LICENSE.txt)
  theme.js             sets light/dark before first paint
  companyimport.js     reads the company's Time Off Requests file for the company data import (lazy-loaded)
  noteimport.js        reads .docx/.doc/.htm/.txt notes for the team-notes and 1x1 importers
  messages.js          Messages page, sidebar badge and the live stream (wrapped, window.CDMSG)
  play.js              Games: the page, a room and its games, the drawing board, a finished story or sketch chain as a picture (wrapped, window.CDPLAY; lazy-loaded)
  metrics.js           Agent metrics page, import preview and Who's who, the department view and Home card; My metrics page and Home card (wrapped, window.CDMETRICS; lazy-loaded)
  fun.js, fun-data.js  Home break cards and This month (agents), with the built-in words, history, riddles, facts and stretches (wrapped, window.CDFUN; lazy-loaded only when one is on Home)
  glitter.js           Glitter bombs: the Home card and the bomb going off over the page (wrapped, window.CDGLITTER; lazy-loaded)
  pet.js               the Desk pet: its doodles and tricks, the Home card, and the pet roaming every page (wrapped, window.CDPET; lazy-loaded at sign-in and on Home when the card is on Home)
  shadow.js            Manager shadow: the setup on an agent's record, Shadow activity, reviewing drafts, the Shadow tasks card, 1x1 grants and Practice 1x1s (wrapped, window.CDSHADOW)
  care.js              CARE reviews: the guide through the rubric (also the agent's self-score mode), the field for what's reviewed (recording, text, screenshots), the rubric to read, the rubric editor (wrapped, window.CDCARE; lazy-loaded). The review card is careBlock()/careCompare()/careMedia() in app-notes.js
  crosstrain.js        Crosstrain Matrix: each team's agents against the department's skills, the skill form (wrapped, window.CDXT; lazy-loaded)
  commitments.js       Commitments: the Today cards (mine; the manager's team list and table column), the add/change form with
                       its alert (wrapped, window.CDCOMMIT); the Home strip is commitStrip() in app-home.js, the alert card cmRing() in app-planner.js
  tasks.js             Team tasks: the Today cards (My tasks; the team's list for its manager, read-only for its director) and the form
                       (wrapped, window.CDTASKS; lazy-loaded); taskPaint() in app-home.js puts them on the Today board
  weather.js           The Weather card, Home's weather warning banner, an agent's browser watching for Warnings, and the leads' Severe weather list: fetched by the browser straight from the National Weather Service (wrapped, window.CDWEATHER; lazy-loaded when the card is on Home or a ZIP is set)
  recap.js             Your year in CrewDesk: the card that slides up with confetti (wrapped, window.CDRECAP); recapCheck() in
                       app-main.js opens it in January
  pulse.js             Team pulse: the answer form (the Home strip is pulseStrip() in app-home.js), the manager's page, the director's card on Teams overview (wrapped, window.CDPULSE; lazy-loaded)
  cards.js             Cards page, one card, signing, Start a card, birthdays, the Home pieces and confetti (wrapped, window.CDCARDS)
  bulletin.js          Bulletin page and the onboarding checklist on an agent's record and Home
  fest.js              Holiday touches: which holiday is near for the person's time zone, and its hat, sidebar scene and Home pattern (wrapped, window.CDFEST)
  guide.js             the User guide: one topic per feature, shown by role, plus the "What's new" lines (keep it current, see AGENTS.md)
helper/snapshot/server.js  the website snapshot helper: its own small process in the Docker image, drives Chromium (no npm packages)
Dockerfile, docker-compose.yml, DEPLOY.md   how it runs in production (SETUP.txt is the one-page version)
deploy/k8s/            README.md (notes) and crewdesk.yaml, a Kubernetes manifest for running it on a cluster instead of Docker Compose;
                       test/keycloak.yaml is a throwaway Keycloak for trying single sign-on on a test cluster
Procfile               the start command for hosts that read one (node server/server.js)
package.json           the name, version and `npm test`; there are no dependencies
.dockerignore, .gitignore, .gitattributes   what stays out of the image and the repository, and line endings
AGENTS.md, CLAUDE.md   the rules for anyone (or any coding assistant) changing CrewDesk; CLAUDE.md just points to AGENTS.md
tests/                 node --test suite (no dependencies); tests/fixtures/ holds older database schemas and test certificates
scripts/benchmark.js   times the busiest requests on a throwaway database (see Reliability checks)
scripts/test-year.js   runs the suite as if it were each coming day, to catch tests that only pass on some dates
scripts/browser-check.js   opens every page as an admin, a manager, an agent and a director and fails on any page error
.github/workflows/tests.yml   GitHub runs the suite and the browser check on every push, and test-year.js every Sunday
branding/              favicon.svg (used by the app) and the CrewDesk logo source files
docs/                  this file, and DECISIONS.md: what was decided and why, including ideas turned down
```

No build step and no npm packages: Node 24 built-ins only (`node:sqlite` for the database).

## Request flow (server)

1. `http.createServer` in `server.js` serves `/healthz`, CalDAV (`dav.handles()`), static files from `public/`, or
   an API route.
2. Routes are registered with `route(method, pattern, opts, fn)`. Patterns use `:id` for numeric ids. `opts.auth`:
   `true` (default, signed in), `false` (public), `'totp'` (half-way through two-step sign-in), `'any'`.
   `opts.raw` means the handler writes the response itself; `opts.stream` means the body isn't read as JSON (uploads).
3. Every non-GET request must carry `X-Requested-With: AbsenceTracker` and a same-origin `Origin` (CSRF guard).
4. The session cookie is `at_session` (hashed in the `sessions` table; 8 h idle, and never more than 12 h after signing in: `SESSION_MAX_MS`. There is no "keep me signed in").
   It is `SameSite=Strict`, so single sign-on returns through a tiny same-site page (`back()` in `sso.js`) before
   loading the app; the sign-in-in-progress cookie `at_sso` is `SameSite=Lax` and scoped to `/api/sso`.
5. The handler gets `{ req, res, url, body, sess, user, params }` and returns JSON (or throws `HttpError` via
   `bad()` = 400 / `deny()` = 403).

## Who can see what

All team access goes through `teamLevel(user, teamId)` in `server.js`:

| Level | Who | Can |
|---|---|---|
| `director` | the director of the team's department | everything a manager can, plus read the team's 1x1s |
| `owner` | the team's manager (`teams.owner_id`) | full team access |
| `edit` / `view` | managers the team is shared with at "full cover" / "notes and attendance (view)" (`team_access`) | as named; never 1x1s; can end on a date |
| (notes share) | managers shared "team notes" only: not a `teamLevel`, checked in `teamnotes.js` `access()` | read and write that team's notes; with `agents=1`, their agents read |
| `null` | everyone else, **including admins** | nothing |

- `canManageTeam(lvl)` is true for director/owner/edit. `personAccess(user, personId)` adds "it's your own record".
- `visibleTeams(user)` lists the teams someone can see, with their level.
- Admin-only routes call `requireAdmin(user)`; director-only routes `requireDirector(user)`.
- Departments: `departments(id, name, director_id)`; `teams.department_id`. `teams.director_id` is a **copy** of
  the department's director, refreshed by `syncDirectors()` after any department change, so access checks stay one
  lookup. Always call `syncDirectors()` after changing departments or a team's department.
- 1x1 access lives in `teamnotes.js`: `threadFor()` (who may open), `canWriteThread()` (only the thread's manager),
  `isDirectorFor()` (the agent's director reads), `isPeer()`/`peerManager()` (a director's 1x1 with a manager: the manager's own
  notes in `oneone_mgrnotes` and shared follow-ups).
- Rosters only show agents: queries filter with `(u.id IS NULL OR u.role='agent')`.

## Data model (SQLite, `data/crewdesk.db`)

| Table | What |
|---|---|
| `users` | accounts: username, name, password hash, `role` (agent/manager/director/admin), two-step, `person_id`, CalDAV app password |
| `sessions` | signed-in browsers; `sso_idt` keeps the id_token of an SSO sign-in for signing out of Keycloak |
| `sso_links` | single sign-on identity (issuer + subject) → one CrewDesk account |
| `people` | attendance records (an agent's record; can exist without a sign-in), `team_id`, settings (weeks/days/hours/months) |
| `entries` | attendance entries: date, hours, `cat` absent/planned, type, note, soft-deleted |
| `dept_notes`, `dept_note_seen`, `dept_note_reacts`, `dept_note_mentions`, `dept_board` | department meeting notes: the same shape as team notes, keyed by `department_id`; pictures use scope `dept` |
| `note_drafts` | Save as draft in Team, Department and Leadership notes: `scope` (`team`/`dept`/`lead`), `scope_id`, `date`, `user_id`, `html`, `base` (the posted version it started from). Only its author reads it; posting removes it; `pruneDrafts()` drops it once the author can't write there |
| `lead_notes`, `lead_note_seen`, `lead_note_reacts`, `lead_note_mentions`, `lead_board` | Leadership notes: the same shape as department notes (`noteSpace()` in teamnotes.js runs both), for a department's director and its managers only |
| `team_members`, view `team_people` | extra teams for cross-trained agents (up to two, same department as the home team). `team_people` lists everyone on a team: home rows (`home=1`) and extra rows that still qualify. Use it (or `personTeams()`) for "who's on this team" outside attendance |
| `teams`, `team_access`, `departments` | structure and sharing. `team_access.level` is `notes`/`attview`/`full`, `until` (null = ongoing), `agents`, `granted_by`; `shareFor()` in server.js returns a share that's in force |
| `holidays` | company holidays (fixed date, nth weekday, or one-off), with hours |
| `audit` | activity log (actions and small details; never 1x1 or planner contents) |
| `app_settings` | key/value settings (`signup`; `messages`: Messages for everyone, on unless `0`; single sign-on: `sso_on`, `sso_issuer`, `sso_client_id`, `sso_secret` (encrypted), `sso_label`) |
| `pw_requests` | "Forgot your password?" from a locked sign-in: who asked and when, and who gave the temporary password (or that they signed in after all). Open for a day; shown to their manager, director and the admins |
| `prep_settings` | Per team: whether 1x1 Prep lists time over Break and Lunch limits (off to start; the team's manager turns it on) |
| `team_board` (header, logo and the daily `template`), `team_notes`, `team_note_takers`, `team_note_seen`, `team_note_reacts`, `team_note_mentions`, `team_reminders` | team notes |
| `oneone_threads`, `oneone_entries`, `oneone_seen`, `oneone_followups` | 1x1s (a thread is one manager + one agent, or a director + one of their managers); follow-ups are the thread's to-dos (soft-removed for Undo) |
| `oneone_goals`, `oneone_goal_notes` | Goals in an agent's 1x1 (title, target date, open/done/dropped) and their dated progress notes; both carry `thread_id` so they move with the 1x1 |
| `note_images` | pictures in team notes and 1x1s (files in `data/images/`, named by SHA-256, stored once) |
| `cl_lists`, `cl_items`, `cl_ticks` | Checklists: a person's lists (`sched` JSON, `paused`, `run`), their items, and ticks per item and period (a day, `once`, or `r<run>`) |
| `cal_events`, `cal_categories`, `notes` | the personal planner. `notes.pos` (and `snotes.pos` for shared notes) is the order someone arranged the list in by dragging (`folderKit().arrange`, `ORDER`): pinned first, never-arranged notes newest first, then by `pos` |
| `msg_convs`, `msg_members`, `msg_msgs`, `msg_rev`, `msg_mentions` | Messages: a chat (`direct` with a unique `pair`, `group` with an `owner_id` who removes people, or `team` with a unique `team_id`, its members kept in step with the team by `syncTeam()`); `msg_mentions` holds who a message @mentions (and the text matched); `msg_reacts` the icon reactions; `msg_msgs.files` the Files node ids attached (shown by name only through `FILES.canOpen()`); `msg_members.muted`; members with `since_id` (what they can see), `read_id`, `hidden` and a soft `left_at` for Undo; messages with a `rev` from the one counter in `msg_rev`, so `/changes?since=` catches a tab up |
| `cards`, `card_signs`, `birthdays` | Cards: one row per card (`recipient_id`, `occasion`, `cover`, optional `title` (required for `custom`, with `occ_label` naming the occasion), `effect` (the opening animation; empty means the occasion's own), `deliver_on` date in the recipient's zone, `created_by`, `opened_at` for the confetti once); one note per signer (`body`, `sticker` or `pic`, a `note_images` id with scope `card`); an optional month-day birthday per user. |
| `user_timers` | each person's countdown timers for Home's Timers card: `secs`, and either `ends_at` (running) or `left_ms` (paused) |
| `mgr_presence` | a manager's shared status: `shared`, `state` (available/away/offline), `since`, `last_seen` |
| `team_events` | events for a whole team or department (`scope` team/dept, `scope_id`, the event as JSON in `ev`, `tz`, soft `deleted_at`); added to `/api/cal` for whoever may see them |
| `notes_removed` | days of team or department notes removed in the last 10 minutes (the Undo), each with its seen rows, reactions and mentions as JSON; swept every 5 minutes |
| `st_day_notes` | notes on a day of someone's status history (`team_id`, `user_id`, `day`, text, soft `deleted_at` for Undo) |
| `mx_weeks`, `mx_rows`, `mx_std`, `mx_names`, `mx_undo` | Agent metrics: a team's imported weeks (`kind` is `agents`; `standards` weeks and `mx_std` are from before Nov 11, when the Standards tab was dropped, and are no longer read or written); one row per agent per week (`rkey` `p<person_id>` or `avg` for the report average, numbers as JSON by the export's column names); remembered Who's who choices; 10-minute Undo snapshots |
| `fun_trivia`, `fun_puzzle`, `fun_badges` | Home break cards: each person’s daily trivia answer and puzzle guesses, and the badges they’ve earned (kept once earned; only the person ever sees them) |
| `fun_pet` | the Desk pet: one row per person (`kind`, `name`, `food`/`fun`/`energy` 0–100, `asleep`, `roam`, `active_ms` of time looked after, `last_tick`, `born_at`; `released_at` set by Start over until a new pet is adopted, for Undo); only the person ever sees it |
| `fun_glitter`, `fun_glitter_sent`, `fun_glitter_off` | Glitter bombs: one row per bomb waiting for someone (`to_id`, never who sent it; deleted once shown), each sender's count for today, and who turned them off |
| `wx_alerts` | severe weather Warnings an agent's browser reported (`event`, `ends`; never the place), until a lead acknowledges (`ack_by`, `ack_at`); deleted a week after they end |
| `shadow`, `shadow_mod`, `shadow_drafts`, `shadow_marks`, `shadow_log` | Manager shadow: who shadows on which (home) team until when; each module's level (`read`/`write`) and `drafts`; drafts waiting for the manager (`kind` tnote/dnote/bulletin/schedule, soft `removed_at`); what a shadow wrote (`kind` tnote/dnote/bl/entry/oo + row id), for the label; the manager's activity list (no text) |
| `oneone_grants`, `oneone_asks`, `practice_1x1`, `practice_care` | an agent letting a shadow into their 1x1 thread until `ends_at` (or `stopped_at`); the manager's request for that (`state` open/yes/no/withdrawn); a shadow's practice 1x1s, `submitted_at` for the manager's feedback; a practice 1x1's practice CARE review |
| `note_bin` | the notes recycle bin: `kind` p (personal, `user_id`) or s (shared, `team_id`), the note as JSON in `data`, `title`/`snippet` for the list, `deleted_by`, `deleted_at`; capped at 500 per bin; cascades with the user or team |
| `care_rubrics`, `care_reviews` | CARE: a department's Call, Email, Chat, ATSR and Website rubrics, one row per version (`department_id` 0 = teams outside a department); one review per 1x1 day (`thread_id`, `date`), with the letters' scores, ticked lines and comments as JSON in `data`, `final` (average), `state` draft/done, `by_shadow`, `removed_at` for Undo; `media` (JSON: a link, a 1x1 recording URL, an email's pasted text and screenshot URLs; scanned by the picture clean-up); `self_ask`, `self_data`, `self_final`, `self_state`, `self_at` (the agent's own score when asked to score it first) |
| `oneone_agent` | the agent's own words in their 1x1: `date` NULL while topics wait for the next 1x1, `kind` day or care, `before` (written ahead), `seen_at` (the manager has read it), `handed_at` (from before a move) |
| `xt_skills`, `xt_levels` | Crosstrain Matrix: a department's skills (`cover` = needs someone every day, `retired_at`), and a person's level (1 In training, 2 Trained, 3 Can train others) with `set_at` |
| `ob_dept`, `ob_crew`, `ob_crew_teams`, `ob_services`, `ob_incidents`, `ob_updates`, `ob_reports` | Outage board: a department's switch, Report-an-issue toggle and `keep_days`; the Outage team (hand-picked people and whole teams); services (soft `removed_at`, `sort`, icon); incidents (outage or maintenance, one open per service, planned `starts_at`/`ends_at`, auto-ended by `sweep()`); the update timeline; reports from agents (grouped by service, seen/dismissed/made an outage) |
| `feedback` | what people sent with the Feedback button: text, page, browser, an optional screenshot (BLOB), `done_at`, a soft `deleted_at` for Undo |
| `recap_seen` | Your year in CrewDesk: `user_id`, `year`, `at`. Only that the person closed that year's look back; the look back itself is never stored |
| `commitments` | Commitments: `user_id` (whose list), `kind`, `ticket`, `note`, `due_at`, `account_url` (the customer's account link, http(s) only), `wait_incident`/`wait_name`/`wait_fixed` (due an hour after that Outage board outage is fixed), `alert_min`/`alert_sound` (NULL = no alert), who added or changed it, `from_user`/`handed_at` (a hand-off and its Undo), `done_at`, soft `deleted_at` |
| `team_tasks` | Team tasks: `team_id`, `user_id` (who it's for), `title`, `note`, `due_on` (a date), `created_by`, `done_at`/`done_by`, a soft `deleted_at` for Undo |
| `person_contacts` | contact details on an attendance record (`person_id`): `ext`, `city`, `hours`, `updated_by`/`updated_at`. Seen only by the team's own manager and the director |
| `ext_cals`, `ext_events` | left from connected calendars (removed Nov 24, 2026): emptied at every start, not used |

Attendance math (`calc()` in `app.js`, mirrored where the server needs it): absent % = missed hours ÷ (scheduled −
pre-planned) over the rolling window; scheduled = weeks × days × hours − company-holiday hours in the window.
Levels: under 4% green, 4% / 5% warnings, 6% critical.

## Background jobs (server.js)

- 2:15 AM nightly (and once at start-up for the first step): remove activity-log rows older than a year (`pruneAudit`, `AUDIT_DAYS`), clean up unused pictures (7-day grace), `VACUUM`, back up (`data/backups/YYYY-MM-DD/`, pictures
  hard-linked), prune to 7 daily / 4 weekly / 6 monthly.
- Every 10 minutes: drop expired sessions and old rate-limit entries.
- Every minute (and at start): Messages' sweep. Deleted messages and people who left go for good after the 10-minute Undo, a chat
  nobody is in goes, and unpinned messages older than 30 days go. Every 25 seconds the live streams get a keep-alive and any whose
  sign-in ended are closed.
- Restore (`/api/admin/restore`) saves `data/restore/pending.db` and restarts the process; the swap happens at
  startup before the database opens (Docker's `restart: unless-stopped` brings it back).

## Front end (`server/public/app*.js`)

The front end is plain scripts that share one set of top-level names (no wrapper), loaded in order by `index.html`:
`app.js` first, `app-main.js` last. A new screen goes in the file for its area. `tests/static.test.js` checks for
duplicate names across the files and the load order.

- **State:** `S` (signed-in user, teams, nav badges, view state), plus per-feature state objects: `PL` (planner),
  `TN` (team notes), `OO` (1x1s), `ED` (rich-text editors).
- **Routing:** hash routes (`#/home`, `#/team/3`, `#/person/5`, `#/oneones/2`, `#/admin/users`, ...) handled by
  `route()`, which calls a `view...()` function. Each view fetches what it needs with `api(method, path, body)` and
  renders with `shell(activeNavKey, html)`.
- **Keyboard shortcuts** (`KEYS_GO` in `app.js`): **g** then a letter goes to a page, only when its link is in the sidebar (Leadership notes, a Team notes tab, goes by whether you have it); **?** lists them; **/** focuses search.
- **Own team first** (`homeFirst` in `server.js`, passed to the modules): every list of teams a page opens from puts
  an agent's home team, or a manager's own teams, before the rest, so pages land there.
- **One link, several pages** (`app.js`): `sideHtml` lights the right link through `NAV_ALIAS` (a page that's a tab of
  another link, like Checklists under Calendar). The tab rows are `pageSwitch` (Calendar | Checklists via `planSwitch`,
  Personal | Shared via `notesKind`), `notesSwitch` in `app-notes.js` (Team | Department | Leadership), `todayTabs` and
  `histSwitch` (Today, for leads and for agents) and `bullTabs` (Bulletin, with Cards). The links scroll inside
  `#sideLinks`; `sideFade` sets the fade and keeps the current link in view.
- **Events:** delegated, by data attribute. `data-act="name"` → `ACT.name(el, event)` on click;
  `data-form="name"` → `FORM.name(formData, form)` on submit (thrown errors show in the form's `.err`);
  `data-change="name"` → `CHANGE.name(el)`. Add handlers to those objects; don't attach listeners per element.
- **Helpers:** `esc()` (always), `modal()` / `closeModal()`, `toast()`, `ask()` (styled confirm, returns a promise),
  `av(name)` (initials avatar), `icon(name)`, `fmt()` / `nice()` / `parse()` / `iso()` for dates, `card()` / `row()`
  for dashboard cards.
- **Home (`viewDashboard`)** is one function with a section per role: everyone's day (timeline, next 7 days),
  "Needs your attention", managers' "My team", directors' "My managers", admins' "Admin", and "Me".
- **Rich text:** `editorHtml()` / `mountEditor()` for team notes and 1x1s (stat pills, colors, @mentions, pictures,
  tables and charts). The server re-sanitizes everything.
- `window.CD` exposes a few helpers to `noteimport.js`, which runs outside the IIFE.

## Size and disk use

- Tested with 2,000 accounts (100 teams in 10 departments, about two years of attendance, 30,000 days of team
  notes, 75,000 days of 1x1s, 300,000 activity-log rows; a 290 MB database): every page's data came back in
  under 50 ms, most under 10 ms, on an ordinary x86 machine. A small ARM board is a few times slower.
- One Node process and one SQLite file. Writes take their turn, but each is tiny. Downloading a backup or the
  nightly copy pauses requests for a few seconds at that size.
- Disk writes are kept low: WAL with `synchronous=NORMAL`; sessions note "last seen" every 5 minutes; the nightly job only compacts the
  database when over 10% of it is free space.
- Sign-in limits assume a whole office may share one address: only wrong sign-ins count against an address
  (100 per 15 minutes), and each account locks after 5 wrong passwords.

## Adding a feature (checklist)

1. Server: add the route next to related ones; check access with `teamLevel` / `personAccess` / `requireAdmin`.
2. Database: new table or column with an in-place upgrade at startup.
3. Front end: a `view...()` and a `route()` line for a new screen, or extend an existing view; handlers in
   `ACT` / `FORM` / `CHANGE`.
4. Bump the `?v=` tags in `index.html`.
5. Add tests in `tests/` (permissions first), then run `node --test` from the project folder.
6. Update `README.md` (features), `DEPLOY.md` (settings or operations) and this file (structure), as needed.

## Reliability checks

Password verification uses asynchronous scrypt with bounded concurrency; login reloads the account afterward to preserve concurrent lockout behavior. Password creation, resets and verification all use the same bounded asynchronous scrypt worker queue (at most eight operations in flight). No password derivation runs inside a SQLite transaction. After deriving a password, write routes recheck the signed-in actor, session, target account and applicable permissions; public setup/signup and recovery repeat their uniqueness and single-use checks before writing. The standalone recover-admin command remains a synchronous offline recovery tool.

Backup downloads use `server/backup-integrity.js` for streamed checksums and a format-versioned inventory. Restore verifies manifest-bearing archives before copying payloads. The Health restore check asynchronously verifies local attachment bytes against database metadata; remote-only bytes and separately managed encryption keys remain external dependencies.

Representative older schemas are in `tests/fixtures/upgrades/`. `tests/upgrade-restarts.test.js` checks upgrade plus two subsequent starts, preserved attendance and image bytes, access rules, indexes and foreign-key integrity. These fixtures contain synthetic data only.

**Catch up** (`viewCatchUp` in `public/app-home.js`, `#/catch-up`) is built only from existing read endpoints (Messages, Team and Department notes, 1x1s, Files updates) plus the Schedules and Website builds `homeRows()`, so it can never show more than the person can open, and it never marks anything seen. The sidebar's time zone line is `sideZone()` in `public/app.js`. Home helpers are grouped under `S.homeHelpers`. The team attendance endpoint groups entries by person once instead of scanning the complete entry list for each person.

**Performance.** `node scripts/benchmark.js report.json` starts a throwaway server with the test roster plus 1,000 made-up
people and 20,000 attendance entries, and times the busiest requests (team attendance, search, Home, a backup download).
It never touches real data. On a desktop PC the team attendance request takes about 40 ms with that much data (it groups
entries by person once rather than scanning every entry for each person). These are not production guarantees; run it
on the real server if pauses show up. Nightly compaction still runs synchronously in SQLite.
