import type { CollectionFailure, CollectionProblem, MailAccount } from "@shared/schema";

/** Allowance for slow downloads and the stagger between accounts. */
const GRACE_MS = 5 * 60_000;

// The server is busy or the mailbox is in use, so the password may be fine (RFC 3206, RFC 5530).
const TEMPORARY = /\[(SYS\/TEMP|IN-?USE|LOGIN-DELAY|UNAVAILABLE|LIMIT|SERVERBUG)\]|\b(in use|mailbox (is )?locked|locked by|too many|try again|temporar)/i;

const PLAIN_REASONS: Record<string, string> = {
  ENOTFOUND: "The mail server's address could not be found.",
  EAI_AGAIN: "The mail server's address could not be looked up. The internet connection may be down.",
  ECONNREFUSED: "The mail server refused the connection.",
  ETIMEDOUT: "The mail server did not answer.",
  EHOSTUNREACH: "The mail server could not be reached.",
  ENETUNREACH: "The mail server could not be reached. The internet connection may be down.",
  ECONNRESET: "The mail server dropped the connection.",
  CERT_HAS_EXPIRED: "The mail server's security certificate has expired.",
};

/** Turns an error from a mail check into something to show, and spots a rejected login. */
export function describeFailure(err: any): { login: boolean; reason: string } {
  // ImapFlow's own message is only "Command failed"; the server's words are in responseText.
  const text = String(err?.responseText || err?.message || "Unknown error").trim();
  const refused = err?.authenticationFailed === true || /^(USER|PASS)\b/.test(err?.command || "");
  if (refused) {
    const temporary = TEMPORARY.test(`[${err.serverResponseCode || ""}] ${text}`);
    return temporary
      ? { login: false, reason: `The mail server turned the login away for now: "${text}"` }
      : { login: true, reason: `The mail server rejected the username or password: "${text}"` };
  }
  return { login: false, reason: PLAIN_REASONS[err?.code] || text };
}

/** Records a failed check, keeping the time the trouble started. */
export function nextFailure(previous: CollectionFailure | undefined, err: unknown, now = Date.now()): CollectionFailure {
  return { ...describeFailure(err), since: previous?.since ?? new Date(now).toISOString() };
}

/**
 * What to warn about for one account, if anything.
 *
 * A rejected login is reported at once, because it will not fix itself. Anything
 * else is reported only once two checks in a row have been missed, so that a
 * brief network problem goes unmentioned.
 *
 * scheduledSince is when the current timer started: a restart begins a new
 * wait, during which an old lastFetched does not yet mean a missed check.
 */
export function findCollectionProblem(
  account: MailAccount,
  scheduledSince: number,
  checkingSince?: number,
  now = Date.now(),
): CollectionProblem | undefined {
  if (account.autoFetchEnabled === false) return undefined;
  const { failure, lastFetched } = account;
  const about = {
    accountId: account.id,
    email: account.email,
    lastFetched,
    since: failure?.since ?? lastFetched ?? new Date(scheduledSince).toISOString(),
  };
  if (failure?.login) return { ...about, kind: "login", reason: failure.reason };

  const interval = (account.autoFetchInterval || 30) * 60_000;
  const sinceSuccess = lastFetched ? now - new Date(lastFetched).getTime() : Infinity;
  if (sinceSuccess <= 2 * interval + GRACE_MS) return undefined;
  if (failure) return { ...about, kind: "failed", reason: failure.reason };
  if (now - scheduledSince <= interval + GRACE_MS) return undefined;
  return {
    ...about,
    kind: "missed",
    ...(checkingSince ? { checkingSince: new Date(checkingSince).toISOString() } : {}),
  };
}
