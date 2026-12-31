/**
 * Saves the pictures in an email when it arrives, so that opening it later loads nothing from
 * the sender. Every email's pictures are loaded, whether or not it is ever read, so the sender
 * learns nothing about reading.
 *
 * Pictures are kept by address and shared between emails. They live outside the user's own
 * folder: backups stay small, and a restore leaves them in place.
 */
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "fs";
import { writeFile } from "fs/promises";
import { join } from "path";
import type { Email, PicturesState } from "@shared/schema";
import { looksLikeHtml, resolveUrl } from "@shared/html";
import { addLog } from "./logger.js";
import { fetchPicture, PictureError } from "./pictureFetch.js";
import { blockTrackingPixels } from "./trackingPixels.js";

const PICTURES_DIR = join("data", "pictures");
/** For each user. Past this, the pictures of the emails saved longest ago go first. */
export const limits = { total: 2 * 1024 ** 3 };
const MAX_PER_EMAIL = 150;
const PER_EMAIL_MS = 60_000;
const AT_ONCE = 6;
const RETRY_AFTER_MS = 3000;
/** Newsletters reuse addresses for new pictures, so an address is loaded again after this. */
const FRESH_MS = 24 * 60 * 60 * 1000;

type Saved = { type: string; size: number; at: number };
type Failed = { failed: "retry" | "gone"; at: number };
/** arrival: new mail. older: mail from before this existed. asked: the user wants them now. */
type Reason = "asked" | "arrival" | "older";

interface Index {
  pictures: Record<string, Saved | Failed>;
  /** `asked` if some pictures were loaded only once the email was open. */
  emails: Record<string, { pictures: string[]; asked?: boolean }>;
  /** Kept on disk, so that a restart doesn't leave an email without its pictures. */
  waiting: Record<string, Reason>;
}

export const htmlField = (email: Email): "bodyHtml" | "body" | undefined =>
  email.bodyHtml ? "bodyHtml" : looksLikeHtml(email.body || "") ? "body" : undefined;

