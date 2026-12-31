import "./tempData";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import type { InsertEmail } from "@shared/schema";
import { UserStorage } from "../storage";
import { decodeAttachment, saveAttachmentsToDisk } from "../mail";
import { deliverEmail, getUndoable, holdRestoredEmails, processOutbox, sendAfterUndoWindow, undoSend, undoableSendTime } from "../outbox";
import { startSmtp } from "./fakeServers";

const HOUR = 3_600_000;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

async function setup(t: any) {
  const smtp = await startSmtp();
  t.after(smtp.close);
  const storage = new UserStorage(randomUUID());
  const account = await storage.createAccount({
    name: "Dummy", email: "dummy@example.test", protocol: "pop3", host: "127.0.0.1", port: 1,
    username: "dummy", password: "dummy", tls: false, smtpHost: "127.0.0.1", smtpPort: smtp.port, smtpTls: false,
  });
  const create = (fields: Partial<InsertEmail>) => storage.createEmail({
    sender: { name: "Dummy", email: account.email }, to: [{ name: "a", email: "a@example.test" }],
    subject: "Hello", snippet: "", body: "Body text", date: at(-HOUR), isUnread: false, isStarred: false,
    folder: "scheduled", accountEmail: account.email, sendAccountId: account.id, ...fields,
  });
  return { smtp, storage, account, create };
}

test("a scheduled email is sent once when due, with its attachment and reply headers", async t => {
  const { smtp, storage, create } = await setup(t);
  const file = decodeAttachment({ name: "notes.txt", size: 5, type: "text/plain", dataUrl: "data:text/plain;charset=utf-8;base64,aGVsbG8=" });
  const { content, ...info } = file;
  const email = await create({
    scheduledFor: at(-1000), attachments: [info], inReplyTo: "<orig@example.test>", bcc: [{ name: "b", email: "b@example.test" }],
  });
  saveAttachmentsToDisk(email.id, [file], storage.getAttachmentsDir());

  await Promise.all([processOutbox(storage), processOutbox(storage)]);
  await processOutbox(storage);

  assert.equal(smtp.received.length, 1);
  assert.match(smtp.received[0], /filename=notes\.txt/);
  assert.match(smtp.received[0], /aGVsbG8=/);
  assert.match(smtp.received[0], /In-Reply-To: <orig@example\.test>/);
  assert.deepEqual(smtp.recipients, ["a@example.test", "b@example.test"]);
  const after = await storage.getEmail(email.id);
  assert.equal(after?.folder, "sent");
  assert.equal(after?.sendStatus, "sent");
  assert.equal(after?.scheduledFor, undefined);
});

test("a scheduled email waits for its time, and still goes out after a restart", async t => {
  const { smtp, storage, create } = await setup(t);
  await create({ scheduledFor: at(HOUR) });
  storage.flush();
  const reopened = new UserStorage(storage.getUserId());
  await processOutbox(reopened);
  assert.equal(smtp.received.length, 0);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * HOUR });
  await processOutbox(reopened);
  assert.equal(smtp.received.length, 1);
});

test("old scheduled emails are held, not sent, until the user sends them", async t => {
  const { smtp, storage, create } = await setup(t);
  const beforeFix = await create({ scheduledFor: at(-1000), sendAccountId: undefined });
  const future = await create({ scheduledFor: at(HOUR), sendAccountId: undefined });
  const late = await create({ scheduledFor: at(-25 * HOUR) });
  await processOutbox(storage);
  await processOutbox(storage);
  assert.equal(smtp.received.length, 0);
  assert.match((await storage.getEmail(beforeFix.id))!.scheduleHeld!, /before scheduled sending worked/);
  assert.match((await storage.getEmail(future.id))!.scheduleHeld!, /before scheduled sending worked/);
  assert.match((await storage.getEmail(late.id))!.scheduleHeld!, /more than a day late/);

  await deliverEmail(storage, beforeFix.id);
  assert.equal(smtp.received.length, 1);
  assert.equal((await storage.getEmail(beforeFix.id))!.scheduleHeld, undefined);
});

test("a failed send is retried automatically, then reported as failed", async t => {
  const { smtp, storage, create } = await setup(t);
  smtp.refuse = "451 try later";
  const email = await create({ folder: "sent", sendStatus: "sending" });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await deliverEmail(storage, email.id);
  assert.ok((await storage.getEmail(email.id))!.nextSendAt);
  await processOutbox(storage);
  assert.equal((await storage.getEmail(email.id))!.sendAttempts, 1, "not retried early");
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(16 * 60_000);
    await processOutbox(storage);
  }
  const failed = await storage.getEmail(email.id);
  assert.equal(failed?.sendStatus, "failed");
  assert.match(failed!.sendError!, /try later/);
});

test("an email interrupted by a restart is reported, not sent twice", async t => {
  const { smtp, storage, create } = await setup(t);
  const email = await create({ folder: "sent", sendStatus: "sending" });
  await processOutbox(new UserStorage(storage.getUserId()));
  assert.equal(smtp.received.length, 0);
  assert.match((await storage.getEmail(email.id))!.sendError!, /may or may not/);
});

