# Deploying with Docker

These steps work on any Linux host with Docker, on arm64 or x86. The image is built from source, so there is nothing to download besides the `node:24-alpine` base image.

## 1. Requirements

- Docker Engine 24+ with the Compose plugin (`docker compose version` should work)
- A domain name and HTTPS in front of the app (a reverse proxy, see step 4). Sign-in cookies are marked *Secure* by default, so plain `http://` only works if you turn that off for testing.

## 2. Get the code

```sh
sudo mkdir -p /srv/apps && cd /srv/apps
sudo git clone <your-repo-url> crewdesk
cd crewdesk
```

(For a private repository, sign in with a GitHub personal access token when Git asks for a password, or clone over SSH.)

## 3. Create the data and keys folders and start it

The app runs as an unprivileged user (uid 1000) inside the container, so both folders must be writable by that user.
`keys` holds the encryption key (see *Encryption* below), kept apart from the data on purpose:

```sh
sudo mkdir -p data keys
sudo chown 1000:1000 data keys && sudo chmod 700 keys
sudo docker compose build --pull --build-arg PKG_REFRESH="$(date +%F)"   # fresh base image and packages (newest ClamAV)
sudo docker compose up -d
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
crewdesk.example.com {
    reverse_proxy 127.0.0.1:8087
}
```

**nginx:**

