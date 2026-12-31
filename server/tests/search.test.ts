import "./tempData";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import type { InsertEmail, InsertMailAccount } from "@shared/schema";
import { markMatches, parseSearchQuery } from "@shared/search";
const { UserStorage } = await import("../storage");
const { htmlToText } = await import("../searchText");

const ME = "james@home.test";

function email(over: Partial<InsertEmail>): InsertEmail {
  return {
    sender: { name: "Shop", email: "shop@example.test" }, to: [{ name: "James", email: ME }], subject: "Hello", snippet: "",
    body: "Nothing here", date: new Date().toISOString(), isUnread: true, isStarred: false, folder: "inbox", accountEmail: ME, ...over,
  };
}

async function mailbox(emails: Record<string, Partial<InsertEmail>>) {
  const storage = new UserStorage(randomUUID());
  await storage.createAccount({
    name: "James", email: ME, protocol: "pop3", host: "h", port: 1, username: "u", password: "p", tls: false,
  } as InsertMailAccount);
  const names = new Map<string, string>();
  for (const [name, over] of Object.entries(emails)) names.set((await storage.createEmail(email(over))).id, name);
  const find = async (query: string, opts: object = { allMail: true }) =>
    (await storage.searchEmails({ query, ...opts })).map(e => names.get(e.id)).sort();
  const idOf = (name: string) => Array.from(names).find(([, n]) => n === name)![0];
  return { storage, find, idOf };
}

test("one search covers every part of an email", async () => {
  const { storage, find, idOf } = await mailbox({
    subject: { subject: "Boiler service" },
    sender: { sender: { name: "Priya Shah", email: "p.shah@plumbing.test" } },
    recipient: { to: [{ name: "Bob Jones", email: "bob@friends.test" }], folder: "sent" },
    copied: { cc: [{ name: "Carol", email: "carol@friends.test" }] },
    blind: { bcc: [{ name: "", email: "dave@friends.test" }], folder: "sent" },
    file: { attachments: [{ id: "a", filename: "Tenancy-Agreement.pdf", contentType: "application/pdf", size: 1 }] },
    body: { body: "x ".repeat(5000) + "the quarterly figures" },
    html: { body: "View in browser", bodyHtml: "<style>.zebra{}</style><p>Your park<b>ing</b> permit</p><p>caf&eacute; &pound;40</p>" },
    labelled: {},
  });
  const label = await storage.createLabel({ name: "Allotment", color: "#000" });
  await storage.addLabel(idOf("labelled"), label.id);

  assert.deepEqual(await find("boiler"), ["subject"]);
  assert.deepEqual(await find("shah"), ["sender"]);
  assert.deepEqual(await find("plumbing.test"), ["sender"]);
  assert.deepEqual(await find("bob"), ["recipient"]);
  assert.deepEqual(await find("friends.test"), ["blind", "copied", "recipient"]);
  assert.deepEqual(await find("tenancy"), ["file"]);
  assert.deepEqual(await find("quarterly"), ["body"]);
  assert.deepEqual(await find("parking"), ["html"]);
  assert.deepEqual(await find("cafe £40"), ["html"]);
  assert.deepEqual(await find("zebra"), []);
  assert.deepEqual(await find("allotment"), ["labelled"]);
});

test("words match in any order and in different parts, and quotes keep them together", async () => {
  const { find } = await mailbox({
    both: { subject: "Invoice 4471", sender: { name: "John Smith", email: "js@example.test" } },
    one: { subject: "Invoice 9" },
    phrase: { body: "Please find the final\nnotice attached" },
    apart: { body: "This notice is not final" },
  });
  assert.deepEqual(await find("smith invoice"), ["both"]);
  assert.deepEqual(await find("Smith, John"), ["both"]);
  assert.deepEqual(await find("notice final"), ["apart", "phrase"]);
  assert.deepEqual(await find('"final notice"'), ["phrase"]);
  assert.deepEqual(await find("“final notice”"), ["phrase"]);
});

