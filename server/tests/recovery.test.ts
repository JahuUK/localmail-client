import "./tempData";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { randomBytes, randomUUID } from "crypto";
import { fileURLToPath } from "url";
import AdmZip from "adm-zip";
import { globalStorage, UserStorage } from "../storage";
import { createBackupArchive, restoreBackup } from "../backup";
import { enableRecovery, getRecoveryState, openWithPassword, openWithServerKey, renewRecovery, unseal } from "../recovery";

const PASSWORD = "correct horse battery";

async function newUser(password = PASSWORD) {
  const user = await globalStorage.createUser({ username: randomUUID(), password });
  return { id: user.id, storage: globalStorage.getUserStorage(user.id) };
}

const addEmail = (storage: UserStorage, subject: string) => storage.createEmail({
  sender: { name: "S", email: "s@example.test" }, to: [], subject, snippet: "", body: `Body of ${subject} £é`, date: new Date().toISOString(),
  isUnread: false, isStarred: false, folder: "inbox",
});

const account = {
  name: "Dummy", email: "dummy@example.test", protocol: "pop3", host: "127.0.0.1", port: 1, username: "dummy",
  password: "mailbox-secret", tls: false, autoFetchEnabled: false,
} as any;

async function state(id: string) {
  return getRecoveryState((await globalStorage.getUser(id))!);
}

/** Restores a backup in a separate process with its own data folder and key, like a rebuilt server. */
function restoreOnNewServer(zip: string, password: string | undefined, loginPassword = "a different password") {
  const dir = mkdtempSync(join(tmpdir(), "localmail-rebuilt-"));
  mkdirSync(join(dir, "data/.tmp"), { recursive: true });
  copyFileSync(zip, join(dir, "data/.tmp/in.zip"));
  const run = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("./rebuiltServer.ts", import.meta.url))], {
    cwd: dir, encoding: "utf-8",
    env: {
      ...process.env, ENCRYPTION_KEY: randomBytes(32).toString("hex"), LOGIN_PASSWORD: loginPassword, RESTORE_PASSWORD: password ?? "",
      TSX_TSCONFIG_PATH: fileURLToPath(new URL("../../tsconfig.json", import.meta.url)),
    },
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1)!);
}

test("a rebuilt server reads a backup with the password alone, and keeps its own mail", async () => {
  const { id, storage } = await newUser();
  await addEmail(storage, "one");
  await addEmail(storage, "two");
  await storage.createAccount(account);
  await enableRecovery(id, PASSWORD);
  storage.flush();
  const zip = await createBackupArchive(id);

  const missing = restoreOnNewServer(zip, undefined);
  assert.equal(missing.result.success, false);
  assert.equal(missing.result.needsPassword, true);
  assert.deepEqual(missing.mail, ["already here"], "a refused restore changes nothing");

  const wrong = restoreOnNewServer(zip, "wrong horse battery!");
  assert.equal(wrong.result.needsPassword, true);
  assert.deepEqual(wrong.mail, ["already here"]);

  const right = restoreOnNewServer(zip, PASSWORD);
  assert.equal(right.result.success, true, right.result.message);
  assert.deepEqual(right.mail, ["one", "two"]);
  assert.equal(right.body, "Body of one £é");
  assert.equal(right.accountPassword, "mailbox-secret");
  assert.deepEqual(right.othersMail, ["another person's"], "mail that was on the new server still opens");
  assert.equal(right.recovery, "off", "the password here is another one, so it has to be set up again");
  assert.equal(right.afterRestart, 2);

  assert.equal(restoreOnNewServer(zip, PASSWORD, PASSWORD).recovery, "on");
});

