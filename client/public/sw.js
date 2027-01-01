// LocalMail's service worker: shows new-mail notifications, and a helpful page
// when LocalMail can't be reached. It stores no mail and caches nothing, so a new
// version of the app is never held back by an old copy.

const TAG = "localmail-new";
const LOOKUP_TIMEOUT_MS = 8000;
const APPLE_LOOKUP_TIMEOUT_MS = 4000;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

// ─── Notifications ──────────────────────────────────────────────────────────

self.addEventListener("push", event => {
  let message = {};
  try { message = event.data.json(); } catch {}
  event.waitUntil(message.type === "test" ? showTest() : showNewMail(message));
});

function showTest() {
  return self.registration.showNotification("Notifications are working", {
    body: "LocalMail will let you know here when new mail arrives.",
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    tag: "localmail-test",
    renotify: true,
  });
}

/**
 * The push message holds only ids, because it passes through Google or Apple. Sender and
 * subject come straight from LocalMail, over the same private address as the app.
 */
async function lookUp(ids, timeout) {
  if (ids.length === 0) return null;
  try {
    const res = await fetch(`/api/push/emails?ids=${ids.join(",")}`, {
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null; // Tailscale is off, or LocalMail can't be reached
  }
}

/**
 * Safari takes the permission away after a few push messages that didn't show a
 * notification at once. So there it always shows one, and waits less for details.
 */
async function isApple() {
  try {
    const subscription = await self.registration.pushManager.getSubscription();
    return new URL(subscription.endpoint).hostname.endsWith(".push.apple.com");
  } catch {
    return /^((?!Chrome|Firefox).)*Safari/.test(self.navigator.userAgent);
  }
}

async function showNewMail({ ids = [], count = 0 }) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const w of windows) w.postMessage({ type: "new-mail" });
  const apple = await isApple();
  // LocalMail is on screen, and the message above makes it show the new mail.
  if (!apple && windows.some(w => w.visibilityState === "visible")) return;

  // Mail in a notification that is still showing is added to this one.
  const [shown] = await self.registration.getNotifications({ tag: TAG });
  const earlierIds = (shown?.data?.ids ?? []).filter(id => !ids.includes(id));
  const details = await lookUp([...ids, ...earlierIds].slice(0, 50), apple ? APPLE_LOOKUP_TIMEOUT_MS : LOOKUP_TIMEOUT_MS);

  // Drop earlier mail that has been read since, for example on the computer.
  const isKept = id => ids.includes(id) || !details || details.some(d => d.id === id && d.isWaiting);
  const keptEarlier = earlierIds.filter(isKept);
  const earlierUnlisted = (shown?.data?.total ?? 0) - (shown?.data?.ids ?? []).length;
  const total = Math.max(count, ids.length) + keptEarlier.length + Math.max(0, earlierUnlisted);
  const allIds = [...ids, ...keptEarlier];
  const mail = (details ?? []).filter(d => allIds.includes(d.id));

  let title = total > 1 ? `${total} new emails` : "New email";
  let body = "Open LocalMail to read it.";
  if (total > 1) body = "Open LocalMail to read them.";
  if (total === 1 && mail.length === 1) {
    title = mail[0].from;
    body = [mail[0].subject, mail[0].account].filter(Boolean).join("\n");
  } else if (mail.length > 0) {
    const lines = mail.slice(0, 5).map(d => `${d.from}: ${d.subject}`);
    if (total > lines.length) lines.push(`and ${total - lines.length} more`);
    body = lines.join("\n");
  }

  await self.registration.showNotification(title, {
    body,
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    tag: TAG,
    renotify: true,
    data: { ids: allIds, total },
  });
}

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const { ids = [], total = 0 } = event.notification.data ?? {};
  event.waitUntil(openApp(total === 1 && ids.length === 1 ? ids[0] : null, event.notification.tag === TAG));
});

async function openApp(emailId, isMail) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const app = windows.find(w => new URL(w.url).pathname === "/");
  if (app) {
    try {
      await app.focus();
      if (isMail) app.postMessage({ type: "open", emailId });
      return;
    } catch {} // the window has just gone: open a new one
  }
  await self.clients.openWindow(emailId ? `/?email=${encodeURIComponent(emailId)}` : "/");
}

// ─── When LocalMail can't be reached ────────────────────────────────────────

const OFFLINE_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>LocalMail</title><style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f8fc;color:#202124}
main{max-width:22rem;padding:2rem;text-align:center}h1{font-size:1.25rem}p{color:#5f6368}
#past{margin-top:2rem;font-size:.8rem}#past p{margin:.25rem 0}button{font:inherit;font-weight:500;padding:.6rem 1.5rem;border:0;border-radius:1.5rem;background:#1a73e8;color:#fff}
@media(prefers-color-scheme:dark){body{background:#1f1f1f;color:#e3e3e3}p{color:#bdc1c6}}
</style></head><body><main><h1>Can't reach LocalMail</h1>
<p>Check that Tailscale is connected on this device, and that your server is on.</p>
<button onclick="location.reload()">Try again</button><div id="past"></div></main><script>
// The same key and format as client/src/lib/outages.ts
try {
  var key = "localmail-outages", list = JSON.parse(localStorage.getItem(key) || "[]");
  if (!list.some(function (o) { return !o.to; })) {
    list.push({ from: new Date().toISOString(), why: "network-error", online: navigator.onLine !== false, address: location.host });
    localStorage.setItem(key, JSON.stringify(list.slice(-50)));
  }
  var past = document.getElementById("past"), title = document.createElement("p");
  title.textContent = "Lost connections on this device:";
  past.append(title);
  list.slice(-5).reverse().forEach(function (o) {
    var line = document.createElement("p");
    line.textContent = new Date(o.from).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
      + (o.to ? ", back " + new Date(o.to).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ", until now")
      + ". " + o.address + (o.online ? "" : ", no network");
    past.append(line);
  });
} catch (e) {}
</script></body></html>`;

self.addEventListener("fetch", event => {
  if (event.request.mode !== "navigate") return;
  if (new URL(event.request.url).pathname.startsWith("/api/")) return; // downloads
  event.respondWith(fetch(event.request).catch(() =>
    new Response(OFFLINE_PAGE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } })));
});
