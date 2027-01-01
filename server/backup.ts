import { type BackupConfig, passwordLockSchema } from "@shared/schema";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "fs";
import { pipeline } from "stream/promises";
import { basename, join, resolve, sep } from "path";
import archiver from "archiver";
import AdmZip from "adm-zip";
import { randomUUID } from "crypto";
import { z } from "zod";
import { canReadEmailFile, canReadSecret, decryptStored, encryptStored, globalStorage, verifyPassword } from "./storage.js";
import { enableRecovery, getRecoveryState, isLongEnough, isSealed, openWithPassword, openWithServerKey, seal, unseal } from "./recovery.js";
import { holdRestoredEmails } from "./outbox.js";

const DATA_DIR = "data";
const TEMP_DIR = join(DATA_DIR, ".tmp");
/** Where the data that a restore replaced is kept, one copy per user. */
const BEFORE_RESTORE_DIR = join(DATA_DIR, "before-restore");

const BACKUP_NAME = /^backup-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-[0-9T-]+\.zip$/i;

/** The user ID a backup file was made for, or undefined if the name is not a backup's. */
export function getBackupOwner(fileName: string): string | undefined {
  return BACKUP_NAME.exec(fileName)?.[1];
}

/** In a backup that its owner's password opens, this file says how. */
const RECOVERY_FILE = "recovery.json";
const recoveryFileSchema = z.object({ userId: z.string(), passwordLock: passwordLockSchema, serverLock: z.string() });

/** Applies `change` to every secret in a user's settings file. */
function changeSecrets(meta: any, change: (value: string) => string) {
  const at = (holder: any, name: string) => {
    if (typeof holder?.[name] === "string" && holder[name]) holder[name] = change(holder[name]);
  };
  for (const account of Object.values<any>(meta?.accounts || {})) {
    at(account, "password");
    at(account, "smtpPassword");
  }
  at(meta?.backupConfig?.s3, "secretAccessKey");
  at(meta?.backupConfig?.azure, "connectionString");
  at(meta?.backupConfig?.gcp, "keyJson");
}

/** Adds a user's data, with what the server's key encrypts encrypted with `backupKey` instead. */
async function addSealedData(archive: archiver.Archiver, userDir: string, prefix: string, backupKey: Buffer) {
  // One at a time, so that a large mailbox is never all in memory.
  const add = (name: string, text: string) => new Promise<void>(resolve => {
    archive.once("entry", () => resolve());
    archive.append(text, { name: `${prefix}/${name}` });
  });

  const meta = JSON.parse(readFileSync(join(userDir, "storage.json"), "utf-8"));
  // Anything the server can't read itself goes in as it is, rather than getting lost.
  changeSecrets(meta, value => {
    const text = canReadSecret(value) ? decryptStored(value) : undefined;
    return text === undefined ? value : seal(backupKey, text);
  });
  await add("storage.json", JSON.stringify(meta, null, 2));

  const emailsDir = join(userDir, "emails");
  for (const file of existsSync(emailsDir) ? readdirSync(emailsDir) : []) {
    if (!file.endsWith(".json")) continue;
    let raw: string;
    try {
      raw = readFileSync(join(emailsDir, file), "utf-8");
    } catch (err: any) {
      if (err.code === "ENOENT") continue; // deleted since the backup started
      throw err;
    }
    await add(`emails/${file}`, canReadEmailFile(raw) ? seal(backupKey, decryptStored(raw)!) : raw);
  }
  archive.directory(userDir, prefix, entry =>
    entry.name === "storage.json" || /^emails\/.*\.json$/.test(entry.name) ? false : entry);
}

