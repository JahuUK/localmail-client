import {
  Inbox as InboxIcon, Send, FileText, Trash2, Archive, Star, Clock, Mail, AlertCircle,
} from "lucide-react";
import { format, isToday, isThisYear } from "date-fns";
import type { Email } from "@shared/schema";

/**
 * savedId: the id of the file in the saved draft that it was opened from
 * forwarded: came along with the forwarded email, so nobody has added it by hand
 */
export type ComposeAttachment = { name: string; size: number; type: string; dataUrl: string; savedId?: string; forwarded?: boolean };

export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** The server accepts requests up to 50 MB, and files grow by a third on the way there. */
const MAX_ATTACHMENTS_BYTES = 36 * 1024 * 1024;

/** Says why a file can't be added to a message, or answers undefined if it can. */
export function whyFileDoesNotFit(file: { name: string; size: number }, attached: { size: number }[]) {
  const total = attached.reduce((sum, a) => sum + a.size, file.size);
  if (total <= MAX_ATTACHMENTS_BYTES) return undefined;
  return {
    title: "File not attached",
    description: `"${file.name}" is too large. The files in one message can be 36 MB in total.`,
    variant: "destructive" as const,
  };
}

export type ComposeDefaults = {
  to?: string; cc?: string; bcc?: string; subject?: string; body?: string;
  inReplyTo?: string; references?: string; accountEmail?: string;
  accountId?: string;
  draftId?: string;
  attachments?: ComposeAttachment[];
  followUpDays?: number;
  // The body has been in an editor before, so its signature is already in place (or was deleted)
  hasSignature?: boolean;
};

export const FOLDERS = [
  { id: "inbox", label: "Inbox", icon: InboxIcon },
  { id: "starred", label: "Starred", icon: Star },
  { id: "snoozed", label: "Snoozed", icon: Clock },
  { id: "sent", label: "Sent", icon: Send },
  { id: "trash", label: "Trash", icon: Trash2 },
  { id: "drafts", label: "Drafts", icon: FileText },
  { id: "scheduled", label: "Scheduled", icon: Clock },
  { id: "all", label: "All Mail", icon: Mail },
  { id: "archive", label: "Archive", icon: Archive },
  { id: "spam", label: "Spam", icon: AlertCircle },
];

/** When an email counts as having arrived: its date, or when it came back from being snoozed. */
export function arrivalTime(e: Email): number {
  const date = new Date(e.date).getTime();
  return e.folder === "inbox" && e.snoozeReturnedAt ? Math.max(date, new Date(e.snoozeReturnedAt).getTime()) : date;
}

/** Splits listed emails into conversations, newest first, with each one's messages oldest first. */
export function groupByThread(emails: Email[]): Email[][] {
  const time = (e: Email) => new Date(e.date).getTime();
  const threads = new Map<string, Email[]>();
  for (const email of [...emails].sort((a, b) => time(a) - time(b))) {
    const key = email.threadId || email.id;
    const thread = threads.get(key);
    if (thread) thread.push(email);
    else threads.set(key, [email]);
  }
  const latest = (thread: Email[]) => Math.max(...thread.map(arrivalTime));
  return Array.from(threads.values()).sort((a, b) => latest(b) - latest(a));
}

/**
 * The messages to move when a conversation is archived or filed. Sent mail stays
 * in Sent, unless there is nothing else in the conversation.
 */
export function movableInThread(thread: Email[]): Email[] {
  const received = thread.filter(e => e.folder !== "sent");
  return received.length > 0 ? received : thread;
}

const AVATAR_COLORS = ["#1a73e8", "#34a853", "#ea4335", "#fbbc04", "#0f9d58", "#ab47bc", "#00acc1", "#e64a19", "#7cb342", "#039be5"];

export function getAvatarColor(emailAddr: string): string {
  let hash = 0;
  for (let i = 0; i < emailAddr.length; i++) {
    hash = (hash * 31 + emailAddr.charCodeAt(i)) & 0x7fffffff;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export function formatEmailDate(dateStr: string, clockFormat: "12h" | "24h" = "12h") {
  const d = new Date(dateStr);
  if (isToday(d)) return format(d, clockFormat === "24h" ? "HH:mm" : "h:mm a");
  if (isThisYear(d)) return format(d, "MMM d");
  return format(d, "MMM d, yyyy");
}

export const SIGNATURE_KEPT_TOAST = {
  title: "Signature not changed",
  description: "You edited the signature in this message, so it was left as it is.",
};
