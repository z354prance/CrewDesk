# Deploying with Docker

These steps work on any Linux host with Docker, on arm64 (e.g. Raspberry Pi) or x86. The image is built from source, so there is nothing to download besides the `node:24-alpine` base image.

## 1. Requirements

- Docker Engine 24+ with the Compose plugin (`docker compose version` should work)
- A domain name and HTTPS in front of the app (a reverse proxy, see step 4). Sign-in cookies are marked *Secure* by default, so plain `http://` only works if you turn that off for testing.

## 2. Get the code

```sh
sudo mkdir -p /srv/apps && cd /srv/apps
sudo git clone https://github.com/z354prance/absence-tracker.git
cd absence-tracker
```

(For a private repository, sign in with a GitHub personal access token when Git asks for a password, or clone over SSH.)

## 3. Create the data folder and start it

The app runs as an unprivileged user (uid 1000) inside the container, so the data folder must be writable by that user:

```sh
sudo mkdir -p data
sudo chown 1000:1000 data
sudo docker compose up -d --build
```

Check it:

```sh
curl http://127.0.0.1:8087/healthz          # → ok
sudo docker compose ps                       # STATUS should become "healthy"
sudo docker compose logs --tail 20
```

By default the app listens on **127.0.0.1:8087** only, so it is not reachable from other machines until you put a reverse proxy in front of it. To change the port, edit the `ports:` line in `docker-compose.yml` (for example `"127.0.0.1:9000:8080"`).

## 4. Put HTTPS in front of it

Point your reverse proxy at `http://127.0.0.1:8087`. The app reads `X-Forwarded-For` and `X-Forwarded-Host`, so pass the original host through.

**Caddy** (gets certificates automatically):

```
absence.example.com {
    reverse_proxy 127.0.0.1:8087
}
```

**nginx:**

```nginx
server {
    listen 443 ssl;
    server_name absence.example.com;
    # ssl_certificate / ssl_certificate_key ...

    location / {
        proxy_pass http://127.0.0.1:8087;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```

**Other proxies or tunnels** (Traefik, Cloudflare Tunnel, etc.): forward your domain to `http://127.0.0.1:8087` and keep the original `Host` header.

## 5. First sign-in

Open the site right away: **the first visitor creates the admin account**. Then:

1. *Teams & access* → **New team** (optional — people can track without a team).
2. *Home* → **Import** to bring in a CSV export or a backup from the older single-file tracker.
3. *Users & roles* → create accounts, or leave **Self sign-up** on so agents can create their own.

## Updating

```sh
cd /srv/apps/absence-tracker
sudo cp data/absence.db "data/before-update-$(date +%F).db"   # optional safety copy
sudo git pull
sudo docker compose up -d --build
```

Your data in `data/` is never touched by an update.

## Backups

- Every night at **2:15 AM** (container time) the app saves a backup folder, `data/backups/YYYY-MM-DD/`, holding `crewdesk.db` (the database) and `images/` (the pictures used in team notes and 1x1s).
- Pictures in backups are hard links to the files in `data/images/`, so each picture is stored on disk only once, however many backups include it.
- Kept: the last **7** days, the newest backup of each of the last **4** weeks, and of each of the last **6** months. Older backups from before this layout (`absence-YYYY-MM-DD.db`) age out on the same schedule.
- Before each backup, pictures that haven't been in any post for 7 days are cleaned up, and the database is compacted.
- Admins can see sizes, clean up, optimize pictures and download a backup (a `.tar` with the database and pictures) under *Admin* → **Storage & backups**.
- The backups live on the same disk as the app. To keep a copy elsewhere, use `rsync -aH data/backups/ <somewhere else>/` (`-H` keeps shared pictures shared).

**Restore a backup:**

```sh
cd /srv/apps/absence-tracker
sudo docker compose down
sudo cp data/absence.db data/absence-replaced-$(date +%F).db
sudo cp data/backups/2026-10-20/crewdesk.db data/absence.db
sudo cp -n data/backups/2026-10-20/images/* data/images/ 2>/dev/null   # puts back any pictures removed since
sudo rm -f data/absence.db-wal data/absence.db-shm
sudo chown -R 1000:1000 data/absence.db data/images
sudo docker compose up -d
```

From a downloaded `.tar`: unpack it (`tar xf crewdesk-2026-10-20.tar`), then use its `crewdesk.db` and `images/` the same way.

## Settings

Set these under `environment:` in `docker-compose.yml`:

| Variable | Default | Meaning |
|---|---|---|
| `COOKIE_SECURE` | `true` | Keep `true` behind HTTPS. Set `"false"` only for local plain-http testing. |
| `TRUST_PROXY` | `true` | Trust `X-Forwarded-*` headers from your reverse proxy. Set `"false"` if the app is exposed directly. |
| `BACKUP_KEEP_DAILY` | `7` | Days of nightly backups to keep. |
| `BACKUP_KEEP_WEEKLY` | `4` | Weeks to keep one backup for. |
| `BACKUP_KEEP_MONTHLY` | `6` | Months to keep one backup for. |
| `PORT` | `8080` | Port inside the container (change the `ports:` mapping instead). |
| `DATA_DIR` | `/data` | Where the database lives inside the container. |

The container uses the host's time zone (`/etc/localtime` is mounted read-only), which decides what "today" is and when the nightly backup runs.

## Everyday commands

```sh
sudo docker compose logs -f          # watch the log
sudo docker compose restart          # restart
sudo docker compose down             # stop
sudo docker compose up -d            # start again
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| Container restarts, log says it can't open the database | `data/` isn't writable by uid 1000: `sudo chown -R 1000:1000 data` |
| Signing in does nothing / you're sent back to the sign-in page | You're on plain `http://` with `COOKIE_SECURE=true`. Use HTTPS, or set it to `"false"` for testing. |
| Saving shows "Bad request origin" | The proxy changes the `Host` header. Pass it through (`proxy_set_header Host $host;`) or send `X-Forwarded-Host`. |
| 502 from the proxy | The app isn't running or the proxy points at the wrong host/port. `curl http://127.0.0.1:8087/healthz` on the server should print `ok`. |
| Locked out of the only admin account | Restore a backup, or ask another admin to reset your password. Accounts unlock on their own 15 minutes after 5 wrong passwords. |

## Running without Docker

Node.js 24 or newer, no `npm install` needed:

```sh
DATA_DIR=./data COOKIE_SECURE=false node server/server.js    # http://localhost:8080
```
