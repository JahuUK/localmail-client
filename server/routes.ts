import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import { globalStorage, verifyPassword, rehashIfNeeded, type UserStorage } from "./storage";
import { blockTrackingPixels } from "./trackingPixels";
import { htmlField, pictureAddresses, picturesOf, restorePictureAddresses, startPictures } from "./pictures";
import { insertMailAccountSchema, composeEmailSchema, composeAttachmentSchema, insertLabelSchema, generalSettingsSchema, insertCustomFolderSchema, insertEmailRuleSchema, backupConfigSchema, type Email, type MailAccount } from "@shared/schema";
import { fetchEmails, fetchEmailsByMessageIds, sendSmtpEmail, testIncomingConnection, testSmtpConnection, saveAttachmentsToDisk, getAttachmentPath, deleteAttachmentFile, forgetDownloadedMessages, decodeAttachment, type ParsedAttachment } from "./mail";
import { testConnection, runBackup, listBackups, downloadBackup, restoreBackup, startScheduledBackup, stopScheduledBackup, createBackupArchive, getNextBackupTime, getBackupOwner } from "./backup";
import { enableRecovery, getRecoveryState, isLongEnough, renewRecovery, MIN_RECOVERY_PASSWORD } from "./recovery";
import { startImapIdleSession, stopImapIdleSession, stopAllImapIdleSessionsForUser } from "./imapIdle.js";
import { deliverEmail, findSendingAccount, getUndoable, isBeingSent, sendAfterUndoWindow, startOutbox, undoableSendTime, undoSend, whyAccountCannotSend } from "./outbox.js";
import { startSnoozeTimer, wakeSnoozed } from "./snooze.js";
import { describeFailure, findCollectionProblem, nextFailure } from "./collection.js";
import { ADMIN_LOG, KEEP_DAYS, SERVER_LOG, addLog, clearLogs, recentLogs, savedLogs } from "./logger.js";
import { buildReport } from "./logReport";
import { z } from "zod";
import { describeClient, describeDevice } from "./clientInfo";
import { VERSION } from "./lifecycle";
import { addDevice, getDevices, getPushPublicKey, pushNewMail, pushSubscriptionSchema, pushTo, removeAllDevices, removeDevice } from "./push.js";
import { resolve } from "path";
import { randomUUID } from "crypto";
import multer from "multer";
import { existsSync, mkdirSync, unlinkSync } from "fs";
import rateLimit from "express-rate-limit";
import { sessionStore } from "./sessionStore";

// IP-based limiter for unauthenticated login endpoints — 10 attempts per 15 minutes
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many login attempts. Please try again in 15 minutes." },
  handler: async (req, res, _next, options) => {
    const { used, limit } = (req as any).rateLimit;
    if (used === limit + 1) { // once for each lockout
      const text = `Sign-ins blocked for up to 15 minutes after ${limit} attempts from ${describeClient(req)}`;
      const user = typeof req.body?.username === "string" ? await globalStorage.getUserByUsername(req.body.username) : undefined;
      if (user) addLog(user.id, "warn", "Auth", text);
      if (!user?.isAdmin) addLog(ADMIN_LOG, "warn", "Auth", text + (user ? `, last for user "${user.username}"` : ""));
    }
    res.status(options.statusCode).json(options.message);
  },
});

// User-ID-based limiter for expensive authenticated backup operations — 5 per hour
const backupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => (req.session as any)?.userId ?? "unknown",
  message: { message: "Too many backup requests. Please wait before trying again." },
});

const perUser = (max: number, message: string) => rateLimit({
  windowMs: 15 * 60 * 1000,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => (req.session as any)?.userId ?? "unknown",
  message: { message },
});

// Separate from backupLimiter: after losing a server, someone may need several
// tries to remember which password a backup was made with.
const restoreLimiter = perUser(20, "Too many restores. Please try again in 15 minutes.");
const recoveryLimiter = perUser(10, "Too many attempts. Please try again in 15 minutes.");

declare module "express-serve-static-core" {
  interface Request {
    userStorage?: UserStorage;
  }
}

const vacationRepliedTo = new Map<string, Set<string>>();

async function maybeSendVacationReply(
  userId: string,
  storage: UserStorage,
  incomingEmail: Email,
  account: { email: string; smtpHost?: string; smtpPort?: number; smtpTls?: boolean; username: string; password: string; name: string }
): Promise<void> {
  try {
    const settings = await storage.getSettings();
    if (!settings.vacationReplyEnabled) return;

    const now = new Date();
    if (settings.vacationStartDate) {
      if (now < new Date(settings.vacationStartDate)) return;
    }
    if (settings.vacationEndDate) {
      const end = new Date(settings.vacationEndDate);
      end.setHours(23, 59, 59, 999);
      if (now > end) return;
    }

    const senderEmail = (incomingEmail.sender.email || "").toLowerCase();
    if (!senderEmail) return;
    if (senderEmail === account.email.toLowerCase()) return;
    if (/no.?reply|do.not.reply|mailer.daemon|postmaster/i.test(senderEmail)) return;
    if (incomingEmail.listUnsubscribeUrl || incomingEmail.listUnsubscribeMail) return;

    if (!account.smtpHost || !account.smtpPort) return;

    const key = `${userId}:${senderEmail}`;
    if (!vacationRepliedTo.has(userId)) vacationRepliedTo.set(userId, new Set());
    const sent = vacationRepliedTo.get(userId)!;
    if (sent.has(senderEmail)) return;
    sent.add(senderEmail);

    const subject = settings.vacationSubject || "Out of Office";
    const body = settings.vacationBody || "I am currently out of office and will respond when I return.";
    const replySubject = incomingEmail.subject.startsWith("Re:")
      ? incomingEmail.subject
      : `Re: ${incomingEmail.subject}`;

    await sendSmtpEmail(
      account as any,
      senderEmail,
      replySubject,
      body,
      undefined,
      undefined,
      { inReplyTo: incomingEmail.messageId, references: incomingEmail.messageId }
    );
    addLog(userId, "info", "Vacation reply", `Auto-replied to ${senderEmail} re: "${incomingEmail.subject}"`);
  } catch (err: any) {
    addLog(userId, "warn", "Vacation reply", `Could not send an automatic reply: ${err.message}`);
  }
}

/** Starts a fresh session for the user. rememberMe=false lasts until the browser closes. */
function startSession(req: Request, userId: string, rememberMe: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      req.session.device = describeDevice(req.headers["user-agent"]);
      if (!rememberMe) req.session.cookie.maxAge = null as any;
      resolve();
    });
  });
}

function requireAuth<P>(req: Request<P>, res: Response, next: NextFunction): void {
  if (!req.session?.userId) {
    res.status(401).json({ message: "Not authenticated" });
    return;
  }
  globalStorage.getUser(req.session.userId).then(user => {
    if (!user) {
      req.session.destroy(() => {});
      res.status(401).json({ message: "User no longer exists" });
      return;
    }
    const storage = globalStorage.getUserStorage(req.session.userId!);
    (req as any).userStorage = storage;
    next();
  });
}

function getUserStorage<P>(req: Request<P>): UserStorage {
  return (req as any).userStorage as UserStorage;
}

const autoFetchTimers: Map<string, ReturnType<typeof setInterval>> = new Map();

// When each account's current schedule began, to judge whether a check is overdue.
const scheduledSince = new Map<string, number>();
const processStart = Date.now();

/** What the server knows about the earlier sign-in of this browser, to explain why it is needed again. */
function describeEarlierSignIn(req: Request): string {
  if (req.session.userId) return "this browser was still signed in";
  const cookie = /(?:^|;\s*)localmail\.sid=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  if (!cookie) return "no earlier sign-in on this browser at this address, or it was forgotten when the browser closed";
  let sid = "";
  try { sid = decodeURIComponent(cookie).replace(/^s:/, "").split(".")[0]; } catch {}
  const why = sessionStore.whyEnded(sid);
  return why ? `its last sign-in ended because ${why}` : "the server no longer knows its last sign-in";
}

export { addLog };

// Accounts being fetched right now, by `${userId}:${accountId}`, with the start time.
const runningFetches = new Map<string, number>();

/** Of up to 100 emails each, so that a check always ends. */
const MAX_ROUNDS = 50;

