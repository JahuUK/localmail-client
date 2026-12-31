import "./tempData";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { symlinkSync } from "fs";
import { fileURLToPath } from "url";
import type { InsertEmail } from "@shared/schema";
import { UserStorage } from "../storage";
import { findReplies, groupIntoThreads, parseMessageIds, type ThreadableEmail } from "../threads";
import { parseEmailInWorker } from "../workerPool";

const ME = "me@example.test";
const DAY = 24 * 3_600_000;

let day = 0;
const mail = (id: string, from: string, subject: string, more: Partial<ThreadableEmail> = {}): ThreadableEmail => ({
  id, subject, sender: { email: from }, to: [{ email: ME }], dateMs: ++day * DAY, folder: "inbox", messageId: `<${id}@x>`, ...more,
});
const groups = (emails: ThreadableEmail[]) => {
  const threads = new Map<string, string[]>();
  for (const [id, thread] of groupIntoThreads(emails, [ME])) threads.set(thread, [...(threads.get(thread) || []), id].sort());
  return Array.from(threads.values()).map(ids => ids.join("+")).sort();
};

test("unrelated mail with the same subject is not grouped", () => {
  assert.deepEqual(groups([
    mail("a", "shop@x", "Your order"), mail("b", "shop@x", "Your order"), mail("c", "ann@x", "Re: Your order"),
    mail("d", "ann@x", ""), mail("e", "ann@x", "Re: "),
  ]), ["a", "b", "c", "d", "e"]);
});

test("replies are grouped by their headers, even when the first message is missing or tagged", () => {
  assert.deepEqual(groups([
    mail("a", "ann@x", "Lunch"),
    mail("b", "bob@x", "[EXTERNAL] Re: Lunch", { refs: ["<a@x>"] }),
    mail("c", "cat@x", "AW: Trip", { refs: ["<gone@x>"] }),
    mail("d", "dan@x", "Re: Re: Trip", { refs: ["<gone@x>", "<c@x>"] }),
    mail("e", "ann@x", "Something new", { refs: ["<a@x>"] }),
  ]), ["a+b", "c+d", "e"]);
});

test("replies without headers join earlier mail from the same people", () => {
  assert.deepEqual(groups([
    mail("a", "ann@x", "Hello"), mail("b", "bob@x", "Hello"),
    mail("c", "ann@x", "Re: Hello"),
    mail("d", ME, "Re: Hello", { to: [{ email: "bob@x" }], folder: "sent" }),
    mail("e", "ann@x", "RE: Hello", { dateMs: (day + 200) * DAY }),
  ]), ["a+c", "b+d", "e"]);
});

test("a reply joins mail sent from here, which is stored without its message id", () => {
  assert.deepEqual(groups([
    mail("a", ME, "Quote", { to: [{ email: "ann@x" }], folder: "sent", messageId: undefined }),
    mail("b", "ann@x", "Re: Quote", { refs: ["<unknown@x>"] }),
  ]), ["a+b"]);
});

test("drafts and scheduled mail are never part of a conversation", () => {
  assert.deepEqual(groups([
    mail("a", "ann@x", "Plan"),
    mail("b", ME, "Re: Plan", { refs: ["<a@x>"], folder: "drafts" }),
    mail("c", ME, "Re: Plan", { refs: ["<a@x>"], folder: "scheduled" }),
  ]), ["a", "b", "c"]);
});

test("a reply waiting to be sent joins its conversation only once it is sent", () => {
  const conversation = (sendStatus: string) => groups([
    mail("a", "ann@x", "Hello"), mail("b", ME, "Re: Hello", { folder: "sent", refs: ["<a@x>"], sendStatus }),
  ]);
  assert.deepEqual(conversation("sending"), ["a", "b"]);
  assert.deepEqual(conversation("sent"), ["a+b"]);
});

