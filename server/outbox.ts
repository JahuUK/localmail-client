import { readFileSync } from "fs";
import { randomUUID } from "crypto";
import type { Email, MailAccount, UndoableEmail } from "@shared/schema";
import type { UserStorage } from "./storage.js";
import { getAttachmentPath, sendSmtpEmail } from "./mail.js";
import { daysFromNow } from "./followUps.js";
import { addLog } from "./logger.js";

/**
 * Sends stored emails. Everything needed to send one (recipients, body,
 * attachments, account) is on disk, so retries and scheduled emails survive a
 * restart. The states of an outgoing email are:
 *
 *   folder "scheduled" + scheduledFor     waits for its time
 *   folder "scheduled" + scheduleHeld     waits for the user to decide
 *   sendStatus "sending" + nextSendAt     waits for the next automatic retry, or,
 *                                         without a sendError, can still be undone
 *   sendStatus "sending"                  being sent right now
 *   sendStatus "sent" / "failed"          finished
 */

const CHECK_INTERVAL_MS = 30_000;

// 1 min → 5 min → 15 min, then give up.
const RETRY_DELAYS_MS = [60_000, 300_000, 900_000];

/** Email that is later than this is not sent without asking. */
const MAX_LATE_MS = 24 * 60 * 60 * 1000;

export const HELD_BEFORE_FIX =
  "This email was scheduled before scheduled sending worked, so it was not sent. Any files you attached to it were not saved. Check it before you send it.";
const HELD_LATE =
  "This email was not sent, because LocalMail was not running at the scheduled time and it is now more than a day late.";
const HELD_RESTORED =
  "This email came from a restored backup, so it may already have been sent. It will not be sent unless you choose to.";
const INTERRUPTED =
  "LocalMail stopped while sending this email, so it may or may not have been delivered. Check with the recipient before you retry.";

/** Added to the undo window, so that an Undo pressed at the last moment still arrives in time. */
const UNDO_GRACE_MS = 1000;

const inFlight = new Set<string>();

export function isBeingSent(emailId: string): boolean {
  return inFlight.has(emailId);
}

export async function findSendingAccount(
  storage: UserStorage,
  email: Pick<Email, "sendAccountId" | "accountEmail">,
): Promise<MailAccount | undefined> {
  const accounts = await storage.getAccounts();
  return accounts.find(a => a.id === email.sendAccountId)
    ?? accounts.find(a => a.email === email.accountEmail);
}

/** Returns why an account cannot send, or undefined when it can. */
export function whyAccountCannotSend(account: MailAccount | undefined): string | undefined {
  if (!account) return "The account this email is sent from is no longer in LocalMail";
  if (!account.smtpHost || !account.smtpPort) return `${account.email} has no outgoing (SMTP) server set up`;
  return undefined;
}

function readAttachments(storage: UserStorage, email: Email) {
  return (email.attachments || []).map(att => {
    const path = getAttachmentPath(email.id, att.id, att.filename, storage.getAttachmentsDir());
    if (!path) throw new Error(`The attachment "${att.filename}" is missing`);
    return { filename: att.filename, contentType: att.contentType, content: readFileSync(path) };
  });
}

const addresses = (list: Email["to"] | undefined) => list?.map(r => r.email).join(", ") || undefined;

/** Makes one attempt to send a stored email, and records the result on it. */
export async function deliverEmail(storage: UserStorage, emailId: string, source = "SMTP send"): Promise<void> {
  if (inFlight.has(emailId)) return;
  inFlight.add(emailId);
  const userId = storage.getUserId();
  try {
    const stored = await storage.getEmail(emailId);
    if (!stored) return;

    const wasScheduled = stored.folder === "scheduled";
    // Saved before the attempt: if the app stops now, the email is reported as
    // interrupted rather than sent a second time.
    const email = await storage.updateEmail(emailId, {
      sendStatus: "sending",
      sendError: undefined,
      nextSendAt: undefined,
      sentMessageId: stored.sentMessageId ?? `<${randomUUID()}@${stored.sender.email.split("@")[1] || "localmail"}>`,
      sendAttempts: (stored.sendAttempts || 0) + 1,
      ...(wasScheduled
        ? { folder: "sent", scheduledFor: undefined, scheduleHeld: undefined, date: new Date().toISOString() }
        : {}),
    });
    if (!email) return;

    const to = addresses(email.to) || "";
    const account = await findSendingAccount(storage, email);
    const problem = whyAccountCannotSend(account);
    if (problem) {
      addLog(userId, "error", source, `Could not send email to ${to}: ${problem}`);
      await storage.updateEmail(emailId, { sendStatus: "failed", sendError: problem });
      return;
    }

    addLog(userId, "info", source, `Sending email to ${to} via ${account!.email} (attempt ${email.sendAttempts})...`);
    try {
      await sendSmtpEmail(account!, to, email.subject, email.body, addresses(email.cc), addresses(email.bcc), {
        messageId: email.sentMessageId,
        inReplyTo: email.inReplyTo,
        references: email.references,
        attachments: readAttachments(storage, email),
      });
    } catch (err: any) {
      const delay = RETRY_DELAYS_MS[email.sendAttempts! - 1];
      if (delay === undefined) {
        addLog(userId, "error", source, `Giving up on email to ${to} after ${email.sendAttempts} attempts: ${err.message}`);
        await storage.updateEmail(emailId, { sendStatus: "failed", sendError: err.message });
      } else {
        addLog(userId, "warn", source, `Could not send email to ${to}: ${err.message}. Trying again in ${delay / 60_000} min`);
        await storage.updateEmail(emailId, {
          sendError: err.message || "Unknown error",
          nextSendAt: new Date(Date.now() + delay).toISOString(),
        });
      }
      return;
    }

    addLog(userId, "success", source, `Email sent to ${to} via ${account!.email}`);
    await storage.updateEmail(emailId, {
      sendStatus: "sent",
      ...(email.followUpDays ? { followUpAt: daysFromNow(email.followUpDays) } : {}),
    });
  } catch (err: any) {
    addLog(userId, "error", source, `Could not record the result of sending an email: ${err.message}`);
  } finally {
    inFlight.delete(emailId);
  }
}

