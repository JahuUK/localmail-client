import type { MailAccount, InsertEmail, EmailAttachment } from "@shared/schema";
import { makeSnippet } from "@shared/snippet";
import nodemailer from "nodemailer";
import { randomUUID } from "crypto";
import { existsSync, mkdirSync, writeFileSync, readdirSync, unlinkSync } from "fs";
import { join } from "path";
import { describeFailure } from "./collection";
import { parseEmailInWorker } from "./workerPool.js";
import { Pop3Client } from "./pop3Client.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ParsedAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  cid?: string;
  content: Buffer;
}

export interface ParsedEmailResult {
  email: InsertEmail;
  rawAttachments: ParsedAttachment[];
}

export interface FetchResult {
  messages: ParsedEmailResult[];
  /** Set when the connection failed part-way; the rest is retried next time. */
  interrupted?: string;
  /** There is more new mail than fits in one round, so check again at once. */
  more?: boolean;
  /** How many messages the server holds. */
  onServer: number;
  /** Mail that is still on the server and could not be collected, in words for the log. */
  warnings: { level: "info" | "warn" | "error"; text: string }[];
}

/** How often a message that can't be read is downloaded again before giving up. */
const MAX_READ_ATTEMPTS = 3;

/** Messages that could not be collected, by account id and then by the server's id for them. Forgotten on restart. */
const troubleAttempts = new Map<string, Map<string, number>>();

/** Collects what went wrong with single messages, so that it is reported but not at every check. */
class TroubleReport {
  private refused: string[] = [];
  private unreadable: string[] = [];
  private givenUp: string[] = [];
  private readonly attempts: Map<string, number>;

  constructor(accountId: string) {
    this.attempts = troubleAttempts.get(accountId) ?? new Map();
    troubleAttempts.set(accountId, this.attempts);
  }

  private count(id: string): number {
    const attempt = (this.attempts.get(id) ?? 0) + 1;
    this.attempts.set(id, attempt);
    return attempt;
  }

  serverRefused(id: string, err: any): void {
    if (this.count(id) === 1) this.refused.push(err?.message ?? String(err));
  }

  /** Returns whether to leave the message alone from now on. */
  couldNotRead(id: string, err: any): boolean {
    const attempt = this.count(id);
    if (attempt === 1) this.unreadable.push(err?.message ?? String(err));
    if (attempt === MAX_READ_ATTEMPTS) this.givenUp.push(err?.message ?? String(err));
    return attempt >= MAX_READ_ATTEMPTS;
  }

  /** Outside the window, messages like these must not hold up the others. */
  isGivenUp(id: string): boolean {
    return (this.attempts.get(id) ?? 0) >= MAX_READ_ATTEMPTS;
  }

  solved(id: string): void {
    this.attempts.delete(id);
  }

  get warnings(): FetchResult["warnings"] {
    const say = (level: "warn" | "error", errors: string[], text: string) =>
      errors.length ? [{ level, text: `${errors.length} email(s) ${text} Reason: ${errors[0]}` }] : [];
    return [
      ...say("warn", this.refused, "could not be downloaded, because the mail server refused. Each check tries again."),
      ...say("warn", this.unreadable, "could not be read. The next checks try again."),
      ...say("error", this.givenUp, `could not be read after ${MAX_READ_ATTEMPTS} tries and are missing from LocalMail. They are still on the mail server.`),
    ];
  }
}

/** A check normally looks at this many of the newest messages, and further back only if all of them are new. */
const POP3_WINDOW = 50;
const IMAP_WINDOW = 20;
/** Headers asked for at a time when looking back over IMAP. */
const LOOK_BACK_BATCH = 50;
/** Downloaded together. The rest follow in another round, so that a large backlog does not fill the memory. */
const MAX_PER_ROUND = 100;
/** Looking back ends after this many messages in a row that are known or too old. One stray may sit between new ones. */
const STOP_AFTER = 10;
/** Clocks differ, and a message can take a while to reach the mailbox. */
const LOOK_BACK_MARGIN_MS = 24 * 60 * 60_000;

/**
 * Mail that arrived before this is not looked for outside the window. Without it,
 * old mail that was never meant to be collected would pour in.
 */
