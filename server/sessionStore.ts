import session, { type SessionData } from "express-session";
import { randomBytes } from "crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { addLog } from "./logger.js";

const DATA_DIR = "data";
const SECRET_FILE = join(DATA_DIR, ".session-secret");
const SESSIONS_FILE = join(DATA_DIR, "sessions.json");

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long "Remember me" lasts. Each visit starts the period again. */
export const REMEMBER_ME_MS = 30 * DAY_MS;

// Without "Remember me" the browser drops the cookie when it closes, so the
// server only needs to forget sessions that have gone quiet.
const BROWSER_SESSION_IDLE_MS = DAY_MS;

// Every request renews the session. Writing each renewal to disk would be
// wasteful, so only save one when the stored expiry is this far out of date.
const RENEWAL_SAVE_INTERVAL_MS = 60 * 60 * 1000;

export function writePrivateFile(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmpPath = path + ".tmp";
  writeFileSync(tmpPath, contents, { encoding: "utf-8", mode: 0o600 });
  renameSync(tmpPath, path);
}

/** Signs the login cookies. Must stay the same across restarts or every login is lost. */
export function getSessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  try {
    if (existsSync(SECRET_FILE)) {
      const saved = readFileSync(SECRET_FILE, "utf-8").trim();
      if (saved) return saved;
    }
  } catch (err) {
    console.warn("[LocalMail] Could not read data/.session-secret; creating a new one.", err);
  }
  const secret = randomBytes(32).toString("hex");
  try {
    writePrivateFile(SECRET_FILE, secret);
  } catch (err) {
    console.warn("[LocalMail] Could not save data/.session-secret; logins will be lost on restart.", err);
  }
  return secret;
}

const MAX_ENDED = 1000;

interface StoredSession {
  data: SessionData;
  expiresAt: number;
}

/** Keeps sessions in memory and mirrors them to a file in the data volume. */
export class FileSessionStore extends session.Store {
  private sessions = new Map<string, StoredSession>();
  /** Why recent sign-ins ended, so that the next one from the same browser can say so. */
  private ended = new Map<string, string>();

  constructor(private filePath: string = SESSIONS_FILE) {
    super();
    this.readSavedSessions();
  }

  get(sid: string, callback: (err: any, session?: SessionData | null) => void): void {
    const entry = this.sessions.get(sid);
    if (entry && entry.expiresAt <= Date.now()) {
      this.expire(sid, entry);
      this.save();
      setImmediate(callback, null, null);
      return;
    }
    // Copy, so that a request cannot change the stored session without saving it.
    setImmediate(callback, null, entry ? structuredClone(entry.data) : null);
  }

  set(sid: string, data: SessionData, callback?: (err?: any) => void): void {
    this.sessions.set(sid, this.toEntry(data));
    this.save();
    if (callback) setImmediate(callback);
  }

  touch(sid: string, data: SessionData, callback?: () => void): void {
    const entry = this.sessions.get(sid);
    // A missing entry was logged out while this request was running: leave it out.
    if (entry) {
      const renewed = this.toEntry(data);
      if (renewed.expiresAt - entry.expiresAt >= RENEWAL_SAVE_INTERVAL_MS) {
        this.sessions.set(sid, renewed);
        this.save();
      }
    }
    if (callback) setImmediate(callback);
  }

  destroy(sid: string, callback?: (err?: any) => void): void {
    if (this.sessions.delete(sid)) {
      this.end(sid, "it was signed out");
      this.save();
    }
    if (callback) setImmediate(callback);
  }

  /** Signs a user out everywhere, except for the session given in keepSid. */
  destroyForUser(userId: string, keepSid?: string): void {
    let count = 0;
    this.sessions.forEach((entry, sid) => {
      if (entry.data.userId === userId && sid !== keepSid) {
        this.sessions.delete(sid);
        this.end(sid, "the password was reset");
        count++;
      }
    });
    if (count > 0) {
      this.save();
      addLog(userId, "warn", "Auth", `Signed out on ${count} device(s), because an admin reset the password`);
    }
  }

  /** Why this sign-in no longer works, if the server remembers. */
  whyEnded(sid: string): string | undefined {
    return this.ended.get(sid);
  }

  private end(sid: string, reason: string): void {
    this.ended.set(sid, reason);
    if (this.ended.size > MAX_ENDED) this.ended.delete(this.ended.keys().next().value!);
  }

  private expire(sid: string, { data }: StoredSession): void {
    this.sessions.delete(sid);
    const unused = data.cookie.originalMaxAge == null ? "24 hours (Remember me was off)" : "30 days";
    this.end(sid, `it had not been used for ${unused}`);
    if (data.userId) addLog(data.userId, "info", "Auth", `The sign-in on ${data.device ?? "a device"} ended: not used for ${unused}`);
  }

  private toEntry(data: SessionData): StoredSession {
    const plain = JSON.parse(JSON.stringify(data)) as SessionData;
    const lifetime = data.cookie.originalMaxAge ?? BROWSER_SESSION_IDLE_MS;
    return { data: plain, expiresAt: Date.now() + lifetime };
  }

  private readSavedSessions(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const saved = JSON.parse(readFileSync(this.filePath, "utf-8")) as Record<string, StoredSession>;
      const now = Date.now();
      for (const [sid, entry] of Object.entries(saved)) {
        if (!entry?.data?.cookie) continue;
        if (entry.expiresAt > now) this.sessions.set(sid, entry);
        else this.expire(sid, entry);
      }
    } catch (err) {
      console.warn("[LocalMail] Could not read data/sessions.json; everyone will need to sign in again.", err);
    }
  }

  private save(): void {
    const now = Date.now();
    this.sessions.forEach((entry, sid) => {
      if (entry.expiresAt <= now) this.expire(sid, entry);
    });
    try {
      writePrivateFile(this.filePath, JSON.stringify(Object.fromEntries(this.sessions)));
    } catch (err) {
      console.warn("[LocalMail] Could not save data/sessions.json; logins will be lost on restart.", err);
    }
  }
}

export const sessionStore = new FileSessionStore();