export async function createBackupArchive(userId: string): Promise<string> {
  if (!existsSync(TEMP_DIR)) mkdirSync(TEMP_DIR, { recursive: true });
  const archivePath = join(TEMP_DIR, `backup-${userId}-${Date.now()}.zip`);
  const userDir = join(DATA_DIR, "users", userId);
  const recovery = (await globalStorage.getUser(userId))?.recovery;
  const backupKey = recovery && openWithServerKey(recovery.serverLock);
  if (recovery && !backupKey) {
    throw new Error("The encryption key has changed, so password recovery has to be turned on again first");
  }

  return new Promise((resolve, reject) => {
    const output = createWriteStream(archivePath);
    const archive = archiver("zip", { zlib: { level: 9 } });

    output.on("close", () => resolve(archivePath));
    output.on("error", reject);
    archive.on("error", (err) => reject(err));

    archive.pipe(output);

    const add = async () => {
      if (recovery && backupKey) {
        const { passwordLock, serverLock } = recovery;
        archive.append(JSON.stringify({ userId, passwordLock, serverLock }, null, 2), { name: RECOVERY_FILE });
        await addSealedData(archive, userDir, `users/${userId}`, backupKey);
      } else if (existsSync(userDir)) {
        archive.directory(userDir, `users/${userId}`);
      }
      await archive.finalize();
    };
    add().catch(err => {
      archive.abort();
      output.destroy();
      rmSync(archivePath, { force: true });
      reject(err);
    });
  });
}

function getBackupFileName(userId: string): string {
  const now = new Date();
  const dateStr = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `backup-${userId}-${dateStr}.zip`;
}

async function uploadToS3(config: NonNullable<BackupConfig["s3"]>, filePath: string, fileName: string): Promise<void> {
  const { S3Client, PutObjectCommand } = await import("@aws-sdk/client-s3");
  const client = new S3Client({
    region: config.region,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });

  const fileStream = createReadStream(filePath);
  const key = `${config.prefix}${fileName}`;

  await client.send(new PutObjectCommand({
    Bucket: config.bucket,
    Key: key,
    Body: fileStream,
    ContentType: "application/zip",
  }));
}

async function uploadToAzure(config: NonNullable<BackupConfig["azure"]>, filePath: string, fileName: string): Promise<void> {
  const { BlobServiceClient } = await import("@azure/storage-blob");
  const blobServiceClient = BlobServiceClient.fromConnectionString(config.connectionString);
  const containerClient = blobServiceClient.getContainerClient(config.containerName);
  await containerClient.createIfNotExists();

  const blobName = `${config.prefix}${fileName}`;
  const blockBlobClient = containerClient.getBlockBlobClient(blobName);
  await blockBlobClient.uploadFile(filePath);
}

async function uploadToGcp(config: NonNullable<BackupConfig["gcp"]>, filePath: string, fileName: string): Promise<void> {
  const { Storage } = await import("@google-cloud/storage");
  const credentials = JSON.parse(config.keyJson);
  const storage = new Storage({
    projectId: config.projectId,
    credentials,
  });

  const bucket = storage.bucket(config.bucket);
  const destination = `${config.prefix}${fileName}`;
  await bucket.upload(filePath, { destination });
}

export async function testConnection(config: BackupConfig): Promise<{ success: boolean; message: string }> {
  try {
    if (config.provider === "s3" && config.s3) {
      const { S3Client, HeadBucketCommand } = await import("@aws-sdk/client-s3");
      const client = new S3Client({
        region: config.s3.region,
        credentials: {
          accessKeyId: config.s3.accessKeyId,
          secretAccessKey: config.s3.secretAccessKey,
        },
      });
      await client.send(new HeadBucketCommand({ Bucket: config.s3.bucket }));
      return { success: true, message: `Connected to S3 bucket "${config.s3.bucket}" in ${config.s3.region}` };
    }

    if (config.provider === "azure" && config.azure) {
      const { BlobServiceClient } = await import("@azure/storage-blob");
      const blobServiceClient = BlobServiceClient.fromConnectionString(config.azure.connectionString);
      const containerClient = blobServiceClient.getContainerClient(config.azure.containerName);
      await containerClient.createIfNotExists();
      return { success: true, message: `Connected to Azure container "${config.azure.containerName}"` };
    }

    if (config.provider === "gcp" && config.gcp) {
      const { Storage } = await import("@google-cloud/storage");
      const credentials = JSON.parse(config.gcp.keyJson);
      const storage = new Storage({
        projectId: config.gcp.projectId,
        credentials,
      });
      const [exists] = await storage.bucket(config.gcp.bucket).exists();
      if (!exists) return { success: false, message: `GCP bucket "${config.gcp.bucket}" does not exist` };
      return { success: true, message: `Connected to GCP bucket "${config.gcp.bucket}"` };
    }

    return { success: false, message: "Missing provider configuration" };
  } catch (err: any) {
    return { success: false, message: err.message || "Connection failed" };
  }
}