```nginx
server {
    listen 443 ssl;
    server_name crewdesk.example.com;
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
3. *Users & roles* → create accounts, or leave **Self sign-up** (under *Sign-in options*) on so agents can create their own. Click a person there to reset their password, disable their account or delete it.

### Locked out of every admin account

Managers give their agents temporary passwords, directors their department's agents and managers, and admins everyone, including other admins. Each admin also keeps printed **recovery codes** (Account › Recovery codes): on the sign-in page, **use a recovery code** sets a new password, and can turn off two-step sign-in. Make them right after setup; Home reminds you when two or fewer are left.

As a last resort, with no codes left, recover an admin on the machine CrewDesk runs on:

```sh
sudo docker exec crewdesk node server/recover-admin.js                     # lists the admin accounts
sudo docker exec crewdesk node server/recover-admin.js <username>          # prints a temporary password
sudo docker exec crewdesk node server/recover-admin.js <username> --two-step   # also turns off two-step sign-in
```

It only works for admin accounts, signs that admin out everywhere, turns the account back on if it was turned off, and is recorded in the activity log.

## Updating

```sh
cd /srv/apps/crewdesk
sudo cp data/crewdesk.db "data/before-update-$(date +%F).db"   # optional safety copy
sudo git pull
sudo docker compose build --pull --build-arg PKG_REFRESH="$(date +%F)"   # fresh base image and packages (newest ClamAV)
sudo docker compose up -d
```

Your data in `data/` is never touched by an update.

### Updating an install from before the rename (Absence Tracker)

CrewDesk used to be called Absence Tracker. An install from then has the container, image and Compose service named
`absence-tracker`, often a folder called `/srv/apps/absence-tracker`, and the database in `data/absence.db`.

- **The database renames itself.** On its first start after the update, CrewDesk renames `data/absence.db` to
  `data/crewdesk.db` (and its `-wal`/`-shm` files, if any), and logs `Renamed data/absence.db to data/crewdesk.db`.
  Backups have always held `crewdesk.db`, and a restore takes either name. Nothing else changes, and nothing to do.
- **The container's name changes** to `crewdesk`, because `docker-compose.yml` now says so. Stop the old one first, or
  both will want port 8087:

  ```sh
  cd /srv/apps/absence-tracker
  sudo docker compose down --remove-orphans      # stops the old absence-tracker container (data is kept)
  sudo git pull
  sudo docker compose build --pull --build-arg PKG_REFRESH="$(date +%F)" && sudo docker compose up -d
  sudo docker image rm absence-tracker:latest     # the old image, no longer used
  ```

- **The folder** can keep its old name. To rename it, do it between `down` and `up`
  (`sudo mv /srv/apps/absence-tracker /srv/apps/crewdesk`), and update anything that points at the old path: a
  Dockge or Portainer stack, backup scripts, a reverse proxy that serves files from it.
- **Calendar sync** is unaffected. Synced events keep IDs ending in `@absence-tracker` on purpose: changing them would
  make every calendar app remove and re-add them.

## Backups

- Every night at **2:15 AM** (container time) the app saves a backup folder, `data/backups/YYYY-MM-DD/`, holding `crewdesk.db` (the database) and `images/` (the pictures used in team notes and 1x1s).
- Pictures in backups are hard links to the files in `data/images/`, so each picture is stored on disk only once, however many backups include it.
- **Files** (the module) are in each backup too, under `files/`, as hard links to `data/files/`: an unchanged file costs no extra room, however many backups hold it. A deleted file stays in the backups until the oldest one holding it is pruned (up to 6 months). While files are kept on Nextcloud, only the copies still on this server are in the backups; Nextcloud's own backups cover the rest.
- Kept: the last **7** days, the newest backup of each of the last **4** weeks, and of each of the last **6** months. Older backups from before this layout (`absence-YYYY-MM-DD.db`) age out on the same schedule.
- Before each backup, pictures that haven't been in any post for 7 days are cleaned up, and the database is compacted.
- Admins can see sizes, clean up, optimize pictures and download a backup (a `.tar` with the database and pictures) under *Admin* → **Storage & backups**.
- **Smaller, per-person and per-team copies** live under **Account › Profile › Backup & restore**. Anyone can download their own calendar, notes and absence entries, and import them back (an import only adds what's missing). Managers (and a team's director) can download a whole team: the roster, attendance entries, team notes and the downloader's own 1x1s (a manager's with the team's agents; a director's with the team's manager), pictures included. Directors download their whole department instead: every team, plus their own 1x1s with each team's manager; restoring matches teams by name and creates any that are missing in the department (with their manager, when that account is a manager here). Restoring into a team matches people by username, then by name, and never changes or deletes anything that's there. Admins can't use team backups, since they never see team data.
- The backups live on the same disk as the app. To keep a copy elsewhere, use `rsync -aH data/backups/ <somewhere else>/` (`-H` keeps shared pictures shared).

**Restore a backup:**

```sh
cd /srv/apps/crewdesk
sudo docker compose down
sudo cp data/crewdesk.db data/crewdesk-replaced-$(date +%F).db
sudo cp data/backups/2026-10-20/crewdesk.db data/crewdesk.db
sudo cp -n data/backups/2026-10-20/images/* data/images/ 2>/dev/null   # puts back any pictures removed since
sudo cp -n data/backups/2026-10-20/files/* data/files/ 2>/dev/null     # and any Files contents
sudo rm -f data/crewdesk.db-wal data/crewdesk.db-shm
sudo chown -R 1000:1000 data/crewdesk.db data/images data/files
sudo docker compose up -d
```

From a downloaded `.tar`: unpack it (`tar xf crewdesk-2026-10-20.tar`), then use its `crewdesk.db` and `images/` the same way.

## How big it gets

A crew of 2,000 people with two years of history comes to roughly 300 MB of database plus pictures. The nightly backups keep up to 17 copies (7 daily, 4 weekly, 6 monthly); pictures are shared between copies, so plan on a few GB for `data/` at that size. CrewDesk is light on the disk otherwise: it writes in small pieces and doesn't rewrite anything that hasn't changed.

## Files

Files (a module: team, department and personal folders) keeps each file's contents once in `data/files/`, named by its SHA-256. Limits, blocked file types and per-space sizes are under *Admin* → **Storage & backups** → **Files**.

- **Nextcloud:** under **Where files are kept**, enter the Nextcloud address, a service account's username, an app password (Nextcloud → Settings → Security) and a folder name (default `CrewDesk`). CrewDesk checks it can sign in and make the folder, then moves every file there in the background, checking each copy's size, and keeps its own copies 30 more days. Nextcloud only holds the bytes; folders, names, access, versions and the recycle bin stay in CrewDesk, and nobody should change that folder in Nextcloud. **Move files back to this server** brings everything home, each copy checked by its SHA-256. A Nextcloud on the same machine as CrewDesk needs `FILES_ALLOW_LOCAL: "true"` in `docker-compose.yml`.
- **Virus scanning (optional):** ClamAV comes inside the CrewDesk image. Turn on **Virus scanning** under *Admin* → **Storage & backups** → **Files**. The first time, it downloads its virus definitions (about 300 MB, into `data/clamav/`, from database.clamav.net) and then keeps them current. Uploads wait for the scan; anything flagged is set aside in `data/files-quarantine/` and listed for admins (date, finding and size only). It needs about 1 to 1.5 GB of memory, so leave it off on a machine with less to spare.
- **Website snapshots (for Website builds):** Chromium comes inside the image too. Turn on **Website snapshots** under **Storage & backups** → **Files** and use **Take a test picture**. Its browser only runs while it's taking a picture (about 300 to 500 MB each) and only opens public websites.
- Both helpers run as their own processes inside the CrewDesk container, started and watched by CrewDesk, only while they're on. They make the image about 400 MB bigger; `sudo docker compose build --build-arg EXTRAS=no` builds it without them.

### Off-site copies (Nextcloud)

Under *Admin* → **Storage & backups** → **Backups** → **Off-site copy**, CrewDesk can copy each nightly backup to Nextcloud after it's made: the database and pictures as one `crewdesk-<date>.tar` (the same file **Download a backup** gives), and each file in Files once (`files/<sha256>`), kept by the same 7 days / 4 weeks / 6 months rule. It can use the same Nextcloud Files is connected to, or another one. To restore on a new machine: install CrewDesk, create your admin account, **Import from a backup** with the newest `crewdesk-<date>.tar` from that folder, then **Bring back files** under *Restoring from the off-site copy* (each file is checked by its SHA-256).

### Encryption

Under *Admin* → **Storage & backups** → **Keeping & encryption** → **Encryption**, CrewDesk encrypts what it sends away: Files kept on Nextcloud,
the off-site copies (`crewdesk-<date>.tar.enc`, `files/<sha256>.enc`) and **Download a backup** (a `.tar.enc`). It's off
until an admin turns it on (with their password). Copies already on Nextcloud are converted in the background, each one
read back and checked before the plain one is removed; turning it off turns them back the same way.

It also encrypts Files' contents, pictures and recordings on CrewDesk's own disk (`data/files`, `data/images`) and their
nightly backups. An encrypted copy sits beside where the plain one would be, named `<name>.enc`, so the name always says
which kind it is; CrewDesk reads both. New pictures are written encrypted; new uploads are encrypted within seconds.
What's already there is converted in the background (live copies first, then backups, newest first), each one checked
before the plain one is removed. The database itself stays as it is (encrypt the machine's disk for that).

- **The key** is 32 random bytes in `keys/crewdesk.key` (`/keys` in the container, `KEY_DIR` to change it). It is never
  in the data folder, the database or a backup, so none of those can be opened on their own. CrewDesk refuses to make a
  key inside the data folder, or, in a container, on a folder that isn't its own volume.
- **The recovery key** (`CDK1-…`) is the same key written out. CrewDesk shows it when it makes the key, and again under
  Encryption with the admin's password. Print it or keep it in a password manager, away from the backups. Without the
  key or the recovery key, encrypted copies can't be opened by anyone.
- **Moving or handing over:** give the backup and the recovery key separately. On the new CrewDesk, **Import from a
  backup** asks for the recovery key and saves it in that server's `keys` folder. The new server needs a `keys` volume.
- **If the key goes missing** (the `keys` folder was lost, or a different key is there): Health raises an alert, encrypted
  copies say they can't be opened, nothing new is sent away (it would be sent plain) and nothing is deleted. **Use this
  recovery key** under Encryption puts it back. A key that's replaced is kept beside it as `crewdesk.key.replaced-<time>`.
- The older `data/secret.key` (it encrypts saved passwords for calendars, Nextcloud and single sign-on) stays where it is.

*Admin* → **Health** starts with **Getting CrewDesk set up**, a list for a new owner that ticks itself off (time zone, company holidays, how people sign in, off-site backups, encryption, recovery codes for every admin). Below it, it shows the last backup, the weekly restore check (a throwaway copy of the newest backup is opened and checked), the off-site copy, drive space and the version running.

## Moving to a new machine (or handing the data to someone else)

Everything people use in the app (accounts and passwords, teams, attendance, team notes, 1x1s, calendars, holidays and pictures) moves as one file. Machine settings like the port and time zone stay in `docker-compose.yml` and are set up fresh on the new install.

1. On the current CrewDesk: **Admin › Storage & backups › Download a backup** (top right). You get `crewdesk-YYYY-MM-DD.tar`.
2. On the new machine: install CrewDesk (steps 1 to 4 above), open the site and **create your own admin account** on the welcome page.
3. Go to **Admin › Storage & backups › Backups › Import from a backup**, choose the `.tar` file and enter your password.
4. The app checks the file, swaps the data in and restarts by itself (Docker's `restart: unless-stopped` brings it back in a few seconds).

After the import:
- Your admin account is kept and you stay signed in. If the backup already had an account with your username, your sign-in takes it over.
- Everyone else signs in with their usual username and password. Calendar apps keep syncing with their existing app passwords.
- Admins from the backup are still admins. Check **Users & roles** and change anyone who shouldn't be.
- What the new install had before the import is kept in `data/backups/before-restore-<time>.db`.
- Connected calendars come over, but their saved passwords can't be read on the new machine (the key isn't in the backup): people re-enter their password once under Account.

**Moving the whole data folder instead** keeps everything exactly as it was, including Files, nightly backups, virus definitions and `secret.key` (so connected calendar passwords keep working): stop CrewDesk on the old machine (`docker compose stop`), copy `data/` across with its hard links (`tar -cf` on one side, `tar -xpf` on the other), check the files arrived (for example a `sha256sum` list made before the copy), make the new copy owned by uid 1000 (`chown -R 1000:1000 data`), then install and start CrewDesk next to it. Keep the old machine's copy, stopped, until the new one is working.

If a reverse proxy sits in front of CrewDesk and the upload fails with "too large", raise the proxy's upload size limit for the import, or copy the files by hand as shown under **Restore a backup** above.

## Connected calendars (CalDAV)

Anyone can show their own calendars from another CalDAV server in CrewDesk, read-only (Calendar, Home timeline and "Up next"): a work calendar, Nextcloud, iCloud, Fastmail, Radicale and so on.

1. **Account › Calendars › Connected calendars**: enter the calendar server's address, username and password (an app password where the provider offers one), then pick the calendars to show and their colors.
2. CrewDesk reads each calendar every 15 minutes, from a month back to six months ahead. Only that person sees the events. Nothing is ever written to the other calendar.

Things to know:
- **The CrewDesk server must be able to reach the calendar server.** A calendar on a company intranet works only when CrewDesk runs inside that network.
- **Addresses that point back at the CrewDesk server itself** (localhost, 127.x, link-local) are refused, so the feature can't be used to probe the server's own services. Home and office network addresses (192.168.x, 10.x) are allowed. Set `CALDAV_ALLOW_LOCAL: "true"` only if you run a calendar server on the same machine.
- **Passwords** are stored encrypted with a key kept in `data/secret.key` (created automatically, never included in backups). After moving to a new machine, people re-enter their password once (Account shows an "Update password" button), or copy `data/secret.key` across, or set the same `CALDAV_SECRET_KEY` on both.
- **Internal certificates:** if a calendar server uses a certificate from a company's own certificate authority, give Node that CA: save it (PEM) next to `docker-compose.yml`, mount it, and set `NODE_EXTRA_CA_CERTS` (see the commented lines in `docker-compose.yml`).
- Microsoft Exchange/Outlook doesn't offer CalDAV. Google Calendar's CalDAV needs Google sign-in (OAuth), which isn't supported.

## Single sign-on (Keycloak)

People can sign in with the company's Keycloak (or any OpenID Connect provider) as well as with their password. Password sign-in keeps working for everyone, and roles, teams and departments are still managed in CrewDesk.

1. **In Keycloak**, in the realm people sign in to, go to **Clients › Create client**:
   - Client type **OpenID Connect**, Client ID for example `crewdesk`.
   - Turn on **Client authentication**; keep **Standard flow** on (the other flows can be off).
   - **Valid redirect URIs:** `https://<your CrewDesk address>/auth/callback`
   - **Web origins:** `https://<your CrewDesk address>`
   - **Valid post logout redirect URIs:** `https://<your CrewDesk address>/` (only needed for the sign-out switch below)
   - Copy the **Client secret** from the client's **Credentials** tab.
   A shared company client with no secret (a public client) works too: skip this step, and leave the secret blank in step 2. Its allowed redirect addresses must include the one above.
2. **In CrewDesk**, as an admin: **Users & roles › Sign-in options › Single sign-on**. Enter the issuer address (`https://<keycloak>/realms/<realm>`), the client ID and secret, and optionally the button text, then **Turn on single sign-on**. The card shows the exact addresses to paste into Keycloak.

What happens when someone signs in this way:
- **The first time**, CrewDesk asks whether they already have an account. Nothing is matched by name. If they do, they sign in to it once with their CrewDesk username and password (and two-step code), which links the two. If they don't, they get a new **agent** account with no team, which shows up under unassigned people for a manager to add. Anyone who can sign in to the Keycloak client can get one.
- Admins link the same way, or from **Account › Sign-in & security › Single sign-on** while signed in. **Sign-in options › Who's linked** lists everyone linked, with **Unlink**.
- Accounts made by single sign-on have no password. People can set one under Account, or an admin can reset it, so they can still sign in if Keycloak is down.
- Signing out of CrewDesk leaves them signed in to Keycloak. To sign them out there too, tick **Signing out of CrewDesk also signs the person out of Keycloak** on the card. Leave it off when Keycloak signs people in to other company sites, or they are signed out of all of them.
- Keycloak handles its own two-step sign-in; CrewDesk's two-step codes apply to password sign-ins.
- **When someone leaves**, turning them off in Keycloak doesn't reach CrewDesk, and their CrewDesk password (if they have one) still works. **Health › Single sign-on** lists linked accounts that haven't signed in through Keycloak for 30 days; turn off the ones for people who left under **Users & roles**.

Things to know:
- **Both the browser and the CrewDesk server must reach Keycloak.** The browser is sent to Keycloak to sign in, and the server talks to Keycloak directly to finish the sign-in. With an internal certificate, set `NODE_EXTRA_CA_CERTS` as for connected calendars.
- **CrewDesk works out its own address** from the request (through the reverse proxy's `X-Forwarded-*` headers). If the redirect address shown in the card is wrong, set `PUBLIC_URL` (for example `https://crewdesk.example.com`).
- The client secret is encrypted with `data/secret.key`, like calendar passwords. After a move to a new machine, an admin enters it again (unless `secret.key` or `CALDAV_SECRET_KEY` moves too).
- Failed SSO sign-ins are recorded in the admin's activity log with the reason.

## Settings

Most settings live in CrewDesk itself: an admin sets the time zone, CrewDesk's address, the number of proxies in front, how many backups to keep and any company certificates under **Health › Server settings**. A host only has to give `PORT` and `DATA_DIR`, and both have defaults.

The variables below still work. One that is set here wins, and its field under Server settings is locked. Set these under `environment:` in `docker-compose.yml`:

| Variable | Default | Meaning |
|---|---|---|
| `COOKIE_SECURE` | `true` | Keep `true` behind HTTPS. Set `"false"` only for local plain-http testing. |
| `TRUST_PROXY` | `true` | Trust `X-Forwarded-*` headers from your reverse proxy. Set `"false"` if the app is exposed directly. |
| `TRUST_PROXY_HOPS` | `1` | How many proxies sit in front of CrewDesk. It takes each caller's address from that many places back in `X-Forwarded-For`, so a caller can't choose their own. Use `2` when, say, Cloudflare is in front of your proxy. |
| `BACKUP_KEEP_DAILY` | `7` | Days of nightly backups to keep. |
| `BACKUP_KEEP_WEEKLY` | `4` | Weeks to keep one backup for. |
| `BACKUP_KEEP_MONTHLY` | `6` | Months to keep one backup for. |
| `PORT` | `8080` | Port inside the container (change the `ports:` mapping instead). |
| `DATA_DIR` | `/data` | Where the database lives inside the container. |
| `KEY_DIR` | `keys` next to the data folder (`/keys` in the container) | Where the encryption key lives. Keep it off the data disk's backups; see *Encryption*. |
| `CALDAV_SECRET_KEY` | (key file) | Optional: 64 hex characters used to encrypt saved calendar passwords and the single sign-on client secret instead of `data/secret.key`. |
| `NODE_EXTRA_CA_CERTS` | (none) | Optional: path to a PEM file with a company's certificate authority, for an internal calendar or Keycloak server. |
| `CALDAV_ALLOW_LOCAL` | `false` | Allow connected calendars on this same machine (localhost). |
| `PUBLIC_URL` | (from the request) | Optional: the address people use, for example `https://crewdesk.example.com`. Only needed if single sign-on shows the wrong return address. |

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
| Locked out of the only admin account | Use one of your recovery codes on the sign-in page (**use a recovery code**). No codes? Run `node server/recover-admin.js <username>` in the container for a temporary password; see *Locked out of every admin account*. Accounts unlock on their own 15 minutes after 5 wrong passwords. |

## Running on Kubernetes

`deploy/k8s/crewdesk.yaml` runs CrewDesk as one copy with its own lasting disk (a StatefulSet with `replicas: 1`, a Service and an Ingress), plus a small volume of its own for the encryption key. If its node fails, Kubernetes starts it on another node with the same disk. It must never run as two copies at once. `deploy/k8s/README.md` has the steps and what the cluster has to provide.

CrewDesk stops cleanly when asked (`docker stop`, an update): it stops taking requests, closes the database and exits.

## Running without Docker

Node.js 24 or newer, no `npm install` needed:

```sh
DATA_DIR=./data COOKIE_SECURE=false node server/server.js    # http://localhost:8080
```

Hosts that build from source instead of Docker find the start command in `package.json` (`npm start`) and `Procfile`.
Both only start the server; there is still nothing to install. Such a host must keep `DATA_DIR` on a disk that
survives a redeploy, or everything is lost each time.


### Backup integrity inventory

New **Download a backup** archives include `manifest.json` alongside `crewdesk.db`, pictures and locally stored file bytes. It records the backup format version, application version, creation time, record counts, and each included payload's byte size and SHA-256 checksum. Import verifies the entire inventory before installing archive payloads and rejects missing, changed, duplicate or unlisted files. These checks detect damage; the manifest is not a digital signature. Older tar archives and bare databases remain supported. Legacy content-addressed attachments are checked against their names when possible.

The inventory explicitly states that the encryption key is **not included**, and counts files stored only on Nextcloud. Keep the existing `secret.key` or `CALDAV_SECRET_KEY` separately if saved calendar, SSO, storage and off-site credentials need to survive a move. Remote-only file bytes still require the original Nextcloud storage or a separate copy. Nightly/off-site archives retain their existing format; the new manifest currently accompanies the on-demand download.

The Health restore check now checks the size and SHA-256 of locally referenced files and pictures against the snapshot's database, where that metadata is available. It reports counts and generic problems, never file names, content or people. Hashing streams bytes asynchronously so other requests can run. A successful check does not verify remote-only Nextcloud file bytes.
