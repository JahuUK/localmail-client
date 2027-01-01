import { z } from "zod";

export const labelSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
});

export type EmailLabel = z.infer<typeof labelSchema>;

export const insertLabelSchema = labelSchema.omit({ id: true });
export type InsertLabel = z.infer<typeof insertLabelSchema>;

export const attachmentSchema = z.object({
  id: z.string(),
  filename: z.string(),
  contentType: z.string(),
  size: z.number(),
  cid: z.string().optional(),
});

export type EmailAttachment = z.infer<typeof attachmentSchema>;

export const picturesStateSchema = z.object({
  /** They are being saved now, or wait for their turn. */
  saving: z.boolean(),
  total: z.number(),
  missing: z.number(),
  /** Some were loaded only when the user asked for them, with the email open. */
  asked: z.boolean().optional(),
});
export type PicturesState = z.infer<typeof picturesStateSchema>;

export const emailSchema = z.object({
  id: z.string(),
  sender: z.object({
    name: z.string(),
    email: z.string(),
  }),
  to: z.array(z.object({
    name: z.string(),
    email: z.string(),
  })),
  cc: z.array(z.object({
    name: z.string(),
    email: z.string(),
  })).optional(),
  bcc: z.array(z.object({
    name: z.string(),
    email: z.string(),
  })).optional(),
  subject: z.string(),
  snippet: z.string(),
  body: z.string(),
  bodyHtml: z.string().optional(),
  date: z.string(),
  isUnread: z.boolean(),
  isStarred: z.boolean(),
  folder: z.string(),
  labels: z.array(z.string()).optional(),
  attachments: z.array(attachmentSchema).optional(),
  accountEmail: z.string().optional(),
  trashedAt: z.string().optional(),
  spammedAt: z.string().optional(),
  listUnsubscribeUrl: z.string().optional(),
  listUnsubscribeMail: z.string().optional(),
  listUnsubscribeOneClick: z.boolean().optional(),
  messageId: z.string().optional(),
  sendStatus: z.enum(["sending", "sent", "failed"]).optional(),
  sendError: z.string().optional(),
  scheduledFor: z.string().optional(),
  /** Why a scheduled email is waiting for a decision instead of being sent. */
  scheduleHeld: z.string().optional(),
  /** Id of the account to send from. */
  sendAccountId: z.string().optional(),
  sendAttempts: z.number().optional(),
  /** When the next automatic attempt is due: after a failed one, or once the email can no longer be undone. */
  nextSendAt: z.string().optional(),
  inReplyTo: z.string().optional(),
  references: z.string().optional(),
  /** Which conversation this is in. Worked out when listing mail, never stored. */
  threadId: z.string().optional(),
  /** When the user last replied to this. Worked out when reading mail, never stored. */
  repliedAt: z.string().optional(),
  trackingPixelsBlocked: z.number().optional(),
  /** Whether an email with blocked tracking pixels still loads other pictures from the internet. */
  loadsPictures: z.boolean().optional(),
  /** What is saved of the pictures in this email. Worked out when reading mail; absent when saving is off. */
  pictures: picturesStateSchema.optional(),
  /** When a snoozed email comes back. Only counts while it is in the "snoozed" folder; kept after that so a move can be undone. */
  snoozedUntil: z.string().optional(),
  /** When it last came back from being snoozed. It is listed by this time while it is in the inbox. */
  snoozeReturnedAt: z.string().optional(),
  /**
   * The Message-ID a sent email went out with, to recognise replies. Kept apart
   * from messageId, which stops mail being collected twice: with that, a copy
   * sent to oneself would never arrive.
   */
  sentMessageId: z.string().optional(),
  /** Out-of-office messages, bounces and the like */
  isAutoReply: z.boolean().optional(),
  /** Remind the user this many days after sending if nobody has replied. */
  followUpDays: z.number().optional(),
  /** When that reminder is due. Cleared once somebody replies or it is dismissed. */
  followUpAt: z.string().optional(),
});

/** hasAttachments is set on list results, which leave out the attachments themselves. */
export type Email = z.infer<typeof emailSchema> & { hasAttachments?: boolean };

/** An email that can still be taken back. The time is relative, as clocks differ between devices. */
export type UndoableEmail = { id: string; subject: string; msLeft: number };

