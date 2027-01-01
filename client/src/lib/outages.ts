import { useSyncExternalStore } from "react";

/**
 * The times this browser could not reach LocalMail. Kept in the browser, because
 * that is exactly when the server's own log can't be opened, and the server never
 * hears of it. Sent to the activity log once LocalMail answers again.
 *
 * client/public/sw.js uses the same key and format on its "Can't reach" page.
 */
const KEY = "localmail-outages";
const MAX_KEPT = 50;

export type OutageReason = "no-answer" | "network-error" | "proxy-error";

export interface Outage {
  from: string;
  /** Absent while it lasts. */
  to?: string;
  why: OutageReason;
  /** The error number a proxy gave. */
  status?: number;
  /** Whether the device said it had a network at all. */
  online: boolean;
  address: string;
  sent?: boolean;
}

const listeners = new Set<() => void>();
const NONE: Outage[] = [];
let cached: { raw: string | null; outages: Outage[] } = { raw: null, outages: NONE };

/** Empty where there is no storage, such as in some private windows. */
export function readOutages(): Outage[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== cached.raw) cached = { raw, outages: raw ? JSON.parse(raw) : NONE };
    return cached.outages;
  } catch {
    return NONE;
  }
}

function save(outages: Outage[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(outages.slice(-MAX_KEPT)));
  } catch {}
  listeners.forEach(listener => listener());
}

export function noteLost(why: OutageReason, status?: number): void {
  const outages = readOutages();
  if (outages.some(o => !o.to)) return;
  save([...outages, {
    from: new Date().toISOString(), why, online: navigator.onLine !== false, address: globalThis.location?.host ?? "",
    ...(why === "proxy-error" && status ? { status } : {}),
  }]);
}

export function noteBack(isSignedIn: boolean): void {
  const outages = readOutages();
  if (outages.some(o => !o.to)) save(outages.map(o => (o.to ? o : { ...o, to: new Date().toISOString() })));
  if (isSignedIn) void send();
}

let isSending = false;

async function send(): Promise<void> {
  const unsent = readOutages().filter(o => o.to && !o.sent);
  if (isSending || unsent.length === 0) return;
  isSending = true;
  try {
    const res = await fetch("/api/logs/outages", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(unsent.map(({ sent: _sent, ...outage }) => outage)),
    });
    // A refused list would be refused again, so only a lost connection or login keeps it
    if (res.ok || res.status === 400) {
      const done = new Set(unsent.map(o => o.from));
      save(readOutages().map(o => (done.has(o.from) ? { ...o, sent: true } : o)));
    }
  } catch {
  } finally {
    isSending = false;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export const useOutages = (): Outage[] => useSyncExternalStore(subscribe, readOutages);

export function describeOutage({ why, status, online, address }: Outage): string {
  const reason = !online ? "this device had no network"
    : why === "no-answer" ? "nothing answered"
    : why === "proxy-error" ? `something in front of LocalMail answered instead${status ? ` (error ${status})` : ""}`
    : "the connection failed";
  return `${address}: ${reason}`;
}
