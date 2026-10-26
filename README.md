# Absence Tracker

A small self-hosted web app for tracking attendance on a rolling six-month window.

- **Absent %** = hours missed ÷ (hours scheduled − pre-planned), the reported number; the "true" number (missed ÷ scheduled) is one click away.
- Scheduled hours = weeks × days × hours, minus company holiday hours in the window.
- Levels: under 4% green, 4% yellow, 5% orange, **6% critical (red)**.

## Features

- Individual logins (username + password, optional two-step codes with backup codes); agents can create their own account.
- Roles: **agent** (own record), **manager** (own teams + teams shared with them), **admin** (everything).
- Teams are optional: people can track on their own; managers add them to a team when needed.
- Per-person page: entries, history with restore, 6-month trend chart, "when you'll be under 6% / 4%" outlook, what-if preview, date-range (bulk) entry.
- Paycom timesheet import: read a Web Time Sheet printed to PDF (or pasted) in the browser, review, then add; PTO is marked Absent or Pre-planned per day.
- Manager dashboard: At risk / Critical counts, needs-attention list, monthly report (print + CSV), bulk settings editor.
- Admin: users & roles, teams & sharing (with end dates), delete teams, merge duplicate records, company holidays, activity log, database download.
- Nightly database backup at 2:15 AM, kept 30 days.
- **Planner** (sidebar, everyone): a private calendar and notes for each sign-in. Repeating events (daily / weekly / monthly / yearly, every N, chosen weekdays, end date; edit one day or the whole series), up to 5 alerts per event with their own sound and optional pop-up notifications, a note per day, Markdown notes with search, pinning and checklists. Your own absences and company holidays show on the calendar read-only. Managers and admins can't see anyone else's planner in the app (it isn't in the activity log), but it is part of the database file admins can download.
- **Categories**: Calendar > *Categories…* (name + color, show/hide on the calendar). Each category is its own calendar in calendar apps; a calendar made or renamed in the app becomes or updates a category. Daily repeats can skip weekdays (e.g. Monday to Friday only).
- **Calendar app sync (CalDAV)**: Calendar > *Connect a calendar app* makes a separate app password. Server address `https://<your site>/dav/` (apps find it from the site address too). Planner syncs both ways; Absences and Company holidays are read-only. Not supported from calendar apps: repeats like “2nd Tuesday of the month”, extra one-off dates in a series, and several-day events that repeat (the app shows an error instead of saving).

## Tech

Plain Node.js 24 with **no npm dependencies** — built-in `node:http`, `node:crypto`, and `node:sqlite`. Front end is one vanilla JS file with a strict Content Security Policy.

```
server/server.js        API, auth, database
server/public/          app.js, app.css, index.html, logos
Dockerfile, docker-compose.yml
branding/               logo SVGs
```

## Run it

**Full Docker deployment guide: [DEPLOY.md](DEPLOY.md)** (setup, HTTPS reverse proxy, updates, backups and restore, troubleshooting).

Quick start:

```sh
git clone https://github.com/z354prance/absence-tracker.git && cd absence-tracker
mkdir -p data && sudo chown 1000:1000 data
docker compose up -d --build      # serves on 127.0.0.1:8087
```

or without Docker: `DATA_DIR=./data COOKIE_SECURE=false node server/server.js` (port 8080).

The first visit creates the admin account. Data lives in `data/absence.db` (ignored by git).

### Settings (environment)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 8080 | Port inside the container |
| `DATA_DIR` | `/data` | Database and backups |
| `COOKIE_SECURE` | true | Set false only for plain-http testing |
| `TRUST_PROXY` | true | Trust X-Forwarded-* from the reverse proxy |
| `BACKUP_KEEP_DAYS` | 30 | Nightly backups to keep |

See [DEPLOY.md](DEPLOY.md) for the full guide.