test("operators look in one part only", async () => {
  const { find } = await mailbox({
    from: { sender: { name: "Alice Smith", email: "alice@example.test" } },
    mention: { body: "Alice Smith called" },
    to: { to: [{ name: "Alice", email: "alice@example.test" }], folder: "sent" },
    file: { attachments: [{ id: "a", filename: "alice.pdf", contentType: "application/pdf", size: 1 }] },
  });
  assert.deepEqual(await find('from:"alice smith"'), ["from"]);
  assert.deepEqual(await find("from: alice"), ["from"]);
  assert.deepEqual(await find("to:alice"), ["to"]);
  assert.deepEqual(await find("filename:alice"), ["file"]);
  assert.deepEqual(await find("alice has:attachment"), ["file"]);
  assert.deepEqual(await find("subject:alice"), []);
  assert.equal((await find("from:")).length, 4);
});

test("your own address only counts when you search for a whole address", async () => {
  const { find } = await mailbox({ plain: {}, mention: { body: "Hi James" } });
  assert.deepEqual(await find("james"), ["mention"]);
  assert.deepEqual(await find("home.test"), []);
  assert.deepEqual(await find(ME), ["mention", "plain"]);
  assert.deepEqual(await find("to:james"), ["mention", "plain"]);
});

test("searches what each view lists", async () => {
  const { find } = await mailbox({
    inbox: { isStarred: true }, archive: { folder: "archive" }, sent: { folder: "sent" },
    trash: { folder: "trash", isStarred: true }, spam: { folder: "spam" },
  });
  assert.deepEqual(await find("hello", { folder: "inbox" }), ["inbox"]);
  assert.deepEqual(await find("hello", { folder: "starred" }), ["inbox"]);
  assert.deepEqual(await find("hello", { folder: "all" }), ["archive", "inbox", "sent"]);
  assert.deepEqual(await find("hello", { folder: "inbox", allMail: true }), ["archive", "inbox", "sent"]);
  assert.deepEqual(await find("hello", { folder: "spam" }), ["spam"]);
  assert.deepEqual(await find("hello", { account: ME }), ["archive", "inbox", "sent"]);
});

test("results follow edits, new mail and deletions", async () => {
  const { storage, find, idOf } = await mailbox({ draft: { body: "first wording", folder: "drafts" } });
  await storage.prepareSearch();
  await storage.updateEmail(idOf("draft"), { body: "second wording" });
  assert.deepEqual(await find("first"), []);
  assert.deepEqual(await find("second"), ["draft"]);
  await storage.createEmail(email({ body: "second one" }));
  assert.equal((await find("second")).length, 2);
  await storage.deleteEmail(idOf("draft"));
  assert.equal((await find("second")).length, 1);
});

test("codes in tracking links do not match, but short references do", async () => {
  const { find } = await mailbox({
    link: { body: `Track https://parcels.test/t/JD0002-771?u=${"aZcatQ9x".repeat(6)}` },
  });
  assert.deepEqual(await find("cat"), []);
  assert.deepEqual(await find("jd0002-771"), ["link"]);
});

test("punctuation around words is ignored, however much there is", () => {
  assert.deepEqual(parseSearchQuery("(hello), world! x.y !!").terms, ["hello", "world", "x.y", "!!"]);
  const started = Date.now();
  parseSearchQuery("a" + "!".repeat(200_000) + "a");
  assert.ok(Date.now() - started < 1000);
});

test("malformed HTML is read in one pass", () => {
  const started = Date.now();
  htmlToText("<".repeat(500_000));
  htmlToText("<style>".repeat(100_000));
  htmlToText("<!--".repeat(100_000));
  htmlToText("<a ".repeat(200_000));
  assert.ok(Date.now() - started < 2000);
  assert.equal(htmlToText("İ 5 < 6 <b>x</b><!-- no -->&#8364;&bogus;").replace(/\s+/g, " "), "i̇ 5 < 6 x€&bogus;");
});

test("highlights every matching word in the original text", () => {
  const marked = (text: string, query: string) =>
    markMatches(text, parseSearchQuery(query).terms).map(p => p.match ? `[${p.text}]` : p.text).join("");
  assert.equal(marked("The Café invoice", "INVOICE cafe"), "The [Café] [invoice]");
  assert.equal(marked("ﬁnal 🎉 notice", "notice"), "ﬁnal 🎉 [notice]");
  assert.equal(marked("Hello", "zzz"), "Hello");
  assert.equal(marked("", "a"), "");
});
