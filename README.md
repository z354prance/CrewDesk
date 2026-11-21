# CrewDesk

A small self-hosted web app for a support crew: attendance on a rolling six-month window, daily team notes, private 1x1s, and a personal calendar and notes for everyone. (Formerly Absence Tracker.)

Attendance math:

- **Absent %** = hours missed ÷ (hours scheduled − pre-planned), the reported number; the "true" number (missed ÷ scheduled) is one click away.
- Scheduled hours = weeks × days × hours, minus company holiday hours in the window.
- Levels: under 4% green, 4% yellow, 5% orange, **6% critical (red)**.

## Features

- Individual logins (username + password, optional two-step codes with backup codes); agents can create their own account.
- Backup & restore under Account: anyone can download their own calendar, notes and absence entries (or just the calendar as .ics/.csv) and import them back (or import an .ics from Outlook/Google); managers can download a whole team and directors a whole department, with their own 1x1s and pictures, and restore it into a team here or on another CrewDesk. Importing only adds what's missing.
- Single sign-on with Keycloak (or any OpenID Connect provider) as an alternative to passwords. Roles stay in CrewDesk; the first time, a person links their existing account by signing in to it once, or gets a new agent account with no team.
- **Department notes**: the notes for a department's (monthly) meeting, under a Team | Department switch in Team notes. Every manager in the department and its director write them and the header; agents in the department read them. Same editor, reactions, Seen by, @mentions, search, print and import as team notes; no reminders.
- **Sharing a team**: a team's manager or director can share it with another manager in the department: team notes only, notes and attendance (view), or full cover. Either covering until a date (they get a reminder on Home) or ongoing (it shows under Other teams in their Team notes), optionally letting their agents read the notes. 1x1s are never shared, and admins can't share teams.
- Roles: **agent** (own record), **manager** (own teams + teams shared with them), **director** (a set of teams: overview of all of them, drill into any team or agent including their 1x1s, creates teams, makes accounts managers and moves agents between their teams), **admin** (back end only: users, teams and who's on them, holidays, storage, backups and the activity log; never sees attendance, notes or 1x1s). Directors are optional; their Home shows their managers and their 1x1s with them, and they drill into a team or agent for the rest.
- Teams are optional: people can track on their own; managers add them to a team when needed.
- Per-person page: entries, history with restore, 6-month trend chart, "when you'll be under 6% / 4%" outlook, what-if preview, date-range (bulk) entry.
- Company data import (managers): bring in the company's Time Off Requests file for one agent or the whole team, review, then add; entries already there are skipped.
- **Agent metrics** (a team module): import the By Agent CSV from the weekly V2 Customer Service Standards and Outputs report and see each agent's tasks and times, week by week, with trends; managers and directors only.
- Manager dashboard: At risk / Critical counts, needs-attention list, monthly report (print + CSV), bulk settings editor.
- Admin: users & roles, teams and departments, delete teams, merge duplicate records, company holidays, activity log, database download.
- **Home dashboard**: today's events, your attendance, unread team notes and 1x1s, upcoming holidays; managers also see their teams at a glance.
- **Team notes**: one shared page per team with a static header (logo + blurb) and one rich entry per day (colors, emoji, stat pills, @mentions). Managers write and pick agents as note takers; everyone on the team reads. Seen-by, reactions, "new" badges, expiring reminders, search, jump to date, a printable month, and a daily template new days start from.
- **1x1s**: notes between a manager and one agent, in the same editor. Only those two can see them; the agent's view is read-only. **Follow-ups** stay at the top of a 1x1 until the manager ticks them off, and Home counts the open ones.
- **Manager shadow**: a manager lets an agent on their team help with chosen parts of the job (team and department notes, Bulletin, the schedule, Agent metrics, Today, attendance, checklists, builds), each Off, Read or Read-write, with "Drafts first" so their work waits for the manager. What they write is labeled. Teammates can choose to let a shadow help with their own 1x1s for a while, and shadows can practice 1x1s and get feedback. Never Leadership notes, never admins.
- **Planner** (private to each person): calendar with recurring events (including daily on chosen weekdays), multi-day events, categories, and alerts with selectable sounds; plus notes. Absences and company holidays show read-only.
- **Calendar sync (CalDAV)**: two-way with GNOME Calendar/Evolution, Thunderbird, DAVx5 and others, using a separate app password. Each category is its own calendar; Absences and Company holidays are read-only calendars.
- Connected calendars: anyone can show their own calendars from another CalDAV server (work, Nextcloud, iCloud, Fastmail...) in CrewDesk, read-only and visible only to them.
- Pictures in team notes and 1x1s: added in the editor (button, paste or drag) or brought in by the importer; saved small (WebP, up to 1600 px) and stored once in `data/images/`.
- Tables and charts in team notes and 1x1s: insert a table, or paste cells from Excel or Google Sheets, then show it as a bar, line or pie chart (optionally hiding the numbers). The note importer keeps tables from Word and web pages.
- **Messages** (always on): live chat with anyone in your department, one on one or in groups of up to 12. Every team also has a team channel whose people follow the team. Start a chat by typing a name; @mention people; react with icons; attach files from Files (named only for people who can open them); mute busy chats; edit, delete (with Undo) and pin messages; find messages in Search. Messages are kept 30 days unless pinned. Only the people in a chat can read it: never directors who aren't in it, never admins. There's no switch: everyone on a team has it.
- **Feedback** (an admin turns it on): a sidebar button for describing an issue and attaching a screenshot. Admins read what's sent in the Feedback card on Home.
- Nightly backup at 2:15 AM: database plus pictures (hard-linked, so pictures take no extra space). Kept: 7 daily, 4 weekly, 6 monthly. Admin > Storage & backups shows sizes and has cleanup, optimize and download.

## Tech

Plain Node.js 24 with **no npm dependencies** — built-in `node:http`, `node:crypto`, and `node:sqlite`. Front end is one vanilla JS file with a strict Content Security Policy.

```
server/server.js        API, auth, database, planner
server/teamnotes.js     team notes and 1x1s
server/dav.js           CalDAV calendar sync
server/extcal.js        connected calendars (read-only CalDAV client)
server/sso.js           single sign-on (Keycloak / OpenID Connect)
server/teamdata.js      team backup & restore (roster, attendance, team notes, shared notes, 1x1s, pictures)
server/modules.js       team modules (turned on per team) and Shared notes
server/files.js         Files: team, department and personal folders (bytes in data/files, included in backups)
server/builds.js        Website builds (a team module): timed builds, the Completed builds library, the dashboard
server/status.js        Team status (a team module): who is on what right now, history, automatic Offline, the Website builds link
server/schedules.js     Schedules (a team module): each agent's week, draft and publish, coverage, scheduled vs actual
server/metrics.js       Agent metrics (a team module): the weekly By Agent report, a year kept
server/messages.js      Messages (department-wide): direct and group chats, pins, 30-day removal, the live event stream
server/public/          app*.js (the front end, by area), app.css, index.html, logos
Dockerfile, docker-compose.yml
branding/               logo SVGs
```

## Changing or extending it

The repo is set up so a developer or an AI coding assistant (Claude Code, Copilot, Cursor and the like) can pick it up:

- `AGENTS.md` (and `CLAUDE.md`, which points to it): the house rules, such as no dependencies, the security policy, and the privacy and permission rules that must not be weakened.
- `docs/ARCHITECTURE.md`: how the code is laid out, the data model, who can see what, and a checklist for adding a feature.
- `tests/`: run `node --test` from the project folder (Node 22 or newer, nothing to install). It starts its own throwaway servers and checks permissions, 1x1 privacy, team notes, calendars and backups.

## Run it

**Full Docker deployment guide: [DEPLOY.md](DEPLOY.md)** (setup, HTTPS reverse proxy, updates, backups and restore, troubleshooting).

Quick start:

```sh
git clone <your-repo-url> CrewDesk && cd CrewDesk
mkdir -p data keys && sudo chown 1000:1000 data keys && sudo chmod 700 keys   # keys: the encryption key, kept apart
docker compose build --pull --build-arg PKG_REFRESH="$(date +%F)" && docker compose up -d      # serves on 127.0.0.1:8087
```

or without Docker: `DATA_DIR=./data COOKIE_SECURE=false node server/server.js` (port 8080).

The first visit creates the admin account. Data lives in `data/` (ignored by git): `absence.db`, `images/` and `backups/`.

### Settings (environment)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 8080 | Port inside the container |
| `DATA_DIR` | `/data` | Database and backups |
| `COOKIE_SECURE` | true | Set false only for plain-http testing |
| `TRUST_PROXY` | true | Trust X-Forwarded-* from the reverse proxy |
| `TRUST_PROXY_HOPS` | 1 | How many proxies are in front of CrewDesk (2 with Cloudflare in front of your proxy) |
| `BACKUP_KEEP_DAILY` | 7 | Days of nightly backups to keep |
| `BACKUP_KEEP_WEEKLY` | 4 | Weeks to keep one backup for |
| `BACKUP_KEEP_MONTHLY` | 6 | Months to keep one backup for |
| `TZ` | America/Chicago | Home time zone for calendar times and sync |

See [DEPLOY.md](DEPLOY.md) for the full guide.
