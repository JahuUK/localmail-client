import { existsSync, readFileSync, renameSync } from "fs";
import { join } from "path";
import { z } from "zod";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { addLog } from "./logger.js";
import { writePrivateFile } from "./sessionStore";

/**
 * New-mail notifications for phones and browsers that are not showing LocalMail.
 *
 * They travel through the browser maker's push service (Google's for Chrome).
 * It only ever gets an encrypted message holding random email ids. The service
 * worker (client/public/sw.js) uses those to ask LocalMail itself for the sender
 * and subject. Never put anything from an email in a push message.
 *
 * This file sits outside the users' folders, so backups leave it out: devices
 * and keys belong to this installation.
 */
const PUSH_FILE = join("data", "push.json");

/** Push services want a contact address. A placeholder, so nobody's address is handed out. */
const CONTACT = "mailto:localmail@example.com";

const MAX_DEVICES_PER_USER = 20;
/** Ids sent along with a notification. The message has room for about 90. */
const MAX_IDS = 20;

/** The server sends requests to these addresses, so accept only real push services. */
const PUSH_SERVICES = [
  /^(fcm|android)\.googleapis\.com$/, // Chrome, Edge on Android, Samsung Internet
  /^[a-z0-9-]+\.google\.com$/, // Chrome, on some versions
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, // Firefox
  /^([a-z0-9-]+\.)*notify\.windows\.com$/, // Edge on Windows
  /^([a-z0-9-]+\.)*push\.apple\.com$/, // Safari
];

function isPushService(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && !url.username && PUSH_SERVICES.some(p => p.test(url.hostname));
  } catch {
    return false;
  }
}

/** Exactly this many bytes of base64url, as the browser's toJSON() writes them. */
const base64Bytes = (bytes: number) =>
  z.string().max(200).refine(v => /^[\w-]+=*$/.test(v) && Buffer.from(v, "base64url").length === bytes);

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().max(2000).refine(isPushService, "Not a known push service"),
  keys: z.object({ p256dh: base64Bytes(65), auth: base64Bytes(16) }),
});
export type PushSubscription = z.infer<typeof pushSubscriptionSchema>;

interface PushData {
  vapid: { publicKey: string; privateKey: string };
  /** Devices by user id. */
  devices: Record<string, PushSubscription[]>;
}

let cache: PushData | null = null;

function load(): PushData {
  if (cache) return cache;
  if (existsSync(PUSH_FILE)) {
    try {
      const saved = JSON.parse(readFileSync(PUSH_FILE, "utf-8")) as PushData;
      if (saved.vapid?.publicKey && saved.vapid.privateKey && saved.devices) return (cache = saved);
      throw new Error("The file is incomplete");
    } catch (err) {
      console.warn("[LocalMail] Could not read data/push.json; each device turns notifications back on when it next opens LocalMail.", err);
      renameSync(PUSH_FILE, `${PUSH_FILE}.damaged-${Date.now()}`);
    }
  }
  const created: PushData = { vapid: generateVAPIDKeys(), devices: {} };
  writePrivateFile(PUSH_FILE, JSON.stringify(created));
  return (cache = created);
}

function setDevices(userId: string, devices: PushSubscription[]): void {
  const data = load();
  if (devices.length > 0) data.devices[userId] = devices;
  else delete data.devices[userId];
  writePrivateFile(PUSH_FILE, JSON.stringify(data));
}

export function getPushPublicKey(): string {
  return load().vapid.publicKey;
}

export function getDevices(userId: string): PushSubscription[] {
  return load().devices[userId] ?? [];
}

/** Adds a device. It belongs to one user at a time: whoever signed in on it last. */
export function addDevice(userId: string, device: PushSubscription): void {
  const same = getDevices(userId).find(d => d.endpoint === device.endpoint);
  if (same && same.keys.auth === device.keys.auth && same.keys.p256dh === device.keys.p256dh) return;
  for (const otherId of Object.keys(load().devices)) removeDevice(otherId, device.endpoint);
  setDevices(userId, [...getDevices(userId), device].slice(-MAX_DEVICES_PER_USER));
}

export function removeDevice(userId: string, endpoint: string): void {
  const devices = getDevices(userId);
  const left = devices.filter(d => d.endpoint !== endpoint);
  if (left.length < devices.length) setDevices(userId, left);
}

export function removeAllDevices(userId: string): void {
  if (getDevices(userId).length > 0) setDevices(userId, []);
}

export type PushMessage = { type: "new-mail"; ids: string[]; count: number } | { type: "test" };
type Send = (device: PushSubscription, payload: string) => Promise<unknown>;

const sendToPushService: Send = (device, payload) =>
  sendNotification(device, payload, {
    vapidDetails: { subject: CONTACT, ...load().vapid },
    TTL: 24 * 60 * 60,
    urgency: "high", // otherwise Android can hold it back while the phone is idle
    timeout: 15_000,
  });

/** Sends to the given devices. Returns how many the push service accepted. */
export async function pushTo(userId: string, devices: PushSubscription[], message: PushMessage, send: Send = sendToPushService): Promise<number> {
  const payload = JSON.stringify(message);
  const results = await Promise.all(devices.map(async device => {
    try {
      await send(device, payload);
      return true;
    } catch (err: any) {
      const service = new URL(device.endpoint).hostname;
      if (err.statusCode === 404 || err.statusCode === 410) {
        removeDevice(userId, device.endpoint);
        addLog(userId, "info", "Notifications", `Removed a device that no longer accepts notifications (${service})`);
      } else {
        addLog(userId, "warn", "Notifications", `Could not send a notification through ${service}: ${err.statusCode ? `error ${err.statusCode}` : err.message}`);
      }
      return false;
    }
  }));
  return results.filter(Boolean).length;
}

/** Tells the user's devices about mail that just arrived. Never throws: mail collection must carry on. */
export async function pushNewMail(
  userId: string,
  storage: { getSettings(): Promise<{ notifyNewMail: boolean }> },
  emailIds: string[],
  send?: Send,
): Promise<void> {
  try {
    if (emailIds.length === 0) return;
    const devices = getDevices(userId);
    if (devices.length === 0 || !(await storage.getSettings()).notifyNewMail) return;
    await pushTo(userId, devices, { type: "new-mail", ids: emailIds.slice(-MAX_IDS), count: emailIds.length }, send);
  } catch (err: any) {
    addLog(userId, "warn", "Notifications", `Could not send notifications: ${err.message}`);
  }
}
