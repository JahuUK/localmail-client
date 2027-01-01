import type { BackupConfig, CollectionProblem, MailAccount, User } from "@shared/schema";
import type { LogEntry } from "./logger.js";

/**
 * A text file for getting help, which may end up with strangers. Only sources that
 * are about how LocalMail runs go in, and private details are taken out of those.
 * Anything new is left out until it is added here.
 */
const SOURCES = new Set([
  "LocalMail", "Connection", "Auth", "Accounts", "Auto-fetch", "Manual fetch", "IDLE fetch", "IMAP IDLE",
  "Test connection", "SMTP send", "Scheduled send", "Notifications", "Backup", "Server error", "Request error",
]);
const ROUTINE_DAYS = 2;
const MAX_ENTRIES = 5000;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replaces private details. The same address or name gets the same stand-in throughout the report. */
export function createRedactor(accounts: MailAccount[], users: User[], backup?: BackupConfig): (text: string) => string {
  const standIns = new Map<string, string>();
  const know = (term: string | undefined, standIn: string) => {
    const key = term?.trim().toLowerCase();
    if (key && key.length > 1 && !standIns.has(key)) standIns.set(key, standIn);
  };
  accounts.forEach((account, i) => {
    const name = `[account ${i + 1}]`;
    know(account.email, name);
    know(account.username, name);
    know(account.host, `[account ${i + 1} incoming server]`);
    know(account.smtpHost, `[account ${i + 1} outgoing server]`);
    know(account.email.split("@")[0], name);
  });
  users.forEach((user, i) => {
    know(user.username, `[user ${i + 1}]`);
    know(user.displayName, `[user ${i + 1}]`);
  });

  const { s3, azure, gcp } = backup ?? {};
  for (const name of [s3?.bucket, s3?.accessKeyId, azure?.containerName, gcp?.bucket, gcp?.projectId]) know(name, "[backup storage]");

  const counts: Record<string, number> = {};
  const numbered = (kind: string, value: string) => {
    const key = value.toLowerCase();
    if (!standIns.has(key)) standIns.set(key, `[${kind} ${(counts[kind] = (counts[kind] ?? 0) + 1)}]`);
    return standIns.get(key)!;
  };

  const known = [...standIns.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  // One pass, so that a stand-in is never itself replaced
  const pattern = new RegExp([
    `(?<quoted>"[\\s\\S]*")`, // from the first quote to the last, as a subject can hold quotes itself
    ...(known.length ? [`(?<known>(?<![\\w])(?:${known.join("|")})(?![\\w]))`] : []),
    `(?<email>[^\\s<>"(),;:]+@[^\\s<>"(),;:]+)`,
    `(?<id>[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})`,
    `(?<ip>\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b|(?<![\\w:])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?:\\.\\d+){0,3}(?![\\w:]))`,
    `(?<host>\\b(?:[a-z0-9_-]+\\.)+[a-z][a-z0-9-]+\\b)`,
  ].join("|"), "gi");

  return text => text.replace(pattern, (match, ...rest) => {
    const groups = rest[rest.length - 1] as Record<string, string | undefined>;
    if (groups.quoted) return "[removed]";
    if (groups.known) return standIns.get(match.toLowerCase())!;
    if (groups.email) return numbered("email address", match);
    if (groups.id) return "[id]";
    if (groups.host && /\.(c?js|ts|json|log)$/i.test(match)) return match;
    return numbered(groups.ip ? "network address" : "server", match);
  });
}

export interface ReportInput {
  version: string;
  /** The person asking first, then any others they may know about. */
  users: User[];
  accounts: MailAccount[];
  problems: CollectionProblem[];
  /** Start of a check that is still running, by account id. */
  running: Map<string, number>;
  emailCount: number;
  devices: number;
  backup?: BackupConfig;
  logs: LogEntry[];
}

export function buildReport(input: ReportInput, now = Date.now()): string {
  const redact = createRedactor(input.accounts, input.users, input.backup);
  const ago = (time: string | number | null | undefined) => {
    if (!time) return "never";
    const minutes = Math.round((now - new Date(time).getTime()) / 60_000);
    return minutes < 120 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} hours ago` : `${Math.round(minutes / 1440)} days ago`;
  };

  const accounts = input.accounts.flatMap((account, i) => {
    const problem = input.problems.find(p => p.accountId === account.id);
    const running = input.running.get(account.id);
    return [
      `Account ${i + 1}: ${(account.protocol || "pop3").toUpperCase()} port ${account.port}, encryption ${account.tls ? "on" : "off"}, ` +
        (account.smtpHost ? `sending on port ${account.smtpPort ?? "not set"}` : "no outgoing server"),
      `  ${account.autoFetchEnabled === false ? "Automatic checks are off" : `Checked every ${account.autoFetchInterval || 30} min`}` +
        `, last worked ${ago(account.lastFetched)}${running ? `, a check is running since ${ago(running)}` : ""}`,
      ...(account.failure ? [`  Failing since ${ago(account.failure.since)}: ${redact(account.failure.reason.replace(/"/g, ""))}`] : []),
      ...(problem ? [`  LocalMail is showing a warning for this account (${problem.kind})`] : []),
    ];
  });

  const routineFrom = new Date(now - ROUTINE_DAYS * 86_400_000).toISOString();
  const logs = input.logs
    .filter(log => SOURCES.has(log.source))
    .filter(log => log.timestamp >= routineFrom || log.level === "warn" || log.level === "error" || ["LocalMail", "Connection", "Auth"].includes(log.source))
    .slice(-MAX_ENTRIES);

  return [
    "LocalMail troubleshooting report",
    "Email addresses, names, subjects and server names were replaced automatically. Read it through before you share it.",
    "",
    `Made: ${new Date(now).toISOString()} (all times are UTC)`,
    `Version: ${input.version}`,
    `Running since: ${ago(now - process.uptime() * 1000)}, Node ${process.version} on ${process.platform} ${process.arch}, ${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB of memory`,
    `Emails: ${input.emailCount}. Devices with notifications: ${input.devices}`,
    input.backup?.enabled
      ? `Cloud backup: ${input.backup.provider}, ${input.backup.schedule}, last worked ${ago(input.backup.lastBackup)}, last result: ${input.backup.lastBackupStatus ?? "none"}`
      : "Cloud backup: off",
    "",
    "== Accounts ==",
    ...(accounts.length ? accounts : ["None"]),
    "",
    `== Log: problems, starts, sign-ins and connections for 30 days, routine checks for ${ROUTINE_DAYS} days ==`,
    ...logs.map(log => `${log.timestamp.slice(0, 19).replace("T", " ")} [${log.level}] ${log.source}: ${redact(log.message)}`),
    "",
  ].join("\n");
}
