# CrewDesk

A small self-hosted web app for a support crew: attendance tracking, team notes and private 1x1s, schedules and team
status, files, chat, and a personal calendar for everyone. One Node.js process and one SQLite database, run in Docker.
(It started out as "Absence Tracker"; a few internal identifiers still carry that name, and DEPLOY.md says where.)

## Where to start

| You want to… | Read |
|---|---|
| Install it, update it, back it up, move it | [DEPLOY.md](DEPLOY.md) (the one-page version: [SETUP.txt](SETUP.txt)) |
| Change the code (people or AI assistants) | [AGENTS.md](AGENTS.md): the house rules, including privacy rules that must not be weakened |
| Understand how it's built | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): files, request flow, who can see what, data model |
| Know why something is the way it is | [docs/DECISIONS.md](docs/DECISIONS.md): product and privacy decisions, and ideas turned down |
| Learn how to use a feature | The **User guide** in the app's sidebar: one topic per feature, shown by role |

## Roles

- **Agent:** their own attendance, schedule, status, 1x1s with their manager, and everything their team shares.
- **Manager:** their teams (and teams shared with them): attendance, team notes, 1x1s, schedules, modules.
- **Director** (optional): a department's teams; reads every team and 1x1 in it, creates teams, moves agents.
- **Admin:** the back end only (accounts, teams, holidays, storage, backups, health, activity log). Admins never see
  attendance, notes, 1x1s, chats, files' contents or anything else a team keeps. That's a rule, not a setting.

## Features

**Attendance** (a tracker, not a request/approval system), on a rolling six-month window:
- Absent % = hours missed ÷ (hours scheduled − pre-planned); the "true" number (missed ÷ scheduled) is one click away.
  Only entries up to today count. An agent also sees a **Projected** % on their own record: where it will stand on the
  last day with time logged ahead, with the window as it will be then (managers and directors don't see it).
  Levels: under 4% green, 4% yellow, 5% orange, 6% critical (the company's admins can move these lines).
- A person's record with history and restore, a six-month trend, "when you'll be back under 6% / 4%", what-if,
  bulk entry, and the company's Time Off Requests file imported per agent or per team.
- Team overview, monthly report (print and CSV), PTO limits and a Department time off calendar (pre-planned only).

**Notes and 1x1s**
- Team notes: one rich page per team per day (tables, charts, pictures, @mentions, reactions, Seen by, reminders,
  search, print, import from Word, Save as draft). Department notes and Leadership notes work the same way.
- 1x1s: private notes between a manager and one agent (the agent adds what they want to talk about and a response to each 1x1), with follow-ups, CARE reviews (a department rubric; the
  call, email, chat, ticket or website attached, and the agent can be asked to score it first) and a 1x1 prep view for the manager. The director reads them; nobody else does.
- Every kind of note keeps earlier versions (restore with Undo) and can hold to-do lists; 1x1s have a rhythm
  (every week, two weeks or month) that drives what's due.
- Manager shadow: a manager lets an agent help with chosen parts of the job; everything a shadow writes is labeled.

**Team tools** (modules a manager turns on per team): Team status, Schedules, Today, Website builds, Agent metrics
and My metrics, Shared notes, Department files, Games (16 multiplayer games, rooms in memory only). Also always on:
Messages (chat, kept 30 days), Bulletin (announcements with an optional knowledge check, polls, quick links and Cards, onboarding checklists), Files, the Crosstrain
Matrix (for a department's leads), Team pulse (a manager asks how the team's week felt; answers never show who wrote them), Your year in CrewDesk (in January, each person's own look back at the year, once), Commitments (what an agent told a customer they'd do, with a ticket number, a due time and an optional alert), Team tasks (one-off jobs a manager gives someone on the team, on the Today board)
and the Outage board (a department module).

**Personal:** a private calendar (month, week, list and year views, company paydays, meeting links, drag to move, your shifts and commitments shown on it, invites, notes for events) and notes planner with recurring events and alerts, Checklists, two-way CalDAV sync
with calendar apps, break cards (including a desk pet that roams your pages and anonymous glitter bombs) and an optional Weather card (the National Weather Service, fetched by each browser; a warning where an agent is shows on their leads' Today board) on Home, and a backup of your own things. Around
major holidays, small Holiday touches (a hat on the logo, a little decoration in the sidebar and on Home) follow the
holidays of each person's time zone.

**Running it:** individual sign-ins with optional two-step codes or single sign-on (Keycloak or any OpenID Connect
provider), self sign-up, nightly backups kept 7 days / 4 weeks / 6 months with a weekly restore check, optional
off-site copies on Nextcloud, optional encryption of files and backups at rest, virus scanning for Files (ClamAV),
website snapshots (Chromium), a Health page with server load and a set-up list that ticks itself off, and one page
listing what CrewDesk keeps and for how long. Everything is in the image; nothing calls out to
third-party services unless an admin sets it up.

## Tech

Plain **Node.js 24** with **no npm dependencies**: `node:http`, `node:crypto` and `node:sqlite`. The front end is
vanilla JavaScript split into `server/public/app*.js` plus a few wrapped modules, with no build step and a strict
Content Security Policy (no inline scripts, no CDNs). The database upgrades itself in place on start. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the file-by-file map.

## Run it

Docker (the full guide is [DEPLOY.md](DEPLOY.md)):

```sh
git clone <your-repo-url> crewdesk && cd crewdesk
mkdir -p data keys && sudo chown 1000:1000 data keys && sudo chmod 700 keys   # keys: the encryption key, kept apart
docker compose build --pull --build-arg PKG_REFRESH="$(date +%F)" && docker compose up -d   # serves on 127.0.0.1:8087
```

Without Docker, for trying it out: `DATA_DIR=./data COOKIE_SECURE=false node server/server.js` (port 8080).

The first visit creates the admin account. Everything CrewDesk keeps is in `data/` (never committed): the database
`crewdesk.db`, `images/`, `files/` and `backups/`. Settings are environment variables or, for most of them, Admin ›
Health › Server settings; DEPLOY.md lists them.

## Tests

```sh
node --test
```

From the project folder, with Node 24 and nothing to install. The suite starts its own throwaway servers on a fixed
clock (10am Chicago time) and checks permissions and privacy rules, attendance math, notes, calendars, backups,
upgrades from older databases, and the games. A full run takes about 12 minutes. `scripts/test-year.js` reruns it as
if it were each coming day, to catch date-dependent tests.

`scripts/browser-check.js` opens every page in a real browser as an admin, a manager, an agent and a director, and fails
if any page shows an error. It needs Playwright (`npm install --no-save playwright && npx playwright install chromium`),
which the app itself never uses.

GitHub runs all of this by itself (`.github/workflows/tests.yml`, under the repository's **Actions** tab): the suite and
the browser check on every push, and the coming year's tricky days every Sunday (or any time with **Run workflow**).