export const insertEmailSchema = emailSchema.omit({ id: true });
export type InsertEmail = z.infer<typeof insertEmailSchema>;

/** Why the latest check for mail failed. Removed by the next one that works. */
export const collectionFailureSchema = z.object({
  /** When the first of the failed checks was. */
  since: z.string(),
  reason: z.string(),
  /** The server rejected the username or password. */
  login: z.boolean(),
});
export type CollectionFailure = z.infer<typeof collectionFailureSchema>;

/** An account that needs attention because its mail is not arriving. */
export interface CollectionProblem {
  accountId: string;
  email: string;
  /** missed: no check has finished, and none reported an error. */
  kind: "login" | "failed" | "missed";
  reason?: string;
  since: string;
  lastFetched: string | null;
  /** Set when a check started then and is still running. */
  checkingSince?: string;
}

export const mailAccountSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  protocol: z.enum(["pop3", "imap"]),
  host: z.string(),
  port: z.number(),
  username: z.string(),
  password: z.string(),
  tls: z.boolean(),
  deleteOnFetch: z.boolean().optional(),
  smtpHost: z.string().optional(),
  smtpPort: z.number().optional(),
  smtpTls: z.boolean().optional(),
  /** When a check for mail last worked. */
  lastFetched: z.string().nullable(),
  /** All mail that arrived before this has been collected. A check that ends early does not move it. */
  collectedUntil: z.string().optional(),
  failure: collectionFailureSchema.optional(),
  autoFetchEnabled: z.boolean().optional(),
  autoFetchInterval: z.number().optional(),
  // Absent: the default signature from the settings. Empty: no signature.
  signature: z.string().optional(),
});

/** smtpPassword is used when a stored account has one, but the forms do not set it. */
export type MailAccount = z.infer<typeof mailAccountSchema> & { smtpPassword?: string };

export const insertMailAccountSchema = mailAccountSchema.omit({ id: true, lastFetched: true, collectedUntil: true, failure: true });
export type InsertMailAccount = z.infer<typeof insertMailAccountSchema> & { smtpPassword?: string };

export const pop3AccountSchema = mailAccountSchema;
export type Pop3Account = MailAccount;
export const insertPop3AccountSchema = insertMailAccountSchema;
export type InsertPop3Account = InsertMailAccount;

export const generalSettingsSchema = z.object({
  displayDensity: z.enum(["default", "comfortable", "compact"]).default("default"),
  conversationView: z.boolean().default(true),
  showLabels: z.boolean().default(true),
  autoRefresh: z.boolean().default(true),
  refreshInterval: z.number().default(30),
  notifyNewMail: z.boolean().default(true),
  /** How long a sent email can still be taken back. 0 sends it at once. */
  undoSendSeconds: z.number().min(0).max(120).default(10),
  signature: z.string().default(""),
  /** The follow-up reminder that new emails start with, in days. 0 is none. */
  followUpDays: z.number().int().min(0).max(90).default(0),
  trashRetentionDays: z.number().default(30),
  spamRetentionDays: z.number().default(30),
  defaultSendAccountId: z.string().default(""),
  replyStyle: z.enum(["popout", "inline"]).default("popout"),
  emailsPerPage: z.number().default(20),
  clockFormat: z.enum(["12h", "24h"]).default("12h"),
  darkMode: z.boolean().default(false),
  mobileShowTagRow: z.boolean().default(true),
  blockTrackingPixels: z.boolean().default(true),
  /** Save an email's pictures when it arrives, so that opening it loads nothing from the sender. */
  savePictures: z.boolean().default(true),
  showTrackingPixelNotice: z.boolean().default(true),
  /** Set once someone closes the suggestion to let their password open backups. */
  hideRecoveryReminder: z.boolean().default(false),
  confirmExternalLinks: z.boolean().default(true),
  trustedDomains: z.array(z.string()).default([]),
  warnDangerousAttachments: z.boolean().default(true),
  vacationReplyEnabled: z.boolean().default(false),
  vacationSubject: z.string().default(""),
  vacationBody: z.string().default(""),
  vacationStartDate: z.string().optional(),
  vacationEndDate: z.string().optional(),
});

export type GeneralSettings = z.infer<typeof generalSettingsSchema>;

