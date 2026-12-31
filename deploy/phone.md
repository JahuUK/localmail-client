# LocalMail on your phone, with notifications

Installing LocalMail like an app and getting new-mail notifications both need an `https://` address. Tailscale can provide one that only your own Tailscale devices can open. The usual `http://` address keeps working as before.

Checked against [Tailscale's documentation](https://tailscale.com/docs/features/tailscale-serve) in December 2026.

## 1. Allow HTTPS in Tailscale (once)

Open the [DNS page](https://login.tailscale.com/admin/dns) of the Tailscale admin console:

1. Turn on **MagicDNS** if it is off.
2. Under **HTTPS Certificates**, choose **Enable HTTPS** and confirm.

Certificates are listed in a public register. It will show the name of the machine running LocalMail and your tailnet's name (`something.ts.net`), but not what runs there, and nobody outside your tailnet can connect. If the machine's name gives away something private, rename it in Tailscale first.

## 2. Give LocalMail its address

Tailscale must be running **on the machine that runs the LocalMail container**, because it only passes requests on to that same machine. In a terminal there:

```
sudo tailscale serve --bg 5000
```

Use your own port if `LOCALMAIL_PORT` is not `5000`. On Windows, leave out `sudo`. The command prints the new address, such as `https://homeserver.your-tailnet.ts.net`. It keeps working after a restart.

- **Port 443 is already served by Tailscale for something else:** use `sudo tailscale serve --bg --https=8443 5000`, and add `:8443` to the address.
- **Tailscale runs in a container:** that container needs host networking. Run `docker exec <container> tailscale serve --bg 5000`.
- **To undo it:** `sudo tailscale serve --https=443 off`.

Use `serve`, never `funnel`: `funnel` would put LocalMail on the public internet.

## 3. Set up the phone

1. Connect Tailscale on the phone, and open the new address in Chrome. The first visit can take a few seconds.
2. Sign in, with **Remember me** ticked. The new address has its own sign-in.
3. Go to **Settings > Notifications** and tap **Install LocalMail**. If the button isn't there, use Chrome's ⋮ menu, **Add to Home screen**, **Install**.
4. Open LocalMail from its new icon, go back to **Settings > Notifications**, tap **Turn on**, and allow notifications.
5. Tap **Send a test**.

New mail is announced when LocalMail collects it, so an account that is checked every 30 minutes can be up to 30 minutes behind. Shorten the interval in the account's settings if you like.

## What leaves your network

Browsers only accept notifications through their maker's service, which is Google's for Chrome. LocalMail sends it an encrypted signal holding random email ids and a count. Google can see that a signal was sent and when, but not the sender, the subject or the text. Your phone then asks LocalMail itself for the sender and subject, over Tailscale. If Tailscale is off, the notification only says that there is new mail.

## If notifications don't arrive

- **The test doesn't arrive:** check that Android allows notifications for LocalMail and Chrome, and look in LocalMail under **Settings > Logs** for "Notifications".
- **They arrive without sender and subject:** Tailscale is not connected on the phone, or you are signed out of LocalMail.
- **"Can't reach LocalMail":** connect Tailscale and try again.
- **They arrive late:** set Android's battery use for Chrome to unrestricted.

Signing out turns notifications off for that device. Resetting a user's password turns them off until each device signs in and opens LocalMail again.