test("only the user's own finished replies count as replied", () => {
  const reply = (id: string, more: Partial<ThreadableEmail>) => mail(id, ME, "Re: Hi", { folder: "sent", messageId: undefined, ...more });
  const found = findReplies([
    reply("a", { inReplyTo: "<one@x>" }),
    reply("b", { inReplyTo: "<two@x>", folder: "drafts" }),
    reply("c", { inReplyTo: "<three@x>", sendStatus: "failed" }),
    reply("d", { inReplyTo: "<four@x>", folder: "archive", sendStatus: "sent" }),
    mail("e", "ann@x", "Re: Hi", { inReplyTo: "<five@x>" }),
  ], [ME.toUpperCase()]);
  assert.deepEqual(Array.from(found.keys()), ["<one@x>", "<four@x>"]);
});

test("odd headers are handled quickly", () => {
  assert.equal(parseMessageIds(undefined, "no ids here"), undefined);
  assert.deepEqual(parseMessageIds("<a@x>\r\n <b@x>", "<a@x>"), ["<a@x>", "<b@x>"]);
  const start = Date.now();
  parseMessageIds("<".repeat(200_000), "<" + "a".repeat(200_000));
  groups([mail("a", "ann@x", "[".repeat(200_000)), mail("b", "ann@x", "Re: ".repeat(50_000))]);
  assert.ok(Date.now() - start < 1000);
});

test("received mail keeps its reply headers", async () => {
  // The parser looks for its packages in the current folder, which tests move away from
  symlinkSync(fileURLToPath(new URL("../../node_modules", import.meta.url)), "node_modules");
  const { email } = await parseEmailInWorker(Buffer.from(
    "From: ann@x.test\r\nTo: me@x.test\r\nSubject: Re: Hi\r\nMessage-ID: <c@x>\r\nIn-Reply-To: <b@x>\r\nReferences: <a@x>\r\n <b@x>\r\n\r\nHi",
  ));
  assert.equal(email.inReplyTo, "<b@x>");
  assert.equal(email.references, "<a@x> <b@x>");
});

test("paging by conversation keeps every message of a conversation together", async () => {
  const storage = new UserStorage(randomUUID());
  const create = (n: number, more: Partial<InsertEmail> = {}) => storage.createEmail({
    sender: { name: "Ann", email: "ann@x" }, to: [{ name: "", email: ME }], subject: `Mail ${n}`, snippet: "", body: "",
    date: new Date(Date.now() - n * DAY).toISOString(), isUnread: false, isStarred: false, folder: "inbox", messageId: `<${n}@x>`, ...more,
  });
  await create(9, { subject: "Talk" });
  for (let n = 1; n < 6; n++) await create(n);
  await create(0, { subject: "Re: Talk", inReplyTo: "<9@x>" });

  const first = await storage.getEmails("inbox", { page: 1, limit: 2, byThread: true });
  assert.equal(first.total, 6);
  assert.deepEqual(first.emails.map(e => e.subject), ["Re: Talk", "Mail 1", "Talk"]);
  const last = await storage.getEmails("inbox", { page: 3, limit: 2, byThread: true });
  assert.deepEqual(last.emails.map(e => e.subject), ["Mail 4", "Mail 5"]);
  assert.equal((await storage.getEmails("inbox", { page: 1, limit: 2 })).total, 7);

  assert.equal(first.emails[1].repliedAt, undefined);
  const sent = await create(0, { folder: "sent", subject: "Re: Mail 1", inReplyTo: "<1@x>", messageId: undefined, sendStatus: "sending" });
  const replied = async () => (await storage.getEmails("inbox")).emails.find(e => e.subject === "Mail 1")!.repliedAt;
  assert.equal(await replied(), undefined);
  await storage.updateEmail(sent.id, { sendStatus: "sent" });
  assert.equal(await replied(), sent.date);
  await storage.deleteEmail(sent.id);
  assert.equal(await replied(), undefined);
});