export async function runBackup(userId: string, config: BackupConfig): Promise<{ success: boolean; message: string; fileName?: string }> {
  let archivePath: string | null = null;
  try {
    archivePath = await createBackupArchive(userId);
    const fileName = getBackupFileName(userId);
    const stats = statSync(archivePath);
    const sizeMB = (stats.size / 1024 / 1024).toFixed(2);

    if (config.provider === "s3" && config.s3) {
      await uploadToS3(config.s3, archivePath, fileName);
    } else if (config.provider === "azure" && config.azure) {
      await uploadToAzure(config.azure, archivePath, fileName);
    } else if (config.provider === "gcp" && config.gcp) {
      await uploadToGcp(config.gcp, archivePath, fileName);
    } else {
      return { success: false, message: "Missing provider configuration" };
    }

    return { success: true, message: `Backup uploaded (${sizeMB} MB)`, fileName };
  } catch (err: any) {
    return { success: false, message: err.message || "Backup failed" };
  } finally {
    if (archivePath && existsSync(archivePath)) {
      try { unlinkSync(archivePath); } catch {}
    }
  }
}

export async function listBackups(config: BackupConfig): Promise<{ name: string; size: number; lastModified: string }[]> {
  try {
    if (config.provider === "s3" && config.s3) {
      const { S3Client, ListObjectsV2Command } = await import("@aws-sdk/client-s3");
      const client = new S3Client({
        region: config.s3.region,
        credentials: {
          accessKeyId: config.s3.accessKeyId,
          secretAccessKey: config.s3.secretAccessKey,
        },
      });
      const objects: { Key?: string; Size?: number; LastModified?: Date }[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(new ListObjectsV2Command({
          Bucket: config.s3.bucket,
          Prefix: `${config.s3.prefix}backup-`,
          ContinuationToken: token,
        }));
        objects.push(...(page.Contents || []));
        token = page.NextContinuationToken;
      } while (token);
      return objects
        .filter(obj => obj.Key?.endsWith(".zip"))
        .map(obj => ({
          name: basename(obj.Key || ""),
          size: obj.Size || 0,
          lastModified: obj.LastModified?.toISOString() || "",
        }))
        .sort((a, b) => b.lastModified.localeCompare(a.lastModified));
    }

    if (config.provider === "azure" && config.azure) {
      const { BlobServiceClient } = await import("@azure/storage-blob");
      const blobServiceClient = BlobServiceClient.fromConnectionString(config.azure.connectionString);
      const containerClient = blobServiceClient.getContainerClient(config.azure.containerName);
      const backups: { name: string; size: number; lastModified: string }[] = [];
      for await (const blob of containerClient.listBlobsFlat({ prefix: `${config.azure.prefix}backup-` })) {
        if (blob.name.endsWith(".zip")) {
          backups.push({
            name: basename(blob.name),
            size: blob.properties.contentLength || 0,
            lastModified: blob.properties.lastModified?.toISOString() || "",
          });
        }
      }
      return backups.sort((a, b) => b.lastModified.localeCompare(a.lastModified));
    }

    if (config.provider === "gcp" && config.gcp) {
      const { Storage } = await import("@google-cloud/storage");
      const credentials = JSON.parse(config.gcp.keyJson);
      const storage = new Storage({ projectId: config.gcp.projectId, credentials });
      const [files] = await storage.bucket(config.gcp.bucket).getFiles({
        prefix: `${config.gcp.prefix}backup-`,
      });
      return files
        .filter(f => f.name.endsWith(".zip"))
        .map(f => ({
          name: basename(f.name),
          size: Number(f.metadata.size) || 0,
          lastModified: f.metadata.updated || "",
        }))
        .sort((a, b) => b.lastModified.localeCompare(a.lastModified));
    }

    return [];
  } catch {
    return [];
  }
}