/** Starts sending whatever is due for one user. Resolves when those attempts end. */
export async function processOutbox(storage: UserStorage): Promise<void> {
  const now = Date.now();
  const userId = storage.getUserId();
  const attempts: Promise<void>[] = [];

  for (const { id, folder, sendStatus, scheduledFor, scheduleHeld, nextSendAt } of storage.getOutgoing()) {
    if (inFlight.has(id)) continue;
    // It may have changed since the list was made.
    if (folder !== "scheduled" && sendStatus !== "sending") continue;

    if (folder === "scheduled") {
      if (scheduleHeld) continue;
      const email = await storage.getEmail(id);
      if (!email) continue;
      const lateBy = now - new Date(scheduledFor!).getTime();
      const held = !email.sendAccountId ? HELD_BEFORE_FIX : lateBy > MAX_LATE_MS ? HELD_LATE : undefined;
      if (held) {
        await storage.updateEmail(id, { scheduleHeld: held });
        addLog(userId, "warn", "Scheduled send", `"${email.subject}" needs your attention in Scheduled: ${held}`);
      } else if (lateBy >= 0) {
        attempts.push(deliverEmail(storage, id, "Scheduled send"));
      }
      continue;
    }

    if (!nextSendAt || now - new Date(nextSendAt).getTime() > MAX_LATE_MS) {
      const sendError = nextSendAt
        ? "LocalMail was not running, so this email was not sent. It is now more than a day late."
        : INTERRUPTED;
      await storage.updateEmail(id, { sendStatus: "failed", sendError, nextSendAt: undefined });
      addLog(userId, "error", "SMTP send", `An email was left unsent: ${sendError}`);
    } else if (new Date(nextSendAt).getTime() <= now) {
      attempts.push(deliverEmail(storage, id));
    }
  }
  await Promise.all(attempts);
}

/** The time to store as nextSendAt on an email that can be undone for this long. */
export function undoableSendTime(undoSeconds: number): string {
  return new Date(Date.now() + undoSeconds * 1000 + UNDO_GRACE_MS).toISOString();
}

/**
 * Sends a stored email when its undo window ends, unless it was taken back. If
 * the app stops first, the regular check sends it after the restart.
 */
export function sendAfterUndoWindow(storage: UserStorage, nextSendAt: string): void {
  setTimeout(() => {
    processOutbox(storage).catch(err => {
      addLog(storage.getUserId(), "error", "SMTP send", `Could not send a waiting email: ${err.message}`);
    });
  }, new Date(nextSendAt).getTime() - Date.now() + 20).unref();
}

/** The emails that can still be taken back. */
export function getUndoable(storage: UserStorage): UndoableEmail[] {
  return storage.getOutgoing()
    .filter(e => e.sendStatus === "sending" && e.nextSendAt && !e.sendError && !inFlight.has(e.id))
    .map(e => ({ id: e.id, subject: e.subject, msLeft: Date.parse(e.nextSendAt!) - Date.now() - UNDO_GRACE_MS }))
    .filter(e => e.msLeft > 0);
}

/** Turns an email that has not gone out yet back into a draft. Answers false if it is too late. */
export async function undoSend(storage: UserStorage, emailId: string): Promise<boolean> {
  const email = await storage.getEmail(emailId);
  const canUndo = email?.sendStatus === "sending" && email.nextSendAt && !email.sendError && !inFlight.has(emailId);
  if (!canUndo) return false;
  await storage.updateEmail(emailId, {
    folder: "drafts", sendStatus: undefined, nextSendAt: undefined, sendAttempts: undefined, trashedAt: undefined,
  });
  return true;
}

/** After a restore, nothing in the backup may go out by itself: it may already have been sent. */
export async function holdRestoredEmails(storage: UserStorage): Promise<number> {
  let held = 0;
  for (const { id, folder } of storage.getOutgoing()) {
    if (folder === "scheduled") {
      const email = await storage.getEmail(id);
      await storage.updateEmail(id, {
        scheduleHeld: email?.sendAccountId ? HELD_RESTORED : HELD_BEFORE_FIX,
      });
    } else {
      await storage.updateEmail(id, { sendStatus: "failed", sendError: HELD_RESTORED, nextSendAt: undefined });
    }
    held++;
  }
  return held;
}

export function startOutbox(getStorages: () => UserStorage[]): void {
  const check = () => {
    for (const storage of getStorages()) {
      processOutbox(storage).catch(err => {
        addLog(storage.getUserId(), "error", "Scheduled send", `Could not check for email to send: ${err.message}`);
      });
    }
  };
  check();
  setInterval(check, CHECK_INTERVAL_MS).unref();
}