export const customFolderSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string().default("#5f6368"),
});
export type CustomFolder = z.infer<typeof customFolderSchema>;
export const insertCustomFolderSchema = customFolderSchema.omit({ id: true });
export type InsertCustomFolder = z.infer<typeof insertCustomFolderSchema>;

export const emailRuleConditionSchema = z.object({
  field: z.enum(["from", "subject", "to"]),
  match: z.enum(["contains", "equals", "startsWith", "endsWith"]),
  value: z.string(),
});
export type EmailRuleCondition = z.infer<typeof emailRuleConditionSchema>;

export const emailRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean().default(true),
  conditions: z.array(emailRuleConditionSchema).min(1),
  conditionLogic: z.enum(["all", "any"]).default("all"),
  action: z.enum(["move", "label", "star", "markRead"]),
  targetFolder: z.string().optional(),
  targetLabel: z.string().optional(),
});
export type EmailRule = z.infer<typeof emailRuleSchema>;
export const insertEmailRuleSchema = emailRuleSchema.omit({ id: true });
export type InsertEmailRule = z.infer<typeof insertEmailRuleSchema>;

export const composeAttachmentSchema = z.object({
  name: z.string(),
  size: z.number(),
  type: z.string(),
  dataUrl: z.string(),
});

export const composeEmailSchema = z.object({
  to: z.string(),
  cc: z.string().optional(),
  bcc: z.string().optional(),
  subject: z.string(),
  body: z.string(),
  accountId: z.string().optional(),
  inReplyTo: z.string().optional(),
  references: z.string().optional(),
  replyToId: z.string().optional(),
  /** The draft this email was written in. It is deleted once the email is stored. */
  draftId: z.string().optional(),
  attachments: z.array(composeAttachmentSchema).optional(),
  scheduledFor: z.string().optional(),
  followUpDays: z.number().int().min(0).max(90).optional(),
});
export type ComposeEmail = z.infer<typeof composeEmailSchema>;

export const backupConfigSchema = z.object({
  provider: z.enum(["s3", "azure", "gcp"]),
  enabled: z.boolean().default(false),
  schedule: z.enum(["manual", "daily", "weekly", "monthly"]).default("manual"),
  scheduleTime: z.string().default("02:00"),
  lastBackup: z.string().optional(),
  lastBackupStatus: z.enum(["success", "failed"]).optional(),
  lastBackupMessage: z.string().optional(),
  s3: z.object({
    bucket: z.string(),
    region: z.string().default("us-east-1"),
    accessKeyId: z.string(),
    secretAccessKey: z.string(),
    prefix: z.string().default("localmail-backups/"),
  }).optional(),
  azure: z.object({
    connectionString: z.string(),
    containerName: z.string(),
    prefix: z.string().default("localmail-backups/"),
  }).optional(),
  gcp: z.object({
    bucket: z.string(),
    projectId: z.string(),
    keyJson: z.string(),
    prefix: z.string().default("localmail-backups/"),
  }).optional(),
});
export type BackupConfig = z.infer<typeof backupConfigSchema>;
export const insertBackupConfigSchema = backupConfigSchema;
export type InsertBackupConfig = z.infer<typeof insertBackupConfigSchema>;

/** A user's backup key, locked with their password. See server/recovery.ts. */
export const passwordLockSchema = z.object({
  kdf: z.literal("scrypt"),
  N: z.number(),
  r: z.number(),
  p: z.number(),
  salt: z.string(),
  key: z.string(),
});
export type PasswordLock = z.infer<typeof passwordLockSchema>;

export const backupRecoverySchema = z.object({
  passwordLock: passwordLockSchema,
  serverLock: z.string(),
  /** The password hash it was made for, so that any change of password is noticed. */
  madeFor: z.string(),
  createdAt: z.string(),
});
export type BackupRecovery = z.infer<typeof backupRecoverySchema>;

export const userSchema = z.object({
  id: z.string(),
  username: z.string(),
  password: z.string(),
  displayName: z.string().optional(),
  isAdmin: z.boolean().optional(),
  recovery: backupRecoverySchema.optional(),
});
export type User = z.infer<typeof userSchema>;
export const insertUserSchema = userSchema.omit({ id: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
