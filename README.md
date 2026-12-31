# LocalMail

[![Docker Hub](https://img.shields.io/docker/pulls/jahuuk/localmail-app?logo=docker&label=Docker%20Hub)](https://hub.docker.com/r/jahuuk/localmail-app)

A self-hosted, Gmail-inspired email client. Connect your existing email accounts via POP3, IMAP, and SMTP — read, send, and organise your mail through a familiar web interface, without relying on any third-party cloud service. Your data never leaves your machine.

![LoginScreenshot](https://github.com/JahuUK/localmail-client/blob/main/readmescreenshots/image1.png?raw=true)

---

## Features

- **Multi-account** — Connect unlimited POP3/IMAP/SMTP accounts (Gmail, Outlook, ProtonMail Bridge, self-hosted, etc.)
- **Signatures** — A default signature, plus an optional one per account that follows the From address
- **Gmail-style UI** — Folders, labels, starring, multi-select, bulk actions, drag-and-drop, dark mode
- **Rich HTML emails** — Safely rendered HTML with inline images, plus plain text toggle
- **Compose** — Rich text editor with CC/BCC, attachments, image paste, contact autocomplete, auto-save drafts (files included), and undo send
- **Multi-user** — Each user gets their own isolated mailbox, accounts, labels, and settings
- **Admin panel** — Manage users, reset passwords, oversee the instance
- **Email rules** — Automatically move, label, star, or mark emails on arrival
- **Custom folders** — Create folders with colour coding alongside the standard set
- **Auto-fetch** — Scheduled polling per account (5–60 min intervals)
- **Phone app and notifications** — Install it on Android or iPhone and hear about new mail, without email contents passing through Google or Apple ([setup](deploy/phone.md); needs HTTPS)
- **Backup** — Local file download/restore and scheduled cloud backup (Amazon S3, Azure Blob, Google Cloud Storage)
- **Activity logs** — Built-in log viewer for fetch, send, backup, and error events
- **Export and print** — Download any email as a .eml file or print with a clean layout
- **Attachment previews** — Images with lightbox, inline PDF viewer, standard download for other types
- **Mobile View** - Mobile device view available similar for mobile devices that can connect to the container (via. VPN or otherwise)

![MainUI](https://github.com/JahuUK/localmail-client/blob/main/readmescreenshots/image2.png?raw=true)

![General Settings](https://github.com/JahuUK/localmail-client/blob/main/readmescreenshots/image3.png?raw=true)

![Account Settings](https://github.com/JahuUK/localmail-client/blob/main/readmescreenshots/image4.png?raw=true)

### Security

- User passwords hashed with **bcrypt**
- All emails **encrypted at rest** with AES-256-CBC
- Mail account credentials (POP3/IMAP/SMTP passwords) **encrypted at rest**
- Cloud backup credentials **encrypted at rest**
- Deleted message IDs tracked to prevent re-import after permanent deletion
- Session-based authentication; sessions invalidated on logout
- **Remember me** keeps you signed in until you have been away for 30 days, including across restarts and updates

---

## Quick Start

### Docker (Recommended)

The easiest way to get started — no build step required. The image is published on Docker Hub at [`jahuuk/localmail-app`](https://hub.docker.com/r/jahuuk/localmail-app).

**1. Create a `docker-compose.yml`**

```yaml
services:
  localmail:
    image: jahuuk/localmail-app:latest
    container_name: localmail
    ports:
      - "5000:5000"
    volumes:
      - localmail_data:/app/data ## Create your persistent volume to ensure user settings and emails remain after a restart/redeploy
    environment:
      - ENCRYPTION_KEY= ## REPLACE_WITH_OUTPUT_OF__openssl_rand_-hex_32
      - ADMIN_USERNAME=admin
      - ADMIN_PASSWORD= ## REPLACE_WITH_A_STRONG_PASSWORD
    restart: unless-stopped

volumes:
  localmail_data:
```

Replace the `ENCRYPTION_KEY` and `ADMIN_PASSWORD` values before starting. Generate a key with:

```bash
openssl rand -hex 32
```

**2. Start**

```bash
docker compose up -d
```

Open `http://localhost:5000`. Log in with the admin credentials you set above.

**3. Update to a new version**

```bash
docker compose pull
docker compose up -d
```

Data is stored in a Docker named volume (`localmail_data`) — fully self-contained inside Docker. All emails, settings, and account passwords survive updates and container restarts automatically.

**Using Portainer?** See [deploy/README.md](deploy/README.md) for a stack that updates itself when a new version is published.

---

### Docker (Build from Source)

If you want to build the image yourself from this repository:

```bash
git clone <your-repo-url> localmail
cd localmail
docker compose up -d --build
```

Open `docker-compose.yml` and replace the `ENCRYPTION_KEY` and `ADMIN_PASSWORD` placeholders before starting.

---

## HTTPS & Reverse Proxy

LocalMail runs on plain HTTP. For secure access put it behind a reverse proxy - and do not make this a public facing app as the admin portal is now fantastically mature as of yet. This is meant for personal/homelab use. I would recommend Caddy for ease of use.

---

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `5000` | HTTP port the server listens on |
| `ENCRYPTION_KEY` | Auto-generated | **64-character hex string** used for AES-256 encryption of emails and credentials. Generate with `openssl rand -hex 32`. Stored in `data/.encryption-key` if not provided via environment. |
| `SESSION_SECRET` | Auto-generated | Signs the login cookies. Stored in `data/.session-secret` if not provided. Changing it signs everyone out. |
| `ADMIN_USERNAME` | — | Username for the admin account created on first boot. Ignored if users already exist. |
| `ADMIN_PASSWORD` | — | Password for the admin account created on first boot. Ignored if users already exist. |

---

## Data Storage

Everything lives in the `data/` directory — no external database required:

```
data/
  users.json                       # User accounts (bcrypt-hashed passwords)
  .encryption-key                  # Auto-generated key (if ENCRYPTION_KEY env not set)
  .session-secret                  # Auto-generated login cookie secret (if SESSION_SECRET env not set)
  sessions.json                    # Who is signed in; safe to delete, but everyone must sign in again
  users/<user-id>/
    storage.json                   # Accounts, labels, settings, email rules, backup config
    emails/<email-id>.json         # Encrypted email files (AES-256-CBC)
    attachments/<email-id>/        # Attachment files per email
```

---

## Backup & Recovery

### Local backup (built-in)

Settings → Backup → **Download Backup** produces a `.zip` of your entire `data/` directory for your user. Restore by uploading that same file from the same panel.

### What a restore does

- It takes effect immediately, and works on a fresh install too, as long as that install uses the same `ENCRYPTION_KEY`. A backup made with a different key is refused and nothing is changed.
- The data it replaces is kept in `data/before-restore/<user id>/` until the next restore. Delete that folder if you need the space.
- Unsent and scheduled emails in the backup are held for you to check, because they may already have been sent.

### Cloud backup (built-in)

Settings → Backup → Cloud Backup supports Amazon S3, Azure Blob Storage, and Google Cloud Storage. Set a schedule (daily/weekly/monthly) or trigger manually. Backup history and one-click restore are available from the same panel. All cloud credentials are encrypted at rest.

**Critical:** Always back up your `ENCRYPTION_KEY` (or `data/.encryption-key`) separately from your data. Without it, encrypted emails and account passwords cannot be decrypted.

---

## Docker Hub

The official image is published at [`jahuuk/localmail-app`](https://hub.docker.com/r/jahuuk/localmail-app).

---

## License

MIT