export async function downloadBackup(config: BackupConfig, fileName: string): Promise<string> {
  if (!existsSync(TEMP_DIR)) mkdirSync(TEMP_DIR, { recursive: true });
  const localPath = join(TEMP_DIR, `restore-${Date.now()}.zip`);

  try {
    if (config.provider === "s3" && config.s3) {
      const { S3Client, GetObjectCommand } = await import("@aws-sdk/client-s3");
      const client = new S3Client({
        region: config.s3.region,
        credentials: {
          accessKeyId: config.s3.accessKeyId,
          secretAccessKey: config.s3.secretAccessKey,
        },
      });
      const key = `${config.s3.prefix}${fileName}`;
      const result = await client.send(new GetObjectCommand({ Bucket: config.s3.bucket, Key: key }));
      await pipeline(result.Body as NodeJS.ReadableStream, createWriteStream(localPath));
      return localPath;
    }

    if (config.provider === "azure" && config.azure) {
      const { BlobServiceClient } = await import("@azure/storage-blob");
      const blobServiceClient = BlobServiceClient.fromConnectionString(config.azure.connectionString);
      const containerClient = blobServiceClient.getContainerClient(config.azure.containerName);
      const blobName = `${config.azure.prefix}${fileName}`;
      const blobClient = containerClient.getBlockBlobClient(blobName);
      await blobClient.downloadToFile(localPath);
      return localPath;
    }

    if (config.provider === "gcp" && config.gcp) {
      const { Storage } = await import("@google-cloud/storage");
      const credentials = JSON.parse(config.gcp.keyJson);
      const storage = new Storage({ projectId: config.gcp.projectId, credentials });
      const fileSrc = `${config.gcp.prefix}${fileName}`;
      await storage.bucket(config.gcp.bucket).file(fileSrc).download({ destination: localPath });
      return localPath;
    }

    throw new Error("Missing provider configuration");
  } catch (err) {
    rmSync(localPath, { force: true });
    throw err;
  }
}

/** Finds the mailbox in an extracted backup. Throws, with a message for the user, if there is none for them. */
async function findMailbox(userId: string, extractedDir: string): Promise<{ dir: string; owner: string }> {
  const usersDir = join(extractedDir, "users");
  const owners = existsSync(usersDir) ? readdirSync(usersDir) : [];
  // After a reinstall the user has a new ID, so the backup is under the old one.
  const owner = owners.includes(userId) ? userId : owners.length === 1 ? owners[0] : undefined;
  if (!owner) throw new Error("This file is not a LocalMail backup");
  if (owner !== userId && await globalStorage.getUser(owner)) {
    throw new Error("This backup belongs to another user of this LocalMail");
  }
  return { dir: join(usersDir, owner), owner };
}

/** Thrown when only the password can open a backup, and it is missing or wrong. */
class PasswordNeeded extends Error {}

/**
 * Turns a backup that has a key of its own into one encrypted with this server's
 * key, so that it fits in with the mail that is already here. That is the only
 * change: the server's own key stays as it is. Nothing is written unencrypted.
 */
async function unsealBackup(extractedDir: string, mailbox: { dir: string; owner: string }, password?: string): Promise<void> {
  const recoveryFile = join(extractedDir, RECOVERY_FILE);
  if (!existsSync(recoveryFile)) return;
  let recovery: z.infer<typeof recoveryFileSchema>;
  try {
    recovery = recoveryFileSchema.parse(JSON.parse(readFileSync(recoveryFile, "utf-8")));
  } catch {
    throw new Error("The recovery details in this backup are missing or damaged");
  }

  let backupKey = openWithServerKey(recovery.serverLock);
  if (!backupKey) {
    if (!password) {
      throw new PasswordNeeded("This backup is from another server. Enter the LocalMail password you had when it was made");
    }
    backupKey = await openWithPassword(recovery.passwordLock, password, mailbox.owner);
    if (!backupKey) throw new PasswordNeeded("That password does not open this backup. Use the one you had when it was made");
  }

  const metaFile = join(mailbox.dir, "storage.json");
  if (existsSync(metaFile)) {
    let meta: any;
    try {
      meta = JSON.parse(readFileSync(metaFile, "utf-8"));
    } catch {
      throw new Error("The settings file in this backup is missing or damaged");
    }
    const reencrypt = (value: string) => {
      const text = isSealed(value) ? unseal(backupKey, value) : undefined;
      return text === undefined ? value : encryptStored(text);
    };
    changeSecrets(meta, reencrypt);
    writeFileSync(metaFile, JSON.stringify(meta, null, 2), "utf-8");
  }
  const emailsDir = join(mailbox.dir, "emails");
  const files = existsSync(emailsDir) ? readdirSync(emailsDir).filter(f => f.endsWith(".json")) : [];
  for (let i = 0; i < files.length; i++) {
    const file = join(emailsDir, files[i]);
    const raw = readFileSync(file, "utf-8");
    const text = isSealed(raw) ? unseal(backupKey, raw) : undefined;
    if (text !== undefined) writeFileSync(file, encryptStored(text), "utf-8");
    if (i % 100 === 99) await new Promise(resolve => setImmediate(resolve));
  }
}

