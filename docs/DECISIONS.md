# CrewDesk decisions

Why CrewDesk is the way it is, for whoever takes it over. The binding rules (privacy, permissions, code style) are in
`AGENTS.md`; this file adds the reasons, the product choices that aren't obvious from the code, what was left for later,
and the ideas that were looked at and turned down, so they aren't rebuilt by accident. Dates are 2026.

## Principles

- **Privacy over convenience.** Each kind of data has a short list of people who may see it (AGENTS.md › Privacy and
  permission rules). When a feature and a privacy rule disagree, the rule wins and the feature changes.
- **Admins run the system, not the teams.** Admin is a separate, back-end role: accounts, teams, holidays, storage,
  backups, health. Admins never see attendance, notes, 1x1s, status, builds, chats or files' contents, and nothing is
  hidden behind a setting that would let them. Locked-out admins recover on the server (`server/recover-admin.js`).
- **Attendance is a tracker, not an approval system.** Managers record what happened; there are no requests, approvals
  or blocks. PTO limits are a heads-up, never a refusal.
- **No dependencies, no build step.** Node 24 built-ins only, vanilla browser JavaScript, a strict Content Security
  Policy, no CDNs, no outside services unless an admin sets one up (single sign-on, Nextcloud).
  This keeps it small enough for one person to understand and safe to run on a company network.