test("an email in its undo window is sent once when the window ends, also after a restart", async t => {
  const { smtp, storage, create } = await setup(t);
  const nextSendAt = undoableSendTime(10);
  const email = await create({ folder: "sent", sendStatus: "sending", nextSendAt });
  await processOutbox(storage);
  assert.equal(smtp.received.length, 0, "not sent early");

  storage.flush();
  const reopened = new UserStorage(storage.getUserId());
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 12_000 });
  await Promise.all([processOutbox(reopened), processOutbox(reopened)]);
  await processOutbox(reopened);
  assert.equal(smtp.received.length, 1);
  assert.equal((await reopened.getEmail(email.id))!.sendStatus, "sent");
  assert.equal(await undoSend(reopened, email.id), false);
});

test("an email that was taken back becomes a draft with its files, and is never sent", async t => {
  const { smtp, storage, create } = await setup(t);
  const { content, ...info } = decodeAttachment({ name: "a.txt", size: 5, type: "text/plain", dataUrl: "data:;base64,aGVsbG8=" });
  const nextSendAt = at(50);
  const email = await create({ folder: "sent", sendStatus: "sending", nextSendAt, attachments: [info] });
  sendAfterUndoWindow(storage, nextSendAt);
  assert.equal(await undoSend(storage, email.id), true);
  assert.equal(await undoSend(storage, email.id), false);
  await new Promise(resolve => setTimeout(resolve, 200));
  await processOutbox(new UserStorage(storage.getUserId()));
  assert.equal(smtp.received.length, 0);
  const draft = (await storage.getEmail(email.id))!;
  assert.equal(draft.folder, "drafts");
  assert.equal(draft.sendStatus, undefined);
  assert.deepEqual(draft.attachments, [info]);
});

test("an email can't be taken back once it is being sent or a try has failed", async t => {
  const { smtp, storage, create } = await setup(t);
  const email = await create({ folder: "sent", sendStatus: "sending", nextSendAt: at(-1) });
  const sending = processOutbox(storage);
  assert.equal(await undoSend(storage, email.id), false);
  await sending;
  assert.equal(smtp.received.length, 1);

  smtp.refuse = "451 try later";
  const retrying = await create({ folder: "sent", sendStatus: "sending", nextSendAt: at(-1) });
  await processOutbox(storage);
  assert.equal(await undoSend(storage, retrying.id), false);
});

test("only emails that can still be taken back are offered, with the time left", async t => {
  const { storage, create } = await setup(t);
  const email = await create({ folder: "sent", sendStatus: "sending", nextSendAt: undoableSendTime(120) });
  await create({ folder: "sent", sendStatus: "sending", nextSendAt: at(HOUR), sendError: "451 try later" });
  await create({ folder: "scheduled", scheduledFor: at(HOUR) });
  await create({ folder: "sent", sendStatus: "sent" });
  const [offered, ...others] = getUndoable(storage);
  assert.equal(others.length, 0);
  assert.equal(offered.id, email.id);
  assert.ok(offered.msLeft > 119_000 && offered.msLeft <= 120_000);
  await undoSend(storage, email.id);
  assert.deepEqual(getUndoable(storage), []);
});

test("the old undo setting carries over only if it was changed from its default", async () => {
  for (const [old, expected] of [[5, 10], [0, 0], [30, 30], [undefined, 10]]) {
    const id = randomUUID();
    mkdirSync(join("data", "users", id), { recursive: true });
    writeFileSync(join("data", "users", id, "storage.json"), JSON.stringify({ accounts: {}, labels: {}, settings: { sendCancellation: old } }));
    assert.equal((await new UserStorage(id).getSettings()).undoSendSeconds, expected);
  }
});

test("a missing attachment stops the send", async t => {
  const { smtp, storage, create } = await setup(t);
  const email = await create({
    scheduledFor: at(-1), attachments: [{ id: randomUUID(), filename: "gone.pdf", contentType: "application/pdf", size: 3 }],
  });
  await processOutbox(storage);
  assert.equal(smtp.received.length, 0);
  assert.match((await storage.getEmail(email.id))!.sendError!, /gone\.pdf/);
});

test("nothing from a restored backup is sent by itself", async t => {
  const { smtp, storage, create } = await setup(t);
  await create({ scheduledFor: at(-1000) });
  await create({ folder: "sent", sendStatus: "sending", nextSendAt: at(-1000) });
  assert.equal(await holdRestoredEmails(storage), 2);
  await processOutbox(storage);
  assert.equal(smtp.received.length, 0);
});

test("attachments that did not arrive intact are refused", () => {
  assert.throws(() => decodeAttachment({ name: "x", size: 5, type: "", dataUrl: "data:" }), /could not be read/);
  assert.throws(() => decodeAttachment({ name: "x", size: 9, type: "", dataUrl: "data:;base64,aGVsbG8=" }), /incomplete/);
  assert.equal(decodeAttachment({ name: "x", size: 0, type: "", dataUrl: "data:" }).size, 0);
});