function lookBackTo(account: MailAccount): number | undefined {
  const until = account.collectedUntil ?? account.lastFetched;
  return until ? new Date(until).getTime() - LOOK_BACK_MARGIN_MS : undefined;
}

/** What a message's headers say about its id and its arrival. */
export function readArrival(headers: string): { messageId?: string; arrived?: number } {
  const unfolded = headers.replace(/\r?\n[ \t]+/g, " ");
  const field = (name: string) => new RegExp(`^${name}:\\s*(.*)$`, "im").exec(unfolded)?.[1].trim();
  // The mail server itself adds the first Received. Date is the sender's, and can be wrong.
  const time = Date.parse(field("Received")?.split(";").pop()?.replace(/\(.*?\)/g, "") ?? "") || Date.parse(field("Date") ?? "");
  return { messageId: /<[^>]+>/.exec(field("Message-ID") ?? "")?.[0], arrived: Number.isNaN(time) ? undefined : time };
}

function lookedBack(found: number): FetchResult["warnings"] {
  return found ? [{ level: "info", text: `There was more new mail than usual, so this check looked further back and found ${found} more` }] : [];
}

export function saveAttachmentsToDisk(emailId: string, attachments: ParsedAttachment[], baseDir?: string): void {
  if (attachments.length === 0) return;
  if (!UUID_RE.test(emailId)) throw new Error("Invalid email ID");
  const attachmentsDir = baseDir || "data/attachments";
  const dir = join(attachmentsDir, emailId);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  for (const att of attachments) {
    const safeName = att.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const filePath = join(dir, `${att.id}_${safeName}`);
    writeFileSync(filePath, att.content);
  }
}

/** Decodes a file the browser sent as a data URL. Throws rather than send an empty file. */
export function decodeAttachment(att: { name: string; size: number; type: string; dataUrl: string }): ParsedAttachment {
  const comma = att.dataUrl.indexOf(",");
  const header = att.dataUrl.slice(0, comma);
  if (att.size > 0 && (comma === -1 || !/^data:.*;base64$/i.test(header))) {
    throw new Error(`The attachment "${att.name}" could not be read`);
  }
  const content = att.size > 0 ? Buffer.from(att.dataUrl.slice(comma + 1), "base64") : Buffer.alloc(0);
  if (content.length !== att.size) throw new Error(`The attachment "${att.name}" is incomplete`);
  return {
    id: randomUUID(),
    filename: att.name,
    contentType: att.type || "application/octet-stream",
    size: content.length,
    content,
  };
}

export function getAttachmentPath(emailId: string, attachmentId: string, filename: string, baseDir?: string): string | null {
  if (!UUID_RE.test(emailId) || !UUID_RE.test(attachmentId)) return null;
  const attachmentsDir = baseDir || "data/attachments";
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filePath = join(attachmentsDir, emailId, `${attachmentId}_${safeName}`);
  if (existsSync(filePath)) return filePath;
  const dir = join(attachmentsDir, emailId);
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir, { encoding: "utf-8" });
  const match = files.find(f => f.startsWith(attachmentId + "_"));
  return match ? join(dir, match) : null;
}

export function deleteAttachmentFile(emailId: string, attachment: EmailAttachment, baseDir: string): void {
  const path = getAttachmentPath(emailId, attachment.id, attachment.filename, baseDir);
  if (path) unlinkSync(path);
}

export async function testIncomingConnection(config: {
  protocol: string;
  host: string;
  port: number;
  username: string;
  password: string;
  tls: boolean;
}): Promise<{ success: boolean; message: string }> {
  const protocol = config.protocol || "pop3";

  if (protocol === "imap") {
    return testImapConnection(config);
  }
  return testPop3Connection(config);
}

async function testPop3Connection(config: {
  host: string;
  port: number;
  username: string;
  password: string;
  tls: boolean;
}): Promise<{ success: boolean; message: string }> {
  const pop3 = new Pop3Client({
    host: config.host,
    port: config.port,
    tls: config.tls,
    user: config.username,
    password: config.password,
  });

  try {
    await pop3.login();
    const list = await pop3.LIST();
    const count = Array.isArray(list) ? list.length : 0;
    try { await pop3.QUIT(); } catch {}
    return { success: true, message: `POP3 connection successful. ${count} message(s) on server.` };
  } catch (err: any) {
    return { success: false, message: `POP3 connection failed: ${err.message}` };
  } finally {
    pop3.close();
  }
}