/** The same words as the warning in the app. Without quotes, which the troubleshooting report blanks out. */
const reasonFor = (err: unknown) => describeFailure(err).reason.replace(/"/g, "");

/** Checks one account and records whether it worked. Scheduled, IMAP IDLE and manual checks all use this. */
async function fetchAndImport(
  userId: string,
  storage: UserStorage,
  account: MailAccount,
  source: string,
) {
  try {
    const startedAt = new Date().toISOString();
    let result = await downloadAndFile(userId, storage, account, source);
    for (let round = 1; result.more && !result.interrupted && result.downloaded > 0 && round < MAX_ROUNDS; round++) {
      const next = await downloadAndFile(userId, storage, account, source);
      result = { ...next, imported: result.imported + next.imported, skipMsg: next.skipMsg || result.skipMsg };
    }
    const failure = (await storage.getAccount(account.id))?.failure;
    await storage.updateAccount(account.id, {
      lastFetched: new Date().toISOString(),
      failure: undefined,
      // Until everything is in, the next check has to look as far back as this one
      collectedUntil: result.interrupted || result.more ? account.collectedUntil ?? account.lastFetched ?? undefined : startedAt,
    });
    if (failure) {
      const minutes = Math.round((Date.now() - new Date(failure.since).getTime()) / 60_000);
      addLog(userId, "success", source, `${account.email} is collecting mail again, after ${minutes} min of trouble`);
    }
    return result;
  } catch (err) {
    const current = await storage.getAccount(account.id);
    await storage.updateAccount(account.id, { failure: nextFailure(current?.failure, err) });
    throw err;
  }
}

/** Downloads one account's new mail and files it: owner label, rules, attachments and vacation replies. */
async function downloadAndFile(
  userId: string,
  storage: UserStorage,
  account: MailAccount,
  source: string,
): Promise<{ imported: number; downloaded: number; skipMsg: string; interrupted?: string; more?: boolean }> {
  const proto = (account.protocol || "pop3").toUpperCase();
  addLog(userId, "info", source, `Fetching emails for ${account.email} via ${proto}...`);
  const startTime = Date.now();
  const knownIds = storage.getKnownMessageIds();
  const { messages: results, interrupted, more, onServer, warnings } = await fetchEmails(account, knownIds);
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  addLog(userId, "info", source, `${proto} server returned ${results.length} new message(s) for ${account.email} in ${elapsed}s (${onServer} on the server)`);
  for (const { level, text } of warnings) addLog(userId, level, source, `${account.email}: ${text}`);
  if (interrupted) {
    addLog(userId, "warn", source, `Connection failed part-way for ${account.email}: ${interrupted}. The remaining messages will be retried on the next check.`);
  }

  const allAccounts = await storage.getAccounts();
  // The first check of a new account brings in old mail, which is not news.
  const isFirstCheck = !account.lastFetched;
  const newInInbox: string[] = [];
  let imported = 0;
  let duplicates = 0;
  const arrivedIds: string[] = [];
  for (const result of results) {
    if (result.email.messageId && storage.hasMessageId(result.email.messageId)) {
      duplicates++;
      continue;
    }
    // Determine the true owner of this email: if a configured account appears in
    // the To/Cc recipients, use that account for the label — not the fetching account.
    const toAndCc = [...(result.email.to || []), ...(result.email.cc || [])];
    const recipientAccount = allAccounts.find(a =>
      a.email.toLowerCase() !== account.email.toLowerCase() &&
      toAndCc.some(r => r.email?.toLowerCase() === a.email.toLowerCase())
    );
    const ownerEmail = recipientAccount ? recipientAccount.email : account.email;
    result.email.accountEmail = ownerEmail;
    // If the sender address matches the fetching account, treat as a sent email
    if (result.email.sender.email.toLowerCase() === account.email.toLowerCase()) {
      result.email.folder = "sent";
      result.email.isUnread = false;
    }
    let accountLabel = await storage.getLabelByName(ownerEmail);
    if (!accountLabel) {
      accountLabel = await storage.createLabel({ name: ownerEmail, color: "#1a73e8" });
    }
    const labels = [...(result.email.labels || [])];
    if (!labels.includes(accountLabel.id)) labels.push(accountLabel.id);
    result.email.labels = labels;

    result.email = storage.applyRulesToEmail(result.email);

    const created = await storage.createEmail(result.email);
    arrivedIds.push(created.id);
    if (result.rawAttachments.length > 0) {
      saveAttachmentsToDisk(created.id, result.rawAttachments, storage.getAttachmentsDir());
      addLog(userId, "info", source, `Saved ${result.rawAttachments.length} attachment(s) for "${created.subject}"`);
    }
    if (created.folder === "inbox") {
      if (created.isUnread && !isFirstCheck) newInInbox.push(created.id);
      maybeSendVacationReply(userId, storage, created, account).catch(() => {});
    }
    savePictures(storage, created);
    imported++;
    // Yield to the event loop between emails so HTTP requests aren't starved.
    await new Promise(resolve => setImmediate(resolve));
  }
  await wakeSnoozed(storage, arrivedIds);
  if (imported > 0) await storage.settleFollowUps();
  void pushNewMail(userId, storage, newInInbox);
  const skipMsg = duplicates > 0 ? ` (${duplicates} duplicates skipped)` : "";
  return { imported, downloaded: results.length, skipMsg, interrupted, more };
}

/**
 * Run a single fetch cycle for one account, for auto-fetch timers and IMAP IDLE.
 */
async function runFetchCycle(
  userId: string,
  accountId: string,
  logPrefix: string,
): Promise<void> {
  const key = `${userId}:${accountId}`;
  const runningSince = runningFetches.get(key);
  if (runningSince === undefined) runningFetches.set(key, Date.now());
  let accountName = accountId;
  try {
    const storage = globalStorage.getUserStorage(userId);
    const account = await storage.getAccount(accountId);
    if (!account) return;
    accountName = account.email;
    if (runningSince !== undefined) {
      const seconds = Math.round((Date.now() - runningSince) / 1000);
      addLog(userId, "warn", logPrefix, `Skipped ${account.email}: a check that started ${seconds}s ago is still running`);
      return;
    }

    const { imported, skipMsg } = await fetchAndImport(userId, storage, account, logPrefix);
    if (imported > 0) {
      addLog(userId, "success", logPrefix, `${imported} new email(s) imported for ${account.email}${skipMsg}`);
      console.log(`[${logPrefix}] ${imported} new emails for ${account.email}${skipMsg}`);
    } else {
      addLog(userId, "info", logPrefix, `No new emails for ${account.email}${skipMsg}`);
    }
  } catch (err: any) {
    addLog(userId, "error", logPrefix, `Error for ${accountName}: ${reasonFor(err)}`);
    console.error(`[${logPrefix}] Error for ${userId}:${accountId}: ${reasonFor(err)}`);
  } finally {
    if (runningSince === undefined) runningFetches.delete(key);
  }
}

const collectionProblems = (userId: string, accounts: MailAccount[]) => accounts.flatMap(account => {
  const key = `${userId}:${account.id}`;
  return findCollectionProblem(account, scheduledSince.get(key) ?? processStart, runningFetches.get(key)) ?? [];
});

function startAutoFetch(userId: string, { id: accountId, email, autoFetchInterval }: MailAccount) {
  const intervalMinutes = autoFetchInterval || 30;
  const key = `${userId}:${accountId}`;
  stopAutoFetch(userId, accountId);

  scheduledSince.set(key, Date.now());
  const ms = intervalMinutes * 60 * 1000;
  addLog(userId, "info", "Auto-fetch", `Checking ${email} every ${intervalMinutes} min from now on`);
  const timer = setInterval(async () => {
    const storage = globalStorage.getUserStorage(userId);
    const account = await storage.getAccount(accountId).catch(() => null);
    if (!account || account.autoFetchEnabled === false) {
      addLog(userId, "warn", "Auto-fetch", `Checks of ${email} stopped: the account was removed or its Auto-fetch is off`);
      stopAutoFetch(userId, accountId);
      return;
    }
    await runFetchCycle(userId, accountId, "Auto-fetch");
  }, ms);

  autoFetchTimers.set(key, timer);
}

function stopAutoFetch(userId: string, accountId: string) {
  const key = `${userId}:${accountId}`;
  const timer = autoFetchTimers.get(key);
  if (timer) {
    clearInterval(timer);
    autoFetchTimers.delete(key);
  }
}

/** Records a backup's result. lastBackup only moves on success, because the schedule counts from it. */
async function recordBackupResult(storage: UserStorage, success: boolean, message: string) {
  const config = storage.getBackupConfig();
  if (!config) return;
  if (success) config.lastBackup = new Date().toISOString();
  config.lastBackupStatus = success ? "success" : "failed";
  config.lastBackupMessage = message;
  await storage.updateBackupConfig(config);
}

/** Starts, restarts or stops a user's backup schedule to match the saved settings. */
function applyBackupSchedule(userId: string) {
  const storage = globalStorage.getUserStorage(userId);
  const config = storage.getDecryptedBackupConfig();
  if (!config?.enabled || config.schedule === "manual") {
    stopScheduledBackup(userId);
    return;
  }
  startScheduledBackup(
    userId,
    config,
    (level, message) => { addLog(userId, level as any, "Backup", message); },
    (success, message) => recordBackupResult(storage, success, message),
    () => storage.flush(),
  );
}

/** Backs up to the cloud now, if that is set up, and records the result. */
async function backUpNow(userId: string, label: string) {
  const storage = globalStorage.getUserStorage(userId);
  const config = storage.getDecryptedBackupConfig();
  if (!config) return null;
  addLog(userId, "info", "Backup", `Starting ${label} to ${config.provider.toUpperCase()}...`);
  storage.flush();
  const result = await runBackup(userId, config);
  addLog(userId, result.success ? "success" : "error", "Backup",
    result.success ? `Completed ${label}: ${result.message} (${result.fileName})` : `Failed ${label}: ${result.message}`);
  await recordBackupResult(storage, result.success, result.message);
  // The next scheduled backup counts from this one.
  if (result.success) applyBackupSchedule(userId);
  return result;
}

/** Older backups don't open with the current password, so replace them as the newest one. */
function backUpAfterRecoveryChange(userId: string) {
  backUpNow(userId, "backup with the new recovery password")
    .catch(err => addLog(userId, "error", "Backup", `Backup after the password change failed: ${err.message}`));
}

/** Call after a password has been typed and accepted. Does nothing unless it has changed since recovery was set up. */
function keepRecoveryCurrent(userId: string, password: string) {
  renewRecovery(userId, password).then(renewed => {
    if (!renewed) return;
    addLog(userId, "success", "Backup", "Password recovery now uses your current password");
    backUpAfterRecoveryChange(userId);
  }).catch(err => addLog(userId, "error", "Backup", `Password recovery could not be moved to your new password: ${err.message}`));
}

async function initScheduledBackups() {
  for (const user of await globalStorage.getAllUsers()) {
    try {
      applyBackupSchedule(user.id);
    } catch (err: any) {
      addLog(user.id, "error", "Backup", `Could not start the backup schedule: ${err.message}`);
    }
  }
}

/** Opens an IMAP IDLE connection, so new mail is fetched at once instead of at the next check. */
function startIdle(userId: string, account: MailAccount) {
  if ((account.protocol || "pop3") !== "imap") return;
  startImapIdleSession(account, userId, (acctId, uid) => {
    runFetchCycle(uid, acctId, "IDLE fetch").catch(() => {});
  });
}

/** Starts mail collection for all of a user's accounts. Returns the stagger for the next user. */
async function startCollecting(userId: string, staggerMs = 0): Promise<number> {
  const accounts = await globalStorage.getUserStorage(userId).getAccounts();
  for (const account of accounts) {
    if (account.autoFetchEnabled === false) {
      addLog(userId, "info", "Auto-fetch", `${account.email} is not checked automatically, because its Auto-fetch is off`);
      continue;
    }
    scheduledSince.set(`${userId}:${account.id}`, Date.now());
    // Stagger each account's first fetch by 10 s so all timers don't
    // fire simultaneously and pile CPU work into a single spike.
    setTimeout(() => startAutoFetch(userId, account), staggerMs);
    staggerMs += 10_000;
    startIdle(userId, account);
  }
  return staggerMs;
}

/** Restores a backup and makes the running app use it. */
async function restoreForUser(userId: string, zipPath: string, name: string, password: unknown) {
  const oldAccounts = await globalStorage.getUserStorage(userId).getAccounts();
  const result = await restoreBackup(userId, zipPath, typeof password === "string" ? password : undefined);
  if (result.success) {
    for (const account of oldAccounts) stopAutoFetch(userId, account.id);
    stopAllImapIdleSessionsForUser(userId);
    const accounts = await globalStorage.getUserStorage(userId).getAccounts();
    // Mail that arrived after the backup was made has to be collected again.
    for (const account of accounts) forgetDownloadedMessages(account.id);
    await startCollecting(userId);
    applyBackupSchedule(userId);
    picturesOf(userId).tidy(id => globalStorage.getUserStorage(userId).hasEmail(id));
    addLog(userId, "success", "Backup", `Restored from "${name}". ${result.message}`);
  } else {
    addLog(userId, "error", "Backup", `Restore failed: ${result.message}`);
  }
  return result;
}

async function initAutoFetchForAllUsers() {
  const users = await globalStorage.getAllUsers();
  let staggerMs = 0;
  for (const user of users) {
    try {
      staggerMs = await startCollecting(user.id, staggerMs);
    } catch (err: any) {
      addLog(user.id, "error", "Auto-fetch", `Could not start the automatic checks: ${err.message}`);
    }
  }
}

function startTrashPurgeTimer() {
  setInterval(async () => {
    const users = await globalStorage.getAllUsers();
    for (const user of users) {
      try {
        const storage = globalStorage.getUserStorage(user.id);
        const purged = await storage.purgeExpiredTrash();
        if (purged > 0) {
          addLog(user.id, "info", "Trash purge", `Removed ${purged} expired emails from Trash`);
        }
        const spamPurged = await storage.purgeExpiredSpam();
        if (spamPurged > 0) {
          addLog(user.id, "info", "Spam purge", `Removed ${spamPurged} expired emails from Spam`);
          console.log(`Spam purge: Removed ${spamPurged} emails for user ${user.username}`);
        }
      } catch (err: any) {
        addLog(user.id, "error", "Trash purge", `Error: ${err.message}`);
      }
    }
  }, 60 * 60 * 1000);
}

// ---------------------------------------------------------------------------
// Async fetch job store — manual "Check mail" returns immediately with a jobId;
// the client polls GET /api/jobs/:jobId until status is "done" or "error".
// ---------------------------------------------------------------------------
interface FetchJob {
  status: "running" | "done" | "error";
  userId: string;
  message?: string;
  count?: number;
  startedAt: number;
}

const fetchJobs = new Map<string, FetchJob>();

// Purge completed jobs older than 10 minutes so the Map never grows unbounded.
setInterval(() => {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, job] of fetchJobs) {
    if (job.startedAt < cutoff) fetchJobs.delete(id);
  }
}, 2 * 60 * 1000).unref();