/** One spelling for each address, or undefined if it isn't on the web. */
function normalise(address: string): string | undefined {
  try {
    const url = new URL(address);
    url.hash = "";
    return /^https?:$/.test(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** The full addresses of the pictures that `blockTrackingPixels` left in an email. */
export function pictureAddresses({ pictures, base }: { pictures: string[]; base?: string }): string[] {
  const found = pictures.map(raw => normalise(resolveUrl(raw, base))).filter(url => url !== undefined);
  return Array.from(new Set(found)).slice(0, MAX_PER_EMAIL);
}

const keyOf = (url: string) => createHash("sha256").update(url).digest("hex");

class PictureStore {
  private index: Index = { pictures: Object.create(null), emails: {}, waiting: {} };
  private uses = new Map<string, number>();
  private total = 0;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private running = false;
  private closed = false;
  readonly dir: string;

  constructor(readonly userId: string) {
    this.dir = join(PICTURES_DIR, userId);
    const file = join(this.dir, "index.json");
    if (!existsSync(file)) return;
    try {
      this.index = { ...this.index, ...JSON.parse(readFileSync(file, "utf-8")) };
    } catch (err: any) {
      addLog(userId, "warn", "Pictures", `The list of saved pictures could not be read, so it starts again: ${err.message}`);
    }
    for (const p of Object.values(this.index.pictures)) if ("size" in p) this.total += p.size;
    for (const { pictures } of Object.values(this.index.emails)) for (const key of pictures) this.uses.set(key, (this.uses.get(key) || 0) + 1);
  }

  private changed() {
    if (this.closed) return;
    this.saveTimer ??= setTimeout(() => this.save(), 1000);
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (this.closed) return;
    mkdirSync(this.dir, { recursive: true });
    const file = join(this.dir, "index.json");
    writeFileSync(`${file}.tmp`, JSON.stringify(this.index));
    renameSync(`${file}.tmp`, file);
  }

  close() {
    this.closed = true;
    clearTimeout(this.saveTimer);
  }

  private removePicture(key: string) {
    const picture = this.index.pictures[key];
    if (picture && "size" in picture) {
      this.total -= picture.size;
      rmSync(join(this.dir, key), { force: true });
    }
    delete this.index.pictures[key];
  }

  forget(emailId: string) {
    delete this.index.waiting[emailId];
    this.release(emailId);
  }

  private release(emailId: string) {
    const email = this.index.emails[emailId];
    if (!email) return;
    delete this.index.emails[emailId];
    for (const key of email.pictures) {
      const left = (this.uses.get(key) || 1) - 1;
      if (left > 0) this.uses.set(key, left);
      else {
        this.uses.delete(key);
        this.removePicture(key);
      }
    }
    this.changed();
  }

  /** Drops what belongs to no email, such as after a restore. */
  tidy(hasEmail: (id: string) => boolean) {
    for (const id of [...Object.keys(this.index.emails), ...Object.keys(this.index.waiting)]) if (!hasEmail(id)) this.forget(id);
    if (!existsSync(this.dir)) return;
    for (const name of readdirSync(this.dir)) {
      if (/^[0-9a-f]{64}$/.test(name) && !(this.index.pictures[name] && "size" in this.index.pictures[name])) rmSync(join(this.dir, name), { force: true });
    }
  }

  find(url: string): { path: string; type: string } | undefined {
    const address = normalise(url);
    const key = address && keyOf(address);
    const picture = key ? this.index.pictures[key] : undefined;
    return picture && "size" in picture ? { path: join(this.dir, key!), type: picture.type } : undefined;
  }

  state(emailId: string, addresses: string[]): PicturesState {
    const missing = addresses.filter(url => {
      const picture = this.index.pictures[keyOf(url)];
      return !picture || ("failed" in picture && picture.failed === "retry");
    }).length;
    return {
      saving: emailId in this.index.waiting,
      total: addresses.length,
      missing,
      asked: this.index.emails[emailId]?.asked || undefined,
    };
  }

  isWaiting(emailId: string) { return emailId in this.index.waiting; }
  hasSaved(emailId: string) { return emailId in this.index.emails; }
  waitingCount() { return Object.keys(this.index.waiting).length; }

  add(emailId: string, reason: Reason) {
    if (reason !== "asked" && this.isWaiting(emailId)) return;
    this.index.waiting[emailId] = reason;
    this.changed();
    void this.run();
  }

  async run() {
    if (this.running || !deps) return;
    this.running = true;
    try {
      for (;;) {
        const waiting = Object.entries(this.index.waiting);
        const next = waiting.find(([, reason]) => reason === "asked") ?? waiting.find(([, reason]) => reason === "arrival") ?? waiting[0];
        if (!next || this.closed) break;
        const [id, reason] = next;
        try {
          // Older mail must not push out the pictures of newer mail
          if (reason !== "older" || this.total < limits.total / 2) await this.saveEmail(id, reason);
        } catch (err: any) {
          addLog(this.userId, "error", "Pictures", `Could not save the pictures of an email: ${err.message}`);
        }
        // Asked for in the meantime: it gets a turn of its own
        if (this.index.waiting[id] === reason) delete this.index.waiting[id];
        this.changed();
      }
    } finally {
      this.running = false;
    }
  }

  private async saveEmail(id: string, reason: Reason) {
    const email = await deps!.getEmail(this.userId, id);
    const field = email && htmlField(email);
    if (!email || !field) return;
    const addresses = pictureAddresses(blockTrackingPixels(email[field]!));
    if (addresses.length === 0) return;

    const now = Date.now();
    const wanted = addresses.filter(url => {
      const known = this.index.pictures[keyOf(url)];
      if (!known || ("failed" in known && known.failed === "retry")) return true;
      return reason === "arrival" && now - known.at > FRESH_MS;
    });
    const deadline = AbortSignal.timeout(PER_EMAIL_MS);
    let failed = await this.load(wanted, deadline);
    if (failed.length > 0 && !deadline.aborted) {
      await new Promise(resolve => setTimeout(resolve, RETRY_AFTER_MS));
      failed = await this.load(failed, deadline);
    }
    // Asked for by the user, so there is no point in offering it again
    if (reason === "asked") for (const url of failed) this.index.pictures[keyOf(url)] = { failed: "gone", at: Date.now() };
    if (this.closed) return;

    const keys = addresses.map(keyOf);
    if (!(await deps!.getEmail(this.userId, id))) {
      for (const key of keys) if (!this.uses.has(key)) this.removePicture(key); // deleted meanwhile
      return;
    }
    const before = this.index.emails[id];
    for (const key of keys) this.uses.set(key, (this.uses.get(key) || 0) + 1);
    if (before) this.release(id);
    this.index.emails[id] = { pictures: keys, ...(reason === "asked" && wanted.length > 0 || before?.asked ? { asked: true } : {}) };
    if (failed.length > 0) addLog(this.userId, "warn", "Pictures", `${failed.length} of ${addresses.length} picture(s) in "${email.subject}" could not be saved`);

    for (const oldest of Object.keys(this.index.emails)) {
      if (this.total <= limits.total || oldest === id) break;
      this.forget(oldest);
    }
  }

  /** Returns the addresses that are worth another try. */
  private async load(urls: string[], deadline: AbortSignal): Promise<string[]> {
    const left = [...urls];
    const retry: string[] = [];
    const worker = async () => {
      for (let url = left.shift(); url; url = left.shift()) {
        const key = keyOf(url);
        try {
          const { data, type } = await fetchPicture(url, deadline);
          if (this.closed) return;
          mkdirSync(this.dir, { recursive: true });
          await writeFile(join(this.dir, key), data);
          const old = this.index.pictures[key];
          this.total += data.length - (old && "size" in old ? old.size : 0);
          this.index.pictures[key] = { type, size: data.length, at: Date.now() };
        } catch (err) {
          const permanent = err instanceof PictureError && err.permanent;
          if (!permanent) retry.push(url);
          const old = this.index.pictures[key];
          // An old copy is better than none
          if (!old || "failed" in old) this.index.pictures[key] = { failed: permanent ? "gone" : "retry", at: Date.now() };
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    return retry;
  }
}

const stores = new Map<string, PictureStore>();
/** Set at start. Until then, everything waits. */
let deps: { getEmail: (userId: string, id: string) => Promise<Email | undefined> } | undefined;

export function picturesOf(userId: string): PictureStore {
  let store = stores.get(userId);
  if (!store) stores.set(userId, store = new PictureStore(userId));
  return store;
}

/** Call once at start. Goes on with what was still waiting when the app stopped. */
export function startPictures(getEmail: NonNullable<typeof deps>["getEmail"], users: { id: string; hasEmail: (id: string) => boolean }[]) {
  deps = { getEmail };
  for (const { id, hasEmail } of users) {
    picturesOf(id).tidy(hasEmail);
    void picturesOf(id).run();
  }
}

export function removeAllPictures(userId: string) {
  picturesOf(userId).close();
  stores.delete(userId);
  rmSync(join(PICTURES_DIR, userId), { recursive: true, force: true });
}

// ─── Addresses in mail being written ────────────────────────────────────────

const SAVED_COPY = /(?:https?:\/\/[^\s"'<>()/]+)?\/api\/pictures\?url=([\w.~!*%-]+)/g;

/**
 * Quoted pictures are shown to the writer from the saved copies, whose address means nothing
 * to anyone else. This puts the original addresses back before an email is stored or sent.
 */
export function restorePictureAddresses(html: string): string {
  return html.replace(SAVED_COPY, (all, encoded: string) => {
    try {
      return decodeURIComponent(encoded).replace(/[&"'<>]/g, c => `&#${c.charCodeAt(0)};`);
    } catch {
      return all;
    }
  });
}