/**
 * Checks that this installation can read an extracted mailbox. Throws, with a
 * message for the user, if restoring would lose data.
 */
async function checkMailbox(dir: string): Promise<{ dir: string; emails: number; unreadable: number }> {
  let meta: any;
  try {
    meta = JSON.parse(readFileSync(join(dir, "storage.json"), "utf-8"));
  } catch {
    throw new Error("The settings file in this backup is missing or damaged");
  }

  const emailsDir = join(dir, "emails");
  const files = existsSync(emailsDir) ? readdirSync(emailsDir).filter(f => f.endsWith(".json")) : [];
  let unreadable = 0;
  for (let i = 0; i < files.length; i++) {
    if (!canReadEmailFile(readFileSync(join(emailsDir, files[i]), "utf-8"))) unreadable++;
    if (i % 100 === 99) await new Promise(resolve => setImmediate(resolve));
  }
  const passwords = Object.values<any>(meta?.accounts || {}).map(a => a.password).filter(Boolean);
  const wrongKey = files.length > 0
    ? unreadable === files.length
    : passwords.length > 0 && !passwords.some(canReadSecret);
  if (wrongKey) {
    throw new Error(
      "This backup was made with a different encryption key, so its mail can't be read here. " +
      "Set ENCRYPTION_KEY to the key of the LocalMail that made the backup, restart, and restore again. Nothing was changed"
    );
  }
  return { dir, emails: files.length - unreadable, unreadable };
}

export interface RestoreResult {
  success: boolean;
  message: string;
  /** Set when the same restore can work with the right password. */
  needsPassword?: boolean;
}

export async function restoreBackup(userId: string, zipPath: string, password?: string): Promise<RestoreResult> {
  // The file is deleted afterwards, so only accept one from the temporary folder.
  const zipFile = resolve(zipPath);
  if (!zipFile.startsWith(resolve(TEMP_DIR) + sep)) {
    return { success: false, message: "Invalid backup path" };
  }
  const extractedDir = join(TEMP_DIR, `restore-${randomUUID()}`);
  try {
    mkdirSync(extractedDir, { recursive: true });
    new AdmZip(zipFile).extractAllTo(extractedDir, true);
    const mailbox = await findMailbox(userId, extractedDir);
    await unsealBackup(extractedDir, mailbox, password);
    const backup = await checkMailbox(mailbox.dir);

    const userDir = join(DATA_DIR, "users", userId);
    const keptDir = join(BEFORE_RESTORE_DIR, userId);
    const replacedDir = join(TEMP_DIR, `replaced-${randomUUID()}`);
    const storage = globalStorage.replaceUserData(userId, () => {
      renameSync(userDir, replacedDir);
      try {
        renameSync(backup.dir, userDir);
      } catch (err) {
        renameSync(replacedDir, userDir);
        throw err;
      }
    });
    const held = await holdRestoredEmails(storage);

    mkdirSync(BEFORE_RESTORE_DIR, { recursive: true });
    rmSync(keptDir, { recursive: true, force: true });
    renameSync(replacedDir, keptDir);
    const protectedAgain = await keepRecoveryOn(userId, password);

    return {
      success: true,
      message: [
        `Restored ${backup.emails} email(s).`,
        backup.unreadable > 0 ? `${backup.unreadable} could not be read and are not shown.` : "",
        held > 0 ? `${held} unsent email(s) will not go out unless you choose to send them.` : "",
        `The data from before the restore is kept in ${keptDir}.`,
        protectedAgain ? "New backups can be opened with your password too." : "",
      ].filter(Boolean).join(" "),
    };
  } catch (err: any) {
    return {
      success: false,
      message: err.message || "Restore failed",
      ...(err instanceof PasswordNeeded ? { needsPassword: true } : {}),
    };
  } finally {
    rmSync(extractedDir, { recursive: true, force: true });
    rmSync(zipFile, { force: true });
  }
}

