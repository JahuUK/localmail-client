import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "fs";
import { readFile } from "fs/promises";
import { join } from "path";

export type LogLevel = "info" | "warn" | "error" | "success";

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  source: string;
  message: string;
}

/**
 * Activity logs: one per user, kept for 30 days in data/logs/<user id>/<day>.log.
 *
 * They hold subjects and addresses, so they are encrypted like the mail. They sit
 * outside the users' folders, because restoring a backup replaces those, and a log
 * that vanishes with a restore can't explain it.
 */
const LOGS_DIR = join("data", "logs");
export const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;
/** Entries per user held in memory, for the page that shows the latest ones. */
const MAX_RECENT = 2000;
const MAX_MESSAGE_LENGTH = 2000;
const WRITE_DELAY_MS = 1000;
/** Something that fails in a loop must not fill the disk. */
const MAX_DAY_BYTES = 5 * 1024 * 1024;

/** What the server itself did. Every user may see it, so it must not name anyone. */
export const SERVER_LOG = "_server";
/** Sign-up and sign-in events that are not about the admin's own account. Shown to admins. */
export const ADMIN_LOG = "_admin";

const recent = new Map<string, LogEntry[]>();
const unwritten = new Map<string, LogEntry[]>();
let writeTimer: NodeJS.Timeout | undefined;
let cipher: { encrypt: (text: string) => string; decrypt: (text: string) => string } | undefined;

const dayOf = (timestamp: string) => timestamp.slice(0, 10);
const byTime = (a: LogEntry, b: LogEntry) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0);

/** `at` is for something that happened earlier, such as a phone's lost connection. */
export function addLog(logId: string, level: LogLevel, source: string, message: string, at = new Date()): void {
  const text = message.length > MAX_MESSAGE_LENGTH ? `${message.slice(0, MAX_MESSAGE_LENGTH)}…` : message;
  const entry = { timestamp: at.toISOString(), level, source, message: text };
  keepRecent(logId, [entry]);

  const waiting = unwritten.get(logId) ?? [];
  waiting.push(entry);
  if (waiting.length > MAX_RECENT) waiting.shift();
  unwritten.set(logId, waiting);
  if (cipher && !writeTimer) writeTimer = setTimeout(writeLogs, WRITE_DELAY_MS).unref();
}

function keepRecent(logId: string, entries: LogEntry[]): void {
  const logs = recent.get(logId) ?? [];
  logs.push(...entries);
  if (logs.length > MAX_RECENT) logs.splice(0, logs.length - MAX_RECENT);
  recent.set(logId, logs);
}

/** Saves what is waiting. Synchronous, so that it also works while the process is ending. */
export function writeLogs(): void {
  clearTimeout(writeTimer);
  writeTimer = undefined;
  if (!cipher) return;
  for (const [logId, entries] of unwritten) {
    const days = new Map<string, LogEntry[]>();
    for (const entry of entries) {
      const day = dayOf(entry.timestamp);
      days.set(day, [...(days.get(day) ?? []), entry]);
    }
    try {
      const dir = join(LOGS_DIR, logId);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      for (const [day, dayEntries] of days) {
        const path = join(dir, `${day}.log`);
        if (existsSync(path) && statSync(path).size > MAX_DAY_BYTES) continue;
        // The line break comes first, so that a line cut short by a power cut spoils only itself
        appendFileSync(path, `\n${cipher.encrypt(JSON.stringify(dayEntries))}`, { mode: 0o600 });
      }
    } catch (err: any) {
      console.error(`[LocalMail] Could not save the activity log: ${err.message}`);
    }
  }
  unwritten.clear();
}

/** Turns on saving, and brings back the latest entries from before the restart. */
export function startLogFiles(use: NonNullable<typeof cipher>): void {
  cipher = use;
  removeOldLogs();
  setInterval(removeOldLogs, 6 * 60 * 60_000).unref();
  for (const logId of existsSync(LOGS_DIR) ? readdirSync(LOGS_DIR) : []) {
    const sinceStart = recent.get(logId) ?? [];
    let saved: LogEntry[] = [];
    for (const day of savedDays(logId).reverse()) {
      if (saved.length >= MAX_RECENT) break;
      try {
        saved = [...parse(readFileSync(join(LOGS_DIR, logId, `${day}.log`), "utf-8")), ...saved];
      } catch {}
    }
    recent.delete(logId);
    keepRecent(logId, saved.sort(byTime).slice(-MAX_RECENT));
    keepRecent(logId, sinceStart);
  }
  writeLogs();
}

/** Days that have a saved log, oldest first. */
function savedDays(logId: string): string[] {
  const dir = join(LOGS_DIR, logId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => /^\d{4}-\d\d-\d\d\.log$/.test(f)).map(f => f.slice(0, 10)).sort();
}

/** Leaves out lines that can't be read: cut short, or written with another encryption key. */
function parse(contents: string): LogEntry[] {
  return contents.split("\n").flatMap(line => {
    if (!line) return [];
    try {
      return JSON.parse(cipher!.decrypt(line)) as LogEntry[];
    } catch {
      return [];
    }
  });
}

function removeOldLogs(): void {
  const oldest = dayOf(new Date(Date.now() - KEEP_DAYS * DAY_MS).toISOString());
  for (const logId of existsSync(LOGS_DIR) ? readdirSync(LOGS_DIR) : []) {
    for (const day of savedDays(logId)) {
      if (day < oldest) rmSync(join(LOGS_DIR, logId, `${day}.log`), { force: true });
    }
  }
}

/** The latest entries of these logs together, oldest first. */
export function recentLogs(logIds: string[]): LogEntry[] {
  return logIds.flatMap(id => recent.get(id) ?? []).sort(byTime).slice(-MAX_RECENT);
}

/** Saved entries of these logs together between two times, oldest first. */
export async function savedLogs(logIds: string[], from: Date, to = new Date()): Promise<LogEntry[]> {
  writeLogs();
  const [start, end] = [from.toISOString(), to.toISOString()];
  const entries: LogEntry[] = [];
  for (const logId of logIds) {
    for (const day of savedDays(logId)) {
      if (day < dayOf(start) || day > dayOf(end)) continue;
      const contents = await readFile(join(LOGS_DIR, logId, `${day}.log`), "utf-8").catch(() => "");
      for (const entry of parse(contents)) {
        if (entry.timestamp >= start && entry.timestamp <= end) entries.push(entry);
      }
    }
  }
  return entries.sort(byTime);
}

export function clearLogs(logId: string): void {
  recent.delete(logId);
  unwritten.delete(logId);
  rmSync(join(LOGS_DIR, logId), { recursive: true, force: true });
}
