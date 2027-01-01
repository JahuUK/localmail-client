import { type Email, type InsertEmail, type MailAccount, type InsertMailAccount, type User, type InsertUser, type EmailLabel, type InsertLabel, type GeneralSettings, type CustomFolder, type InsertCustomFolder, type EmailRule, type InsertEmailRule, type BackupConfig, type BackupRecovery } from "@shared/schema";
import { randomUUID } from "crypto";
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync, renameSync, readdirSync, unlinkSync, rmSync } from "fs";
import { dirname, join } from "path";
import { createHash, createCipheriv, createDecipheriv, randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { daysFromNow, settlesFollowUp } from "./followUps";
import { fold, parseSearchQuery } from "@shared/search";
import { makeSnippet } from "@shared/snippet";
import { createMatcher, toSearchText, type SearchText } from "./searchText";
import { picturesOf, removeAllPictures } from "./pictures";
import { findReplies, groupIntoThreads, parseMessageIds } from "./threads";

const DATA_DIR = "data";
const USERS_FILE = join(DATA_DIR, "users.json");
const ENCRYPTION_KEY_FILE = join(DATA_DIR, ".encryption-key");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidId(id: string): boolean {
  return UUID_RE.test(id);
}

let _encryptionKeyCache: Buffer | null = null;

function getEncryptionKey(): Buffer {
  if (_encryptionKeyCache) return _encryptionKeyCache;
  const envKey = process.env.ENCRYPTION_KEY;
  if (envKey) {
    const isValidHex = /^[0-9a-fA-F]{64}$/.test(envKey);
    if (isValidHex) {
      _encryptionKeyCache = Buffer.from(envKey, "hex");
      return _encryptionKeyCache;
    }
    console.warn(
      "[LocalMail] WARNING: ENCRYPTION_KEY is set but does not look like a valid 64-character hex string. " +
      "Generate one with: openssl rand -hex 32\n" +
      "[LocalMail] Falling back to auto-generated key stored in data/.encryption-key"
    );
  }
  if (existsSync(ENCRYPTION_KEY_FILE)) {
    _encryptionKeyCache = Buffer.from(readFileSync(ENCRYPTION_KEY_FILE, "utf-8").trim(), "hex");
    return _encryptionKeyCache;
  }
  const key = randomBytes(32);
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(ENCRYPTION_KEY_FILE, key.toString("hex"), "utf-8");
  console.log("[LocalMail] Generated new encryption key. Saved to data/.encryption-key — back this file up!");
  _encryptionKeyCache = key;
  return _encryptionKeyCache;
}

export function encryptString(text: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", key, iv);
  let encrypted = cipher.update(text, "utf-8", "hex");
  encrypted += cipher.final("hex");
  return iv.toString("hex") + ":" + encrypted;
}

export function decryptString(encrypted: string): string {
  try {
    if (!encrypted.includes(":")) return encrypted;
    const key = getEncryptionKey();
    const [ivHex, data] = encrypted.split(":");
    const iv = Buffer.from(ivHex, "hex");
    if (iv.length !== 16) return encrypted;
    const decipher = createDecipheriv("aes-256-cbc", key, iv);
    let decrypted = decipher.update(data, "hex", "utf-8");
    decrypted += decipher.final("utf-8");
    return decrypted;
  } catch {
    return encrypted;
  }
}

function isEncrypted(value: string): boolean {
  return /^[0-9a-f]{32}:[0-9a-f]+$/.test(value);
}

/**
 * Cheap check for the contents of an email file, which are either encrypted or
 * JSON starting with "{". isEncrypted() scans the whole text, which took longer
 * than reading and decrypting it.
 */
function isEncryptedFile(raw: string): boolean {
  return /^[0-9a-f]{32}:/.test(raw);
}

/** Lets waiting requests run in the middle of a long loop. */
function yieldToRequests(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

// Sync-only variant used in constructor-time migrations (one-time startup path,
// no HTTP request is waiting so blocking is acceptable).
function hashPasswordSync(password: string): string {
  return bcrypt.hashSync(password, 10);
}

function isLegacySha256(hash: string): boolean {
  return /^[0-9a-f]{64}$/.test(hash);
}

function verifyLegacySha256(password: string, hash: string): boolean {
  return createHash("sha256").update(password).digest("hex") === hash;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (isLegacySha256(hash)) {
    return verifyLegacySha256(password, hash);
  }
  return bcrypt.compare(password, hash);
}

export async function rehashIfNeeded(password: string, currentHash: string): Promise<string | null> {
  if (isLegacySha256(currentHash)) {
    return hashPassword(password);
  }
  return null;
}

/** Encrypts text with this server's key, the way everything in the data folder is. */
export const encryptStored = encryptString;

/** The text of a stored value, or undefined if this server's key does not open it. */
export function decryptStored(value: string): string | undefined {
  if (!isEncryptedFile(value)) return value;
  const text = decryptString(value);
  return text === value ? undefined : text;
}

/** Whether a stored email file can be read with the current encryption key. */
export function canReadEmailFile(raw: string): boolean {
  try {
    return typeof JSON.parse(isEncrypted(raw) ? decryptString(raw) : raw).id === "string";
  } catch {
    return false;
  }
}

/** Whether a stored password can be read with the current encryption key. */
export function canReadSecret(value: string): boolean {
  return !isEncrypted(value) || decryptString(value) !== value;
}

interface EmailIndex {
  id: string;
  sender: { name: string; email: string };
  to: { name: string; email: string }[];
  subject: string;
  snippet: string;
  date: string;
  dateMs: number;
  isUnread: boolean;
  isStarred: boolean;
  folder: string;
  labels?: string[];
  hasAttachments?: boolean;
  accountEmail?: string;
  trashedAt?: string;
  spammedAt?: string;
  messageId?: string;
  inReplyTo?: string;
  refs?: string[];
  sendStatus?: "sending" | "sent" | "failed";
  sendError?: string;
  scheduledFor?: string;
  scheduleHeld?: string;
  nextSendAt?: string;
  snoozedUntil?: string;
  snoozeReturnedAt?: string;
  sentMessageId?: string;
  isAutoReply?: boolean;
  followUpAt?: string;
}

/** Folders whose mail can't be snoozed, because it would come back to the wrong place. */
const NOT_SNOOZABLE = ["sent", "drafts", "scheduled", "trash", "spam"];

/** Where an email goes in a list. One back from being snoozed counts as new in the inbox. */
function listTime(e: EmailIndex): number {
  return e.folder === "inbox" && e.snoozeReturnedAt ? Math.max(e.dateMs, Date.parse(e.snoozeReturnedAt)) : e.dateMs;
}

function toIndexEntry(email: Email): EmailIndex {
  return {
    id: email.id,
    sender: email.sender,
    to: email.to,
    subject: email.subject,
    snippet: email.snippet,
    date: email.date,
    dateMs: email.date ? new Date(email.date).getTime() : 0,
    isUnread: email.isUnread,
    isStarred: email.isStarred,
    folder: email.folder,
    labels: email.labels,
    hasAttachments: !!(email.attachments && email.attachments.length > 0),
    accountEmail: email.accountEmail,
    trashedAt: email.trashedAt,
    spammedAt: email.spammedAt,
    messageId: email.messageId,
    inReplyTo: email.inReplyTo,
    refs: parseMessageIds(email.references, email.inReplyTo),
    sendStatus: email.sendStatus,
    sendError: email.sendError,
    scheduledFor: email.scheduledFor,
    scheduleHeld: email.scheduleHeld,
    nextSendAt: email.nextSendAt,
    snoozedUntil: email.snoozedUntil,
    snoozeReturnedAt: email.snoozeReturnedAt,
    sentMessageId: email.sentMessageId,
    isAutoReply: email.isAutoReply,
    followUpAt: email.followUpAt,
  };
}

/** Changing any of these changes what a search finds. */
const SEARCHED_FIELDS: (keyof Email)[] = ["sender", "to", "cc", "bcc", "subject", "snippet", "body", "bodyHtml", "attachments"];

/** How long to leave the app alone after a start before reading every email for search. */
const SEARCH_PREPARE_DELAY_MS = 10_000;

interface PageOptions {
  page?: number;
  limit?: number;
  /** Count and page by conversation, so that every message of a listed one is on its page */
  byThread?: boolean;
}

interface UserMeta {
  accounts: Record<string, MailAccount>;
  labels: Record<string, EmailLabel>;
  settings?: GeneralSettings;
  contacts?: Record<string, { name: string; email: string }>;
  customFolders?: Record<string, CustomFolder>;
  emailRules?: Record<string, EmailRule>;
  deletedMessageIds?: string[];
  backupConfig?: BackupConfig;
}

interface UsersData {
  users: Record<string, User>;
}

function userDir(userId: string): string {
  return join(DATA_DIR, "users", userId);
}

function userMetaFile(userId: string): string {
  return join(userDir(userId), "storage.json");
}

function userEmailsDir(userId: string): string {
  return join(userDir(userId), "emails");
}

function userAttachmentsDir(userId: string): string {
  return join(userDir(userId), "attachments");
}

export class UserStorage {
  private emailIndex: Map<string, EmailIndex>;
  private searchTexts = new Map<string, SearchText>();
  private links?: { threadIds: Map<string, string>; replies: Map<string, number> };
  private messageIdMap: Map<string, string>;
  private accounts: Map<string, MailAccount>;
  private labels: Map<string, EmailLabel>;
  private contacts: Map<string, { name: string; email: string }>;
  private customFolders: Map<string, CustomFolder>;
  private emailRules: Map<string, EmailRule>;
  private deletedMessageIds: Set<string>;
  private backupConfig: BackupConfig | null;
  private settings: GeneralSettings;
  private userId: string;
  private metaSaveTimeout: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(userId: string) {
    if (!isValidId(userId)) throw new Error("Invalid user ID");
    this.userId = userId;
    this.emailIndex = new Map();
    this.messageIdMap = new Map();
    this.accounts = new Map();
    this.labels = new Map();
    this.contacts = new Map();
    this.customFolders = new Map();
    this.emailRules = new Map();
    this.deletedMessageIds = new Set();
    this.backupConfig = null;
    this.settings = {
      displayDensity: "default",
      conversationView: true,
      showLabels: true,
      autoRefresh: true,
      refreshInterval: 30,
      notifyNewMail: true,
      undoSendSeconds: 10,
      signature: "",
      followUpDays: 0,
      trashRetentionDays: 30,
      spamRetentionDays: 30,
      defaultSendAccountId: "",
      emailsPerPage: 20,
      darkMode: false,
      mobileShowTagRow: true,
      blockTrackingPixels: true,
      savePictures: true,
      showTrackingPixelNotice: true,
      hideRecoveryReminder: false,
      confirmExternalLinks: true,
      trustedDomains: [],
      warnDangerousAttachments: true,
      replyStyle: "popout",
      clockFormat: "12h",
      vacationReplyEnabled: false,
      vacationSubject: "",
      vacationBody: "",
    };

    const emailsDir = userEmailsDir(userId);
    if (!existsSync(emailsDir)) mkdirSync(emailsDir, { recursive: true });

    const metaFile = userMetaFile(userId);
    if (existsSync(metaFile)) {
      this.loadMeta();
    } else {
      this.seedLabels();
      this.persistMetaSync();
    }
  }

  private loadMeta() {
    try {
      const raw = readFileSync(userMetaFile(this.userId), "utf-8");
      const data: UserMeta = JSON.parse(raw);

      let needsResave = false;
      for (const [id, account] of Object.entries(data.accounts || {})) {
        const migrated: MailAccount = {
          ...account,
          protocol: account.protocol || "pop3",
          smtpTls: account.smtpTls ?? (account.smtpPort === 465),
          deleteOnFetch: account.deleteOnFetch ?? false,
          autoFetchEnabled: account.autoFetchEnabled ?? true,
          autoFetchInterval: account.autoFetchInterval ?? 30,
        };
        if (migrated.password && !isEncrypted(migrated.password)) {
          migrated.password = encryptString(migrated.password);
          needsResave = true;
        }
        if (migrated.smtpPassword && !isEncrypted(migrated.smtpPassword)) {
          migrated.smtpPassword = encryptString(migrated.smtpPassword);
          needsResave = true;
        }
        this.accounts.set(id, migrated);
      }
      if (needsResave) {
        this.scheduleMetaSave();
        console.log(`User ${this.userId}: Encrypted plaintext mail account passwords.`);
      }
      for (const [id, label] of Object.entries(data.labels || {})) {
        this.labels.set(id, label);
      }
      for (const [key, contact] of Object.entries(data.contacts || {})) {
        this.contacts.set(key, contact);
      }
      for (const [id, folder] of Object.entries(data.customFolders || {})) {
        this.customFolders.set(id, folder);
      }
      for (const [id, rule] of Object.entries(data.emailRules || {})) {
        this.emailRules.set(id, rule);
      }
      if (data.deletedMessageIds) {
        for (const msgId of data.deletedMessageIds) {
          this.deletedMessageIds.add(msgId);
        }
      }
      if (data.backupConfig) {
        this.backupConfig = data.backupConfig;
      }
      if (data.settings) {
        // The setting's old name did nothing, and its default of 5 was saved for
        // everyone. Any other value was somebody's choice, so that one is kept.
        const { sendCancellation, ...settings } = data.settings as GeneralSettings & { sendCancellation?: number };
        if (sendCancellation !== undefined && sendCancellation !== 5) this.settings.undoSendSeconds = sendCancellation;
        this.settings = { ...this.settings, ...settings };
      }

      this.loadEmailIndex();
      console.log(`User ${this.userId}: Loaded ${this.emailIndex.size} emails, ${this.accounts.size} accounts, ${this.labels.size} labels`);
    } catch (err) {
      const metaFile = userMetaFile(this.userId);
      const keptAs = `${metaFile}.damaged-${Date.now()}`;
      console.error(`User ${this.userId}: Failed to load settings and accounts, starting with empty ones. The damaged file is kept as ${keptAs}:`, err);
      copyFileSync(metaFile, keptAs);
      this.seedLabels();
      this.loadEmailIndex();
      this.persistMetaSync();
    }
  }

  private loadEmailIndex() {
    const dir = userEmailsDir(this.userId);
    if (!existsSync(dir)) return;
    const files = readdirSync(dir).filter(f => f.endsWith(".json"));
    let migrated = 0;
    for (const file of files) {
      try {
        const filePath = join(dir, file);
        const raw = readFileSync(filePath, "utf-8");
        let content: string;
        if (isEncryptedFile(raw)) {
          content = decryptString(raw);
        } else {
          content = raw;
          const encrypted = encryptString(raw);
          const tmpPath = filePath + ".tmp";
          writeFileSync(tmpPath, encrypted, "utf-8");
          renameSync(tmpPath, filePath);
          migrated++;
        }
        const email: Email = JSON.parse(content);
        // Previews stored by older versions can hold a sender's styles instead of the message
        if (/^\s*96\s/.test(email.snippet || "")) email.snippet = makeSnippet(email.body || "");
        this.emailIndex.set(email.id, toIndexEntry(email));
        if (email.messageId) this.messageIdMap.set(email.messageId, email.id);
      } catch {}
    }
    if (migrated > 0) {
      console.log(`User ${this.userId}: Encrypted ${migrated} email files`);
    }
  }

  /**
   * Detaches this object from the disk because a restore is replacing the data.
   * Work that still holds it, such as a running mail check, then cannot write
   * the old data over the restored data.
   */
  close(): void {
    this.flush();
    this.closed = true;
    this.searchTexts.clear();
  }

  /** Writes any pending settings change now. */
  flush(): void {
    if (!this.metaSaveTimeout) return;
    clearTimeout(this.metaSaveTimeout);
    this.persistMetaSync();
  }

  private assertOpen() {
    if (this.closed) throw new Error("This mailbox was replaced by a restored backup");
  }

  private writeEmailFile(id: string, email: Email) {
    this.assertOpen();
    if (!isValidId(id)) throw new Error("Invalid email ID");
    const dir = userEmailsDir(this.userId);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const filePath = join(dir, `${id}.json`);
    const tmpPath = filePath + ".tmp";
    const jsonStr = JSON.stringify(email, null, 2);
    const encrypted = encryptString(jsonStr);
    writeFileSync(tmpPath, encrypted, "utf-8");
    renameSync(tmpPath, filePath);
  }

  private deleteEmailFile(id: string) {
    if (this.closed || !isValidId(id)) return;
    const filePath = join(userEmailsDir(this.userId), `${id}.json`);
    if (existsSync(filePath)) unlinkSync(filePath);
  }

  private readEmailFile(id: string): Email | undefined {
    if (!isValidId(id)) return undefined;
    const filePath = join(userEmailsDir(this.userId), `${id}.json`);
    if (!existsSync(filePath)) return undefined;
    try {
      const raw = readFileSync(filePath, "utf-8");
      const content = isEncryptedFile(raw) ? decryptString(raw) : raw;
      return JSON.parse(content);
    } catch {
      return undefined;
    }
  }

  private scheduleMetaSave() {
    if (this.closed) return;
    if (this.metaSaveTimeout) clearTimeout(this.metaSaveTimeout);
    this.metaSaveTimeout = setTimeout(() => this.persistMetaSync(), 100);
  }

  private persistMetaSync() {
    this.metaSaveTimeout = null;
    if (this.closed) return;
    const data: UserMeta = {
      accounts: Object.fromEntries(this.accounts),
      labels: Object.fromEntries(this.labels),
      settings: this.settings,
      contacts: Object.fromEntries(this.contacts),
      customFolders: Object.fromEntries(this.customFolders),
      emailRules: Object.fromEntries(this.emailRules),
      deletedMessageIds: Array.from(this.deletedMessageIds),
      backupConfig: this.backupConfig || undefined,
    };
    const dir = userDir(this.userId);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const metaFile = userMetaFile(this.userId);
    const tmpFile = metaFile + ".tmp";
    writeFileSync(tmpFile, JSON.stringify(data, null, 2), "utf-8");
    renameSync(tmpFile, metaFile);
  }

  private seedLabels() {
    const defaults: InsertLabel[] = [
      { name: "Work", color: "#1a73e8" },
      { name: "Personal", color: "#16a765" },
      { name: "Finance", color: "#f5a623" },
      { name: "Travel", color: "#a142f4" },
      { name: "Updates", color: "#e37400" },
      { name: "Social", color: "#e91e63" },
      { name: "Promotions", color: "#4caf50" },
    ];
    for (const l of defaults) {
      const id = randomUUID();
      this.labels.set(id, { ...l, id });
    }
  }

  /** Emails that are waiting to be sent, or were being sent when the app stopped. */
  getOutgoing(): Pick<Email, "id" | "folder" | "sendStatus" | "scheduledFor" | "scheduleHeld" | "nextSendAt" | "sendError" | "subject">[] {
    return Array.from(this.emailIndex.values()).filter(e =>
      (e.folder === "scheduled" && e.scheduledFor) ||
      (e.sendStatus === "sending" && e.folder !== "trash" && e.folder !== "spam"));
  }

  getAttachmentsDir(): string {
    return userAttachmentsDir(this.userId);
  }

  hasMessageId(messageId: string): boolean {
    if (!messageId) return false;
    if (this.deletedMessageIds.has(messageId)) return true;
    return this.messageIdMap.has(messageId);
  }

  getKnownMessageIds(): Set<string> {
    // Deleted ones too, or a check that looks far back would download them again
    return new Set([...this.messageIdMap.keys(), ...this.deletedMessageIds]);
  }

  get emailCount(): number {
    return this.emailIndex.size;
  }

  hasEmail(id: string): boolean {
    return this.emailIndex.has(id);
  }

  /** Mail received or sent since then, newest first, without Trash, Spam and Drafts. */
  getEmailIdsSince(time: number): string[] {
    return Array.from(this.emailIndex.values())
      .filter(e => e.dateMs >= time && !["trash", "spam", "drafts"].includes(e.folder))
      .sort((a, b) => b.dateMs - a.dateMs)
      .map(e => e.id);
  }

  getEmailIndexByMessageId(messageId: string): { id: string; hasAttachments: boolean } | undefined {
    if (!messageId) return undefined;
    const emailId = this.messageIdMap.get(messageId);
    if (!emailId) return undefined;
    const idx = this.emailIndex.get(emailId);
    if (!idx) return undefined;
    return { id: idx.id, hasAttachments: idx.hasAttachments || false };
  }

  /** Returns every email for the given account that is missing attachments and has a known Message-ID. */
  getEmailsNeedingAttachmentRepair(accountEmail: string): Array<{ id: string; messageId: string }> {
    const results: Array<{ id: string; messageId: string }> = [];
    for (const idx of this.emailIndex.values()) {
      if (
        idx.accountEmail === accountEmail &&
        !idx.hasAttachments &&
        idx.messageId
      ) {
        results.push({ id: idx.id, messageId: idx.messageId });
      }
    }
    return results;
  }

  /** How emails relate to each other. Kept until mail arrives, goes or changes. */
  private getLinks() {
    if (!this.links) {
      const entries = Array.from(this.emailIndex.values());
      const own = Array.from(this.accounts.values()).map(a => a.email);
      this.links = { threadIds: groupIntoThreads(entries, own), replies: findReplies(entries, own) };
    }
    return this.links;
  }

  /** When the user last replied to this email, if they did. */
  getRepliedAt(messageId?: string): string | undefined {
    const time = messageId && this.getLinks().replies.get(messageId);
    return time ? new Date(time).toISOString() : undefined;
  }

  private toListed({ refs, inReplyTo, ...idx }: EmailIndex): Email {
    return {
      ...idx,
      body: "",
      labels: idx.labels || [],
      threadId: this.getLinks().threadIds.get(idx.id),
      repliedAt: this.getRepliedAt(idx.messageId),
    };
  }

  /** One page of entries that are already sorted newest first. */
  private toPage(entries: EmailIndex[], opts?: PageOptions): { emails: Email[]; total: number } {
    const limit = opts?.limit || 0;
    const start = (Math.max(1, opts?.page || 1) - 1) * limit;
    if (limit <= 0) return { emails: entries.map(e => this.toListed(e)), total: entries.length };
    if (!opts?.byThread) return { emails: entries.slice(start, start + limit).map(e => this.toListed(e)), total: entries.length };
    const { threadIds } = this.getLinks();
    const newestFirst = Array.from(new Set(entries.map(e => threadIds.get(e.id))));
    const onPage = new Set(newestFirst.slice(start, start + limit));
    return { emails: entries.filter(e => onPage.has(threadIds.get(e.id))).map(e => this.toListed(e)), total: newestFirst.length };
  }

  async getEmails(folder?: string, opts?: PageOptions): Promise<{ emails: Email[]; total: number }> {
    let entries = Array.from(this.emailIndex.values());
    if (folder === "starred") {
      entries = entries.filter(e => e.isStarred && e.folder !== "trash" && e.folder !== "spam");
    } else if (folder === "all") {
      entries = entries.filter(e => e.folder !== "spam" && e.folder !== "trash");
    } else if (folder) {
      entries = entries.filter(e => e.folder === folder);
    }
    entries.sort((a, b) => listTime(b) - listTime(a));
    return this.toPage(entries, opts);
  }

  /** What a notification shows about these emails. Leaves out any that no longer exist. */
  getNotificationDetails(ids: string[]) {
    return ids.flatMap(id => {
      const e = this.emailIndex.get(id);
      if (!e) return [];
      return [{
        id,
        from: e.sender.name || e.sender.email,
        subject: e.subject,
        account: e.accountEmail,
        isWaiting: e.isUnread && e.folder === "inbox",
      }];
    });
  }

  async getEmailsByLabel(labelId: string, opts?: PageOptions): Promise<{ emails: Email[]; total: number }> {
    const entries = Array.from(this.emailIndex.values())
      .filter(e => e.labels?.includes(labelId) && e.folder !== "trash" && e.folder !== "spam");
    entries.sort((a, b) => listTime(b) - listTime(a));
    return this.toPage(entries, opts);
  }

  async getEmail(id: string): Promise<Email | undefined> {
    return this.readEmailFile(id);
  }

  async createEmail(email: InsertEmail): Promise<Email> {
    const id = randomUUID();
    const newEmail: Email = { ...email, id, labels: email.labels || [] };
    if (email.folder === "sent" || email.folder === "scheduled") {
      this.collectContactsFromRecipients(email.to);
      this.collectContactsFromRecipients(email.cc);
      this.collectContactsFromRecipients(email.bcc);
    }
    this.writeEmailFile(id, newEmail);
    this.emailIndex.set(id, toIndexEntry(newEmail));
    this.links = undefined;
    if (email.messageId) this.messageIdMap.set(email.messageId, id);
    return newEmail;
  }

  async updateEmail(id: string, updates: Partial<Email>): Promise<Email | undefined> {
    const email = this.readEmailFile(id);
    if (!email) return undefined;
    const updated = { ...email, ...updates, id };
    this.writeEmailFile(id, updated);
    if (SEARCHED_FIELDS.some(field => field in updates)) this.searchTexts.delete(id);
    const idx = this.emailIndex.get(id);
    if (idx) {
      // Only the updated fields: a bulk change may be in the index but not on disk yet.
      const entry = toIndexEntry(updated);
      for (const key of Object.keys(entry) as (keyof EmailIndex)[]) {
        if (key in updates) Object.assign(idx, { [key]: entry[key] });
      }
      if ("date" in updates) idx.dateMs = entry.dateMs;
      if ("inReplyTo" in updates || "references" in updates) idx.refs = entry.refs;
      if (Object.keys(updates).some(key => !["isUnread", "isStarred", "labels", "followUpAt"].includes(key))) this.links = undefined;
      if ("attachments" in updates) idx.hasAttachments = entry.hasAttachments;
    }
    return updated;
  }

  async deleteEmail(id: string): Promise<boolean> {
    if (this.closed) return false;
    if (!isValidId(id)) return false;
    const idx = this.emailIndex.get(id);
    if (!idx) return false;
    if (idx.messageId) {
      this.deletedMessageIds.add(idx.messageId);
      this.messageIdMap.delete(idx.messageId);
      this.scheduleMetaSave();
    }
    this.emailIndex.delete(id);
    this.searchTexts.delete(id);
    this.links = undefined;
    this.deleteEmailFile(id);
    picturesOf(this.userId).forget(id);
    try {
      const attDir = join(userAttachmentsDir(this.userId), id);
      if (existsSync(attDir)) rmSync(attDir, { recursive: true });
    } catch {}
    return true;
  }

  async moveEmail(id: string, folder: string): Promise<Email | undefined> {
    const now = new Date().toISOString();
    const updates: Partial<Email> = { folder };
    if (folder === "trash") {
      updates.trashedAt = now;
      updates.spammedAt = undefined;
    } else if (folder === "spam") {
      updates.spammedAt = now;
      updates.trashedAt = undefined;
    } else {
      updates.trashedAt = undefined;
      updates.spammedAt = undefined;
    }
    return this.updateEmail(id, updates);
  }

  /** Hides received emails until a time. Returns how many were snoozed. */
  async snoozeEmails(ids: string[], until: Date): Promise<number> {
    let snoozed = 0;
    for (const id of ids) {
      const idx = this.emailIndex.get(id);
      if (!idx || NOT_SNOOZABLE.includes(idx.folder)) continue;
      if (await this.updateEmail(id, { folder: "snoozed", snoozedUntil: until.toISOString() })) snoozed++;
    }
    return snoozed;
  }

  /** Whether an email has a time to come back at. Without one it would stay in Snoozed for good. */
  hasSnoozeTime(id: string): boolean {
    return !!this.emailIndex.get(id)?.snoozedUntil;
  }

  /**
   * Puts snoozed emails whose time has come back in the inbox, and those in the
   * same conversation as newly arrived mail. Returns the subject of each conversation.
   */
  async wakeSnoozed(arrivedIds: string[] = []): Promise<{ id: string; subject: string }[]> {
    const snoozed = Array.from(this.emailIndex.values()).filter(e => e.folder === "snoozed" && e.snoozedUntil);
    if (snoozed.length === 0) return [];
    const now = Date.now();
    const { threadIds } = this.getLinks();
    const answered = new Set(arrivedIds
      .filter(id => this.emailIndex.get(id)?.folder === "inbox")
      .map(id => threadIds.get(id)));
    const waking = snoozed
      .filter(e => Date.parse(e.snoozedUntil!) <= now || answered.has(threadIds.get(e.id)))
      .sort((a, b) => b.dateMs - a.dateMs);

    const newest = new Map<string | undefined, { id: string; subject: string }>();
    for (const { id, subject } of waking) {
      const threadId = threadIds.get(id);
      // Only the newest message of a conversation becomes unread again
      const unread = newest.has(threadId) ? {} : { isUnread: true };
      const updates = { folder: "inbox", snoozedUntil: undefined, snoozeReturnedAt: new Date(now).toISOString(), ...unread };
      if (await this.updateEmail(id, updates) && !newest.has(threadId)) newest.set(threadId, { id, subject });
    }
    return Array.from(newest.values());
  }

  /** Sets, moves or (with 0 days) clears the reminder on a sent email. */
  async setFollowUp(id: string, days: number): Promise<Email | undefined> {
    return this.updateEmail(id, { followUpAt: days > 0 ? daysFromNow(days) : undefined });
  }

  /**
   * Clears the reminder on sent emails that have been answered. This runs when
   * mail arrives, so that deleting the answer later doesn't bring a reminder up.
   */
  async settleFollowUps(): Promise<void> {
    const entries = Array.from(this.emailIndex.values());
    const waiting = entries.filter(e => e.followUpAt);
    if (waiting.length === 0) return;
    const { threadIds } = this.getLinks();
    const own = new Set(Array.from(this.accounts.values()).map(a => a.email.toLowerCase()));
    for (const sent of waiting) {
      if (entries.some(e => settlesFollowUp(sent, e, threadIds, own))) await this.setFollowUp(sent.id, 0);
    }
  }

  /** Sent emails whose reminder is due, longest waiting first. */
  async getDueFollowUps(): Promise<Email[]> {
    await this.settleFollowUps();
    const now = Date.now();
    return Array.from(this.emailIndex.values())
      .filter(e => e.followUpAt && Date.parse(e.followUpAt) <= now && e.folder !== "trash" && e.folder !== "spam")
      .sort((a, b) => a.dateMs - b.dateMs)
      .map(e => this.toListed(e));
  }

  async toggleStar(id: string): Promise<Email | undefined> {
    const idx = this.emailIndex.get(id);
    if (!idx) return undefined;
    return this.updateEmail(id, { isStarred: !idx.isStarred });
  }

  async markRead(id: string, isUnread: boolean): Promise<Email | undefined> {
    return this.updateEmail(id, { isUnread });
  }

  async bulkUpdateEmails(ids: string[], updates: Partial<Email>): Promise<number> {
    const validIds: string[] = [];
    for (const id of ids) {
      const idx = this.emailIndex.get(id);
      if (!idx) continue;
      // Update in-memory index immediately
      if (updates.isUnread !== undefined) idx.isUnread = updates.isUnread;
      if (updates.isStarred !== undefined) idx.isStarred = updates.isStarred;
      if (updates.folder !== undefined) idx.folder = updates.folder;
      if (updates.labels !== undefined) idx.labels = updates.labels;
      if (updates.trashedAt !== undefined) idx.trashedAt = updates.trashedAt;
      if (updates.spammedAt !== undefined) idx.spammedAt = updates.spammedAt;
      validIds.push(id);
    }
    if (updates.folder !== undefined) this.links = undefined;
    // Write files to disk in background after index is updated
    setImmediate(() => {
      for (const id of validIds) {
        try {
          const email = this.readEmailFile(id);
          if (email) this.writeEmailFile(id, { ...email, ...updates, id });
        } catch {}
      }
    });
    return validIds.length;
  }

  async bulkDeleteEmails(ids: string[]): Promise<{ trashed: number; deleted: number }> {
    const toTrash: string[] = [];
    const toDelete: string[] = [];
    // Classify using in-memory index — zero file reads
    for (const id of ids) {
      const idx = this.emailIndex.get(id);
      if (!idx) continue;
      if (idx.folder === "trash") toDelete.push(id);
      else toTrash.push(id);
    }
    const trashedAt = new Date().toISOString();
    // Update in-memory index immediately for trash moves
    for (const id of toTrash) {
      const idx = this.emailIndex.get(id);
      if (idx) { idx.folder = "trash"; idx.trashedAt = trashedAt; }
    }
    // Remove from index immediately for permanent deletes
    for (const id of toDelete) {
      const idx = this.emailIndex.get(id);
      if (idx?.messageId) this.deletedMessageIds.add(idx.messageId);
      this.emailIndex.delete(id);
      this.searchTexts.delete(id);
    }
    this.links = undefined;
    // Flush to disk in background — response is already on its way
    setImmediate(() => {
      for (const id of toTrash) {
        try {
          const email = this.readEmailFile(id);
          if (email) this.writeEmailFile(id, { ...email, folder: "trash", trashedAt });
        } catch {}
      }
      if (this.closed) return;
      for (const id of toDelete) {
        this.deleteEmailFile(id);
        picturesOf(this.userId).forget(id);
        try {
          const attDir = join(userAttachmentsDir(this.userId), id);
          if (existsSync(attDir)) rmSync(attDir, { recursive: true });
        } catch {}
      }
      this.scheduleMetaSave();
    });
    return { trashed: toTrash.length, deleted: toDelete.length };
  }

  getUnreadCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const idx of this.emailIndex.values()) {
      if (!idx.isUnread) continue;
      const folder = idx.folder || "inbox";
      counts[folder] = (counts[folder] || 0) + 1;
      if (idx.labels) {
        for (const labelId of idx.labels) {
          const key = `label:${labelId}`;
          counts[key] = (counts[key] || 0) + 1;
        }
      }
      if (idx.accountEmail) {
        const key = `account:${idx.accountEmail}`;
        counts[key] = (counts[key] || 0) + 1;
      }
    }
    return counts;
  }

  async addLabel(emailId: string, labelId: string): Promise<Email | undefined> {
    const email = this.readEmailFile(emailId);
    if (!email) return undefined;
    const labels = [...(email.labels || [])];
    if (!labels.includes(labelId)) labels.push(labelId);
    return this.updateEmail(emailId, { labels });
  }

  async removeLabel(emailId: string, labelId: string): Promise<Email | undefined> {
    const email = this.readEmailFile(emailId);
    if (!email) return undefined;
    const labels = (email.labels || []).filter(l => l !== labelId);
    return this.updateEmail(emailId, { labels });
  }

  private getSearchText(idx: EmailIndex): SearchText {
    const known = this.searchTexts.get(idx.id);
    if (known) return known;
    const email = this.readEmailFile(idx.id);
    const text = toSearchText(email || { ...idx, body: "" });
    if (email && !this.closed) this.searchTexts.set(idx.id, text);
    return text;
  }

  /** Reads every email once, so that the first search does not have to. */
  async prepareSearch(): Promise<void> {
    for (const idx of Array.from(this.emailIndex.values())) {
      if (this.closed) return;
      if (this.searchTexts.has(idx.id) || !this.emailIndex.has(idx.id)) continue;
      this.getSearchText(idx);
      await yieldToRequests();
    }
  }

  async searchEmails(opts: {
    query: string;
    folder?: string;
    label?: string;
    account?: string;
    /** Every folder except Trash and Spam, unless `folder` is one of those. */
    allMail?: boolean;
    hasAttachment?: boolean;
    unreadOnly?: boolean;
    starredOnly?: boolean;
    dateRange?: string;
  }): Promise<Email[]> {
    const { folder, label, account, allMail, unreadOnly, starredOnly, dateRange } = opts;
    const query = parseSearchQuery(opts.query);
    const hasAttachment = opts.hasAttachment || query.hasAttachment;
    const hasText = [query.terms, query.from, query.to, query.subject, query.filename].some(t => t.length > 0);
    const matches = createMatcher(query, new Set(Array.from(this.accounts.values()).map(a => a.email.toLowerCase())));
    const labelNames = new Map(Array.from(this.labels.values()).map(l => [l.id, fold(l.name)]));

    // Date range cutoff
    let fromDate: Date | null = null;
    if (dateRange) {
      fromDate = new Date();
      if (dateRange === "7d") fromDate.setDate(fromDate.getDate() - 7);
      else if (dateRange === "30d") fromDate.setDate(fromDate.getDate() - 30);
      else if (dateRange === "90d") fromDate.setDate(fromDate.getDate() - 90);
      else if (dateRange === "1y") fromDate.setFullYear(fromDate.getFullYear() - 1);
    }

    // Searches the same emails that the folder, label or account lists
    const inView = (idx: EmailIndex): boolean => {
      if (folder && idx.folder === folder) return true;
      const binned = idx.folder === "trash" || idx.folder === "spam";
      if (allMail) return !binned;
      if (label) return !binned && !!idx.labels?.includes(label);
      if (account) return !binned && idx.accountEmail === account;
      if (folder === "starred") return !binned && idx.isStarred;
      if (folder === "all") return !binned;
      return !folder;
    };

    const matching: EmailIndex[] = [];
    let sliceStart = Date.now();
    for (const idx of Array.from(this.emailIndex.values())) {
      if (!inView(idx)) continue;
      if (hasAttachment && !idx.hasAttachments) continue;
      if (unreadOnly && !idx.isUnread) continue;
      if (starredOnly && !idx.isStarred) continue;
      if (fromDate && new Date(idx.date) < fromDate) continue;
      if (hasText) {
        if (Date.now() - sliceStart > 20) {
          await yieldToRequests();
          sliceStart = Date.now();
          // Deleted while other requests ran
          if (!this.emailIndex.has(idx.id)) continue;
        }
        const labels = (idx.labels || []).map(id => labelNames.get(id) || "");
        if (!matches(this.getSearchText(idx), fold(idx.accountEmail || ""), labels)) continue;
      }
      matching.push(idx);
    }
    matching.sort((a, b) => b.dateMs - a.dateMs);
    return matching.map(idx => this.toListed(idx));
  }

  async getEmailsByAccount(accountEmail: string, opts?: PageOptions): Promise<{ emails: Email[]; total: number }> {
    const entries = Array.from(this.emailIndex.values())
      .filter(e => e.accountEmail === accountEmail && e.folder !== "trash" && e.folder !== "spam");
    entries.sort((a, b) => listTime(b) - listTime(a));
    return this.toPage(entries, opts);
  }

  async getLabels(): Promise<EmailLabel[]> {
    return Array.from(this.labels.values());
  }

  async getLabel(id: string): Promise<EmailLabel | undefined> {
    return this.labels.get(id);
  }

  async getLabelByName(name: string): Promise<EmailLabel | undefined> {
    return Array.from(this.labels.values()).find(l => l.name === name);
  }

  async createLabel(label: InsertLabel): Promise<EmailLabel> {
    const id = randomUUID();
    const newLabel: EmailLabel = { ...label, id };
    this.labels.set(id, newLabel);
    this.scheduleMetaSave();
    return newLabel;
  }

  async updateLabel(id: string, updates: Partial<EmailLabel>): Promise<EmailLabel | undefined> {
    const label = this.labels.get(id);
    if (!label) return undefined;
    const updated = { ...label, ...updates, id };
    this.labels.set(id, updated);
    this.scheduleMetaSave();
    return updated;
  }

  async deleteLabel(id: string): Promise<boolean> {
    const result = this.labels.delete(id);
    if (result) this.scheduleMetaSave();
    return result;
  }

  private decryptAccountPasswords(account: MailAccount): MailAccount {
    return {
      ...account,
      password: account.password ? decryptString(account.password) : account.password,
      smtpPassword: account.smtpPassword ? decryptString(account.smtpPassword) : account.smtpPassword,
    };
  }

  async getAccounts(): Promise<MailAccount[]> {
    return Array.from(this.accounts.values()).map(a => this.decryptAccountPasswords(a));
  }

  async getAccount(id: string): Promise<MailAccount | undefined> {
    const account = this.accounts.get(id);
    if (!account) return undefined;
    return this.decryptAccountPasswords(account);
  }

  async createAccount(account: InsertMailAccount): Promise<MailAccount> {
    const id = randomUUID();
    const newAccount: MailAccount = {
      ...account,
      id,
      password: account.password ? encryptString(account.password) : account.password,
      smtpPassword: account.smtpPassword ? encryptString(account.smtpPassword) : account.smtpPassword,
      lastFetched: null,
      autoFetchEnabled: account.autoFetchEnabled ?? true,
      autoFetchInterval: account.autoFetchInterval ?? 30,
    };
    this.accounts.set(id, newAccount);
    this.links = undefined;
    this.scheduleMetaSave();
    return this.decryptAccountPasswords(newAccount);
  }

  async updateAccount(id: string, updates: Partial<MailAccount>): Promise<MailAccount | undefined> {
    const account = this.accounts.get(id);
    if (!account) return undefined;
    const encryptedUpdates = { ...updates };
    if (encryptedUpdates.password) {
      encryptedUpdates.password = encryptString(encryptedUpdates.password);
    }
    if (encryptedUpdates.smtpPassword) {
      encryptedUpdates.smtpPassword = encryptString(encryptedUpdates.smtpPassword);
    }
    const updated = { ...account, ...encryptedUpdates, id };
    this.accounts.set(id, updated);
    this.links = undefined;
    this.scheduleMetaSave();
    return this.decryptAccountPasswords(updated);
  }

  async deleteAccount(id: string): Promise<boolean> {
    const result = this.accounts.delete(id);
    if (result) this.scheduleMetaSave();
    return result;
  }

  async getSettings(): Promise<GeneralSettings> {
    return { ...this.settings };
  }

  async updateSettings(updates: Partial<GeneralSettings>): Promise<GeneralSettings> {
    this.settings = { ...this.settings, ...updates };
    this.scheduleMetaSave();
    return { ...this.settings };
  }

  getBackupConfig(): BackupConfig | null {
    return this.backupConfig ? { ...this.backupConfig } : null;
  }

  async updateBackupConfig(config: BackupConfig): Promise<BackupConfig> {
    if (config.s3?.secretAccessKey && !isEncrypted(config.s3.secretAccessKey)) config.s3.secretAccessKey = encryptString(config.s3.secretAccessKey);
    if (config.azure?.connectionString && !isEncrypted(config.azure.connectionString)) config.azure.connectionString = encryptString(config.azure.connectionString);
    if (config.gcp?.keyJson && !isEncrypted(config.gcp.keyJson)) config.gcp.keyJson = encryptString(config.gcp.keyJson);
    this.backupConfig = config;
    this.scheduleMetaSave();
    return { ...this.backupConfig };
  }

  getDecryptedBackupConfig(): BackupConfig | null {
    if (!this.backupConfig) return null;
    const config = JSON.parse(JSON.stringify(this.backupConfig)) as BackupConfig;
    if (config.s3?.secretAccessKey && isEncrypted(config.s3.secretAccessKey)) {
      config.s3.secretAccessKey = decryptString(config.s3.secretAccessKey);
    }
    if (config.azure?.connectionString && isEncrypted(config.azure.connectionString)) {
      config.azure.connectionString = decryptString(config.azure.connectionString);
    }
    if (config.gcp?.keyJson && isEncrypted(config.gcp.keyJson)) {
      config.gcp.keyJson = decryptString(config.gcp.keyJson);
    }
    return config;
  }

  getUserId(): string {
    return this.userId;
  }

  getContacts(): { name: string; email: string }[] {
    return Array.from(this.contacts.values());
  }

  addContact(name: string, email: string): void {
    const key = email.toLowerCase();
    const existing = this.contacts.get(key);
    if (!existing || (name && name !== email && (!existing.name || existing.name === existing.email))) {
      this.contacts.set(key, { name: name || email, email });
      this.scheduleMetaSave();
    }
  }

  searchContacts(query: string): { name: string; email: string }[] {
    if (!query) return this.getContacts();
    const q = query.toLowerCase();
    return Array.from(this.contacts.values()).filter(
      c => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)
    );
  }

  private collectContactsFromRecipients(recipients: { name: string; email: string }[] | undefined): void {
    if (!recipients) return;
    for (const r of recipients) {
      this.addContact(r.name, r.email);
    }
  }

  async getCustomFolders(): Promise<CustomFolder[]> {
    return Array.from(this.customFolders.values());
  }

  async createCustomFolder(folder: InsertCustomFolder): Promise<CustomFolder> {
    const id = randomUUID();
    const newFolder: CustomFolder = { ...folder, id };
    this.customFolders.set(id, newFolder);
    this.scheduleMetaSave();
    return newFolder;
  }

  async updateCustomFolder(id: string, updates: Partial<CustomFolder>): Promise<CustomFolder | undefined> {
    const folder = this.customFolders.get(id);
    if (!folder) return undefined;
    const updated = { ...folder, ...updates, id };
    this.customFolders.set(id, updated);
    this.scheduleMetaSave();
    return updated;
  }

  async deleteCustomFolder(id: string): Promise<boolean> {
    const result = this.customFolders.delete(id);
    if (result) this.scheduleMetaSave();
    return result;
  }

  async getEmailRules(): Promise<EmailRule[]> {
    return Array.from(this.emailRules.values());
  }

  async createEmailRule(rule: InsertEmailRule): Promise<EmailRule> {
    const id = randomUUID();
    const newRule: EmailRule = { ...rule, id };
    this.emailRules.set(id, newRule);
    this.scheduleMetaSave();
    return newRule;
  }

  async updateEmailRule(id: string, updates: Partial<EmailRule>): Promise<EmailRule | undefined> {
    const rule = this.emailRules.get(id);
    if (!rule) return undefined;
    const updated = { ...rule, ...updates, id };
    this.emailRules.set(id, updated);
    this.scheduleMetaSave();
    return updated;
  }

  async deleteEmailRule(id: string): Promise<boolean> {
    const result = this.emailRules.delete(id);
    if (result) this.scheduleMetaSave();
    return result;
  }

  applyRulesToEmail<T extends InsertEmail>(email: T): T {
    const rules = Array.from(this.emailRules.values()).filter(r => r.enabled);
    for (const rule of rules) {
      const matches = rule.conditionLogic === "all"
        ? rule.conditions.every(c => this.matchCondition(email, c))
        : rule.conditions.some(c => this.matchCondition(email, c));
      if (matches) {
        if (rule.action === "move" && rule.targetFolder) {
          email = { ...email, folder: rule.targetFolder };
        } else if (rule.action === "label" && rule.targetLabel) {
          const labels = email.labels || [];
          if (!labels.includes(rule.targetLabel)) {
            email = { ...email, labels: [...labels, rule.targetLabel] };
          }
        } else if (rule.action === "star") {
          email = { ...email, isStarred: true };
        } else if (rule.action === "markRead") {
          email = { ...email, isUnread: false };
        }
      }
    }
    return email;
  }

  private matchCondition(email: InsertEmail, condition: { field: string; match: string; value: string }): boolean {
    let fieldValue = "";
    if (condition.field === "from") {
      fieldValue = `${email.sender.name} ${email.sender.email}`.toLowerCase();
    } else if (condition.field === "subject") {
      fieldValue = (email.subject || "").toLowerCase();
    } else if (condition.field === "to") {
      fieldValue = (email.to || []).map(t => `${t.name} ${t.email}`).join(" ").toLowerCase();
    }
    const val = condition.value.toLowerCase();
    switch (condition.match) {
      case "contains": return fieldValue.includes(val);
      case "equals": return fieldValue === val;
      case "startsWith": return fieldValue.startsWith(val);
      case "endsWith": return fieldValue.endsWith(val);
      default: return false;
    }
  }

  async applyRulesToAllEmails(): Promise<{ matched: number; total: number }> {
    const rules = Array.from(this.emailRules.values()).filter(r => r.enabled);
    if (rules.length === 0) return { matched: 0, total: 0 };

    let matched = 0;
    const total = this.emailIndex.size;

    for (const idx of Array.from(this.emailIndex.values())) {
      const fakeEmail: Email = {
        id: idx.id,
        sender: idx.sender,
        to: idx.to || [],
        subject: idx.subject,
        snippet: idx.snippet,
        body: "",
        date: idx.date,
        isUnread: idx.isUnread,
        isStarred: idx.isStarred,
        folder: idx.folder,
        labels: idx.labels || [],
        accountEmail: idx.accountEmail,
      };

      const result = this.applyRulesToEmail(fakeEmail);

      let changed = false;
      if (result.folder !== idx.folder) { idx.folder = result.folder; changed = true; }
      if (result.isStarred !== idx.isStarred) { idx.isStarred = result.isStarred; changed = true; }
      if (result.isUnread !== idx.isUnread) { idx.isUnread = result.isUnread; changed = true; }
      if (JSON.stringify(result.labels || []) !== JSON.stringify(idx.labels || [])) { idx.labels = result.labels; changed = true; }

      if (changed) {
        matched++;
        const full = this.readEmailFile(idx.id);
        if (full) {
          full.folder = idx.folder;
          full.isStarred = idx.isStarred;
          full.isUnread = idx.isUnread;
          full.labels = idx.labels;
          this.writeEmailFile(idx.id, full);
        }
      }
    }

    return { matched, total };
  }

  async purgeExpiredTrash(): Promise<number> {
    const retentionMs = (this.settings.trashRetentionDays || 30) * 24 * 60 * 60 * 1000;
    const now = Date.now();
    let purged = 0;
    for (const idx of Array.from(this.emailIndex.values())) {
      if (idx.folder === "trash" && idx.trashedAt) {
        const trashedTime = new Date(idx.trashedAt).getTime();
        if (now - trashedTime > retentionMs) {
          await this.deleteEmail(idx.id);
          purged++;
        }
      }
    }
    return purged;
  }

  async purgeExpiredSpam(): Promise<number> {
    const retentionMs = (this.settings.spamRetentionDays || 30) * 24 * 60 * 60 * 1000;
    const now = Date.now();
    let purged = 0;
    for (const idx of Array.from(this.emailIndex.values())) {
      if (idx.folder === "spam" && idx.spammedAt) {
        const spammedTime = new Date(idx.spammedAt).getTime();
        if (now - spammedTime > retentionMs) {
          await this.deleteEmail(idx.id);
          purged++;
        }
      }
    }
    return purged;
  }
}

