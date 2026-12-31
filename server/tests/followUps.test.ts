import "./tempData";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { symlinkSync } from "fs";
import { fileURLToPath } from "url";
import type { Email, InsertEmail } from "@shared/schema";
import { UserStorage } from "../storage";
import { deliverEmail } from "../outbox";
import { parseEmailInWorker } from "../workerPool";
import { startSmtp } from "./fakeServers";

const DAY = 24 * 3_600_000;
const ME = "me@example.test";

async function setup(t: any) {
  const smtp = await startSmtp();
  t.after(smtp.close);
  const storage = new UserStorage(randomUUID());
  const account = (email: string) => storage.createAccount({
    name: "Me", email, protocol: "pop3", host: "127.0.0.1", port: 1, username: "d", password: "d", tls: false,
    smtpHost: "127.0.0.1", smtpPort: smtp.port, smtpTls: false,
  });
  const { id: sendAccountId } = await account(ME);
  await account("other@example.test");
  const receive = (fields: Partial<InsertEmail>) => storage.createEmail({
    sender: { name: "Ann", email: "ann@example.test" }, to: [{ name: "Me", email: ME }], subject: "Re: Quote",
    snippet: "", body: "x", date: new Date().toISOString(), isUnread: true, isStarred: false, folder: "inbox", ...fields,
  });
  const send = async (fields: Partial<InsertEmail> = {}): Promise<Email> => {
    const { id } = await receive({
      sender: { name: "Me", email: ME }, to: [{ name: "Ann", email: "ann@example.test" }], subject: "Quote",
      folder: "sent", sendStatus: "sending", accountEmail: ME, sendAccountId, followUpDays: 3, ...fields,
    });
    await deliverEmail(storage, id);
    return (await storage.getEmail(id))!;
  };
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const later = (days: number) => t.mock.timers.tick(days * DAY);
  const due = async () => (await storage.getDueFollowUps()).map(e => e.id);
  return { smtp, storage, send, receive, later, due };
}

test("a reminder comes up only once its days have passed, and can be put off or dismissed", async t => {
  const { storage, send, later, due } = await setup(t);
  const sent = await send();
  await send({ followUpDays: undefined });
  later(2);
  assert.deepEqual(await due(), []);
  later(2);
  assert.deepEqual(await due(), [sent.id]);
  await storage.setFollowUp(sent.id, 3);
  assert.deepEqual(await due(), []);
  later(4);
  assert.deepEqual(await due(), [sent.id]);
  await storage.setFollowUp(sent.id, 0);
  assert.deepEqual(await due(), []);
});

test("a reply clears the reminder, even if the reply is deleted afterwards", async t => {
  const { smtp, storage, send, receive, later, due } = await setup(t);
  const sent = await send();
  assert.match(smtp.received[0], new RegExp(`Message-ID: ${sent.sentMessageId}`, "i"));
  const reply = await receive({ inReplyTo: sent.sentMessageId, subject: "Something else" });
  await storage.settleFollowUps();
  await storage.deleteEmail(reply.id);
  later(4);
  assert.deepEqual(await due(), []);
});

test("a reply still counts when a mail server changed our message id", async t => {
  const { send, receive, later, due } = await setup(t);
  await send();
  later(1);
  await receive({ inReplyTo: "<changed-on-the-way@server>" });
  later(4);
  assert.deepEqual(await due(), []);
});

test("automatic answers and unrelated mail do not clear it; the user's own follow-up does", async t => {
  const { send, receive, later, due } = await setup(t);
  const sent = await send();
  later(1);
  await receive({ inReplyTo: sent.sentMessageId, isAutoReply: true });
  await receive({ subject: "Quote", sender: { name: "Bob", email: "bob@example.test" } });
  later(4);
  assert.deepEqual(await due(), [sent.id]);
  await send({ inReplyTo: sent.sentMessageId, subject: "Re: Quote", followUpDays: undefined });
  assert.deepEqual(await due(), []);
});

test("mail sent to one of the user's own accounts is still collected", async t => {
  const { storage, send } = await setup(t);
  const sent = await send({ to: [{ name: "Other", email: "other@example.test" }] });
  assert.equal(storage.hasMessageId(sent.sentMessageId!), false);
  assert.equal(storage.getKnownMessageIds().has(sent.sentMessageId!), false);
});

test("a send that fails gets no reminder", async t => {
  const { smtp, send } = await setup(t);
  smtp.refuse = "451 try later";
  assert.equal((await send()).followUpAt, undefined);
});

test("out-of-office messages and bounces are recognised", async () => {
  // The parser looks for its packages from the current folder, which is a temporary one here
  symlinkSync(fileURLToPath(new URL("../../node_modules", import.meta.url)), "node_modules");
  const auto = async (from: string, ...headers: string[]) =>
    (await parseEmailInWorker(Buffer.from([`From: ${from}`, "Subject: x", ...headers, "", "x"].join("\r\n")))).email.isAutoReply;
  assert.equal(await auto("ann@x.test"), undefined);
  assert.equal(await auto("ann@x.test", "Auto-Submitted: no", "Precedence: bulk"), undefined);
  assert.equal(await auto("ann@x.test", "Auto-Submitted: auto-replied"), true);
  assert.equal(await auto("ann@x.test", "X-Autoreply: yes"), true);
  assert.equal(await auto("MAILER-DAEMON@x.test"), true);
});