/**
 * ImapFlow client for one-off work. The error listener matters: a connection
 * that drops emits 'error', and without a listener that kills the process. The
 * failure still reaches the caller, because the pending command rejects.
 */
async function createImapClient(config: {
  host: string;
  port: number;
  username: string;
  password: string;
  tls: boolean;
}) {
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.tls,
    auth: { user: config.username, pass: config.password },
    logger: false,
    socketTimeout: 60_000,
  });
  client.on("error", (err: Error) => {
    console.warn(`[IMAP] Connection error for ${config.username}: ${err.message}`);
  });
  return client;
}

async function testImapConnection(config: {
  host: string;
  port: number;
  username: string;
  password: string;
  tls: boolean;
}): Promise<{ success: boolean; message: string }> {
  const client = await createImapClient(config);

  try {
    await client.connect();
    const status = await client.status("INBOX", { messages: true });
    const count = status.messages || 0;
    await client.logout();
    return { success: true, message: `IMAP connection successful. ${count} message(s) in INBOX.` };
  } catch (err: any) {
    try { await client.logout(); } catch {}
    return { success: false, message: `IMAP connection failed: ${describeFailure(err).reason}` };
  }
}

export async function testSmtpConnection(config: {
  host: string;
  port: number;
  username: string;
  password: string;
  tls: boolean;
}): Promise<{ success: boolean; message: string }> {
  try {
    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.tls,
      auth: {
        user: config.username,
        pass: config.password,
      },
    });

    await transporter.verify();
    return { success: true, message: "SMTP connection successful. Ready to send mail." };
  } catch (err: any) {
    return { success: false, message: `SMTP connection failed: ${err.message}` };
  }
}

// In-memory cache of POP3 UIDs already downloaded per account (resets on restart;
// the messageId dedup in the route handler catches any that slip through after restart).
const seenPop3Uids = new Map<string, Set<string>>();

/** Lets messages be downloaded again, e.g. after restoring an older backup. */
export function forgetDownloadedMessages(accountId: string): void {
  seenPop3Uids.delete(accountId);
  troubleAttempts.delete(accountId);
}

export async function fetchPop3Emails(
  account: MailAccount,
  knownIds?: Set<string>,
  timeouts: { inactivityTimeoutMs?: number; sessionTimeoutMs?: number } = {},
): Promise<FetchResult> {
  const pop3 = new Pop3Client({
    host: account.host,
    port: account.port,
    tls: account.tls,
    user: account.username,
    password: account.password,
    ...timeouts,
  });

  const messages: ParsedEmailResult[] = [];
  const trouble = new TroubleReport(account.id);
  let onServer = 0;
  let more = false;
  const notes: FetchResult["warnings"] = [];
  const seen = seenPop3Uids.get(account.id) ?? new Set<string>();
  seenPop3Uids.set(account.id, seen);

  try {
    await pop3.login();

    // Use UIDL to get server-assigned unique IDs so we only download genuinely
    // new messages rather than re-fetching the same 20 every cycle.
    let pending: { num: number; uid?: string }[];
    try {
      const uidl = await pop3.UIDL() as [string, string][];
      const allEntries = Array.isArray(uidl) ? uidl : [];
      onServer = allEntries.length;
      const entries = allEntries.map(([num, uid]) => ({ num: Number(num), uid }));
      pending = entries.slice(-POP3_WINDOW).filter(({ uid }) => !seen.has(uid));
      if (pending.length === POP3_WINDOW) {
        const older = await findOlderPop3(pop3, entries.slice(0, -POP3_WINDOW), lookBackTo(account), seen, trouble, knownIds);
        notes.push(...older.notes);
        pending = [...older.found, ...pending];
      }
    } catch {
      // UIDL not supported — fall back to last 20 messages (original behaviour).
      const list = await pop3.LIST();
      const entries = Array.isArray(list) ? list : [];
      onServer = entries.length;
      pending = entries.slice(-20).map(msg => ({ num: Number(Array.isArray(msg) ? msg[0] : msg) }));
    }

    // Oldest first: if this ends early, what is left are the newest, and the next check finds those
    more = pending.length > MAX_PER_ROUND;
    for (const { num, uid } of pending.slice(0, MAX_PER_ROUND)) {
      const id = uid ?? `message ${num}`;
      let rawSource: Buffer;
      try {
        rawSource = await pop3.retrieve(num);
      } catch (err) {
        if (pop3.failure) break;
        trouble.serverRefused(id, err);
        continue;
      }

      try {
        let parsed: ParsedEmailResult;
        try {
          parsed = await parseRawEmail(rawSource);
        } catch (err) {
          if (trouble.couldNotRead(id, err) && uid) seen.add(uid);
          continue;
        }
        trouble.solved(id);
        // Only now is it safe to skip this message next time. Marking it any
        // earlier would lose it if the download or the reading failed.
        if (uid) seen.add(uid);
        // Skip if already known by RFC 2822 Message-ID (e.g. after a restart).
        if (parsed.email.messageId && knownIds?.has(parsed.email.messageId)) continue;
        messages.push(parsed);

        if (account.deleteOnFetch) {
          try { await pop3.DELE(num); } catch {}
        }
      } catch {
        continue;
      }
    }

    const interrupted = pop3.failure?.message;
    if (interrupted && messages.length === 0) throw pop3.failure;
    if (!interrupted) {
      try { await pop3.QUIT(); } catch {}
    }
    return { messages, interrupted, more, onServer, warnings: [...notes, ...trouble.warnings] };
  } finally {
    pop3.close();
  }
}