export class GlobalStorage {
  private users: Map<string, User>;
  private userStorages: Map<string, UserStorage>;

  constructor() {
    this.users = new Map();
    this.userStorages = new Map();
    if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

    if (existsSync(USERS_FILE)) {
      try {
        const raw = readFileSync(USERS_FILE, "utf-8");
        const data: UsersData = JSON.parse(raw);
        for (const [id, user] of Object.entries(data.users || {})) {
          this.users.set(id, user);
        }
      } catch (err) {
        console.error("Failed to load users file:", err);
      }
    }

    this.migrateOldData();
    this.seedAdminFromEnv();

    console.log(`Global: ${this.users.size} users loaded`);
  }

  private migrateOldData() {
    const oldMetaFile = join(DATA_DIR, "storage.json");
    const oldEmailsDir = join(DATA_DIR, "emails");
    if (!existsSync(oldMetaFile) && !existsSync(oldEmailsDir)) return;

    if (this.users.size > 0) return;

    console.log("Migrating legacy single-user data to multi-user format...");

    const userId = randomUUID();
    const user: User = {
      id: userId,
      username: "admin",
      password: hashPasswordSync("admin"),
      displayName: "Admin",
      isAdmin: true,
    };
    this.users.set(userId, user);
    this.persistUsers();

    const uDir = userDir(userId);
    const uEmailsDir = userEmailsDir(userId);
    const uAttDir = join(uDir, "attachments");
    mkdirSync(uEmailsDir, { recursive: true });

    if (existsSync(oldMetaFile)) {
      try {
        const raw = readFileSync(oldMetaFile, "utf-8");
        const data = JSON.parse(raw);
        const newMeta: UserMeta = {
          accounts: data.accounts || {},
          labels: data.labels || {},
          settings: data.settings,
        };
        writeFileSync(userMetaFile(userId), JSON.stringify(newMeta, null, 2), "utf-8");
      } catch {}
      try { unlinkSync(oldMetaFile); } catch {}
    }

    if (existsSync(oldEmailsDir)) {
      try {
        const files = readdirSync(oldEmailsDir).filter(f => f.endsWith(".json"));
        for (const file of files) {
          const src = join(oldEmailsDir, file);
          const dst = join(uEmailsDir, file);
          writeFileSync(dst, readFileSync(src));
          unlinkSync(src);
        }
        rmSync(oldEmailsDir, { recursive: true, force: true });
      } catch {}
    }

    const oldAttDir = join(DATA_DIR, "attachments");
    if (existsSync(oldAttDir)) {
      try {
        mkdirSync(uAttDir, { recursive: true });
        const dirs = readdirSync(oldAttDir);
        for (const d of dirs) {
          const srcDir = join(oldAttDir, d);
          const dstDir = join(uAttDir, d);
          mkdirSync(dstDir, { recursive: true });
          const files = readdirSync(srcDir);
          for (const file of files) {
            writeFileSync(join(dstDir, file), readFileSync(join(srcDir, file)));
          }
        }
        rmSync(oldAttDir, { recursive: true, force: true });
      } catch {}
    }

    console.log(`Migration complete. Created user 'admin' (password: admin). Please change your password.`);
  }

