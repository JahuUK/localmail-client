import { useSyncExternalStore } from "react";

/**
 * Whether this page can still talk to LocalMail.
 * "unreachable": no answer, or an error page from a proxy in front of LocalMail.
 * "signed-out": LocalMail answers, but no longer knows this login.
 */
export type Connection = "ok" | "unreachable" | "signed-out";

let connection: Connection = "ok";
const listeners = new Set<() => void>();

export function setConnection(next: Connection): void {
  if (next === connection) return;
  connection = next;
  listeners.forEach(listener => listener());
}

export const getConnection = (): Connection => connection;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useConnection = (): Connection => useSyncExternalStore(subscribe, getConnection);

/** What an answer says about the connection. LocalMail itself always sends its errors as JSON. */
export function judgeResponse(status: number, contentType: string | null): Connection {
  if ([404, 502, 503, 504].includes(status) && !contentType?.includes("json")) return "unreachable";
  return status === 401 ? "signed-out" : "ok";
}

/** fetch() for LocalMail's own API, which also keeps track of the connection. */
export async function trackedFetch(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: "include", ...init });
  } catch (err) {
    if ((err as Error)?.name !== "AbortError") setConnection("unreachable");
    throw err;
  }
  // A 401 while signing in is only a wrong password
  if (!url.startsWith("/api/auth/")) setConnection(judgeResponse(res.status, res.headers.get("content-type")));
  return res;
}

/** Asks LocalMail whether it is there and still knows this login. */
export async function probeConnection(): Promise<void> {
  try {
    const res = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
    setConnection(judgeResponse(res.status, res.headers.get("content-type")));
  } catch {
    setConnection("unreachable");
  }
}