- **Undo instead of "Are you sure?"** for anything reversible. Show data, not configuration, on Home cards.
- **Not built for:** phones (they aren't allowed on the floor), push notifications, or accessibility work. These were
  deliberate scope choices for the first team, not rules: revisit them if the audience changes.
- Plain, friendly American English in the app; times like "2pm", dates like "Mon, Nov 2".

## Key decisions and why

**Sign-in and sessions**
- Signed out after 8 hours idle and 12 hours after signing in, no matter what. "Keep me signed in" was removed (Nov 18).
- A locked sign-in shows "Let my manager know": the manager, director or admin gets a request and gives a temporary
  password; once one person has handled it, the others see that (so two people don't both reset it).
- Single sign-on (Keycloak or any OpenID Connect provider) links to an existing account by the person signing in to
  it once; it never matches accounts by username. Roles always stay in CrewDesk.

**Teams, moves and 1x1s**
- An agent can be on more than one team (a home team plus extras); their status dot shows on the home team only.
- Moving an agent: only the team's own manager, a director or an admin. No approval step and no future-dated moves;
  a move has a 10-minute Undo. The whole attendance record follows the agent to the new manager.
- 1x1s after a move: inside the department, the 1x1 (CARE reviews and goals included) goes to the new manager, who
  reads earlier days but can't change them, and the old manager loses it. Across departments only the agent keeps
  reading it. On a move to a team with no manager, the agent holds the 1x1 until the team has one.
- A moved agent stays in the old department's chats (decided Nov 19); they aren't removed or made read-only.
- **Agents seeing teammates' upcoming time off** (decided Nov 22): when a manager turns on "the team can see the
  schedule", agents see their teammates' pre-planned time off with its type and hours, so they can plan around who's
  out. Any other time off shows only as "Off"; never notes or reasons. This is the one exception to "agents never see
  attendance", and it's off unless the manager turns it on.
- A manager's shadow is an agent, so it never sees more of the team's attendance than agents can: on the schedule,
  pre-planned time off with its type and hours and anything else as "Off"; on Team status history, no notes on a
  teammate's days.
- Goals in a 1x1 follow the 1x1 rule; only the manager sets them; a shadow the agent let in may add progress notes,
  labeled. Goals never appear on Home.
- CARE: the average on Team overview is the current month only, and only for the agent's own manager and the director.

**Manager shadow**
- An agent can be let into parts of the manager's job, each Off, Read or Read-write. Everything a shadow writes stays
  labeled. Never Leadership notes; the director only sees that someone is shadowing.
- An agent can let their manager's shadow into their own 1x1 for 1 to 30 days, and stop it any time.

**Messages and Games**
- Messages is built in (on unless an admin turns it off). If the company's Zulip is ever used instead, Messages is the part that changes,
  which is why Games got its own page and its own live connection rather than living in chats.
- Games: 16 team games, rooms in memory only. Nothing written or drawn in a game is stored, backed up or logged;
  scores are gone when the room closes. Built-in libraries only (teams don't add questions); teams are always drawn at
  random with a Reshuffle button. Admins and directors don't see rooms. Details: comments at the top of
  `server/play.js`.

**Data and storage**
- Nightly backups (7 days, 4 weeks, 6 months) with a weekly check that the newest one really restores. Pictures and
  Files' contents are stored once and hard-linked into backups.
- Back up now (Dec 1): an admin makes the nightly backup on the spot (before a move or an update), into
  `backups/YYYY-MM-DD-HHMM/` so that night's backup doesn't replace it. Same contents. Listed with its time and "made by
  hand"; in the activity log. The off-site copy stays nightly (it skips hand-made ones).
  - Kept until removed (Dec 1, owner: "I want it to be able to be removed by hand"): the keep rule covers nightly backups
    only. An admin removes a hand-made one with the bin button; it's set aside as `.removed-<when>-<name>` for Undo and
    deleted 15 minutes later (on the next removal or that night). Nightly backups can't be removed from the app.
- Encryption at rest is optional; the key lives outside the data folder (`keys/`) so a copy of the data alone can't
  be read. Keep the key, or the recovery key, somewhere other than the data's backups.
- The database upgrades in place on every start (add-column checks, `CREATE ... IF NOT EXISTS`); user data is never
  dropped. Older schemas are kept in `tests/fixtures/upgrades/` and tested.
- What CrewDesk keeps, and for how long, is listed for admins under Storage & backups (`server/retention.js`). A test
  compares each number with the constant in its module, so the page can't drift from the code.
- The app was first called Absence Tracker. The database file was renamed to `crewdesk.db` (renamed automatically on
  start); calendar event IDs still end in `@absence-tracker` so synced calendars don't churn.

**Running it at a company** (decided Nov 22)
- The attendance lines (at risk, middle, critical; 4%, 5% and 6% to start) are one company-wide setting that only
  admins change, on the Holidays page. Not per department or per team: it's a company rule. Admins set the numbers
  only and still never see anyone's attendance; browsers get the lines with `/api/me` and do the math.
- Health has a "Getting CrewDesk set up" list that ticks itself off: time zone, company holidays (changed, or
  confirmed as right, since CrewDesk starts with US holidays), sign-in (single sign-on on, or a two-step code for every
  admin), off-site backups, encryption, recovery codes for every admin.
- Single sign-on: Health lists linked accounts not seen through the provider for 30 days, so an admin can turn off
  the accounts of people who left. CrewDesk doesn't turn accounts off by itself: a person Keycloak refuses never comes
  back to CrewDesk, so CrewDesk can't tell who was refused. A nightly check through Keycloak's admin API was turned
  down (it would need a service account in Keycloak).

**Notes** (decided Nov 22)
- Earlier versions for all five kinds of notes (team, department, Leadership, 1x1 days, Shared notes). One version per
  sitting: the same person saving again within 15 minutes adds nothing. The newest 50 per note are kept. The list is
  read by exactly the people who read the note (for a 1x1: the manager and agent, the director read-only, a shadow the
  agent let in, and only the agent after a move to another department). Restore goes through the note's normal save,
  so a shadow's restore is a draft where drafts apply and 1x1 days from before a move stay read-only. Contents never go
  in the activity log. Versions aren't in team or department backup files; they are in the nightly backups.
- To-do lists in notes (`<ul class="todo">`): writers tick items on the page. Today's team notes offer the items left
  unticked in the last day's notes ("carry forward"); nothing is copied unless the writer says so.
- A 1x1's rhythm (every week, two weeks or month) is the manager's own setting; the agent sees nothing new. Weekly
  works as before. The director's 1x1 overview still counts weeks.

**Schedules** (decided Nov 22)
- Auto repeat leaves a day empty when the agent has a full day of pre-planned time off on it (as many hours as the
  repeating shift's work, lunch not counted). Part of a day still gets the shift.
- Change history of a published week (each publish after the first, and auto repeat's fills): which days changed, from
  what to what, who planned each day (a shadow labeled) and who published. The manager's and director's only; kept 400
  days. Team backups carry it (Nov 23): a week's history is restored only when the team has none for that week, only for
  people the team plans; who published or planned is matched by username and shows as "Someone" when they aren't here.
- Team backups carry build checklists (Nov 23): the option, each type's steps and each build's ticks. A restore adds steps
  only to types that have none, and turns the option on only for a team with no build settings of its own.

**Modules** (decided Nov 22)
- Bulletin: an announcement can be **must read** (it shows under Needs your attention until each person says they've
  read it; the poster and other leads see who hasn't). Announcements and polls can **go up later**; until then only the
  person who wrote them sees them (a shadow posts now, or asks the manager to). Ended announcements and polls closed over
  a week ago move to an **Archive** tab, read by the same people as before.
- Messages can be **sent later** (a minute to 30 days ahead, 20 waiting per person). Only the writer sees one waiting;
  at its time it goes out as theirs, after the same checks as sending (still in the chat, still allowed to message that
  person, files still theirs to share). One that can't go any more is dropped.
- Website builds: **a checklist per build type** is an option the manager turns on. Each type has its steps; each build
  keeps its own ticks; Complete waits for every step. The agent on the build ticks them, and the manager can while it's
  in progress.
- Crosstrain Matrix: a **training plan** (trainer from the department, target date) on In training; overdue ones are
  flagged. The department's leads only; a shadow with the Crosstrain part never sees plans. A plan ends when the level
  changes from In training.
- Search everything looks **inside** Word (.docx), text, Markdown and CSV files, only among files the person can open.
  The words are held in memory only, never in the database or on disk, so Files kept encrypted stay encrypted at rest;
  after a restart they're read again in the background. Files over 10 MB and PDFs (no parser without add-on packages)
  aren't searched inside.
- Outage board: **outage summaries** are an option; each finished outage in History gets a printable one-page timeline
  for the department's leads only (not the Outage team, not agents).

**Everyone** (decided Nov 22)
- My department (an org chart; first called Org chart, renamed because it only shows your own department): everyone
  in a department reads who's who (director, teams, managers, agents): names and teams only. Everyone's current Team
  status shows as a ring around their picture, to everyone in the department (the owner's call, Nov 22; Messages still
  shows status only to people who see that team's board): just the status's name and color, for teams that use Team
  status, never its history, notes or times. A manager's ring shows when they share their status (already seen across
  the department). Never admins.
- A person's checklists show on their own Calendar on the days they're for; planner data stays owner-only.
- The director's Teams overview draws the department's six-month trend and each team's side by side, from the
  teams' attendance the director already reads (no new route). It's the "By team" side of a toggle on the "How your teams are
  doing" card rather than a second card, since both charts show the same six months.
- A shorter sidebar (Nov 22). With every module on, a manager had 21 links and the bottom of the sidebar (Planner,
  search, Account) was off a 1080p screen. Pages that belong together are now one link with tabs at the top:
  - **Team notes**: Team, Department and Leadership (the same Team | Department | Leadership row Files already had).
    It wears the Leadership notes icon. Who can read each kind of note doesn't change; the Leadership tab only shows for
    the department's leads.
  - **Today**: for leads, Right now, Week, Coverage, History and Settings (Today and the Schedule page were two links
    for one day's work). Scheduled vs actual is History › Against the plan. For agents, Right now, My week and My history
    (Team status and My schedule were two links). Module names in the Modules window stay Team status and Schedules.
  - **Bulletin** has a Cards tab. **Calendar** has a Checklists tab. **Personal notes** is **Notes**, with Personal and
    Shared at the top (Shared only for people whose team uses Shared notes).
  - The sidebar group "Modules" is called "Tools": people see features, not settings. Agents' "Attendance" link is
    "My attendance", like its page.
  - The links scroll on their own between the pinned top (logo, status) and bottom (search, your name, Account), with
    a fade at the bottom edge while there's more.
- Module switches live in one place for leads: Team overview › Actions › Modules (Nov 22). The separate full page
  ("Choose modules", out of the sidebar since Nov 6) is gone; Getting set up, the search box and old #/modules links open
  the team's Modules window instead. Admins keep both their per-team switches (the only way to set up a team that has no
  manager or director yet, or whose lead is away) and Team modules for everyone.
- Account is in tabs (Profile, Sign-in & security, Look, Calendars), and so is the admin's Storage & backups (Space,
  Backups, Files, Keeping & encryption). Health keeps its one-line state rows and links to the tab each one summarizes.
- Home: Team today and Team right now are one card for leads (each person's shift for today, their status as the ring
  on their picture); a manager's Last week sits inside My team. A card nobody has resized fits what it shows (two to
  four rows) instead of a fixed starting height.
- Every color in app.css is a variable: the theme ones, then one block of fixed ones (--x-…) right after them. A test
  fails if a rule names a color itself.
- The admin's Activity log folds the same thing done by the same person several times in a row into one line that
  opens to list each time.
- Home as pages (Nov 23): Edit layout switches Home between One long page and Pages. In Pages, Home is a house button
  in a row of page buttons at the bottom (arrows either side), and people add pages on either side of it with + and name
  them; up to 12. Any card can go on any page, Home included; a card's page is prefs.home.on[card] and no entry means
  Home. Everyone starts with just Home and sets the rest up themselves (no automatic split into pages, no different
  set-up for agents and managers). The greeting stays on top of every page. Coming to Home from elsewhere opens Home
  itself. Pages turn with the buttons, the arrow keys or a sideways trackpad swipe. A page longer than the screen
  scrolls with the page, with the buttons kept in view; Edit layout says whether a page fits. The Outage board card,
  while something is out, always stays on Home.
- Your own team opens first (Nov 23). Every list of teams a page opens from (Today, Team status, Team notes, Shared
  notes, Website builds, Agent metrics, My metrics, Games, Files, the Crosstrain Matrix, Team overview) puts the person's
  own team first: an agent's home team before their extra teams, a manager's own teams before ones shared with them.
  The rest stay by name. `homeFirst` in server.js does it for all of them. Team notes no longer reopens the last team
  from an earlier visit; within a visit, the team you picked stays picked.
- The dev environment's demo department (server/devdemo.js) fills every module, made through CrewDesk's own API as the
  demo people: when a module is added, add it to the demo too. Removing the demo leaves no row behind in any table
  (tests/dev.test.js compares every table's count before and after), so module tables that aren't cleared when a team,
  department or user is deleted are cleared there by hand.
- Save as draft (Nov 23) in Team, Department and Leadership notes keeps a draft on the server (`note_drafts`), not just in
  the browser, so it follows the writer to another computer. It's private to its author, even from the other people who
  write the same notes: a day has one shared posted entry, so each writer's unfinished version is theirs until they post
  it, and posting goes through the normal save (an earlier posted change shows as the usual "saved while you were editing"
  choice). A draft is removed when its author can no longer write there, so nothing private outlives their access. Turned
  down: a draft others can see (that's posting), and drafts in 1x1s (not asked for; the 1x1 editor keeps its device draft).
- Week's numbers in a 1x1 (Nov 23) inserts a table by channel (layout "A" of three shown: one week by channel; the others
  were this week against last week, and the last four weeks): tasks, tasks a day, share of the week, a Total row and the
  median time. An ordinary note table, so it can be edited or charted. Team notes keep their stat pills (team totals).
- Holiday touches (Nov 24): small decorations around major holidays, from 3 days before to 3 days after; New Year's
  Eve and Day count as one (Dec 28 to Jan 4), and when two windows overlap the nearer holiday wins (a tie goes to New
  Year's). Three spots: a hat drawn inside the logo's own SVG (so it stays on the ring in the icon-only sidebar), a scene
  just above the sidebar search, a faint pattern on the Home greeting. Nothing to click, nothing animated, hidden when
  printing. The holidays follow the country of the person's own time zone (a built-in zone table: a good guess, not a
  certainty; an unknown zone gets New Year's only). Holidays: New Year's, Valentine's Day, St. Patrick's Day, Easter,
  Canada Day, July 4, Halloween, Thanksgiving (US and Canadian dates) and Christmas, each for the countries that keep
  it. All in the browser (`public/fest.js`). **Always on, with no switch** (the owner's call, Nov 24: it's a little
  easter egg; a per-person switch and an admin switch were built first and taken out the same day; a `fest` key or a
  `nofest` preference left in a database from then is ignored). It's in the User guide (Account › Look and What's new).
  Lunar holidays (Lunar New Year, Diwali) were left out for now: they'd need a table of dates kept up to date.
- The CrewDesk logo keeps its own colors in every theme (Nov 24): its ring uses `--logo1`/`--logo2` (the default
  theme's blue and teal), not the theme's `--brand1`/`--brand2`. Themes still color everything else.
- Messages can be turned off by an admin for the whole site (Nov 24; it used to be always on with no switch). Off means
  nobody can open, send or search it, and its sidebar link, Home rows and User guide topic go away. Nothing is deleted by
  the switch: chats come back when it's turned on, messages set to send later wait and go out then, and the usual 30-day
  clean-up keeps running. It stays a site-wide switch, not a team module. Bulletin, Cards and the Outage board, which use
  the same department circles, are unaffected.
- Knowledge check, note links and PDF search (Nov 27):
  - Knowledge check: on must-read announcements only (bl_posts.quiz; up to 3 questions, 2 to 4 answers, one right).
    Reading it means passing it (the plain "I've read this" is refused). Wrong answers are named, never the right ones;
    tries are unlimited. The poster and leads see how many got each question right on the first try (bl_quiz.first) and,
    under Read by, who hasn't passed. The questions lock once anyone has answered. Not offered on a shadow's drafts.
  - A saved personal note opens formatted, the way Shared notes do, with Edit and Done to switch. A new or empty note
    (and a note just made for an event or from a template) opens ready to type. Personal notes stay Markdown in a
    plain text box; the rich editor used by Shared notes was turned down for them for now.
  - Note links: [[Title]] in personal notes links the note with that title (case doesn't matter; templates left out);
    typing [[ offers titles; Linked from lists backlinks. Worked out in the browser from the person's own notes, so
    nothing new is stored or shared. Renaming a note doesn't rewrite links to it (turned down for now: silent edits to
    other notes).
  - PDF search: server/pdftext.js, no dependencies (Node's zlib): ToUnicode maps, two-byte fonts, object streams,
    ASCII85 + Flate. Scanned and password-protected PDFs give nothing. Same 10 MB limit and memory-only rule as the
    other documents. Same-line moves add no space (search matches parts of words, so a missing space costs less than a
    stray one).
- Status nudge, outage calls and meeting notes (Nov 27):
  - Status nudge: when one of your own timed events, or an invite you accepted, starts (within 5 minutes), a quiet card
    offers the status picked for that event; when it ends, Available again, only if you took the first offer and are
    still on that status. Only with Team status on, never while Offline, never changes status by itself, no sound.
    Shifts, team events and several-day events are left out. Remembered per browser like alerts.
  - Suggest a status (Nov 30): the status is picked per event ("Suggest a status", off unless picked; events made
    before this offer nothing). Agents only, from their own team's list, never Offline. An invitee picks their own; the
    owner's pick never reaches them. Stored as cal_events.status_id / cal_invites.status_id, outside EV_COLS, so
    calendar apps, imports and planner backups don't carry it (it's a team-specific id). Turned down: always offering
    the team's first "away" status (it read as a random status).
  - "I got a call about this" (Outage board): anyone who reads the board counts a call on an outage that's going on (not
    planned maintenance that hasn't started); everyone sees the total, never who (ob_calls keeps the user only for Undo
    and the double-click guard: 5 seconds); the summary shows the total; calls go with the outage when history ages out.
    Not audited (too frequent to be useful).
  - Meeting notes: Take notes on an event with invitees starts with "Invited: …" (the owner) or "Invited by …" (an
    invitee, who never sees the other invitees), then Agenda, Notes and Next steps. Other events still start blank.
- Weather card (Nov 27): an optional Home card (off until someone adds it; movable) for each person's own ZIP: now,
  the next 12 hours, 5 days, warnings and the radar, from the US National Weather Service, °F or °C.
  - Each person's browser fetches it, not the server (owner's choice: a mostly work-from-home crew means close to one ZIP
    per person, so server fetching would mean thousands of places from one address). The browser keeps a copy for 15
    minutes (the point lookup a day) in its own storage.
  - For that, the Content-Security-Policy allows exactly two outside addresses while an admin has Weather on (on to
    start): connect-src https://api.weather.gov and img-src https://radar.weather.gov. With it off, the policy is
    CrewDesk only again. Scripts stay CrewDesk only either way.
  - The server only turns a ZIP into a point, from server/weather-zips.txt (the Census Bureau's ZIP Code Tabulation
    Areas, public domain, rounded to about 100 m); nothing is looked up online. The ZIP and unit live in the person's
    own prefs, which only they read. Nothing about weather is audited (the admin switch is).
  - Warnings (and Severe or Extreme alerts) show as a banner at the top of Home; watches and advisories only on the
    card. The radar shows the latest picture and plays the loop only while hovered (it's about a megabyte).
  - Agents, managers and directors only: admins' Home keeps to admin and planner cards (admins hold the switch).
  - Not done: the NWS's own icons (pictures from its server; CrewDesk draws its own), a "you are here" dot on the radar
    (the picture's map projection isn't known to the page), an office ZIP set by an admin, a radar that always loops.
- Calendar round C (Nov 27): notes for events and invites.
  - Notes for an event: a normal personal note (owner-only, in Personal notes) linked by notes.event_ref ('e:', 't:' or
    'i:' plus the id) and notes.event_on (the day; a repeating event gets one per day). It's not a "Linked day" note, so
    it never takes the day note's place. Asking twice for the same event and day returns the same note. A note can be
    linked only to an event its owner sees. Personal backups keep the note but not the link (event ids change on restore).
  - Invites (owner's answers, Nov 27): anyone with an account can be invited, never admins; an invitee sees the title,
    times, how it repeats and the link, with "Invited by", never the details, notes or the owner's alerts, and sets their
    own alerts. A change shows "Changed" until they open it; taking someone off or deleting the event leaves a one-time
    note ("took you off" or "canceled"), not for those who declined. The owner sees each answer; invitees don't see each
    other. Invitations reach calendar apps in a read-only "Invitations" calendar. Repeating events can be invited to
    (the whole series, one answer). Shifts from Schedules and team or department events can't have invites. Undo on a
    deleted event invites the same people again, with their answers reset (only an invitee can give an answer).
  - Not in the audit log, and admins never see invites (like all planner data).
- Calendar round B (Nov 27): layers and dragging.
  - Shifts: the published shifts Schedules already puts in the "Work schedule" category are drawn as a narrow strip
    down the left edge of the day in Week (gaps for lunch and breaks; events sit beside it; the owner preferred a strip
    to shading the whole day) and a bar in Month. No new chip: the category's own chip shows and
    hides them, and calendar apps keep getting them as before. Lunch and breaks are stored on the event
    (cal_events.shift_blocks) as minutes from the shift's start, so they stay right in any time zone; with floating
    breaks nothing is marked, since they float. Only the person's own shifts, as before.
  - My commitments: the person's own open commitments (never anyone else's, so nothing new is shared), from the same
    /api/commitments/mine. A marker at the due time in Week (late ones amber), a count in Month, a list in the day panel and
    List. One waiting on an outage has no time yet, so it isn't shown. On by default; its chip hides it.
  - Dragging (Week only): moves your own timed events by 15 minutes or to another day, or drags the bottom edge to change
    the end. A repeating event asks "Just this one" (split off, like the form) or "This and later ones" (see below). Undo
    on every drop. Team and department events and shifts aren't draggable.
  - Repeating events change from the day you're on (Nov 30): the form's second choice is "This one and the ones after it"
    (it was "Every event in the series"), and it covers saving, deleting and dragging. The days before stay as they were.
    The server splits the series (POST /api/cal/events/:id/split): the old one ends the day before, a new one starts on
    that day with the changes. Notes taken on later days, and each invitee's answer, alerts and suggested status, move to
    the new one; Undo (/unsplit) moves them back. Deleting from a day on just ends the series the day before. Opened on
    the series' first day, it's a plain change to the whole series. Team and department events still change as a whole.
- Calendar round A (Nov 27): a List view (the next 30 days, empty days skipped), meeting links on events (http/https only;
  a Join button in the day panel, the List and the alert card; sent to calendar apps as the event's URL, and kept when an
  app doesn't send one back), Duplicate (a one-off copy on a date you pick) and keyboard shortcuts (T, M, W, L, arrows,
  N; never while typing or with a dialog open). Turned down the same day: more snooze choices, an alert volume setting,
  and Find a time for invites.
- Calendar week view and more alert sounds (Nov 27): the Calendar has Month and Week (remembered per computer). Week
  shows an all-day row and an hour grid (7am–7pm, stretched to fit the week's events; side-by-side lanes for overlaps;
  an empty hour starts a new event then). Alerts gained 10 sounds, still made in the browser from tones (no sound
  files); the server keeps one list of names (server/sounds.js) and a test keeps the browser's copy in step.
- Commitments that wait on an outage (Nov 25): while the department's Outage board has an outage going on, a commitment's
  due time can be "When <service> is fixed". It's due 1 hour after the fix (the owner's choice), its alert rings when the
  outage is fixed, and the Home greeting says "The Email outage is fixed: 3 commitments are due now". Undoing the fix
  makes it wait again.
- Linked accounts sign in only through single sign-on (Nov 25): an admin switch. Once on, an account linked to Keycloak
  can't sign in with its CrewDesk password (or unlink itself to get it back), so turning someone off in Keycloak locks
  them out of CrewDesk too. Admins keep their password and recovery codes, so someone can always get in if Keycloak is
  down; turning single sign-on off brings every password back. Calendar app passwords keep working until an admin turns
  the account off (turned down: stopping them after 30 days unseen through Keycloak).
- Tests on GitHub (Nov 25): GitHub Actions runs `node --test` and a browser check (every page as each role, failing on
  any page error) on every push, and the whole-year run every Sunday in 8 shares side by side (one job can't run longer
  than 6 hours). The repository is public, so GitHub's machines cost nothing. Playwright is installed on GitHub's
  machine for the browser check only; CrewDesk keeps no npm dependencies.
- Security review (Nov 25): admin recovery codes only work for an active admin and never turn a disabled account back on;
  disabling an admin or removing the role deletes their codes. An unknown username locks after 5 tries like a real one,
  so the locked reply doesn't confirm usernames. Turned down: holding back Team pulse answers until a pulse closes or has
  3+ answers (the owner kept answers showing as they come in).
- Your year in CrewDesk counts only the 1x1 sessions a manager wrote and the goals they set, not an earlier manager's
  from before an agent moved over.
- Your year in CrewDesk (Nov 25): a once-a-year look back at the person's own year, as a full card that slides up with
  confetti on their first visit in January (offered until Jan 31), covering Jan 1 to Dec 31 just ended. Only the person
  sees it. It celebrates rather than reviews: no attendance (sick days), CARE, metrics, Team pulse, time in each status
  (reads like monitoring) or Crosstrain levels (agents can't see the matrix), and no comparisons with anyone (those
  would use other people's data). Messages, Commitments and Games can't be counted for a year (kept 30 days, 7 days,
  never). Turned down: an admin switch, a sound, saving it as a picture or posting it to the Bulletin, and showing it
  again after it's closed.
- Commitments (Nov 24): named Commitments (not "callbacks", since many are emails or other follow-ups). A team module that
  needs Team status, because it lives on the Today board and the Home greeting rather than Needs your attention. The team's
  own manager sees every agent's any time and can add, change and hand them on (labeled), so nothing is lost when someone is
  out; directors don't see agents' lists, nor do shadows, shared managers or admins. Managers and directors keep their own,
  private, and can hand one down. No tie to CARE or metrics. Phone numbers and names are kept out: long digit runs in the note
  are blanked and the ticket is a short code. An account link (asked for by the owner) is a separate field, http(s)
  only, so its digits aren't blanked; it's seen by exactly those who see the commitment. Each can carry an alert like a calendar alert (when it's due, or up to 2 hours
  before, with a sound), ringing in the browser only since there are no push notifications. Done ones go after 7 days; they're
  short-lived, so team backups leave them out.
- Team pulse (Nov 24): a pulse of the team, not a check-in on each agent (managers asked for "a simple check in what
  went good/bad this week and if there anything they need to tell their manager but didn't get to"). The team's own manager
  sends it by hand or every week; agents answer How did this week feel? (1 to 5), What went well?, What didn't? and Anything
  your manager should know?, all optional. Answers are final: the point of a pulse is to send it out and get a response.
  Names aren't kept with answers, but there's no minimum number of answers before the manager sees them (the owner isn't
  worried about the anonymous side; on a very small team people may guess who wrote what, and the guide says so). The prompt
  sits in the Home greeting because many people don't use Needs your attention. The director sees each team's scores,
  never the text. Managers a team is shared with don't see it (like the CARE average).
  Turned down: a named weekly check-in inside each agent's 1x1, a suggestion box (always-open ideas with statuses and
  "You said, we did" replies), and editing an answer after sending.
- CARE reviews carry the call or email itself (Nov 24): a link or an uploaded recording for a call; a link, the pasted
  text and screenshots for an email. Recordings follow the 1x1 recording rule (90 days, not in backups); the pasted email
  is kept as long as the 1x1, and screenshots follow the 1x1 picture rule (the owner's call: "pasted emails are fine to
  keep as long as the 1x1 is retained for. the image should follow the image retention"). A 90-day limit on emails and
  screenshots was turned down.
- Five CARE rubrics (Dec 3): Chat, ATSR (support tickets) and Website (builds) join Call and Email, each its own
  versioned rubric per department, edited in the same place. Their starting text is the crew's own rubrics; the internal
  wiki link and a person's name in the Chat rubric were left out (it says to ask your lead). The Website rubric came with
  criteria only, no wording per score, so its criteria sit under score 3 and the other scores start empty for the leads to
  fill in. A chat or ticket review can carry a link, pasted text and screenshots; a website review a link and screenshots.
- The agent's own words in a 1x1 (Dec 3): one entry per 1x1 day, either "things I want to talk about" written before the
  1x1 (it waits at the top and joins the next day the manager adds notes) or a response after, plus one response per CARE
  review. It can't be changed once posted (Undo for a moment). The 1x1 rule for who reads it is unchanged. Turned down:
  editing a response later, and a back-and-forth thread where the manager replies too.
- Severe weather for leads (Dec 3): the agent's own browser reports NWS Warnings (not Watches or Advisories) at their
  Weather ZIP while they're signed in: the warning's name and end time only, never the ZIP. The manager, director and a
  shadow given the Today board see it on Today (or Needs your attention without Today) until one of them clicks Got it,
  which clears it for all. Agents can't turn it off. Turned down: the server checking the NWS for every agent's ZIP (it
  would keep ZIPs on the server and need a new outside address, though it would work while the agent is signed out).
- A file on a completed website build (Dec 4): the agent who finished it (or worked it) and the manager can attach a file
  to a completed build without reopening it, so a forgotten zip doesn't reopen the build or change its times. Other agents
  still can't.
- Glitter bombs (Dec 3): a break card; anyone can send anyone one, anonymously and with no note (so it can't carry
  anonymous messages), 3 a day; anyone can turn them off. It goes off right away (live), otherwise at the next sign-in: a
  fuse, then glitter over the whole screen that fades after a minute or is swept up. Turned down: a note with it, and
  confetti, hearts or holiday styles.
- CARE self-review (Nov 24): the manager, after finishing their own review, can ask the agent to score the same call or
  email first; the agent sees the comparison as soon as they finish. The agent's score is final; once it's in, the
  manager's review can't be changed or removed either. The manager can show their review any time instead. The agent is
  told only in the 1x1, can't skip it, and a shadow the agent let in sees it like the manager. Only the manager's score
  counts in averages. Turned down: a prompt in the Home greeting, the agent skipping or changing their score, an automatic
  time limit, the manager editing after the agent has scored.
- Connected calendars removed (Nov 24): CrewDesk no longer shows other calendars (work, Nextcloud, iCloud) read-only
  inside it, and no longer contacts other calendar servers. The owner's call; CrewDesk's own calendar still syncs out to
  calendar apps (Calendar › Connect a calendar app). What older installs had saved for it (the calendars, their saved
  passwords and the copied events, all copies of calendars that live elsewhere) is cleared at start. The encryption key
  (`data/secret.key`, `CALDAV_SECRET_KEY`) stays for single sign-on and Nextcloud.

- Team tasks (Nov 29): a team module (needs Team status, because tasks live on the Today board). Only the team's own
  manager gives a task, to one agent on the team, with a due date and an optional note; the person sees their own under
  My tasks and marks them done. The department's director reads the team's tasks; a manager the team is shared with, a
  shadow and admins never see them, and agents see only their own. No repeating tasks, one person per task, done ones
  kept 30 days. A task belongs to the team, so it stays behind when someone moves, for the manager to give to someone
  else. Not in team backups (like Commitments). Turned down: a shadow or agents giving tasks.
- Contact details on a record (Nov 29): a phone extension, a city and usual working hours, kept on the attendance record so
  they move with the person. Only the team's own manager fills them in; only that manager and the department's director
  see them (on the record and on My department). Never the person themselves, teammates, a manager the team is shared
  with, a shadow or an admin, and not in the person's own export. Turned down: the person filling in their own; a shared
  manager seeing them.
- A year view and paydays on the Calendar (Nov 29): Year shows twelve small months with company holidays, your own time
  off and paydays only (turned down: your events, shifts or Department time off there); click a day to open it in Month.
  Paydays are one company-wide schedule an admin sets on the Holidays page: every other week, every 14 days from one
  payday they pick. A payday on a weekend or a holiday stays on that day (turned down: moving it). Paydays show in every
  Calendar view for everyone; they don't sync to calendar apps.

- Entries dated ahead and the Absent % (Nov 29): the Absent % counts only entries up to today. Time off logged for a day
  ahead (a vacation five months out) used to count the moment it was logged (a per-record "count future-dated entries"
  setting, on by default), which changed someone's percentage for time they hadn't taken. Now an entry counts from its own
  day, and a second number, **Projected**, shows where the % will stand on the last day with time logged ahead, with the
  window as it will be that day (older entries dropped off). Only the agent sees it, on their own attendance record (a tile and a
  section in "How this is calculated"); never their manager or director, and not on Team overview, Home or reports
  (owner, Nov 29). The
  per-record setting is gone; old saved values are ignored. The fall-off projection ("when will it drop below a line")
  counts entries dated ahead from their own day.

- More break cards (owner, Dec 1): Solitaire (Klondike, draw one), Merge tiles (4×4; not called by the game it's like),
  a daily Word ladder (four-letter words; the server checks each step against its own word list, so an unusual real word
  may be refused) and a One-minute breather (nothing stored). Scores stay private like the other game cards. Turned down
  the same day: Picture squares (a daily nonogram).
- Shared notes (owner, Dec 2): anyone on the team can start a note, not just the manager and the agents the manager
  picks. Agents who weren't picked change or delete only notes they started (picked owner: "only change their own").
  Pinning, templates, folders, order, import and the recycle bin stay with the manager, picked agents and full-cover
  shares. The director still only reads. Turned down: every agent changing any note.
- The Desk pet (owner, Dec 1): one pet each, from twelve original doodles in the theme's ink (the owner picked the doodle
  style over plain cartoon, chibi and pixel-art versions; the raccoon replaced a turtle and lights tiny campfires as its
  idle trick). Only its person ever sees it. Time passes only while they have CrewDesk open (browser check-ins once a
  minute; a gap over 150 seconds is time away and isn't counted), so it pauses when they're signed out or away; it never
  dies or runs away. Nothing about breaks or status affects it, only their own clicks. It roams every page from the start
  ("Call it home" keeps it in its card) and never blocks a click on the page. No sounds. To stand out (owner: "the pet is
  hard to see", Dec 1) it's drawn bigger, filled and outlined in the page's own color, and over the dark sidebar it
  switches to the sidebar's light ink. Turned down: more than one pet,
  teammates seeing pets, tying its mood to breaks, sounds.
- The Sudoku break card is a classic 9×9 with 3×3 boxes (owner, Dec 1; it was a 6×6 mini with 2×3 boxes). Still one grid
  a day made from the date, exactly one solution, 32 numbers given (a friendly level for a break). A 6×6 grid someone
  saved on the day of the change is set aside, so they start the 9×9 fresh; earlier days' solves still count for streaks.

## Parked (designed or discussed, not built)

- **Messages on Zulip:** the Messages page as a front for the company's existing Zulip server. Parked because that
  server couldn't be reached from the development machine.
- **Email:** an Email page on IMAP/SMTP that only appears when configured. Open questions not settled.
- **Import from OneNote:** Node has no parser; the importers ask people to export to Word first.
- **AI chat connectors:** not designed. Needs a server-side relay (the CSP blocks direct calls) and a decision on what
  data may leave the server under the privacy rules.

## Before relying on it (open checks)

- **Single sign-on against the company's real Keycloak** hasn't been run end to end; it was tested against a
  throwaway Keycloak (`deploy/k8s/test/keycloak.yaml`).
- **Date-dependent tests:** the suite runs on a fixed clock. `node scripts/test-year.js --step 7` runs it across a
  year; only a sample of days has been run so far.
- **Built-in content** (trivia, game libraries, break-card facts) was written from well-known facts and hasn't been
  reviewed by a second person. A wrong answer can only be fixed in the code.

## Turned down (don't rebuild without a new reason)

- **Attendance and schedules:** coverage minimums on Schedules, a break queue (cap on people on Break/Lunch), shift
  swaps and cover requests, shift handoff notes, a status note with a return time, sound or desktop notifications for
  the status reminder, editing past status time to anything but Offline, a time-in-status report or export, labels
  under the status timeline, a lead of the day on the Today board.
- **Teams and moves:** a manager as primary on several teams, an approval step for a move, moves dated ahead, showing
  the new manager only attendance from the move date, the old manager keeping the 1x1, refusing Undo once the new
  manager has written, a leaving checklist.
- **1x1s and CARE:** agents adding their own topics, agents writing goals, 1x1 session templates, goals on Home, the
  CARE average anywhere else or over any period but the current month.
- **Sign-in:** "Keep me signed in", sign-up approval, requiring two-step for managers and directors, hardware keys,
  CrewDesk asking for its own two-step code after a Keycloak sign-in, matching SSO accounts by username, an admin
  button to merge SSO accounts, blocking new SSO accounts when self sign-up is off.
- **Manager shadow:** on an extra team; Shared notes, Files or the Outage board as shadow parts.
- **Metrics and builds:** metric targets, Agent metrics on agent records, the report average on My metrics, a Website
  builds turnaround report.
- **Hours checks while planning** (contracted hours per agent, a week over or under them, under 10 hours of rest
  between shifts): built Nov 22 and taken out the same day after negative reactions from the people using it. A database
  from that day may still hold an unused `sc_hours` table; nothing reads it.
- **Ideas offered Nov 22, not picked:** a maintenance notice, holidays per department, a read-only mode, a one-page
  attendance summary for a 1x1, a notice when someone crosses a line, parked topics for the next 1x1, agents marking
  when they can't work, printing or downloading the schedule week, re-checking skills on a schedule, review dates on
  files, a director's one-page month, recently opened in search, saved views on Team overview, and leave balances
  (the company's payroll system, Paycom, handles them). Running the restore check on demand already exists (Health ›
  Check now).
- **Outage board:** templates, extra "something changed" cues; a Known issues list per department.
- **Messages:** Giphy search, reply snippets, opening Zulip in a tab, growing Messages into a Zulip replacement,
  CrewDesk creating or syncing Zulip channels, removing a moved agent from old chats.
- **Home:** folding cards, and these cards: scratchpad, tally counter, personal links, standalone quick links, My day,
  time zones, 1x1s, recent files, focus of the week, kudos, countdowns, pinned team notes, question of the day, tips,
  What's new, guess the number, predictions, emoji of the day, moon and sunset, on this day at work.
- **Games:** games inside Messages; a caption game on pictures (memes are other people's images); anything about games
  on Home; limiting play by status; teams writing their own questions; keeping scores or drawings after a room closes;
  a manager hiding a built-in question; picking teams by hand; directors seeing that games are played; board/leaderboard
  for the one-person game cards. Ideas offered and not picked: a typing race, This or that, One clue each, Odd one out,
  Categories, Two truths and a lie, a word hunt, On the scale, Bluff dice, Higher or lower, Acronyms, Memory match,
  Five clues, Four of a kind, Scramble, Riddles.
- **Ideas offered Nov 24, not picked:** "Off today" shown in Messages, a buddy for new agents, planning Crosstrain
  training sessions on the schedule, an admin page of what's being used (the whole app is supported, not just parts),
  raising a hand for a lead (a help queue on the Today board), CARE calibration sessions for leads, a welcome tour on
  first sign-in, moving several agents at once. A switch for Holiday touches (see above).
- **Ideas offered Nov 29, not picked:** replying to a specific message in Messages, "remind me about this" on a message,
  note or post, comparing two versions of a note, a notice when an account signs in from a new browser, questions on a
  Bulletin announcement, a department glossary, an equipment log per agent, closing a team instead of deleting it,
  quizzes for new agents, an IT summary page for admins, an end date on an account, review dates on an agent, a check-in
  reminder after an unplanned absence, adding many people at once, a sign-up sheet in Bulletin, and Outage board
  maintenance on everyone's Calendar.
- **Other:** team events in CalDAV, printing a received card as a PDF, web-page import improvements, the Crosstrain
  Matrix as a sidebar item, Outage board as a shadow part.
