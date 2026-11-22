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
  Policy, no CDNs, no outside services unless an admin sets one up (single sign-on, Nextcloud, connected calendars).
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
- Goals in a 1x1 follow the 1x1 rule; only the manager sets them; a shadow the agent let in may add progress notes,
  labeled. Goals never appear on Home.
- CARE: the average on Team overview is the current month only, and only for the agent's own manager and the director.

**Manager shadow**
- An agent can be let into parts of the manager's job, each Off, Read or Read-write. Everything a shadow writes stays
  labeled. Never Leadership notes; the director only sees that someone is shadowing.
- An agent can let their manager's shadow into their own 1x1 for 1 to 30 days, and stop it any time.

**Messages and Games**
- Messages is built in and always on. If the company's Zulip is ever used instead, Messages is the part that changes,
  which is why Games got its own page and its own live connection rather than living in chats.
- Games: 16 team games, rooms in memory only. Nothing written or drawn in a game is stored, backed up or logged;
  scores are gone when the room closes. Built-in libraries only (teams don't add questions); teams are always drawn at
  random with a Reshuffle button. Admins and directors don't see rooms. Details: comments at the top of
  `server/play.js`.

**Data and storage**
- Nightly backups (7 days, 4 weeks, 6 months) with a weekly check that the newest one really restores. Pictures and
  Files' contents are stored once and hard-linked into backups.
- Encryption at rest is optional; the key lives outside the data folder (`keys/`) so a copy of the data alone can't
  be read. Keep the key, or the recovery key, somewhere other than the data's backups.
- The database upgrades in place on every start (add-column checks, `CREATE ... IF NOT EXISTS`); user data is never
  dropped. Older schemas are kept in `tests/fixtures/upgrades/` and tested.
- The app was first called Absence Tracker. The database file was renamed to `crewdesk.db` (renamed automatically on
  start); calendar event IDs still end in `@absence-tracker` so synced calendars don't churn.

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
- **Deeper review** of `schedules.js`, `status.js` and `builds.js`: their routes and by-id permission checks were
  probed, but not every branch was read line by line.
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
- **Other:** team events in CalDAV, printing a received card as a PDF, web-page import improvements, the Crosstrain
  Matrix as a sidebar item, Outage board as a shadow part.
