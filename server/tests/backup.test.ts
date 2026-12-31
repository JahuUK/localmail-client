import "./tempData";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { randomUUID, randomBytes } from "crypto";
import AdmZip from "adm-zip";
import type { BackupConfig } from "@shared/schema";
import { globalStorage, UserStorage } from "../storage";
import { createBackupArchive, getBackupOwner, getNextBackupTime, restoreBackup, startScheduledBackup, stopScheduledBackup } from "../backup";

const DAY = 86_400_000;
const settle = () => new Promise(resolve => setImmediate(resolve));

async function newUser() {
  const user = await globalStorage.createUser({ username: randomUUID(), password: "dummy" });
  return { id: user.id, storage: globalStorage.getUserStorage(user.id) };
}

const addEmail = (storage: UserStorage, subject: string) => storage.createEmail({
  sender: { name: "S", email: "s@example.test" }, to: [], subject, snippet: "", body: "", date: new Date().toISOString(),
  isUnread: false, isStarred: false, folder: "inbox", messageId: `<${subject}@example.test>`,
});

const subjects = async (userId: string) =>
  (await globalStorage.getUserStorage(userId).getEmails("inbox")).emails.map(e => e.subject).sort();

test("restore takes effect at once, and old work cannot overwrite it", async () => {
  const { id, storage } = await newUser();
  await addEmail(storage, "one");
  await storage.updateSettings({ signature: "from backup" });
  storage.flush();
  const zip = await createBackupArchive(id);

  await addEmail(storage, "two");
  await storage.updateSettings({ signature: "changed later" });
  const result = await restoreBackup(id, zip);
  assert.equal(result.success, true, result.message);
  assert.deepEqual(await subjects(id), ["one"]);
  assert.equal(globalStorage.getUserStorage(id).hasMessageId("<two@example.test>"), false);

  // A mail check that started before the restore still holds the old object.
  await assert.rejects(addEmail(storage, "three"), /replaced by a restored backup/);
  await storage.updateSettings({ signature: "stale" });
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal((await new UserStorage(id).getSettings()).signature, "from backup");
  assert.equal(readdirSync(`data/before-restore/${id}/emails`).length, 2, "the replaced data is kept");
  assert.equal(existsSync(zip), false);
});

test("a backup can be restored after a reinstall, under a new user ID", async () => {
  const { id, storage } = await newUser();
  await addEmail(storage, "mine");
  storage.flush();
  const zip = await createBackupArchive(id);
  await globalStorage.deleteUser(id);
  const { id: newId } = await newUser();
  const result = await restoreBackup(newId, zip);
  assert.equal(result.success, true, result.message);
  assert.deepEqual(await subjects(newId), ["mine"]);
});

test("restores that would lose mail are refused and change nothing", async () => {
  const { id, storage } = await newUser();
  await addEmail(storage, "keep");
  storage.flush();

  mkdirSync("data/.tmp", { recursive: true });
  const settings = readFileSync(`data/users/${id}/storage.json`);
  const wrongKey = new AdmZip();
  wrongKey.addFile(`users/${id}/storage.json`, settings);
  wrongKey.addFile(`users/${id}/emails/${randomUUID()}.json`,
    Buffer.from(`${randomBytes(16).toString("hex")}:${randomBytes(64).toString("hex")}`));
  wrongKey.writeZip("data/.tmp/wrong-key.zip");

  const noSettings = new AdmZip();
  noSettings.addFile(`users/${id}/emails/x.json`, Buffer.from("{}"));
  noSettings.writeZip("data/.tmp/no-settings.zip");

  const unrelated = new AdmZip();
  unrelated.addFile("hello.txt", Buffer.from("hi"));
  unrelated.writeZip("data/.tmp/unrelated.zip");
  writeFileSync("data/.tmp/broken.zip", "not a zip");

  const other = await newUser();
  await addEmail(other.storage, "private");
  other.storage.flush();

  for (const [file, message] of [
    ["data/.tmp/wrong-key.zip", /different encryption key/], ["data/.tmp/no-settings.zip", /missing or damaged/],
    ["data/.tmp/unrelated.zip", /not a LocalMail backup/], ["data/.tmp/broken.zip", /./],
    [await createBackupArchive(other.id), /another user/],
  ] as const) {
    const result = await restoreBackup(id, file);
    assert.equal(result.success, false);
    assert.match(result.message, message);
    assert.deepEqual(await subjects(id), ["keep"]);
  }
  await addEmail(storage, "still writable");

  writeFileSync("outside.zip", "x");
  assert.match((await restoreBackup(id, "outside.zip")).message, /Invalid backup path/);
  assert.ok(existsSync("outside.zip"), "a file outside the temporary folder is never deleted");
});

test("a damaged settings file is kept, and the mail stays visible", async () => {
  const { id, storage } = await newUser();
  await addEmail(storage, "safe");
  storage.flush();
  writeFileSync(`data/users/${id}/storage.json`, "{ damaged");
  const reopened = new UserStorage(id);
  assert.equal((await reopened.getEmails("inbox")).total, 1);
  const kept = readdirSync(`data/users/${id}`).find(f => f.includes(".damaged-"))!;
  assert.equal(readFileSync(`data/users/${id}/${kept}`, "utf-8"), "{ damaged");
});

test("backup file names identify their owner, and nothing else is accepted", () => {
  const id = randomUUID();
  assert.equal(getBackupOwner(`backup-${id}-2026-12-31T01-02-03.zip`), id);
  assert.equal(getBackupOwner(`../backup-${id}-2026-12-31T01-02-03.zip`), undefined);
});

const config = (fields: Partial<BackupConfig>) =>
  ({ provider: "s3", enabled: true, schedule: "monthly", scheduleTime: "02:00", ...fields }) as BackupConfig;

async function advance(t: any, days: number) {
  for (let i = 0; i < days * 4; i++) { t.mock.timers.tick(DAY / 4); await settle(); }
}

test("a monthly backup runs once every 30 days", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-31") });
  let runs = 0;
  startScheduledBackup("u", config({ lastBackup: new Date().toISOString() }), () => {}, undefined, undefined,
    async () => { runs++; return { success: true, message: "" }; });
  t.after(() => stopScheduledBackup("u"));
  await advance(t, 29);
  assert.equal(runs, 0);
  await advance(t, 2);
  assert.equal(runs, 1);
  await advance(t, 60);
  assert.equal(runs, 3);
  assert.ok(getNextBackupTime("u")! > Date.now());
});

test("an overdue backup runs now, a failed one is retried after 6 hours, and stopping works", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-31") });
  let runs = 0;
  startScheduledBackup("u", config({}), () => {}, undefined, undefined,
    async () => { runs++; return { success: false, message: "offline" }; });
  t.mock.timers.tick(1); await settle();
  assert.equal(runs, 1);
  t.mock.timers.tick(DAY / 4 - 1000); await settle();
  assert.equal(runs, 1);
  t.mock.timers.tick(1000); await settle();
  assert.equal(runs, 2);
  stopScheduledBackup("u");
  await advance(t, 40);
  assert.equal(runs, 2);
});
