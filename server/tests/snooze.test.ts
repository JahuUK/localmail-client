import "./tempData";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import type { InsertEmail } from "@shared/schema";
import { UserStorage } from "../storage";

const HOUR = 3_600_000;
const inHours = (n: number) => new Date(Date.now() + n * HOUR);

function setup() {
  const storage = new UserStorage(randomUUID());
  let n = 0;
  const create = (fields: Partial<InsertEmail> = {}) => storage.createEmail({
    sender: { name: "Ann", email: "ann@example.test" }, to: [{ name: "Me", email: "me@example.test" }],
    subject: `Mail ${++n}`, snippet: "", body: "x", date: inHours(-100 + n).toISOString(),
    isUnread: false, isStarred: false, folder: "inbox", messageId: `<${n}@x>`, ...fields,
  });
  const inFolder = async (folder: string) => (await storage.getEmails(folder)).emails.map(e => e.subject);
  return { storage, create, inFolder };
}

test("a snoozed email leaves the inbox and comes back on top, unread", async t => {
  const { storage, create, inFolder } = setup();
  const old = await create();
  await create();
  assert.equal(await storage.snoozeEmails([old.id], inHours(2)), 1);
  assert.deepEqual(await inFolder("inbox"), ["Mail 2"]);
  assert.deepEqual(await inFolder("snoozed"), ["Mail 1"]);
  assert.deepEqual(await storage.wakeSnoozed(), []);

  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 3 * HOUR });
  // From disk, as after a restart that spanned the due time
  const reopened = new UserStorage(storage.getUserId());
  assert.deepEqual((await reopened.wakeSnoozed()).map(e => e.subject), ["Mail 1"]);
  const { emails } = await reopened.getEmails("inbox");
  assert.deepEqual(emails.map(e => e.subject), ["Mail 1", "Mail 2"]);
  assert.equal(emails[0].isUnread, true);
  assert.equal(emails[0].date, old.date, "its own date does not change");
  assert.deepEqual((await reopened.getEmails("inbox", { page: 1, limit: 1, byThread: true })).emails.map(e => e.subject), ["Mail 1"]);
  assert.deepEqual(await reopened.wakeSnoozed(), []);
});

test("mail moved out of Snoozed stays where it was put, and the move can be undone", async t => {
  const { storage, create, inFolder } = setup();
  const { id } = await create();
  await storage.snoozeEmails([id], inHours(1));
  await storage.moveEmail(id, "archive");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * HOUR });
  assert.deepEqual(await storage.wakeSnoozed(), []);
  assert.deepEqual(await inFolder("archive"), ["Mail 1"]);
  assert.equal(storage.hasSnoozeTime(id), true);
  await storage.moveEmail(id, "snoozed");
  assert.deepEqual((await storage.wakeSnoozed()).map(e => e.subject), ["Mail 1"]);
});

test("a new message brings its snoozed conversation back early, and only that one", async () => {
  const { storage, create, inFolder } = setup();
  const first = await create({ subject: "Lunch" });
  const second = await create({ subject: "Re: Lunch", inReplyTo: "<1@x>" });
  const other = await create({ subject: "Other" });
  await storage.snoozeEmails([first.id, second.id, other.id], inHours(48));
  const filed = await create({ subject: "Re: Lunch", inReplyTo: "<1@x>", folder: "custom:a" });
  assert.deepEqual(await storage.wakeSnoozed([filed.id]), [], "mail a rule filed elsewhere does not count");
  const reply = await create({ subject: "Re: Lunch", inReplyTo: "<1@x>" });
  assert.equal((await storage.wakeSnoozed([reply.id])).length, 1);
  assert.deepEqual(await inFolder("snoozed"), ["Other"]);
  assert.equal((await storage.getEmail(first.id))!.isUnread, false);
  assert.equal((await storage.getEmail(second.id))!.isUnread, true);
});

test("sent, unsent and deleted mail can't be snoozed", async () => {
  const { storage, create } = setup();
  const ids = await Promise.all(["sent", "drafts", "scheduled", "trash", "spam"].map(async folder => (await create({ folder })).id));
  assert.equal(await storage.snoozeEmails([...ids, randomUUID()], inHours(1)), 0);
});
