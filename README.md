# LocalMail

[![Docker Hub](https://img.shields.io/docker/pulls/jahuuk/localmail-app?logo=docker&label=Docker%20Hub)](https://hub.docker.com/r/jahuuk/localmail-app)

A self-hosted email client in the style of Gmail, for your home network. It brings all your email accounts into one inbox that you open in a browser or install on your phone, and keeps the mail on your own machine.

![The inbox, with mail from three accounts](readmescreenshots/image1.png)

## How it works

LocalMail runs as one Docker container. It collects mail from your existing accounts over POP3 or IMAP, sends through their SMTP servers, and stores everything as files in one data folder, so there is no database to run. Each person who signs in has their own mailbox, accounts and settings.

## Features

- **Reading:** conversations, full search, labels, folders, dark mode, and previews of images and PDFs
- **Writing:** rich text, attachments, drafts, a signature for each account, scheduled sending, and undo send
- **Staying on top of it:** snooze, reminders when nobody replies, rules that sort mail as it arrives, and a warning when an account stops collecting
- **Privacy:** tracking pixels are blocked, and pictures are saved when mail arrives, so opening an email doesn't tell the sender
- **On your phone:** a mobile layout with swipe actions, installable on Android and iPhone with new-mail notifications ([setup](deploy/phone.md), needs HTTPS)
- **Looking after it:** backups to a file, Amazon S3, Azure or Google Cloud that your password can open on a new server, 30 days of activity logs, and an admin page for managing users

![A conversation with an attachment](readmescreenshots/image2.png)

<p>
  <img src="readmescreenshots/image3.png" width="260" alt="The inbox on a phone">
  <img src="readmescreenshots/image4.png" width="260" alt="The inbox on a phone in dark mode">
</p>

## Quick Start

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

Your mail and settings are in the `localmail_data` volume, so they survive updates and restarts.

**Using Portainer?** See [deploy/README.md](deploy/README.md) for a stack that updates itself when a new version is published.

**Building it yourself?** Clone this repository, replace the `ENCRYPTION_KEY` and `ADMIN_PASSWORD` placeholders in `docker-compose.yml`, and run `docker compose up -d --build`.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `5000` | HTTP port the server listens on |
| `ENCRYPTION_KEY` | Auto-generated | 64-character hex string that encrypts emails and saved passwords. Stored in `data/.encryption-key` if not provided. |
| `SESSION_SECRET` | Auto-generated | Signs the login cookies. Stored in `data/.session-secret` if not provided. Changing it signs everyone out. |
| `ADMIN_USERNAME` | — | Username for the admin account created on first boot. Ignored if users already exist. |
| `ADMIN_PASSWORD` | — | Password for the admin account created on first boot. Ignored if users already exist. |

## Security

LocalMail is meant for a home network or a VPN such as Tailscale. **Don't put it on the public internet:** anyone who can open the page can create an account. It serves plain HTTP, so use Tailscale or a reverse proxy such as Caddy if you want HTTPS.

Emails and the passwords for your mail accounts and cloud backups are encrypted on disk (AES-256), and sign-in passwords are hashed with bcrypt. Attachments, saved pictures and settings are not encrypted, so protect the data folder and your backups.

## Backups

Download or restore a backup under Settings, Backup, or schedule one to cloud storage there.

- **Turn on "Open backups with your password"** there. If you lose the server, install LocalMail on a new one, restore a backup and enter the password you had when it was made. Keep your backups somewhere other than that server.
- Otherwise, **keep a separate copy of your `ENCRYPTION_KEY`** (or `data/.encryption-key`). Backups made without the option above can't be restored without it.
- A restore replaces your current mailbox straight away. The old one is kept in `data/before-restore/` until the next restore.
- Unsent and scheduled emails in a backup are held for you to check, as they may already have been sent.

## License

MIT
