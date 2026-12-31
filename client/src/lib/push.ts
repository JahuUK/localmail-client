import { isInstalledApp, isIos } from "@/lib/ios";
import { apiRequest } from "@/lib/queryClient";

/**
 * Notifications that arrive while LocalMail is closed. Browsers only offer them,
 * and service workers, on an HTTPS address (or localhost). On a plain HTTP address
 * everything here does nothing and the rest of the app works as usual.
 */
export type PushState = "needs-https" | "needs-install" | "unsupported" | "blocked" | "off" | "on";

let pushOn = false;

/** Whether this browser gets push notifications, as last seen by syncPush or the settings. */
export const isPushOn = () => pushOn;

export function startServiceWorker() {
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch(err => console.warn("Could not start the service worker:", err));
}

async function getSubscription(): Promise<PushSubscription | null> {
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager?.getSubscription()) ?? null;
}

export async function getPushState(): Promise<PushState> {
  if (!window.isSecureContext) return "needs-https";
  if (isIos && !isInstalledApp()) return "needs-install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  pushOn = Notification.permission === "granted" && !!(await getSubscription());
  return pushOn ? "on" : "off";
}

function toBytes(base64url: string): Uint8Array {
  const binary = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

/** Subscribes this browser with the server's current key, and tells the server about it. */
async function subscribe(): Promise<void> {
  const { publicKey } = await (await apiRequest("GET", "/api/push/public-key")).json();
  const key = toBytes(publicKey);
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  const currentKey = subscription?.options.applicationServerKey;
  if (subscription && currentKey && String(new Uint8Array(currentKey)) !== String(key)) {
    // Made for another key, for example before the server's data was replaced
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = subscription.toJSON();
  await apiRequest("POST", "/api/push/devices", { endpoint, keys });
  pushOn = true;
}

export async function turnOnPush(): Promise<PushState> {
  if (await Notification.requestPermission() === "granted") {
    try {
      await subscribe();
    } catch (err) {
      await turnOffPush(); // don't show "on" when the server doesn't know about it
      throw err;
    }
  }
  return getPushState();
}

/** Never throws, because signing out must work whatever happens here. */
export async function turnOffPush(): Promise<void> {
  try {
    const subscription = await getSubscription();
    pushOn = false;
    if (!subscription) return;
    await apiRequest("DELETE", "/api/push/devices", { endpoint: subscription.endpoint }).catch(() => {});
    await subscription.unsubscribe();
  } catch (err) {
    console.warn("Could not turn off notifications:", err);
  }
}

export async function sendTestPush(): Promise<void> {
  const subscription = await getSubscription();
  await apiRequest("POST", "/api/push/test", { endpoint: subscription?.endpoint });
}

/** On opening the app: makes sure the server still knows a device that has notifications on. */
export async function syncPush(): Promise<void> {
  try {
    if (await getPushState() === "on") await subscribe();
  } catch (err) {
    console.warn("Could not refresh notifications:", err);
  }
}

/** Once LocalMail is on screen, its new-mail notifications have done their job. */
export async function clearShownNotifications(): Promise<void> {
  try {
    if (!window.isSecureContext || document.visibilityState !== "visible") return;
    const registration = await navigator.serviceWorker?.getRegistration();
    const shown = (await registration?.getNotifications({ tag: "localmail-new" })) ?? [];
    shown.forEach(n => n.close());
  } catch {}
}

// ─── Installing LocalMail as an app ───────────────────────────────────────────

/** Chrome's install event. It isn't in TypeScript's own types. */
type InstallPrompt = Event & { prompt(): Promise<{ outcome: "accepted" | "dismissed" }> };

let installPrompt: InstallPrompt | null = null;
const installListeners = new Set<() => void>();

function setInstallPrompt(prompt: InstallPrompt | null) {
  installPrompt = prompt;
  installListeners.forEach(listener => listener());
}

// Listens from the start, because Chrome offers this once, soon after loading.
window.addEventListener("beforeinstallprompt", event => setInstallPrompt(event as InstallPrompt));
window.addEventListener("appinstalled", () => setInstallPrompt(null));

export const canInstall = () => !!installPrompt;
export function onInstallChange(listener: () => void) {
  installListeners.add(listener);
  return () => { installListeners.delete(listener); };
}
export async function install() {
  const prompt = installPrompt;
  setInstallPrompt(null); // it can be used only once
  await prompt?.prompt();
}
