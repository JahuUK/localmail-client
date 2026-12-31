# LocalMail on your phone, with notifications

Installing LocalMail like an app and getting new-mail notifications both need an `https://` address. Tailscale can provide one that only your own Tailscale devices can open. The usual `http://` address keeps working as before.

It works on Android, and on iPhones with iOS 16.4 or later. Setting it up for someone else? Do steps 1 and 2 once, then follow [For a second person](#for-a-second-person).

Checked against [Tailscale's documentation](https://tailscale.com/docs/features/tailscale-serve) in December 2026. The iPhone steps have not been tried on a real iPhone yet.

## 1. Allow HTTPS in Tailscale (once)

Open the [DNS page](https://login.tailscale.com/admin/dns) of the Tailscale admin console:

1. Turn on **MagicDNS** if it is off.
2. Under **HTTPS Certificates**, choose **Enable HTTPS** and confirm.

Certificates are listed in a public register. It will show the name of the machine running LocalMail and your tailnet's name (`something.ts.net`), but not what runs there, and nobody outside your tailnet can connect. If the machine's name gives away something private, rename it in Tailscale first.

## 2. Give LocalMail its address

Tailscale must be running **on the machine that runs the LocalMail container**, because it only passes requests on to that same machine.

**Check the port first.** In a terminal on that machine, run `docker ps` and find LocalMail's line. Under PORTS it shows something like `0.0.0.0:5000->5000/tcp`. The number you need is the one **before** the arrow, which is not always `5000`. Portainer shows it too, under **Published Ports** in the container list.

Then run this, with your number in place of `5000`:

```
sudo tailscale serve --bg 5000
```

On Windows, leave out `sudo`. The command prints the new address, such as `https://homeserver.your-tailnet.ts.net`. It keeps working after a restart.

- **Port 443 is already served by Tailscale for something else:** use `sudo tailscale serve --bg --https=8443 5000`, again with your number, and add `:8443` to the address.
- **Tailscale runs in a container:** that container needs host networking. Run `docker exec <container> tailscale serve --bg 5000`.
- **To undo it:** `sudo tailscale serve --https=443 off`.

Use `serve`, never `funnel`: `funnel` would put LocalMail on the public internet.

## 3. Set up an Android phone

1. Connect Tailscale on the phone, and open the new address in Chrome. The first visit can take a few seconds.
2. Sign in, with **Remember me** ticked. The new address has its own sign-in.
3. Go to **Settings > Notifications** and tap **Install LocalMail**. If the button isn't there, use Chrome's ⋮ menu, **Add to Home screen**, **Install**.
4. Open LocalMail from its new icon, go back to **Settings > Notifications**, tap **Turn on**, and allow notifications.
5. Tap **Send a test**.

## 4. Set up an iPhone

iPhones only allow notifications from a web app on the Home Screen, so the order matters.

1. Install **Tailscale** from the App Store, open it, allow the VPN configuration, and log in.
2. Open the new address in **Safari**. The first visit can take a few seconds.
3. Tap the **Share** button. On newer versions of iOS it is behind the **•••** button next to the address. Scroll down and choose **Add to Home Screen**. If there is an **Open as Web App** switch, leave it on. Tap **Add**.
4. Open LocalMail **from its new icon**, and sign in there with **Remember me** ticked. The icon has its own sign-in, separate from Safari's.
5. Go to **Settings > Notifications**, tap **Turn on**, and allow notifications.
6. Tap **Send a test**.

To keep Tailscale connected, open the Tailscale app, tap your profile picture, then **VPN On Demand**, and set Wi-Fi and Cellular to **Always**. An iPhone normally runs one VPN at a time, so this gets in the way of any other VPN app.

Two things differ from Android. A notification also appears while LocalMail is open, because Safari stops notifications from apps that stay silent. Attachments open the iPhone's share sheet, where you can view, save or send them.

## For a second person

**Their own login.** Once their phone can open LocalMail, they tap **Create a new account** on the welcome screen, choose a username and password, and then add their own mail accounts. Their mail and yours stay separate, so don't share one login.

**Reaching LocalMail.** Their phone needs Tailscale too, signed in with their own Tailscale account. There are two ways to let them in:

- **Share only this machine (try this first).** On the [Machines page](https://login.tailscale.com/admin/machines), open the **•••** menu next to the machine that runs LocalMail and choose **Share**. Send them the invite by email or as a link, and have them open it and accept with their own account. They see that one machine and nothing else of yours. An unused link expires after 30 days.
- **Invite them to your tailnet.** On the [Users page](https://login.tailscale.com/admin/users), choose **Invite external users**. By default they can then reach all your Tailscale devices, and they use one of your plan's user places. Use this if the shared machine's address doesn't open on their phone.

Sharing gives access to every port on that machine that your Tailscale access rules allow, not only to LocalMail.

Then follow step 3 or 4 on their phone, using the full address ending in `.ts.net`.

## When mail is announced

New mail is announced when LocalMail collects it, so an account that is checked every 30 minutes can be up to 30 minutes behind. Shorten the interval in the account's settings if you like.

## What leaves your network

Browsers only accept notifications through their maker's service, which is Google's for Chrome and Apple's for iPhones. LocalMail sends it an encrypted signal holding random email ids and a count. Google or Apple can see that a signal was sent and when, but not the sender, the subject or the text. Your phone then asks LocalMail itself for the sender and subject, over Tailscale. If Tailscale is off, the notification only says that there is new mail.

## If notifications don't arrive

- **The test doesn't arrive:** check that Android allows notifications for LocalMail and Chrome, and look in LocalMail under **Settings > Logs** for "Notifications".
- **They arrive without sender and subject:** Tailscale is not connected on the phone, or you are signed out of LocalMail.
- **"Can't reach LocalMail":** connect Tailscale and try again.
- **On an iPhone, the test doesn't arrive:** open the iPhone's own **Settings** app, then **Notifications > LocalMail**, and check that they are allowed. A Focus mode can hold them back too.
- **On an iPhone, LocalMail says to add it to the Home Screen first:** it is open in Safari. Open it from its icon.
- **On an iPhone, they stop after a while:** open LocalMail from its icon and check **Settings > Notifications**. Turn them on again if they are off.
- **They arrive late on Android:** set Android's battery use for Chrome to unrestricted.

Signing out turns notifications off for that device. Resetting a user's password turns them off until each device signs in and opens LocalMail again.