  private seedAdminFromEnv() {
    if (this.users.size > 0) return;

    const envUser = process.env.ADMIN_USERNAME;
    const envPass = process.env.ADMIN_PASSWORD;
    if (!envUser || !envPass) return;

    console.log(`Creating admin account from environment variables (ADMIN_USERNAME="${envUser}")...`);
    const userId = crypto.randomUUID();
    const user: User = {
      id: userId,
      username: envUser,
      password: hashPasswordSync(envPass),
      displayName: envUser,
      isAdmin: true,
    };
    this.users.set(userId, user);
    this.persistUsers();
    new UserStorage(userId);
    console.log(`Admin account "${envUser}" created successfully.`);
  }

  private persistUsers() {
    const data: UsersData = {
      users: Object.fromEntries(this.users),
    };
    if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
    const tmpFile = USERS_FILE + ".tmp";
    writeFileSync(tmpFile, JSON.stringify(data, null, 2), "utf-8");
    renameSync(tmpFile, USERS_FILE);
  }

  hasUsers(): boolean {
    return this.users.size > 0;
  }

  async getUser(id: string): Promise<User | undefined> {
    return this.users.get(id);
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    return Array.from(this.users.values()).find(u => u.username.toLowerCase() === username.toLowerCase());
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const id = randomUUID();
    const isFirstUser = this.users.size === 0;
    const user: User = {
      ...insertUser,
      id,
      password: await hashPassword(insertUser.password),
      isAdmin: insertUser.isAdmin ?? isFirstUser,
    };
    this.users.set(id, user);
    this.persistUsers();
    return user;
  }