test("one person's backup and password open nothing of another's", async () => {
  const mine = await newUser();
  const other = await newUser();
  await addEmail(mine.storage, "mine");
  await addEmail(other.storage, "private");
  await enableRecovery(mine.id, PASSWORD);
  mine.storage.flush();
  const zip = new AdmZip(await createBackupArchive(mine.id));

  const text = zip.getEntries().map(e => e.getData().toString("utf-8")).join("\n");
  const serverKey = readFileSync("data/.encryption-key", "utf-8").trim();
  assert.ok(!text.includes(serverKey));
  assert.ok(!text.includes(PASSWORD));
  assert.ok(!text.includes((await globalStorage.getUser(mine.id))!.password), "no password hash to guess against");

  const recovery = JSON.parse(zip.readAsText("recovery.json"));
  const backupKey = (await openWithPassword(recovery.passwordLock, PASSWORD, mine.id))!;
  assert.notEqual(backupKey.toString("hex"), serverKey);
  const theirs = readFileSync(join("data/users", other.id, "emails", readdirSync(join("data/users", other.id, "emails"))[0]), "utf-8");
  assert.equal(unseal(backupKey, theirs), undefined);
  assert.equal(await openWithPassword(recovery.passwordLock, PASSWORD, other.id), undefined, "a lock can't be passed off as someone else's");
});

test("the server that made a backup restores it without a password", async () => {
  const { id, storage } = await newUser();
  await addEmail(storage, "kept");
  await storage.createAccount(account);
  await enableRecovery(id, PASSWORD);
  storage.flush();
  const zip = await createBackupArchive(id);
  await addEmail(storage, "later");
  const result = await restoreBackup(id, zip);
  assert.equal(result.success, true, result.message);
  const restored = globalStorage.getUserStorage(id);
  assert.deepEqual((await restored.getEmails("inbox")).emails.map(e => e.subject), ["kept"]);
  assert.equal((await restored.getAccounts())[0].password, "mailbox-secret");
  assert.equal(await state(id), "on");
});

test("recovery needs the current password, and a long one", async () => {
  const { id } = await newUser();
  await assert.rejects(enableRecovery(id, "not my password at all"), /not your LocalMail password/);
  const short = await newUser("only14letters!");
  await assert.rejects(enableRecovery(short.id, "only14letters!"), /at least 15/);
  assert.equal(await state(id), "off");
  assert.equal(await state(short.id), "off");
});

test("a password reset is noticed, and the new password takes over", async () => {
  const { id } = await newUser();
  await enableRecovery(id, PASSWORD);
  const old = (await globalStorage.getUser(id))!.recovery!;

  await globalStorage.resetUserPassword(id, "short");
  assert.equal(await state(id), "outdated");
  assert.equal(await renewRecovery(id, "short"), false);
  assert.equal(await state(id), "outdated", "a short password does not replace a good lock");

  await globalStorage.resetUserPassword(id, "a brand new password");
  assert.equal(await renewRecovery(id, "a brand new password"), true);
  assert.equal(await state(id), "on");
  const renewed = (await globalStorage.getUser(id))!.recovery!;
  assert.equal(await openWithPassword(renewed.passwordLock, PASSWORD, id), undefined);
  assert.ok(!openWithServerKey(old.serverLock)!.equals(openWithServerKey(renewed.serverLock)!), "the old password can't open newer backups");
  assert.equal(await renewRecovery(id, "a brand new password"), false, "nothing to do the second time");
});

test("a damaged backup is refused and changes nothing", async () => {
  const { id, storage } = await newUser();
  await addEmail(storage, "safe");
  await enableRecovery(id, PASSWORD);
  storage.flush();
  const zip = await createBackupArchive(id);
  const change = (name: string, edit: (recovery: any) => void) => {
    const archive = new AdmZip(zip);
    const recovery = JSON.parse(archive.readAsText("recovery.json"));
    recovery.serverLock = `${"0".repeat(32)}:${"0".repeat(64)}`; // as on another server
    edit(recovery);
    archive.updateFile("recovery.json", Buffer.from(JSON.stringify(recovery)));
    archive.writeZip(name);
    return name;
  };
  const huge = await restoreBackup(id, change("data/.tmp/huge.zip", r => { r.passwordLock.N = 2 ** 30; }), PASSWORD);
  assert.match(huge.message, /damaged/);
  const missing = await restoreBackup(id, change("data/.tmp/missing.zip", r => { delete r.passwordLock; }), PASSWORD);
  assert.match(missing.message, /damaged/);
  assert.deepEqual((await globalStorage.getUserStorage(id).getEmails("inbox")).emails.map(e => e.subject), ["safe"]);
  assert.ok(existsSync(join("data/users", id)));
});