async function runManualFetchJob(
  jobId: string,
  userId: string,
  account: MailAccount,
  storage: UserStorage,
): Promise<void> {
  const job = fetchJobs.get(jobId);
  if (!job) return;
  const key = `${userId}:${account.id}`;
  if (runningFetches.has(key)) {
    // Two checks at once would import the same new messages twice.
    addLog(userId, "info", "Manual fetch", `${account.email} is already being checked`);
    job.status = "done";
    job.message = `${account.email} is already being checked`;
    job.count = 0;
    return;
  }
  runningFetches.set(key, Date.now());
  const proto = (account.protocol || "pop3").toUpperCase();
  try {
    const { imported, skipMsg, interrupted } = await fetchAndImport(userId, storage, account, "Manual fetch");
    addLog(userId, "success", "Manual fetch", `${imported} new emails fetched for ${account.email} via ${proto}${skipMsg}`);
    job.status = "done";
    job.message = `Fetched ${imported} new emails via ${proto}${skipMsg}`
      + (interrupted ? ". The connection dropped, so the rest will be retried" : "");
    job.count = imported;
  } catch (err: any) {
    addLog(userId, "error", "Manual fetch", `${proto} fetch failed for ${account.email}: ${reasonFor(err)}`);
    job.status = "error";
    job.message = `${proto} fetch failed: ${reasonFor(err)}`;
  } finally {
    runningFetches.delete(key);
  }
}

/** Loads the pictures of mail that has just come in or gone out, before anyone opens it. */
async function savePictures(storage: UserStorage, email: Email) {
  // Spam stays unanswered: loading its pictures would confirm that the address is in use
  if (email.folder === "spam" || email.folder === "trash" || !htmlField(email)) return;
  if ((await storage.getSettings()).savePictures !== false) picturesOf(storage.getUserId()).add(email.id, "arrival");
}

/** The email as it may be shown: without its tracking pixels, unless the user allows those, and with the state of its pictures. */
async function prepareForDisplay(userId: string, email: Email): Promise<Email> {
  const settings = await globalStorage.getUserStorage(userId).getSettings();
  // Some senders put their HTML where the plain text belongs, and it is shown as HTML
  const field = htmlField(email);
  if (!field) return email;
  const result = blockTrackingPixels(email[field]!);
  const shown: Email = { ...email };
  if (settings.savePictures !== false) shown.pictures = picturesOf(userId).state(email.id, pictureAddresses(result));
  if (settings.blockTrackingPixels === false || result.count === 0) return shown;
  addLog(userId, "info", "Privacy", `Blocked ${result.count} tracking pixel${result.count !== 1 ? "s" : ""} from ${email.sender.email} — "${email.subject}"`);
  return { ...shown, [field]: result.html, trackingPixelsBlocked: result.count, loadsPictures: !shown.pictures && result.pictures.length > 0 };
}

const OLDER_PICTURES_DAYS = 90;

/** What the log calls the settings of an account. It names what changed, never the values. */
const ACCOUNT_FIELDS: Partial<Record<keyof MailAccount, string>> = {
  name: "name", email: "address", protocol: "protocol", host: "incoming server", port: "incoming port", tls: "incoming encryption",
  username: "username", password: "password", smtpHost: "outgoing server", smtpPort: "outgoing port", smtpTls: "outgoing encryption",
  deleteOnFetch: "delete from server", autoFetchEnabled: "Auto-fetch", autoFetchInterval: "check interval",
};

/** More would make the page slow. */
const MAX_LOGS_SHOWN = 5000;

const outageSchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
  why: z.enum(["no-answer", "network-error", "proxy-error"]),
  status: z.number().int().optional(),
  online: z.boolean(),
  address: z.string().regex(/^[\w.:[\]-]{1,100}$/),
});
const OUTAGE_REASONS = {
  "no-answer": "nothing answered in time",
  "network-error": "the connection failed",
  "proxy-error": "something in front of LocalMail answered instead",
};

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  app.get("/api/auth/me", (req, res) => {
    if (!req.session?.userId) {
      return res.status(401).json({ message: "Not authenticated" });
    }
    globalStorage.getUser(req.session.userId).then(user => {
      if (!user) return res.status(401).json({ message: "User not found" });
      res.json({ id: user.id, username: user.username, displayName: user.displayName, isAdmin: user.isAdmin || false });
    });
  });

  app.get("/api/auth/setup-needed", (_req, res) => {
    res.json({ setupNeeded: !globalStorage.hasUsers() });
  });

  app.post("/api/auth/setup", async (req, res) => {
    if (globalStorage.hasUsers()) {
      return res.status(400).json({ message: "Setup already completed. Please log in." });
    }
    const { username, password, displayName } = req.body;
    if (!username || !password) {
      return res.status(400).json({ message: "Username and password are required" });
    }
    if (username.length < 3) {
      return res.status(400).json({ message: "Username must be at least 3 characters" });
    }
    if (password.length < 4) {
      return res.status(400).json({ message: "Password must be at least 4 characters" });
    }
    const user = await globalStorage.createUser({ username, password, displayName: displayName || username });
    req.session.userId = user.id;
    req.session.device = describeDevice(req.headers["user-agent"]);
    addLog(ADMIN_LOG, "info", "Auth", `New user "${user.username}" created from the sign-up page, from ${describeClient(req)}`);
    res.json({ id: user.id, username: user.username, displayName: user.displayName });
  });

  app.post("/api/auth/register-public", async (req, res) => {
    const { username, password, displayName } = req.body;
    if (!username || !password) {
      return res.status(400).json({ message: "Username and password are required" });
    }
    if (username.length < 3) {
      return res.status(400).json({ message: "Username must be at least 3 characters" });
    }
    if (password.length < 4) {
      return res.status(400).json({ message: "Password must be at least 4 characters" });
    }
    const existing = await globalStorage.getUserByUsername(username);
    if (existing) {
      return res.status(400).json({ message: "Username already taken" });
    }
    const user = await globalStorage.createUser({ username, password, displayName: displayName || username });
    req.session.userId = user.id;
    req.session.device = describeDevice(req.headers["user-agent"]);
    addLog(ADMIN_LOG, "info", "Auth", `New user "${user.username}" created from the sign-up page, from ${describeClient(req)}`);
    res.json({ id: user.id, username: user.username, displayName: user.displayName });
  });

  app.post("/api/auth/register", requireAuth, async (req, res) => {
    const { username, password, displayName } = req.body;
    if (!username || !password) {
      return res.status(400).json({ message: "Username and password are required" });
    }
    if (username.length < 3) {
      return res.status(400).json({ message: "Username must be at least 3 characters" });
    }
    if (password.length < 4) {
      return res.status(400).json({ message: "Password must be at least 4 characters" });
    }
    const existing = await globalStorage.getUserByUsername(username);
    if (existing) {
      return res.status(400).json({ message: "Username already taken" });
    }
    const user = await globalStorage.createUser({ username, password, displayName: displayName || username });
    addLog(req.session.userId!, "info", "Admin", `Created new user account "${username}"`);
    res.json({ id: user.id, username: user.username, displayName: user.displayName });
  });

  app.post("/api/auth/login", loginLimiter, async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ message: "Username and password are required" });
    }
    const user = await globalStorage.getUserByUsername(username);
    const from = describeClient(req);
    const earlier = describeEarlierSignIn(req);
    if (!user || !(await verifyPassword(password, user.password))) {
      if (user) addLog(user.id, "warn", "Auth", `Failed login attempt for "${username}" from ${from} (wrong password)`);
      // Without the name, as people sometimes type their password there
      else addLog(ADMIN_LOG, "warn", "Auth", `Failed login attempt for a username that does not exist, from ${from}`);
      return res.status(401).json({ message: "Invalid username or password" });
    }
    const newHash = await rehashIfNeeded(password, user.password);
    if (newHash) {
      await globalStorage.updateUserPassword(user.id, newHash);
    }
    await startSession(req, user.id, req.body.rememberMe !== false);
    addLog(user.id, "success", "Auth", `User "${user.username}" logged in successfully from ${from} (${earlier}${req.body.rememberMe === false ? "; Remember me is off" : ""})`);
    keepRecoveryCurrent(user.id, password);
    res.json({ id: user.id, username: user.username, displayName: user.displayName });
  });

  app.post("/api/auth/logout", (req, res) => {
    if (req.session.userId) {
      addLog(req.session.userId, "info", "Auth", `User logged out from ${describeClient(req)}`);
    }
    req.session.destroy(() => {
      res.json({ message: "Logged out" });
    });
  });

  app.post("/api/auth/admin-login", loginLimiter, async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ message: "Username and password are required" });
    }
    const user = await globalStorage.getUserByUsername(username);
    const from = describeClient(req);
    const earlier = describeEarlierSignIn(req);
    if (!user || !(await verifyPassword(password, user.password))) {
      if (user) addLog(user.id, "warn", "Auth", `Failed admin login attempt for "${username}" from ${from} (wrong password)`);
      return res.status(401).json({ message: "Invalid username or password" });
    }
    if (!user.isAdmin) {
      addLog(user.id, "warn", "Auth", `Non-admin user "${username}" attempted admin login from ${from}`);
      return res.status(403).json({ message: "This account does not have admin privileges" });
    }
    const newHash = await rehashIfNeeded(password, user.password);
    if (newHash) {
      await globalStorage.updateUserPassword(user.id, newHash);
    }
    await startSession(req, user.id, req.body.rememberMe !== false);
    addLog(user.id, "success", "Auth", `Admin "${user.username}" logged in successfully from ${from} (${earlier}${req.body.rememberMe === false ? "; Remember me is off" : ""})`);
    keepRecoveryCurrent(user.id, password);
    res.json({ id: user.id, username: user.username, displayName: user.displayName, isAdmin: true });
  });

  function requireAdmin<P>(req: Request<P>, res: Response, next: NextFunction): void {
    if (!req.session?.userId) {
      res.status(401).json({ message: "Not authenticated" });
      return;
    }
    globalStorage.getUser(req.session.userId).then(user => {
      if (!user || !user.isAdmin) {
        res.status(403).json({ message: "Admin access required" });
        return;
      }
      next();
    });
  }

  app.get("/api/admin/users", requireAdmin, async (_req, res) => {
    const users = await globalStorage.getAllUsers();
    const safe = users.map(u => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      isAdmin: u.isAdmin || false,
    }));
    res.json(safe);
  });

  app.post("/api/admin/users/:id/reset-password", requireAdmin, async (req, res) => {
    const { password } = req.body;
    if (!password || password.length < 4) {
      return res.status(400).json({ message: "Password must be at least 4 characters" });
    }
    const target = await globalStorage.getUser(req.params.id);
    const success = await globalStorage.resetUserPassword(req.params.id, password);
    if (!success) return res.status(404).json({ message: "User not found" });
    // Logins now survive restarts, so a reset has to sign out the old ones itself.
    sessionStore.destroyForUser(String(req.params.id), req.sessionID);
    removeAllDevices(String(req.params.id));
    addLog(req.session.userId!, "warn", "Admin", `Password reset for user "${target?.username || req.params.id}"`);
    const recoveryPaused = !!target && getRecoveryState(target) === "outdated" && !isLongEnough(password);
    if (recoveryPaused) {
      addLog(target.id, "warn", "Backup", `Your password was reset to one under ${MIN_RECOVERY_PASSWORD} characters, so backups still open with your previous password only`);
    }
    keepRecoveryCurrent(String(req.params.id), password);
    res.json({ message: "Password reset successfully", recoveryPaused });
  });

  app.delete("/api/admin/users/:id", requireAdmin, async (req, res) => {
    if (req.params.id === req.session.userId) {
      return res.status(400).json({ message: "Cannot delete your own account" });
    }
    const target = await globalStorage.getUser(req.params.id);
    const success = await globalStorage.deleteUser(req.params.id);
    if (!success) return res.status(404).json({ message: "User not found" });
    sessionStore.destroyForUser(String(req.params.id));
    removeAllDevices(String(req.params.id));
    clearLogs(String(req.params.id));
    addLog(req.session.userId!, "warn", "Admin", `User account "${target?.username || req.params.id}" deleted`);
    res.json({ message: "User deleted" });
  });

  app.get("/api/emails/unread-counts", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    res.json(storage.getUnreadCounts());
  });

  app.get("/api/emails", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const folder = req.query.folder as string | undefined;
    const search = req.query.search as string | undefined;
    const label = req.query.label as string | undefined;
    const account = req.query.account as string | undefined;
    const hasAttachment = req.query.hasAttachment === "1";
    const unreadOnly = req.query.unread === "1";
    const starredOnly = req.query.starred === "1";
    const dateRange = req.query.dateRange as string | undefined;
    const scopeAll = req.query.scope === "all";
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 0;
    const pageOpts = limit > 0 ? { page, limit, byThread: req.query.byThread === "1" } : undefined;

    const hasFilters = search || hasAttachment || unreadOnly || starredOnly || dateRange;

    if (hasFilters) {
      const emails = await storage.searchEmails({
        query: search || "",
        folder,
        label,
        account,
        allMail: scopeAll,
        hasAttachment,
        unreadOnly,
        starredOnly,
        dateRange,
      });
      return res.json({ emails, total: emails.length });
    }

    if (label) {
      const result = await storage.getEmailsByLabel(label, pageOpts);
      return res.json(result);
    }

    if (account) {
      const result = await storage.getEmailsByAccount(account, pageOpts);
      return res.json(result);
    }

    const result = await storage.getEmails(folder, pageOpts);
    res.json(result);
  });

  app.get("/api/emails/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });
    email.repliedAt = storage.getRepliedAt(email.messageId);
    res.json(await prepareForDisplay(userId, email));
  });

  app.get("/api/emails/:id/pictures", requireAuth, async (req, res) => {
    const email = await getUserStorage(req).getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });
    res.json({ saving: picturesOf(req.session.userId!).isWaiting(email.id) });
  });

  app.post("/api/emails/:id/pictures", requireAuth, async (req, res) => {
    const email = await getUserStorage(req).getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });
    picturesOf(req.session.userId!).add(email.id, "asked");
    res.json({ saving: true });
  });

  /** A saved copy, and never the original: that would tell the sender that the email is open. */
  app.get("/api/pictures", requireAuth, (req, res) => {
    const picture = picturesOf(req.session.userId!).find(String(req.query.url || ""));
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!picture || !existsSync(picture.path)) return res.status(404).setHeader("Cache-Control", "no-store").end();
    res.setHeader("Content-Type", picture.type);
    // An SVG opened on its own is a page that could run scripts
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.sendFile(resolve(picture.path), { cacheControl: false });
  });

  app.post("/api/pictures/older", requireAuth, async (req, res) => {
    const pictures = picturesOf(req.session.userId!);
    const ids = getUserStorage(req).getEmailIdsSince(Date.now() - OLDER_PICTURES_DAYS * 24 * 60 * 60 * 1000)
      .filter(id => !pictures.hasSaved(id));
    for (const id of ids) pictures.add(id, "older");
    addLog(req.session.userId!, "info", "Pictures", `Saving the pictures of ${ids.length} older email(s)`);
    res.json({ count: ids.length });
  });

  app.get("/api/emails/:id/attachments/:attachmentId", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });

    const attachment = email.attachments?.find(a => a.id === req.params.attachmentId);
    if (!attachment) return res.status(404).json({ message: "Attachment not found" });

    const filePath = getAttachmentPath(req.params.id, req.params.attachmentId, attachment.filename, storage.getAttachmentsDir());
    if (!filePath) return res.status(404).json({ message: "Attachment file not found on disk" });

    const preview = req.query.preview !== undefined && attachment.contentType === "application/pdf";
    addLog(userId, "info", "Attachments", `${preview ? "Previewed" : "Downloaded"} "${attachment.filename}" (${(attachment.size / 1024).toFixed(1)} KB) from "${email.subject}"`);
    res.attachment(attachment.filename); // encodes names that a header can't hold as they are
    // Browsers download anything marked as an attachment, even inside the preview window
    if (preview) res.setHeader("Content-Disposition", String(res.getHeader("Content-Disposition")).replace(/^attachment/, "inline"));
    res.setHeader("Content-Type", attachment.contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile(resolve(filePath));
  });

  app.get("/api/emails/:id/eml", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });

    const boundary = "----=_Part_" + Date.now().toString(36);
    const lines: string[] = [];
    lines.push(`MIME-Version: 1.0`);
    if (email.messageId) lines.push(`Message-ID: ${email.messageId}`);
    lines.push(`Date: ${new Date(email.date).toUTCString()}`);
    lines.push(`From: ${email.sender.name} <${email.sender.email}>`);
    lines.push(`To: ${email.to.map(r => `${r.name} <${r.email}>`).join(", ")}`);
    if (email.cc && email.cc.length > 0) {
      lines.push(`Cc: ${email.cc.map(r => `${r.name} <${r.email}>`).join(", ")}`);
    }
    lines.push(`Subject: ${email.subject}`);
    lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    lines.push("");
    lines.push(`--${boundary}`);
    lines.push(`Content-Type: text/plain; charset="UTF-8"`);
    lines.push(`Content-Transfer-Encoding: quoted-printable`);
    lines.push("");
    lines.push(email.body);
    lines.push("");
    if (email.bodyHtml) {
      lines.push(`--${boundary}`);
      lines.push(`Content-Type: text/html; charset="UTF-8"`);
      lines.push(`Content-Transfer-Encoding: quoted-printable`);
      lines.push("");
      lines.push(email.bodyHtml);
      lines.push("");
    }
    lines.push(`--${boundary}--`);

    const emlContent = lines.join("\r\n");
    const safeSubject = email.subject.replace(/[^a-zA-Z0-9 _-]/g, "_").substring(0, 50).trim() || "email";
    addLog(req.session.userId!, "info", "Export", `Exported "${email.subject}" as EML file`);
    res.setHeader("Content-Type", "message/rfc822");
    res.setHeader("Content-Disposition", `attachment; filename="${safeSubject}.eml"`);
    res.send(emlContent);
  });

  app.patch("/api/emails/:id/star", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const email = await storage.toggleStar(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });
    addLog(userId, "info", "Email", `${email.isStarred ? "Starred" : "Unstarred"} "${email.subject}"`);
    res.json(email);
  });

  app.patch("/api/emails/:id/read", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const { isUnread } = req.body;
    const email = await storage.markRead(req.params.id, isUnread);
    if (!email) return res.status(404).json({ message: "Email not found" });
    addLog(userId, "info", "Email", `Marked "${email.subject}" as ${isUnread ? "unread" : "read"}`);
    res.json(email);
  });

  app.patch("/api/emails/:id/move", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const { folder } = req.body;
    if (!folder) return res.status(400).json({ message: "folder is required" });
    if (folder === "snoozed" && !storage.hasSnoozeTime(req.params.id)) return res.status(400).json({ message: "Choose when it should come back" });
    const before = await storage.getEmail(req.params.id);
    const email = await storage.moveEmail(req.params.id, folder);
    if (!email) return res.status(404).json({ message: "Email not found" });
    addLog(userId, "info", "Email", `Moved "${email.subject}" from ${before?.folder || "unknown"} to ${folder}`);
    res.json(email);
  });

  app.post("/api/emails/:id/labels/:labelId", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const label = await storage.getLabel(req.params.labelId);
    if (!label) return res.status(404).json({ message: "Label not found" });
    const email = await storage.addLabel(req.params.id, req.params.labelId);
    if (!email) return res.status(404).json({ message: "Email not found" });
    addLog(userId, "info", "Labels", `Added label "${label.name}" to "${email.subject}"`);
    res.json(email);
  });

  app.delete("/api/emails/:id/labels/:labelId", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const label = await storage.getLabel(req.params.labelId);
    if (!label) return res.status(404).json({ message: "Label not found" });
    const email = await storage.removeLabel(req.params.id, req.params.labelId);
    if (!email) return res.status(404).json({ message: "Email not found" });
    addLog(userId, "info", "Labels", `Removed label "${label.name}" from "${email.subject}"`);
    res.json(email);
  });

  app.delete("/api/emails/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });

    if (email.folder === "trash") {
      await storage.deleteEmail(req.params.id);
      addLog(userId, "info", "Email", `Permanently deleted email "${email.subject}" from ${email.sender?.email || "unknown"}`);
      return res.json({ message: "Permanently deleted" });
    }

    const moved = await storage.moveEmail(req.params.id, "trash");
    addLog(userId, "info", "Email", `Moved email "${email.subject}" to Trash`);
    res.json(moved);
  });

  app.post("/api/emails/batch/delete", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const { ids } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ message: "ids must be an array" });
    const { trashed, deleted } = await storage.bulkDeleteEmails(ids);
    if (trashed > 0) addLog(userId, "info", "Email", `Moved ${trashed} email(s) to Trash`);
    if (deleted > 0) addLog(userId, "info", "Email", `Permanently deleted ${deleted} email(s)`);
    res.json({ trashed, deleted });
  });

  app.post("/api/emails/batch/move", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const { ids, folder } = req.body;
    if (!Array.isArray(ids) || !folder) return res.status(400).json({ message: "ids and folder required" });
    if (folder === "snoozed" && !ids.every(id => storage.hasSnoozeTime(id))) return res.status(400).json({ message: "Choose when it should come back" });
    const updates: Partial<Email> = { folder };
    if (folder === "trash") {
      updates.trashedAt = new Date().toISOString();
    } else {
      updates.trashedAt = undefined;
    }
    const moved = await storage.bulkUpdateEmails(ids, updates);
    addLog(userId, "info", "Email", `Moved ${moved} email(s) to ${folder}`);
    res.json({ moved });
  });

  app.post("/api/emails/batch/snooze", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const { ids, until } = req.body || {};
    const time = new Date(typeof until === "string" ? until : NaN);
    if (!Array.isArray(ids)) return res.status(400).json({ message: "ids must be an array" });
    if (Number.isNaN(time.getTime())) return res.status(400).json({ message: "That time is not valid" });
    if (time.getTime() <= Date.now()) return res.status(400).json({ message: "Choose a time in the future" });
    const snoozed = await storage.snoozeEmails(ids, time);
    if (snoozed === 0) return res.status(400).json({ message: "Only mail you received can be snoozed" });
    addLog(req.session.userId!, "info", "Snooze", `Snoozed ${snoozed} email(s) until ${time.toISOString()}`);
    res.json({ snoozed });
  });

  app.get("/api/follow-ups", requireAuth, async (req, res) => {
    res.json(await getUserStorage(req).getDueFollowUps());
  });

  app.patch("/api/emails/:id/follow-up", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const days = req.body?.days;
    if (!Number.isInteger(days) || days < 0 || days > 90) return res.status(400).json({ message: "days must be between 0 and 90" });
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });
    if (days > 0 && email.folder !== "sent") return res.status(400).json({ message: "Reminders are for mail you sent" });
    await storage.setFollowUp(email.id, days);
    await storage.settleFollowUps();
    const updated = await storage.getEmail(email.id);
    if (days > 0 && !updated?.followUpAt) return res.status(400).json({ message: "This email already has a reply" });
    res.json(updated);
  });

  app.post("/api/emails/batch/read", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const { ids, isUnread } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ message: "ids must be an array" });
    const count = await storage.bulkUpdateEmails(ids, { isUnread });
    addLog(userId, "info", "Email", `Marked ${count} email(s) as ${isUnread ? "unread" : "read"}`);
    res.json({ updated: count });
  });

  app.post("/api/emails/batch/star", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const { ids } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ message: "ids must be an array" });
    for (const id of ids) {
      await storage.toggleStar(id);
    }
    addLog(userId, "info", "Email", `Toggled star on ${ids.length} email(s)`);
    res.json({ updated: ids.length });
  });

  app.post("/api/emails/compose", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const parsed = composeEmailSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.message });

    const { to, subject, accountId, cc, bcc, inReplyTo, references, attachments: composeAttachments, scheduledFor, followUpDays, draftId } = parsed.data;
    const body = restorePictureAddresses(parsed.data.body);
    if (!accountId) return res.status(400).json({ message: "Choose an account to send from. Nothing was sent." });
    const account = await storage.getAccount(accountId);
    if (!account) return res.status(404).json({ message: "Account not found. Nothing was sent." });
    const accountProblem = whyAccountCannotSend(account);
    if (accountProblem) return res.status(400).json({ message: `${accountProblem}. Nothing was sent.` });

    const sendTime = scheduledFor ? new Date(scheduledFor) : undefined;
    if (sendTime && Number.isNaN(sendTime.getTime())) return res.status(400).json({ message: "The scheduled time is not valid" });

    let files: ParsedAttachment[];
    try {
      files = (composeAttachments || []).map(decodeAttachment);
    } catch (err: any) {
      return res.status(400).json({ message: `${err.message}. Nothing was sent.` });
    }

    const toRecipients = to.split(",").map(e => e.trim()).filter(Boolean).map(e => ({ name: e, email: e }));
    const ccRecipients = cc ? cc.split(",").map(e => e.trim()).filter(Boolean).map(e => ({ name: e, email: e })) : [];
    const bccRecipients = bcc ? bcc.split(",").map(e => e.trim()).filter(Boolean).map(e => ({ name: e, email: e })) : [];

    if (toRecipients.length === 0) return res.status(400).json({ message: "Add at least one recipient" });
    const isHtmlBody = /<[a-z][\s\S]*>/i.test(body);
    const undoSeconds = sendTime ? 0 : (await storage.getSettings()).undoSendSeconds;
    const nextSendAt = undoSeconds > 0 ? undoableSendTime(undoSeconds) : undefined;
    const email = await storage.createEmail({
      sender: { name: account.name, email: account.email },
      to: toRecipients,
      cc: ccRecipients.length > 0 ? ccRecipients : undefined,
      bcc: bccRecipients.length > 0 ? bccRecipients : undefined,
      subject,
      snippet: (isHtmlBody ? body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : body).substring(0, 120),
      body,
      bodyHtml: isHtmlBody ? body : undefined,
      date: new Date().toISOString(),
      isUnread: false,
      isStarred: false,
      folder: sendTime ? "scheduled" : "sent",
      labels: [],
      accountEmail: account.email,
      sendAccountId: account.id,
      inReplyTo,
      references,
      attachments: files.length > 0 ? files.map(({ content, ...info }) => info) : undefined,
      sendStatus: sendTime ? undefined : "sending",
      nextSendAt,
      scheduledFor: sendTime?.toISOString(),
      followUpDays,
    });
    try {
      saveAttachmentsToDisk(email.id, files, storage.getAttachmentsDir());
    } catch (err) {
      await storage.deleteEmail(email.id);
      throw err;
    }

    // Only now that the email is stored with its files. Leaving this to the
    // browser would keep a second copy in Drafts if it is closed too soon.
    if (draftId && (await storage.getEmail(draftId))?.folder === "drafts") await storage.deleteEmail(draftId);

    res.json({ ...email, undoSeconds });
    savePictures(storage, email);

    if (sendTime) {
      addLog(userId, "info", "Compose", `Email to ${to} scheduled for ${sendTime.toISOString()}`);
    } else if (nextSendAt) {
      sendAfterUndoWindow(storage, nextSendAt);
    } else {
      await deliverEmail(storage, email.id);
    }
  });

  app.get("/api/outbox/undoable", requireAuth, (req, res) => {
    res.json(getUndoable(getUserStorage(req)));
  });

  app.post("/api/emails/:id/undo-send", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });
    if (!(await undoSend(storage, email.id))) {
      return res.status(409).json({ message: "It is too late to take this message back." });
    }
    addLog(req.session.userId!, "info", "Compose", `Took back "${email.subject}" before it was sent`);
    res.json({ message: "Not sent, moved to Drafts" });
  });

  app.patch("/api/emails/:id/cancel-scheduled", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });
    if (email.folder !== "scheduled") return res.status(400).json({ message: "Email is not scheduled" });
    await storage.updateEmail(email.id, { folder: "drafts", scheduledFor: undefined, scheduleHeld: undefined });
    res.json({ message: "Schedule cancelled, moved to Drafts" });
  });

  app.post("/api/emails/:id/unsubscribe", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });

    const { listUnsubscribeUrl, listUnsubscribeMail, listUnsubscribeOneClick } = email;

    if (!listUnsubscribeUrl && !listUnsubscribeMail) {
      return res.status(400).json({ message: "This email has no unsubscribe information." });
    }

    if (listUnsubscribeUrl && listUnsubscribeOneClick) {
      try {
        const response = await fetch(listUnsubscribeUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "List-Unsubscribe=One-Click",
          signal: AbortSignal.timeout(10000),
        });
        if (response.ok) {
          addLog(userId, "success", "Unsubscribe", `One-click unsubscribe successful for "${email.subject}" from ${email.sender.email}`);
          return res.json({ type: "success" });
        }
      } catch {}
      addLog(userId, "info", "Unsubscribe", `Redirected to unsubscribe URL for "${email.subject}" from ${email.sender.email}`);
      return res.json({ type: "url", url: listUnsubscribeUrl });
    }

    if (listUnsubscribeUrl) {
      addLog(userId, "info", "Unsubscribe", `Redirected to unsubscribe URL for "${email.subject}" from ${email.sender.email}`);
      return res.json({ type: "url", url: listUnsubscribeUrl });
    }

    if (listUnsubscribeMail) {
      const qIndex = listUnsubscribeMail.indexOf("?");
      const to = qIndex === -1 ? listUnsubscribeMail : listUnsubscribeMail.slice(0, qIndex);
      const params = new URLSearchParams(qIndex === -1 ? "" : listUnsubscribeMail.slice(qIndex + 1));
      const subject = params.get("subject") || "Unsubscribe";
      addLog(userId, "info", "Unsubscribe", `Mailto unsubscribe initiated for "${email.subject}" from ${email.sender.email} → ${to}`);
      return res.json({ type: "mailto", to, subject });
    }
  });

  // Sends a failed, waiting or scheduled email now.
  app.post("/api/emails/:id/retry-send", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });
    const waiting = email.folder === "scheduled" || email.sendStatus === "failed" || email.sendStatus === "sending";
    if (!waiting) return res.status(400).json({ message: "This email is not waiting to be sent" });
    if (isBeingSent(email.id)) return res.status(409).json({ message: "This email is being sent right now" });

    const problem = whyAccountCannotSend(await findSendingAccount(storage, email));
    if (problem) return res.status(400).json({ message: problem });

    // A retry by hand starts a new round of automatic attempts.
    await storage.updateEmail(email.id, { sendAttempts: 0 });
    res.json({ message: "Sending..." });
    await deliverEmail(storage, email.id);
  });

  const parseDraftRecipients = (val: any) => {
    if (!val || typeof val !== "string") return [];
    return val.split(",").map((e: string) => e.trim()).filter(Boolean).map((e: string) => ({ name: e, email: e }));
  };

  /** The preview line for a draft, whose body is HTML, without any quoted message. */
  const draftSnippet = (body: unknown): string => {
    if (typeof body !== "string") return "";
    return body
      .split('<div class="gmail_quote">')[0]
      .replace(/<[^<>]*>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
      .replace(/\s+/g, " ").trim().substring(0, 120);
  };

  app.post("/api/drafts", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const { to, cc, bcc, subject, body, accountId, inReplyTo, references, followUpDays } = req.body || {};
    const account = typeof accountId === "string" ? await storage.getAccount(accountId) : undefined;
    const draft = await storage.createEmail({
      sender: { name: "Me", email: "me@localmail.app" },
      to: parseDraftRecipients(to),
      cc: cc ? parseDraftRecipients(cc) : undefined,
      bcc: bcc ? parseDraftRecipients(bcc) : undefined,
      subject: typeof subject === "string" ? subject || "(no subject)" : "(no subject)",
      snippet: draftSnippet(body),
      body: typeof body === "string" ? restorePictureAddresses(body) : "",
      date: new Date().toISOString(),
      isUnread: false,
      isStarred: false,
      folder: "drafts",
      labels: [],
      accountEmail: account?.email,
      inReplyTo: typeof inReplyTo === "string" ? inReplyTo : undefined,
      references: typeof references === "string" ? references : undefined,
      followUpDays: Number.isInteger(followUpDays) ? followUpDays : undefined,
    });
    addLog(userId, "info", "Drafts", `Draft saved: "${draft.subject}"`);
    res.json(draft);
  });

  app.put("/api/drafts/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const existing = await storage.getEmail(req.params.id);
    if (!existing) return res.status(404).json({ message: "Draft not found" });
    if (existing.folder !== "drafts") return res.status(400).json({ message: "Not a draft" });
    const { to, cc, bcc, subject, body, accountId, inReplyTo, references, followUpDays } = req.body || {};
    const account = typeof accountId === "string" ? await storage.getAccount(accountId) : undefined;
    const updated = await storage.updateEmail(req.params.id, {
      to: parseDraftRecipients(to),
      cc: cc ? parseDraftRecipients(cc) : undefined,
      bcc: bcc ? parseDraftRecipients(bcc) : undefined,
      subject: typeof subject === "string" ? subject || "(no subject)" : "(no subject)",
      snippet: draftSnippet(body),
      body: typeof body === "string" ? restorePictureAddresses(body) : "",
      bodyHtml: undefined, // a cancelled scheduled message has one, and it is now out of date
      date: new Date().toISOString(),
      accountEmail: account?.email,
      inReplyTo: typeof inReplyTo === "string" ? inReplyTo : undefined,
      references: typeof references === "string" ? references : undefined,
      followUpDays: Number.isInteger(followUpDays) ? followUpDays : undefined,
    });
    res.json(updated);
  });

  // Files are saved one by one, so that a large one can't stop the text from being saved.
  app.post("/api/drafts/:id/attachments", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const parsed = composeAttachmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.message });
    let file: ParsedAttachment;
    try {
      file = decodeAttachment(parsed.data);
    } catch (err: any) {
      return res.status(400).json({ message: err.message });
    }
    const draft = await storage.getEmail(req.params.id);
    if (!draft) return res.status(404).json({ message: "Draft not found" });
    if (draft.folder !== "drafts") return res.status(400).json({ message: "Not a draft" });
    saveAttachmentsToDisk(draft.id, [file], storage.getAttachmentsDir());
    const { content, ...info } = file;
    await storage.updateEmail(draft.id, { attachments: [...(draft.attachments || []), info] });
    res.json(info);
  });

  app.delete("/api/drafts/:id/attachments/:attachmentId", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const draft = await storage.getEmail(req.params.id);
    if (!draft) return res.status(404).json({ message: "Draft not found" });
    if (draft.folder !== "drafts") return res.status(400).json({ message: "Not a draft" });
    const attachment = draft.attachments?.find(a => a.id === req.params.attachmentId);
    if (attachment) {
      await storage.updateEmail(draft.id, { attachments: draft.attachments!.filter(a => a !== attachment) });
      deleteAttachmentFile(draft.id, attachment, storage.getAttachmentsDir());
    }
    res.json({ message: "Deleted" });
  });

  app.delete("/api/drafts/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const existing = await storage.getEmail(req.params.id);
    if (!existing) return res.status(404).json({ message: "Draft not found" });
    if (existing.folder !== "drafts") return res.status(400).json({ message: "Not a draft" });
    await storage.deleteEmail(req.params.id);
    addLog(userId, "info", "Drafts", `Draft discarded: "${existing.subject}"`);
    res.json({ message: "Draft deleted" });
  });

  app.get("/api/labels", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const labels = await storage.getLabels();
    res.json(labels);
  });

  app.post("/api/labels", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const parsed = insertLabelSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.message });
    const label = await storage.createLabel(parsed.data);
    addLog(userId, "info", "Labels", `Created label "${label.name}"`);
    res.json(label);
  });

  app.patch("/api/labels/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const label = await storage.updateLabel(req.params.id, req.body);
    if (!label) return res.status(404).json({ message: "Label not found" });
    addLog(userId, "info", "Labels", `Updated label "${label.name}"`);
    res.json(label);
  });

  app.delete("/api/labels/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const existing = await storage.getLabel(req.params.id);
    const deleted = await storage.deleteLabel(req.params.id);
    if (!deleted) return res.status(404).json({ message: "Label not found" });
    addLog(userId, "info", "Labels", `Deleted label "${existing?.name || req.params.id}"`);
    res.json({ message: "Deleted" });
  });

  app.get("/api/settings", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const settings = await storage.getSettings();
    res.json(settings);
  });

  const handleSettingsUpdate = async (req: Request, res: Response) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const parsed = generalSettingsSchema.partial().strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid settings fields", errors: parsed.error.flatten() });
    const settings = await storage.updateSettings(parsed.data);
    const changedKeys = Object.keys(parsed.data).join(", ");
    addLog(userId, "info", "Settings", `Updated settings: ${changedKeys}`);
    res.json(settings);
  };

  app.put("/api/settings", requireAuth, handleSettingsUpdate);
  app.patch("/api/settings", requireAuth, handleSettingsUpdate);

  // ─── Phone and browser notifications ───────────────────────────────────────

  app.get("/api/push/public-key", requireAuth, (_req, res) => {
    res.json({ publicKey: getPushPublicKey() });
  });

  app.post("/api/push/devices", requireAuth, (req, res) => {
    const parsed = pushSubscriptionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "This browser's notification service is not supported" });
    addDevice(req.session.userId!, parsed.data);
    res.json({ message: "Notifications are on for this device" });
  });

  app.delete("/api/push/devices", requireAuth, (req, res) => {
    if (typeof req.body?.endpoint !== "string") return res.status(400).json({ message: "No device given" });
    removeDevice(req.session.userId!, req.body.endpoint);
    res.json({ message: "Notifications are off for this device" });
  });

  app.post("/api/push/test", requireAuth, async (req, res) => {
    const userId = req.session.userId!;
    const device = getDevices(userId).find(d => d.endpoint === req.body?.endpoint);
    if (!device) return res.status(404).json({ message: "Notifications are not on for this device" });
    const sent = await pushTo(userId, [device], { type: "test" });
    if (sent === 0) return res.status(502).json({ message: "The notification could not be sent. Settings > Logs has the reason." });
    res.json({ message: "Sent" });
  });

  // The service worker asks for these details after a push message, which holds only ids.
  app.get("/api/push/emails", requireAuth, (req, res) => {
    const ids = String(req.query.ids || "").split(",").slice(0, 100);
    res.json(getUserStorage(req).getNotificationDetails(ids));
  });

  app.get("/api/contacts", requireAuth, (req, res) => {
    const storage = getUserStorage(req);
    const query = (req.query.q as string) || "";
    const contacts = storage.searchContacts(query);
    res.json(contacts);
  });

  /** The logs this user may see: their own, what the server did, and for admins also sign-ups and lockouts. */
  async function visibleLogs(userId: string): Promise<string[]> {
    const user = await globalStorage.getUser(userId);
    return [userId, SERVER_LOG, ...(user?.isAdmin ? [ADMIN_LOG] : [])];
  }

  /** The latest entries, or with ?days= the saved ones of that many days. */
  app.get("/api/logs", requireAuth, async (req, res) => {
    const ids = await visibleLogs(req.session.userId!);
    const { level, source, search } = req.query;
    const days = Math.min(Number(req.query.days) || 0, KEEP_DAYS);
    let logs = days > 0 ? await savedLogs(ids, new Date(Date.now() - days * 86_400_000)) : recentLogs(ids);
    if (level && typeof level === "string") {
      const levels = level.split(",");
      logs = logs.filter(l => levels.includes(l.level));
    }
    if (source && typeof source === "string") {
      logs = logs.filter(l => l.source === source);
    }
    if (search && typeof search === "string") {
      const q = search.toLowerCase();
      logs = logs.filter(l => l.message.toLowerCase().includes(q) || l.source.toLowerCase().includes(q));
    }
    res.json(logs.slice(-MAX_LOGS_SHOWN));
  });

  app.delete("/api/logs", requireAuth, async (req, res) => {
    const userId = req.session.userId!;
    clearLogs(userId);
    addLog(userId, "info", "Logs", "The activity log was cleared");
    res.json({ message: "Logs cleared" });
  });

  /** A browser reports the times it could not reach LocalMail, once it can again. */
  app.post("/api/logs/outages", requireAuth, (req, res) => {
    const parsed = z.array(outageSchema).max(100).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid list of outages" });
    const device = describeDevice(req.headers["user-agent"]);
    for (const { from, to, why, status, online, address } of parsed.data) {
      const [start, end] = [new Date(from), new Date(to)];
      const seconds = Math.round((end.getTime() - start.getTime()) / 1000);
      if (seconds < 0 || end.getTime() > Date.now() + 60_000 || start.getTime() < Date.now() - KEEP_DAYS * 86_400_000) continue;
      const lasted = seconds < 120 ? `${seconds} seconds` : `${Math.round(seconds / 60)} min`;
      addLog(req.session.userId!, seconds < 60 ? "info" : "warn", "Connection",
        `${device} could not reach LocalMail at ${address} for ${lasted}: ${OUTAGE_REASONS[why]}${status ? ` (error ${status})` : ""}`
        + (online ? "" : ". The device had no network"), start);
    }
    res.json({ message: "Saved" });
  });

  app.get("/api/logs/report", requireAuth, async (req, res) => {
    const userId = req.session.userId!;
    const storage = getUserStorage(req);
    const user = (await globalStorage.getUser(userId))!;
    const accounts = await storage.getAccounts();
    const others = user.isAdmin ? (await globalStorage.getAllUsers()).filter(u => u.id !== userId) : [];
    addLog(userId, "info", "Logs", "A troubleshooting report was made");
    const report = buildReport({
      version: VERSION,
      users: [user, ...others],
      accounts,
      problems: collectionProblems(userId, accounts),
      running: new Map(accounts.flatMap(({ id }) => {
        const since = runningFetches.get(`${userId}:${id}`);
        return since ? [[id, since] as const] : [];
      })),
      emailCount: storage.emailCount,
      devices: getDevices(userId).length,
      backup: storage.getBackupConfig() ?? undefined,
      logs: await savedLogs(await visibleLogs(userId), new Date(Date.now() - KEEP_DAYS * 86_400_000)),
    });
    res.type("text/plain").send(report);
  });

  app.get("/api/accounts", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const accounts = await storage.getAccounts();
    const safe = accounts.map(a => ({ ...a, password: "****", smtpPassword: a.smtpPassword ? "****" : undefined }));
    res.json(safe);
  });

  /** Accounts whose mail is not arriving, for the warning at the top of the app. */
  app.get("/api/accounts/problems", requireAuth, async (req, res) => {
    const userId = req.session.userId!;
    const accounts = await getUserStorage(req).getAccounts();
    res.json(collectionProblems(userId, accounts));
  });

  app.post("/api/accounts/test-incoming", requireAuth, async (req, res) => {
    const userId = req.session.userId!;
    const { protocol, host, port, username, password, tls } = req.body;
    if (!host || !port || !username || !password) {
      return res.status(400).json({ success: false, message: "Host, port, username, and password are required" });
    }
    const proto = (protocol || "pop3").toUpperCase();
    addLog(userId, "info", "Test connection", `Testing ${proto} connection to ${host}:${port} (TLS: ${tls !== false})...`);
    const startTime = Date.now();
    const result = await testIncomingConnection({
      protocol: protocol || "pop3",
      host, port: Number(port), username, password, tls: tls !== false,
    });
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    addLog(userId, result.success ? "success" : "error", "Test connection", `${proto} ${host}:${port} — ${result.message} (${elapsed}s)`);
    res.json(result);
  });

  app.post("/api/accounts/test-smtp", requireAuth, async (req, res) => {
    const userId = req.session.userId!;
    const { host, port, username, password, tls } = req.body;
    if (!host || !port || !username || !password) {
      return res.status(400).json({ success: false, message: "Host, port, username, and password are required" });
    }
    addLog(userId, "info", "Test connection", `Testing SMTP connection to ${host}:${port} (TLS: ${tls !== false})...`);
    const startTime = Date.now();
    const result = await testSmtpConnection({
      host, port: Number(port), username, password, tls: tls !== false,
    });
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    addLog(userId, result.success ? "success" : "error", "Test connection", `SMTP ${host}:${port} — ${result.message} (${elapsed}s)`);
    res.json(result);
  });

  app.post("/api/accounts/:id/test", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const account = await storage.getAccount(req.params.id);
    if (!account) return res.status(404).json({ success: false, message: "Account not found" });

    const startTime = Date.now();
    const proto = (account.protocol || "pop3").toUpperCase();
    addLog(userId, "info", "Test connection", `Testing ${proto} connection to ${account.host}:${account.port}…`);

    const result = await testIncomingConnection({
      protocol: account.protocol || "pop3",
      host: account.host,
      port: account.port,
      username: account.username,
      password: account.password || "",
      tls: account.tls !== false,
    });
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    addLog(userId, result.success ? "success" : "error", "Test connection", `${proto} ${account.host}:${account.port} — ${result.message} (${elapsed}s)`);

    let smtpResult: { success: boolean; message: string } | undefined;
    if (account.smtpHost) {
      const smtpStart = Date.now();
      addLog(userId, "info", "Test connection", `Testing SMTP connection to ${account.smtpHost}:${account.smtpPort}…`);
      smtpResult = await testSmtpConnection({
        host: account.smtpHost,
        port: account.smtpPort || 587,
        username: account.username,
        password: account.smtpPassword || account.password || "",
        tls: account.smtpTls !== false,
      });
      const smtpElapsed = ((Date.now() - smtpStart) / 1000).toFixed(1);
      addLog(userId, smtpResult.success ? "success" : "error", "Test connection", `SMTP ${account.smtpHost}:${account.smtpPort} — ${smtpResult.message} (${smtpElapsed}s)`);
    }

    res.json({ incoming: result, smtp: smtpResult });
  });

  app.post("/api/accounts", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const parsed = insertMailAccountSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.message });
    const account = await storage.createAccount(parsed.data);
    addLog(userId, "success", "Accounts", `Account "${account.name}" (${account.email}) added — ${(account.protocol || "pop3").toUpperCase()} ${account.host}:${account.port}`);

    if (account.autoFetchEnabled !== false && req.session.userId) {
      startAutoFetch(req.session.userId, account);
    }

    res.json({ ...account, password: "****", smtpPassword: account.smtpPassword ? "****" : undefined });
  });

  app.patch("/api/accounts/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const before = await storage.getAccount(req.params.id);
    const { failure: _failure, collectedUntil: _collectedUntil, ...updates } = req.body || {};
    const account = await storage.updateAccount(req.params.id, updates);
    if (!before || !account) return res.status(404).json({ message: "Account not found" });
    const changed = Object.entries(ACCOUNT_FIELDS).filter(([field]) => before[field as keyof MailAccount] !== account[field as keyof MailAccount]).map(([, name]) => name);
    addLog(userId, "info", "Accounts", `Account "${account.name}" (${account.email}) updated${changed.length ? `: ${changed.join(", ")}` : ""}`);
    if (before.autoFetchEnabled !== false && account.autoFetchEnabled === false) {
      addLog(userId, "warn", "Auto-fetch", `Automatic checks of ${account.email} were switched off`);
    }
    const reconnect = (["protocol", "host", "port", "tls", "username", "password"] as const)
      .some(field => before[field] !== account[field]);
    // An old failure says nothing about the new details.
    if (reconnect) await storage.updateAccount(account.id, { failure: undefined });

    if (req.session.userId) {
      if (account.autoFetchEnabled !== false) {
        startAutoFetch(req.session.userId, account);
        if (reconnect) {
          // Try the new details now, so that a mistake shows up straight away.
          stopImapIdleSession(account.id, userId);
          startIdle(userId, account);
          runFetchCycle(userId, account.id, "Auto-fetch").catch(() => {});
        }
      } else {
        stopAutoFetch(req.session.userId, account.id);
      }
    }

    res.json({ ...account, password: "****", smtpPassword: account.smtpPassword ? "****" : undefined });
  });

  // Separate from the PATCH above, which restarts the account's mail checks.
  app.put("/api/accounts/:id/signature", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const { signature } = req.body || {};
    if (signature !== null && typeof signature !== "string") {
      return res.status(400).json({ message: "Signature must be text, or null to use the default" });
    }
    const account = await storage.updateAccount(req.params.id as string, { signature: signature ?? undefined });
    if (!account) return res.status(404).json({ message: "Account not found" });
    res.json({ signature: account.signature ?? null });
  });

  app.delete("/api/accounts/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const existing = await storage.getAccount(req.params.id);
    if (req.session.userId) {
      stopAutoFetch(req.session.userId, req.params.id);
    }
    const deleted = await storage.deleteAccount(req.params.id);
    if (!deleted) return res.status(404).json({ message: "Account not found" });
    addLog(userId, "warn", "Accounts", `Account "${existing?.name || req.params.id}" (${existing?.email || "unknown"}) deleted`);
    res.json({ message: "Deleted" });
  });

  // Returns immediately with a jobId; actual fetch runs on a worker thread.
  // Client polls GET /api/jobs/:jobId for completion.
  app.post("/api/accounts/:id/fetch", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const account = await storage.getAccount(req.params.id);
    if (!account) return res.status(404).json({ message: "Account not found" });

    const jobId = randomUUID();
    fetchJobs.set(jobId, { status: "running", userId, startedAt: Date.now() });
    res.json({ jobId, status: "running" });

    // Fire and forget — runs fully off the HTTP request/response cycle.
    runManualFetchJob(jobId, userId, account, storage).catch(() => {});
  });

  app.get("/api/jobs/:jobId", requireAuth, (req, res) => {
    const userId = req.session.userId!;
    const job = fetchJobs.get(req.params.jobId);
    if (!job || job.userId !== userId) return res.status(404).json({ message: "Job not found" });
    res.json(job);
  });

  app.post("/api/emails/:id/redownload", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const email = await storage.getEmail(req.params.id);
    if (!email) return res.status(404).json({ message: "Email not found" });
    if (!email.messageId) return res.status(400).json({ message: "This email has no Message-ID and cannot be re-downloaded from the server" });
    if (!email.accountEmail) return res.status(400).json({ message: "This email is not linked to a mail account" });

    const accounts = await storage.getAccounts();
    const account = accounts.find(a => a.email === email.accountEmail);
    if (!account) return res.status(400).json({ message: "The originating mail account is no longer configured" });

    addLog(userId, "info", "Re-download", `Re-downloading email "${email.subject}" via ${(account.protocol || "pop3").toUpperCase()}...`);
    try {
      const results = await fetchEmailsByMessageIds(account, [email.messageId]);
      if (results.length === 0) {
        return res.status(404).json({ message: "Email not found on server — it may have been deleted from the server since it was first fetched" });
      }

      const result = results[0];

      const updated = await storage.updateEmail(email.id, {
        body: result.email.body,
        bodyHtml: result.email.bodyHtml,
        snippet: result.email.snippet,
        attachments: result.email.attachments,
      });

      if (result.rawAttachments.length > 0) {
        saveAttachmentsToDisk(email.id, result.rawAttachments, storage.getAttachmentsDir());
      }

      // Only count non-inline parts as visible attachments for the user-facing message
      const visibleAtts = result.rawAttachments.filter(a => !a.cid);
      const inlineAtts = result.rawAttachments.filter(a => !!a.cid);
      const attMsg = visibleAtts.length > 0
        ? ` with ${visibleAtts.length} attachment(s)`
        : inlineAtts.length > 0
          ? ` (only inline images found — file attachments may be missing from this email on the server)`
          : " (no attachments found on server)";
      addLog(userId, "success", "Re-download", `Re-downloaded "${email.subject}"${attMsg}`);
      res.json({ message: `Email re-downloaded successfully${attMsg}`, email: updated && await prepareForDisplay(userId, updated) });
    } catch (err: any) {
      addLog(userId, "error", "Re-download", `Re-download failed for "${email.subject}": ${err.message}`);
      res.status(500).json({ message: `Re-download failed: ${err.message}` });
    }
  });

  app.post("/api/accounts/:id/repair-attachments", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const account = await storage.getAccount(req.params.id);
    if (!account) return res.status(404).json({ message: "Account not found" });

    const proto = (account.protocol || "pop3").toUpperCase();

    // Find every email for this account that is currently missing attachments
    const candidates = storage.getEmailsNeedingAttachmentRepair(account.email);
    if (candidates.length === 0) {
      return res.json({ message: "No emails are missing attachments for this account", repaired: 0, checked: 0 });
    }

    addLog(userId, "info", "Repair", `Found ${candidates.length} email(s) missing attachments for ${account.email}. Searching server via ${proto}...`);
    try {
      const messageIds = candidates.map(c => c.messageId);

      // Targeted fetch — IMAP uses SEARCH HEADER, POP3 scans the full mailbox.
      // Neither is limited to the 20-message window used by normal fetches.
      const results = await fetchEmailsByMessageIds(account, messageIds);

      let repaired = 0;
      for (const result of results) {
        if (!result.email.messageId || result.rawAttachments.length === 0) continue;

        const existing = storage.getEmailIndexByMessageId(result.email.messageId);
        if (!existing) continue;

        // Overwrite regardless of current hasAttachments state
        await storage.updateEmail(existing.id, { attachments: result.email.attachments });
        saveAttachmentsToDisk(existing.id, result.rawAttachments, storage.getAttachmentsDir());
        addLog(userId, "info", "Repair", `Restored ${result.rawAttachments.length} attachment(s) on email ${existing.id}`);
        repaired++;
      }

      const notFound = candidates.length - results.length;
      const details = notFound > 0 ? ` (${notFound} not found on server — may have been removed)` : "";
      const msg = repaired > 0
        ? `Repaired attachments on ${repaired} email${repaired > 1 ? "s" : ""}${details}`
        : `No attachments found on server for ${candidates.length} email${candidates.length > 1 ? "s" : ""}${details}`;
      addLog(userId, "success", "Repair", msg);
      res.json({ message: msg, repaired, checked: results.length });
    } catch (err: any) {
      addLog(userId, "error", "Repair", `Attachment repair failed for ${account.email}: ${err.message}`);
      res.status(500).json({ message: `Repair failed: ${err.message}` });
    }
  });

  app.get("/api/custom-folders", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const folders = await storage.getCustomFolders();
    res.json(folders);
  });

  app.post("/api/custom-folders", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const parsed = insertCustomFolderSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid folder data" });
    const folder = await storage.createCustomFolder(parsed.data);
    addLog(req.session.userId!, "info", "Folders", `Created custom folder "${folder.name}"`);
    res.json(folder);
  });

  app.patch("/api/custom-folders/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const updated = await storage.updateCustomFolder(req.params.id, req.body);
    if (!updated) return res.status(404).json({ message: "Folder not found" });
    addLog(req.session.userId!, "info", "Folders", `Updated custom folder "${updated.name}"`);
    res.json(updated);
  });

  app.delete("/api/custom-folders/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const folders = await storage.getCustomFolders();
    const folderName = folders.find(f => f.id === req.params.id)?.name || req.params.id;
    const deleted = await storage.deleteCustomFolder(req.params.id);
    if (!deleted) return res.status(404).json({ message: "Folder not found" });
    addLog(req.session.userId!, "warn", "Folders", `Deleted custom folder "${folderName}"`);
    res.json({ message: "Deleted" });
  });

  app.get("/api/rules", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const rules = await storage.getEmailRules();
    res.json(rules);
  });

  app.post("/api/rules", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const parsed = insertEmailRuleSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid rule data", errors: parsed.error.issues });
    const rule = await storage.createEmailRule(parsed.data);
    addLog(req.session.userId!, "info", "Rules", `Created email rule "${rule.name}"`);
    res.json(rule);
  });

  app.patch("/api/rules/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const updated = await storage.updateEmailRule(req.params.id, req.body);
    if (!updated) return res.status(404).json({ message: "Rule not found" });
    addLog(req.session.userId!, "info", "Rules", `Updated email rule "${updated.name}"`);
    res.json(updated);
  });

  app.delete("/api/rules/:id", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const rules = await storage.getEmailRules();
    const ruleName = rules.find(r => r.id === req.params.id)?.name || req.params.id;
    const deleted = await storage.deleteEmailRule(req.params.id);
    if (!deleted) return res.status(404).json({ message: "Rule not found" });
    addLog(req.session.userId!, "warn", "Rules", `Deleted email rule "${ruleName}"`);
    res.json({ message: "Deleted" });
  });

  app.post("/api/rules/run-all", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    addLog(userId, "info", "Rules", `Running all rules on existing emails...`);
    const result = await storage.applyRulesToAllEmails();
    addLog(userId, "success", "Rules", `Rules applied: ${result.matched} of ${result.total} emails matched and updated`);
    res.json(result);
  });

  app.get("/api/backup/config", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const config = storage.getBackupConfig();
    if (!config) return res.json(null);
    const safe = { ...config };
    if (safe.s3) safe.s3 = { ...safe.s3, secretAccessKey: "••••••••" };
    if (safe.azure) safe.azure = { ...safe.azure, connectionString: "••••••••" };
    if (safe.gcp) safe.gcp = { ...safe.gcp, keyJson: "••••••••" };
    res.json(safe);
  });

  app.get("/api/backup/status", requireAuth, (req, res) => {
    const userId = req.session.userId!;
    const nextAt = getNextBackupTime(userId);
    res.json({ nextBackupAt: nextAt ? new Date(nextAt).toISOString() : null, active: nextAt !== null });
  });

  app.post("/api/backup/config", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const parsed = backupConfigSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.message });
    const incoming = parsed.data;
    const existing = storage.getBackupConfig();
    if (existing) {
      if (incoming.s3?.secretAccessKey === "UNCHANGED" && existing.s3) incoming.s3.secretAccessKey = existing.s3.secretAccessKey;
      if (incoming.azure?.connectionString === "UNCHANGED" && existing.azure) incoming.azure.connectionString = existing.azure.connectionString;
      if (incoming.gcp?.keyJson === "UNCHANGED" && existing.gcp) incoming.gcp.keyJson = existing.gcp.keyJson;
      // The form does not send these. Without them the schedule would start over.
      incoming.lastBackup = existing.lastBackup;
      incoming.lastBackupStatus = existing.lastBackupStatus;
      incoming.lastBackupMessage = existing.lastBackupMessage;
    }
    await storage.updateBackupConfig(incoming);
    addLog(userId, "info", "Backup", `Backup configuration updated (${parsed.data.provider.toUpperCase()})`);

    applyBackupSchedule(userId);
    res.json({ message: "Backup configuration saved" });
  });

  app.post("/api/backup/test", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const decrypted = storage.getDecryptedBackupConfig();
    if (!decrypted) return res.status(400).json({ message: "No backup configuration found" });
    addLog(userId, "info", "Backup", `Testing ${decrypted.provider.toUpperCase()} connection...`);
    const result = await testConnection(decrypted);
    addLog(userId, result.success ? "success" : "error", "Backup", result.message);
    res.json(result);
  });

  app.post("/api/backup/run", requireAuth, async (req, res) => {
    const result = await backUpNow(req.session.userId!, "manual backup");
    if (!result) return res.status(400).json({ message: "No backup configuration found" });
    res.json(result);
  });

  app.get("/api/backup/recovery", requireAuth, async (req, res) => {
    const user = await globalStorage.getUser(req.session.userId!);
    if (!user) return res.status(401).json({ message: "User not found" });
    res.json({ state: getRecoveryState(user), since: user.recovery?.createdAt ?? null, minLength: MIN_RECOVERY_PASSWORD });
  });

  app.post("/api/backup/recovery", requireAuth, recoveryLimiter, async (req, res) => {
    const userId = req.session.userId!;
    const { password } = req.body;
    if (typeof password !== "string" || !password) return res.status(400).json({ message: "Enter your LocalMail password" });
    try {
      await enableRecovery(userId, password);
    } catch (err: any) {
      return res.status(400).json({ message: err.message });
    }
    addLog(userId, "success", "Backup", "Password recovery turned on for new backups");
    const cloudBackup = getUserStorage(req).getBackupConfig() !== null;
    if (cloudBackup) backUpAfterRecoveryChange(userId);
    res.json({ message: "Password recovery is on", cloudBackup });
  });

  app.get("/api/backup/list", requireAuth, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const decrypted = storage.getDecryptedBackupConfig();
    if (!decrypted) return res.json([]);
    const backups = await listBackups(decrypted);
    // Include backups made under another user ID, which is what this user had if
    // the app was reinstalled, but not those of the other users here.
    const users = await globalStorage.getAllUsers();
    const others = new Set(users.map(u => u.id).filter(id => id !== userId));
    res.json(backups.filter(b => !others.has(getBackupOwner(b.name) ?? "")));
  });

  app.get("/api/backup/local/download", requireAuth, backupLimiter, async (req, res) => {
    const userId = req.session.userId!;
    try {
      addLog(userId, "info", "Backup", "Creating local backup archive...");
      getUserStorage(req).flush();
      const archivePath = await createBackupArchive(userId);
      const now = new Date();
      const dateStr = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const fileName = `localmail-backup-${dateStr}.zip`;
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      res.setHeader("Content-Type", "application/zip");
      const { createReadStream } = await import("fs");
      const stream = createReadStream(archivePath);
      stream.pipe(res);
      stream.on("end", () => {
        try { unlinkSync(archivePath); } catch {}
      });
      addLog(userId, "success", "Backup", `Local backup downloaded: ${fileName}`);
    } catch (err: any) {
      addLog(userId, "error", "Backup", `Local backup failed: ${err.message}`);
      res.status(500).json({ message: err.message || "Failed to create backup" });
    }
  });

  const uploadDir = resolve("data/.tmp");
  if (!existsSync(uploadDir)) mkdirSync(uploadDir, { recursive: true });
  const upload = multer({ dest: uploadDir, limits: { fileSize: 2 * 1024 * 1024 * 1024 - 1 } });

  app.post("/api/backup/local/restore", requireAuth, restoreLimiter, upload.single("backup"), async (req, res) => {
    const userId = req.session.userId!;
    if (!req.file) return res.status(400).json({ success: false, message: "No file uploaded" });
    const safeUploadDir = resolve(uploadDir);
    const safeFilePath = resolve(req.file.path);
    if (!safeFilePath.startsWith(safeUploadDir + "/") && safeFilePath !== safeUploadDir) {
      try { unlinkSync(safeFilePath); } catch {}
      return res.status(400).json({ success: false, message: "Invalid upload path" });
    }
    try {
      addLog(userId, "info", "Backup", `Restoring from uploaded file: ${req.file.originalname}`);
      res.json(await restoreForUser(userId, safeFilePath, req.file.originalname, req.body?.password));
    } catch (err: any) {
      try { unlinkSync(safeFilePath); } catch {}
      addLog(userId, "error", "Backup", `Local restore failed: ${err.message}`);
      res.status(500).json({ success: false, message: err.message || "Restore failed" });
    }
  });

  app.post("/api/backup/restore", requireAuth, restoreLimiter, async (req, res) => {
    const storage = getUserStorage(req);
    const userId = req.session.userId!;
    const { fileName } = req.body;
    if (typeof fileName !== "string" || !getBackupOwner(fileName)) return res.status(400).json({ message: "Not a LocalMail backup file" });
    const decrypted = storage.getDecryptedBackupConfig();
    if (!decrypted) return res.status(400).json({ message: "No backup configuration found" });
    addLog(userId, "info", "Backup", `Starting restore from "${fileName}"...`);
    let zipPath: string;
    try {
      zipPath = await downloadBackup(decrypted, fileName);
    } catch (err: any) {
      addLog(userId, "error", "Backup", `Failed to download backup "${fileName}": ${err.message}`);
      return res.status(500).json({ message: `Could not download the backup: ${err.message}` });
    }
    res.json(await restoreForUser(userId, zipPath, fileName, req.body.password));
  });

  setTimeout(() => {
    initAutoFetchForAllUsers();
    startTrashPurgeTimer();
    initScheduledBackups();
    globalStorage.getAllUsers().then(users => {
      // Open every mailbox once, so scheduled email goes out without a sign-in.
      for (const user of users) globalStorage.getUserStorage(user.id);
      startPictures((userId, id) => globalStorage.getUserStorage(userId).getEmail(id),
        users.map(({ id }) => ({ id, hasEmail: emailId => globalStorage.getUserStorage(id).hasEmail(emailId) })));
      startOutbox(() => globalStorage.getAllActiveStorages());
      startSnoozeTimer(() => globalStorage.getAllActiveStorages());
    }).catch(err => console.error("Could not start sending scheduled email:", err));
  }, 2000);

  return httpServer;
}
