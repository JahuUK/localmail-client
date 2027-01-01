import { useSyncExternalStore } from "react";
import { noteBack, noteLost, type OutageReason } from "./outages";

/**
 * Whether this page can still talk to LocalMail.
 * "unreachable": no answer, or an error page from a proxy in front of LocalMail.
 * "signed-out": LocalMail answers, but no longer knows this login.
 */
export type Connection = "ok" | "unreachable" | "signed-out";

/** Look whether LocalMail is still there when a request takes this long. */
const SLOW_MS = 8_000;
/** Give up on reading something after this long. */
const READ_LIMIT_MS = 30_000;
const PROBE_LIMIT_MS = 5_000;

let connection: Connection = "ok";
/** Something on screen could not be loaded, so load it again once LocalMail answers. */
let isBehind = false;
const listeners = new Set<() => void>();
const recoveryListeners = new Set<() => void>();

export function setConnection(next: Connection, why: OutageReason = "network-error", status?: number): void {
  if (next === "unreachable") {
    noteLost(why, status);
    isBehind = true;
    dropReads();
  }
  // Being signed out is an answer too
  if (next !== "unreachable") noteBack(next === "ok");
  if (next !== connection) {
    connection = next;
    listeners.forEach(listener => listener());
  }
  if (next === "ok" && isBehind) {
    isBehind = false;
    recoveryListeners.forEach(listener => listener());
  }
}

export const getConnection = (): Connection => connection;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useConnection = (): Connection => useSyncExternalStore(subscribe, getConnection);

/** Calls back when LocalMail answers again after something could not be loaded. */
export function onRecovery(listener: () => void): () => void {
  recoveryListeners.add(listener);
  return () => { recoveryListeners.delete(listener); };
}

/**
 * Requests that can be given up and repeated without harm. When a phone changes
 * network, a request on the old one can hang for minutes without failing, and
 * whatever waits for it hangs too.
 */
const reads = new Map<AbortController, number>();

function dropReads(minAgeMs = 0): void {
  const now = Date.now();
  reads.forEach((startedAt, controller) => {
    if (now - startedAt < minAgeMs) return;
    isBehind = true;
    reads.delete(controller);
    controller.abort();
  });
}

/** Call when the network may have changed, for example after another app was in front. */
export function networkMayHaveChanged(): void {
  dropReads(PROBE_LIMIT_MS);
  void probeConnection(true);
}

/** What an answer says about the connection. LocalMail itself always sends its errors as JSON. */
export function judgeResponse(status: number, contentType: string | null): Connection {
  if ([404, 502, 503, 504].includes(status) && !contentType?.includes("json")) return "unreachable";
  return status === 401 ? "signed-out" : "ok";
}

/** Starting a mail check counts too: LocalMail never runs two for one account. Backups can rightly take long. */
function isRepeatable(url: string, method = "GET"): boolean {
  return (method === "GET" && !url.startsWith("/api/backup")) || /^\/api\/accounts\/[^/]+\/fetch$/.test(url);
}

/** fetch() for LocalMail's own API, which also keeps track of the connection. */
export async function trackedFetch(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const slowTimer = setInterval(() => { void probeConnection(); }, SLOW_MS);
  let limitTimer: ReturnType<typeof setTimeout> | undefined;
  if (isRepeatable(url, init?.method)) {
    reads.set(controller, Date.now());
    limitTimer = setTimeout(() => {
      isBehind = true;
      reads.delete(controller);
      controller.abort();
      void probeConnection();
    }, READ_LIMIT_MS);
  }
  try {
    let res = await fetch(url, { credentials: "include", ...init, signal: controller.signal });
    const contentType = res.headers.get("content-type");
    // Read it here, because a connection can also die half-way through an answer
    if (contentType?.includes("json")) {
      res = new Response(await res.arrayBuffer(), { status: res.status, statusText: res.statusText, headers: res.headers });
    }
    // A 401 while signing in is only a wrong password
    if (!url.startsWith("/api/auth/")) setConnection(judgeResponse(res.status, contentType), "proxy-error", res.status);
    return res;
  } catch (err) {
    if (controller.signal.aborted) throw new Error("LocalMail did not answer");
    setConnection("unreachable");
    throw err;
  } finally {
    clearInterval(slowTimer);
    clearTimeout(limitTimer);
    reads.delete(controller);
  }
}

let currentProbe: AbortController | null = null;

/** Asks LocalMail whether it is there and still knows this login. `afresh` replaces a question still waiting. */
export async function probeConnection(afresh = false): Promise<void> {
  if (currentProbe) {
    if (!afresh) return;
    currentProbe.abort();
  }
  const probe = new AbortController();
  currentProbe = probe;
  const timer = setTimeout(() => probe.abort(), PROBE_LIMIT_MS);
  let found: Connection = "unreachable";
  let why: OutageReason = "proxy-error";
  let status: number | undefined;
  try {
    const res = await fetch("/api/auth/me", { credentials: "include", cache: "no-store", signal: probe.signal });
    found = judgeResponse(res.status, res.headers.get("content-type"));
    status = res.status;
  } catch {
    why = probe.signal.aborted ? "no-answer" : "network-error";
  }
  clearTimeout(timer);
  if (currentProbe !== probe) return; // replaced by a newer one
  currentProbe = null;
  setConnection(found, why, status);
}