/** New messages older than the window, oldest first. Reads headers only, from the newest back. */
async function findOlderPop3(
  pop3: Pop3Client,
  older: { num: number; uid: string }[],
  since: number | undefined,
  seen: Set<string>,
  trouble: TroubleReport,
  knownIds?: Set<string>,
): Promise<{ found: { num: number; uid: string }[]; notes: FetchResult["warnings"] }> {
  const found: { num: number; uid: string }[] = [];
  if (since === undefined) return { found, notes: [] };
  let passedOver = 0;
  for (const entry of older.reverse()) {
    if (passedOver >= STOP_AFTER) break;
    passedOver++;
    if (seen.has(entry.uid) || trouble.isGivenUp(entry.uid)) continue;
    let headers: string;
    try {
      headers = await pop3.headers(entry.num);
    } catch (err: any) {
      if (pop3.failure) throw pop3.failure;
      if (found.length > 0) continue;
      return { found, notes: [{ level: "warn", text: `All of the newest ${POP3_WINDOW} emails on the server were new, and it does not let LocalMail look further back. Older new ones may be missing. Reason: ${err.message}` }] };
    }
    const { messageId, arrived } = readArrival(headers);
    if (messageId && knownIds?.has(messageId)) continue;
    if (arrived !== undefined && arrived < since) continue;
    found.unshift(entry);
    passedOver = 0;
  }
  return { found, notes: lookedBack(found.length) };
}