/** After a restore on a new server, protects its backups as well, if the password typed is the one used here. */
async function keepRecoveryOn(userId: string, password?: string): Promise<boolean> {
  try {
    const user = await globalStorage.getUser(userId);
    if (!user || !password || getRecoveryState(user) !== "off" || !isLongEnough(password)) return false;
    if (!(await verifyPassword(password, user.password))) return false;
    await enableRecovery(userId, password);
    return true;
  } catch (err) {
    // The restore itself worked, and recovery can be turned on in Settings.
    console.error(`User ${userId}: Could not turn on password recovery after a restore:`, err);
    return false;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const INTERVAL_MS = { daily: DAY_MS, weekly: 7 * DAY_MS, monthly: 30 * DAY_MS };

// setTimeout fires at once when given more than about 24.8 days, so longer waits
// are made in steps.
const MAX_TIMER_MS = DAY_MS;
const RETRY_AFTER_FAILURE_MS = 6 * 60 * 60 * 1000;

interface ScheduledJob {
  nextAt: number | null;
  timer?: ReturnType<typeof setTimeout>;
}

const jobs = new Map<string, ScheduledJob>();

export function getNextBackupTime(userId: string): number | null {
  return jobs.get(userId)?.nextAt ?? null;
}

export function startScheduledBackup(
  userId: string,
  config: BackupConfig,
  onLog: (level: string, message: string) => void,
  onComplete?: (success: boolean, message: string) => void | Promise<void>,
  beforeRun?: () => void,
  run: typeof runBackup = runBackup,
) {
  stopScheduledBackup(userId);
  if (!config.enabled || config.schedule === "manual") return;
  const intervalMs = INTERVAL_MS[config.schedule];

  const job: ScheduledJob = { nextAt: null };
  jobs.set(userId, job);
  const isCurrent = () => jobs.get(userId) === job;

  const waitUntil = (at: number) => {
    job.nextAt = at;
    job.timer = setTimeout(() => {
      if (Date.now() < at) waitUntil(at);
      else runJob();
    }, Math.min(Math.max(0, at - Date.now()), MAX_TIMER_MS));
  };

  const runJob = async () => {
    job.nextAt = null;
    let result: { success: boolean; message: string };
    try {
      onLog("info", `Running scheduled ${config.schedule} backup to ${config.provider.toUpperCase()}...`);
      beforeRun?.();
      result = await run(userId, config);
      onLog(result.success ? "success" : "error",
        `Scheduled backup ${result.success ? "completed" : "failed"}: ${result.message}`);
      await onComplete?.(result.success, result.message);
    } catch (err: any) {
      result = { success: false, message: err.message };
      onLog("error", `Scheduled backup failed: ${err.message}`);
    }
    // The schedule may have been changed or stopped while the backup ran.
    if (isCurrent()) waitUntil(Date.now() + (result.success ? intervalMs : Math.min(intervalMs, RETRY_AFTER_FAILURE_MS)));
  };

  // Count from the last successful backup, so that restarts don't reset the schedule.
  const last = config.lastBackup ? new Date(config.lastBackup).getTime() : 0;
  const nextAt = Math.max(Date.now(), last + intervalMs);
  waitUntil(nextAt);
  onLog("info", `Scheduled ${config.schedule} backup armed — next run ${nextAt <= Date.now() ? "now" : new Date(nextAt).toLocaleString()}`);
}

export function stopScheduledBackup(userId: string) {
  clearTimeout(jobs.get(userId)?.timer);
  jobs.delete(userId);
}
