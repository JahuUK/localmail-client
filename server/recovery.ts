import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from "crypto";
import { decryptStored, encryptStored, globalStorage, verifyPassword } from "./storage";
import type { BackupRecovery, PasswordLock, User } from "@shared/schema";

/**
 * Lets a backup be opened with the user's LocalMail password when the server and
 * its encryption key are gone.
 *
 * Each user has a backup key of their own, and their backups are encrypted with
 * that instead of the server's key, which every user's mail depends on. So a
 * backup and its password never open anybody else's mail. The backup key is kept
 * twice: locked with the password (for a new server), and encrypted with the
 * server's key (for scheduled backups, and restores on the same server).
 * The password is not kept.
 */

/** NIST SP 800-63B-4's minimum for a password that is the only protection. */
export const MIN_RECOVERY_PASSWORD = 15;

// Each guess takes this much work: 128 MB of memory and a good part of a second.
const SCRYPT = { N: 2 ** 17, r: 8, p: 1 };
const MAX_SCRYPT_N = 2 ** 20;
const SEALED = "lmb1:";

function deriveKey(password: string, salt: Buffer, { N, r, p }: typeof SCRYPT): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // The same accented letter can be typed as one character or two, depending on the device.
    scrypt(password.normalize("NFC"), salt, 32, { N, r, p, maxmem: 256 * N * r }, (err, key) => err ? reject(err) : resolve(key));
  });
}

/** Encrypts text so that any change to it is noticed when it is opened. */
export function seal(key: Buffer, text: string, context = ""): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(text, "utf-8"), cipher.final()]);
  return SEALED + Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export const isSealed = (value: string): boolean => value.startsWith(SEALED);

/** The sealed text, or undefined if the key is wrong or the data was changed. */
export function unseal(key: Buffer, sealed: string, context = ""): string | undefined {
  try {
    const raw = Buffer.from(sealed.slice(SEALED.length), "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 })
      .setAAD(Buffer.from(context)).setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf-8");
  } catch {
    return undefined;
  }
}

const lockContext = (userId: string) => `localmail-recovery:${userId}`;

export async function lockWithPassword(backupKey: Buffer, password: string, userId: string): Promise<PasswordLock> {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, SCRYPT);
  return { kdf: "scrypt", ...SCRYPT, salt: salt.toString("base64"), key: seal(key, backupKey.toString("hex"), lockContext(userId)) };
}

export async function openWithPassword(lock: PasswordLock, password: string, userId: string): Promise<Buffer | undefined> {
  // The lock comes from a file, so don't let it ask for any amount of memory.
  const { N, r, p } = lock;
  if (lock.kdf !== "scrypt" || !Number.isInteger(Math.log2(N)) || N < 2 || N > MAX_SCRYPT_N || r !== 8 || p !== 1) {
    throw new Error("The recovery details in this backup are damaged, or were made by a newer LocalMail");
  }
  const key = await deriveKey(password, Buffer.from(lock.salt, "base64"), { N, r, p });
  return parseKey(unseal(key, lock.key, lockContext(userId)));
}

/** Opens the copy of a backup key that was encrypted with the server's key. */
export function openWithServerKey(serverLock: string): Buffer | undefined {
  return parseKey(decryptStored(serverLock));
}

function parseKey(hex: string | undefined): Buffer | undefined {
  return hex && /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, "hex") : undefined;
}

export const isLongEnough = (password: string): boolean => Array.from(password).length >= MIN_RECOVERY_PASSWORD;

// Says which password the lock was made with, so that any way of changing the
// password is noticed, without a second copy of its hash.
const fingerprint = (user: User) => createHash("sha256").update(user.password).digest("hex");

export type RecoveryState = "off" | "on" | "outdated";

/** "outdated" means that backups still open with an earlier password, not the current one. */
export function getRecoveryState(user: User): RecoveryState {
  if (!user.recovery) return "off";
  return user.recovery.madeFor === fingerprint(user) && openWithServerKey(user.recovery.serverLock) ? "on" : "outdated";
}

/** Makes this user's future backups open with their password. The password must be their current one. */
export async function enableRecovery(userId: string, password: string): Promise<void> {
  const user = await globalStorage.getUser(userId);
  if (!user) throw new Error("User not found");
  const madeFor = fingerprint(user);
  if (!(await verifyPassword(password, user.password))) throw new Error("That is not your LocalMail password");
  if (!isLongEnough(password)) {
    throw new Error(`Your password needs at least ${MIN_RECOVERY_PASSWORD} characters to protect a backup`);
  }
  // A new key each time, so that an old password can't open newer backups.
  const backupKey = randomBytes(32);
  const passwordLock = await lockWithPassword(backupKey, password, userId);
  if (!(await openWithPassword(passwordLock, password, userId))?.equals(backupKey)) {
    throw new Error("Could not check the recovery details. Nothing was changed");
  }
  const recovery: BackupRecovery = {
    passwordLock, serverLock: encryptStored(backupKey.toString("hex")), madeFor, createdAt: new Date().toISOString(),
  };
  globalStorage.setUserRecovery(userId, recovery);
}

/**
 * Moves recovery to the current password after a change. Called wherever the
 * password has just been typed. Returns whether it did anything.
 */
export async function renewRecovery(userId: string, password: string): Promise<boolean> {
  const user = await globalStorage.getUser(userId);
  if (!user || getRecoveryState(user) !== "outdated" || !isLongEnough(password)) return false;
  await enableRecovery(userId, password);
  return true;
}