export async function fetchImapEmails(account: MailAccount, knownIds?: Set<string>): Promise<FetchResult> {
  const client = await createImapClient(account);

  const results: ParsedEmailResult[] = [];
  const trouble = new TroubleReport(account.id);
  let onServer = 0;
  let more = false;
  const notes: FetchResult["warnings"] = [];
  const finished = (): FetchResult =>
    ({ messages: results, more, onServer, warnings: [...notes, ...trouble.warnings] });

  try {
    await client.connect();

    const lock = await client.getMailboxLock("INBOX");
    try {
      const status = await client.status("INBOX", { messages: true });
      const totalMessages = onServer = status.messages || 0;
      if (totalMessages === 0) return finished();

      const startSeq = Math.max(1, totalMessages - (IMAP_WINDOW - 1));
      const range = `${startSeq}:*`;

      if (knownIds && knownIds.size > 0) {
        // Two-pass: fetch envelopes first (lightweight) to find which messages
        // are genuinely new, then download full source only for those.
        let newSeqNos: number[] = [];
        for await (const msg of client.fetch(range, { envelope: true })) {
          const msgId = msg.envelope?.messageId;
          if (msgId && knownIds.has(msgId)) continue;
          newSeqNos.push(msg.seq);
        }
        if (newSeqNos.length === 0) return finished();

        const since = lookBackTo(account);
        if (since !== undefined && newSeqNos.length >= IMAP_WINDOW) {
          const older: number[] = [];
          for (let end = startSeq - 1; end >= 1; end -= LOOK_BACK_BATCH) {
            const before = older.length;
            for await (const msg of client.fetch(`${Math.max(1, end - LOOK_BACK_BATCH + 1)}:${end}`, { envelope: true, internalDate: true })) {
              const msgId = msg.envelope?.messageId;
              if (msgId && knownIds.has(msgId)) continue;
              if (msg.internalDate && new Date(msg.internalDate).getTime() < since) continue;
              if (!trouble.isGivenUp(String(msg.uid))) older.push(msg.seq);
            }
            if (older.length === before) break;
          }
          notes.push(...lookedBack(older.length));
          // Oldest first, like for POP3: a round that ends early leaves the newest
          newSeqNos = [...older, ...newSeqNos].sort((a, b) => a - b);
          more = newSeqNos.length > MAX_PER_ROUND;
          newSeqNos = newSeqNos.slice(0, MAX_PER_ROUND);
        }

        for await (const message of client.fetch(newSeqNos.join(","), {
          envelope: true,
          source: true,
        })) {
          try {
            const source = message.source;
            if (!source?.length) throw new Error("The mail server sent it empty");
            results.push(await parseRawEmail(source));
            trouble.solved(String(message.uid));
          } catch (err) {
            trouble.couldNotRead(String(message.uid), err);
          }
        }
      } else {
        // No known IDs yet (first run) — download everything in the window.
        for await (const message of client.fetch(range, {
          envelope: true,
          source: true,
        })) {
          try {
            const source = message.source;
            // Pass the Buffer directly — converting to a string first can corrupt
            // bytes > 127 in headers / 8-bit body parts and break MIME parsing.
            if (!source?.length) throw new Error("The mail server sent it empty");
            results.push(await parseRawEmail(source));
            trouble.solved(String(message.uid));
          } catch (err) {
            trouble.couldNotRead(String(message.uid), err);
          }
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    try { await client.logout(); } catch {}
  }

  return finished();
}

/**
 * Targeted repair fetch — bypasses the normal 20-message window entirely.
 *
 * IMAP: issues a SEARCH HEADER Message-ID for each target ID so only those
 *       specific messages are retrieved, regardless of their position in the
 *       mailbox.
 * POP3: downloads *all* messages present on the server and returns only those
 *       whose parsed Message-ID is in the target set.
 */
export async function fetchEmailsByMessageIds(
  account: MailAccount,
  messageIds: string[],
): Promise<ParsedEmailResult[]> {
  if (messageIds.length === 0) return [];
  const protocol = (account.protocol || "pop3").toLowerCase();
  if (protocol === "imap") {
    return repairFetchImap(account, messageIds);
  }
  return repairFetchPop3(account, new Set(messageIds));
}

async function repairFetchImap(
  account: MailAccount,
  messageIds: string[],
): Promise<ParsedEmailResult[]> {
  const client = await createImapClient(account);

  const results: ParsedEmailResult[] = [];
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      for (const msgId of messageIds) {
        try {
          // Ask the server to find this exact message — works no matter how old it is
          const seqNos: number[] = await (client as any).search(
            { header: { "Message-ID": msgId } },
          );
          if (!seqNos || seqNos.length === 0) continue;

          for await (const message of client.fetch(seqNos.join(","), {
            envelope: true,
            source: true,
          })) {
            try {
              const source = message.source;
              if (!source?.length) continue;
              const parsed = await parseRawEmail(source);
              results.push(parsed);
            } catch { continue; }
          }
        } catch { continue; }
      }
    } finally {
      lock.release();
    }
  } finally {
    try { await client.logout(); } catch {}
  }
  return results;
}

async function repairFetchPop3(
  account: MailAccount,
  targetIds: Set<string>,
): Promise<ParsedEmailResult[]> {
  const pop3 = new Pop3Client({
    host: account.host,
    port: account.port,
    tls: account.tls,
    user: account.username,
    password: account.password,
  });

  const results: ParsedEmailResult[] = [];
  try {
    await pop3.login();
    const list = await pop3.LIST();
    const messages = Array.isArray(list) ? list : [];

    // Scan ALL messages on the server — no slice limit
    for (const msg of messages) {
      try {
        const msgNum = Number(Array.isArray(msg) ? msg[0] : msg);
        const parsed = await parseRawEmail(await pop3.retrieve(msgNum));
        if (parsed?.email.messageId && targetIds.has(parsed.email.messageId)) {
          results.push(parsed);
        }
      } catch {
        if (pop3.failure) throw pop3.failure;
        continue;
      }
    }
    try { await pop3.QUIT(); } catch {}
  } finally {
    pop3.close();
  }
  return results;
}

export async function fetchEmails(account: MailAccount, knownIds?: Set<string>): Promise<FetchResult> {
  const protocol = account.protocol || "pop3";
  if (protocol === "imap") {
    return fetchImapEmails(account, knownIds);
  }
  return fetchPop3Emails(account, knownIds);
}

function parseListUnsubscribeHeaders(headers: any): {
  url?: string;
  mail?: string;
  oneClick?: boolean;
} {
  const result: { url?: string; mail?: string; oneClick?: boolean } = {};
  try {
    const listUnsub: string = headers?.get?.("list-unsubscribe") || "";
    const listUnsubPost: string = headers?.get?.("list-unsubscribe-post") || "";
    if (listUnsub) {
      const parts = listUnsub.split(",").map((p: string) => p.trim());
      for (const part of parts) {
        const match = part.match(/^<(.+)>$/);
        if (!match) continue;
        const value = match[1];
        if ((value.startsWith("https://") || value.startsWith("http://")) && !result.url) {
          result.url = value;
        } else if (value.startsWith("mailto:") && !result.mail) {
          result.mail = value.slice(7);
        }
      }
    }
    if (listUnsubPost && listUnsubPost.toLowerCase().includes("list-unsubscribe=one-click")) {
      result.oneClick = true;
    }
  } catch {}
  return result;
}

/** Rejects if the message can't be read. */
async function parseRawEmail(rawSource: string | Buffer): Promise<ParsedEmailResult> {
  const buffer = Buffer.isBuffer(rawSource) ? rawSource : Buffer.from(rawSource as string);
  const result = await parseEmailInWorker(buffer);
  return {
    email: { ...result.email, snippet: makeSnippet(result.email.body) } as unknown as InsertEmail,
    rawAttachments: result.rawAttachments.map(att => ({
      id: att.id,
      filename: att.filename,
      contentType: att.contentType,
      size: att.size,
      ...(att.cid ? { cid: att.cid } : {}),
      content: Buffer.from(att.content),
    })),
  };
}

export async function sendSmtpEmail(
  account: MailAccount,
  to: string,
  subject: string,
  body: string,
  cc?: string,
  bcc?: string,
  options?: { messageId?: string; inReplyTo?: string; references?: string; attachments?: { filename: string; contentType: string; content: Buffer }[] }
): Promise<void> {
  if (!account.smtpHost || !account.smtpPort) {
    throw new Error("SMTP not configured for this account");
  }

  const useSecure = account.smtpTls !== undefined ? account.smtpTls : account.smtpPort === 465;

  const transporter = nodemailer.createTransport({
    host: account.smtpHost,
    port: account.smtpPort,
    secure: useSecure,
    auth: {
      user: account.username,
      pass: account.password,
    },
  });

  const isHtml = /<[a-z][\s\S]*>/i.test(body);
  const headers: Record<string, string> = {};
  if (options?.inReplyTo) headers["In-Reply-To"] = options.inReplyTo;
  if (options?.references) headers["References"] = options.references;

  const mailAttachments = options?.attachments || [];

  await transporter.sendMail({
    from: account.email,
    to,
    cc: cc || undefined,
    bcc: bcc || undefined,
    subject,
    messageId: options?.messageId,
    headers,
    ...(isHtml ? { html: body, text: body.replace(/<[^>]+>/g, "") } : { text: body }),
    ...(mailAttachments.length > 0 ? { attachments: mailAttachments } : {}),
  });
}