  async getAllUsers(): Promise<User[]> {
    return Array.from(this.users.values());
  }

  async updateUserPassword(userId: string, hashedPassword: string): Promise<boolean> {
    const user = this.users.get(userId);
    if (!user) return false;
    user.password = hashedPassword;
    this.users.set(userId, user);
    this.persistUsers();
    return true;
  }

  async resetUserPassword(userId: string, newPassword: string): Promise<boolean> {
    const user = this.users.get(userId);
    if (!user) return false;
    user.password = await hashPassword(newPassword);
    this.users.set(userId, user);
    this.persistUsers();
    return true;
  }

  setUserRecovery(userId: string, recovery: BackupRecovery): void {
    const user = this.users.get(userId);
    if (!user) return;
    user.recovery = recovery;
    this.persistUsers();
  }

  async deleteUser(userId: string): Promise<boolean> {
    const existed = this.users.has(userId);
    if (existed) {
      this.users.delete(userId);
      this.userStorages.delete(userId);
      removeAllPictures(userId);
      this.persistUsers();
    }
    return existed;
  }

  getUserStorage(userId: string): UserStorage {
    if (!isValidId(userId)) throw new Error("Invalid user ID");
    let storage = this.userStorages.get(userId);
    if (!storage) {
      storage = new UserStorage(userId);
      this.userStorages.set(userId, storage);
      const opened = storage;
      setTimeout(() => {
        opened.prepareSearch().catch(err => console.error(`User ${userId}: Failed to prepare search:`, err));
      }, SEARCH_PREPARE_DELAY_MS).unref();
    }
    return storage;
  }

  /**
   * Swaps a user's data directory while the app is running. `swap` must be
   * synchronous, so that no request can open the data half-way through.
   */
  replaceUserData(userId: string, swap: () => void): UserStorage {
    this.userStorages.get(userId)?.close();
    this.userStorages.delete(userId);
    swap();
    return this.getUserStorage(userId);
  }

  getAllActiveStorages(): UserStorage[] {
    return Array.from(this.userStorages.values());
  }
}

export const globalStorage = new GlobalStorage();
