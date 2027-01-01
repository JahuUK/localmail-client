import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { Worker } from "worker_threads";
import type { MailAccount } from "@shared/schema";
import { fetchImapEmails, fetchPop3Emails, testIncomingConnection } from "../mail";
import { parseEmailInWorker } from "../workerPool";
import { message, startImap, startImapMailbox, startPop3 } from "./fakeServers";

const QUICK = { inactivityTimeoutMs: 300 };

function account(protocol: "pop3" | "imap", port: number): MailAccount {
  return {
    id: randomUUID(), name: "Dummy", email: "dummy@example.test", protocol,
    host: "127.0.0.1", port, username: "dummy", password: "dummy", tls: false, lastFetched: null,
  } as MailAccount;
}

const subjects = (r: { messages: { email: { subject: string } }[] }) => r.messages.map(m => m.email.subject);

test("POP3: downloads new messages once", async t => {
  const server = await startPop3([message(1), message(2)]);
  t.after(server.close);
  const acct = account("pop3", server.port);
  assert.deepEqual(subjects(await fetchPop3Emails(acct, undefined, QUICK)), ["Message 1", "Message 2"]);
  assert.deepEqual(subjects(await fetchPop3Emails(acct, undefined, QUICK)), []);
  assert.deepEqual(server.retrieved, [1, 2]);
});

test("POP3: dots and characters arrive as they were sent", async t => {
  const html = `<img src=3D"http://a.example=\r\n..test/x=\r\n..png"> \u00a3`; // as a server sends it, with the dots doubled
  const raw = message(1, html).replace("\r\n\r\n", "\r\nContent-Type: text/html; charset=iso-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n");
  const server = await startPop3([raw]);
  t.after(server.close);
  server.onCommand = (line, socket) => line.startsWith("RETR") && socket.write(Buffer.from(`+OK\r\n${raw}\r\n.\r\n`, "latin1"));
  const { messages } = await fetchPop3Emails(account("pop3", server.port), undefined, QUICK);
  assert.equal(messages[0].email.bodyHtml?.trim(), '<img src="http://a.example.test/x.png"> \u00a3');
});

test("POP3: an empty mailbox is not an error", async t => {
  const server = await startPop3([]);
  t.after(server.close);
  assert.deepEqual(await fetchPop3Emails(account("pop3", server.port), undefined, QUICK),
    { messages: [], interrupted: undefined, more: false, onServer: 0, warnings: [] });
});

for (const stage of ["CONNECT", "USER", "PASS", "UIDL", "RETR"]) {
  test(`POP3: a server that goes silent at ${stage} times out, and the next check works`, async t => {
    const server = await startPop3([message(1)]);
    t.after(server.close);
    const acct = account("pop3", server.port);
    server.onCommand = line => line.startsWith(stage);
    await assert.rejects(fetchPop3Emails(acct, undefined, QUICK), /stopped responding/);
    server.onCommand = undefined;
    assert.deepEqual(subjects(await fetchPop3Emails(acct, undefined, QUICK)), ["Message 1"]);
  });
}

test("POP3: a server that closes mid-command is reported", async t => {
  const server = await startPop3([message(1)]);
  t.after(server.close);
  server.onCommand = (line, socket) => line.startsWith("RETR") && (socket.end(), true);
  await assert.rejects(fetchPop3Emails(account("pop3", server.port), undefined, QUICK), /closed the connection/);
});

test("POP3: a connection reset mid-message is reported and does not crash the process", async t => {
  const server = await startPop3([message(1)]);
  t.after(server.close);
  server.onCommand = (line, socket) => {
    if (!line.startsWith("RETR")) return false;
    socket.write("+OK\r\nFrom: partial");
    setTimeout(() => socket.resetAndDestroy(), 30);
    return true;
  };
  await assert.rejects(fetchPop3Emails(account("pop3", server.port), undefined, QUICK), /ECONNRESET/);
});

test("POP3: a failure part-way keeps what arrived and retries the rest", async t => {
  const server = await startPop3([message(1), message(2), message(3)]);
  t.after(server.close);
  const acct = account("pop3", server.port);
  server.onCommand = line => line === "RETR 2";
  const first = await fetchPop3Emails(acct, undefined, QUICK);
  assert.deepEqual(subjects(first), ["Message 1"]);
  assert.match(first.interrupted!, /stopped responding/);
  server.onCommand = undefined;
  assert.deepEqual(subjects(await fetchPop3Emails(acct, undefined, QUICK)), ["Message 2", "Message 3"]);
});

test("POP3: a session that trickles forever hits the overall limit", async t => {
  const server = await startPop3([message(1)]);
  t.after(server.close);
  server.onCommand = (line, socket) => {
    if (!line.startsWith("RETR")) return false;
    socket.write("+OK\r\n");
    const timer = setInterval(() => socket.write("x"), 50);
    socket.on("close", () => clearInterval(timer));
    return true;
  };
  await assert.rejects(
    fetchPop3Emails(account("pop3", server.port), undefined, { ...QUICK, sessionTimeoutMs: 800 }), /exceeded/);
});

test("POP3: the end of a message is found wherever the packets split", async t => {
  // "end.\r\n" checks that a line ending in a dot is not taken for the terminator.
  const source = message(1, "first end.\r\nsecond line");
  const reply = `${source}\r\n.\r\n`;
  const cuts = [1, 2, 3, 4, 5].map(n => reply.length - n);
  cuts.push(reply.indexOf("end.\r\n") + 3);
  await Promise.all(cuts.map(async cut => {
    const server = await startPop3([source]);
    t.after(server.close);
    server.onCommand = (line, socket) => {
      if (!line.startsWith("RETR")) return false;
      socket.write(`+OK\r\n${reply.slice(0, cut)}`);
      // The dot case needs ".\r\n" to arrive as a packet of its own.
      const rest = reply.slice(cut);
      const parts = rest.startsWith(".\r\nsecond") ? [rest.slice(0, 3), rest.slice(3)] : [rest];
      parts.forEach((part, i) => setTimeout(() => socket.write(part), 40 * (i + 1)));
      return true;
    };
    const { messages, interrupted } = await fetchPop3Emails(account("pop3", server.port), undefined, { inactivityTimeoutMs: 2000 });
    assert.equal(interrupted, undefined, `cut at ${cut}`);
    assert.match(messages[0].email.body, /first end\.\r?\nsecond line/, `cut at ${cut}`);
  }));
});

test("POP3: a rejected password is reported as the server worded it", async t => {
  const server = await startPop3([]);
  t.after(server.close);
  server.onCommand = (line, socket) => line.startsWith("PASS") && (socket.write("-ERR bad login\r\n"), true);
  await assert.rejects(fetchPop3Emails(account("pop3", server.port), undefined, QUICK), /bad login/);
});

test("POP3: falls back to LIST when UIDL is not supported", async t => {
  const server = await startPop3([message(1)]);
  t.after(server.close);
  server.onCommand = (line, socket) => line.startsWith("UIDL") && (socket.write("-ERR unknown\r\n"), true);
  assert.deepEqual(subjects(await fetchPop3Emails(account("pop3", server.port), undefined, QUICK)), ["Message 1"]);
});

test("POP3: the connection test still counts messages", async t => {
  const server = await startPop3([message(1), message(2)]);
  t.after(server.close);
  const result = await testIncomingConnection(account("pop3", server.port) as any);
  assert.deepEqual(result, { success: true, message: "POP3 connection successful. 2 message(s) on server." });
});

test("POP3: a message that can't be read is reported and tried again, then given up on", async t => {
  const server = await startPop3([message(1), message(2)]);
  t.after(server.close);
  const acct = account("pop3", server.port);
  const original = Worker.prototype.postMessage;
  t.after(() => { Worker.prototype.postMessage = original; });
  Worker.prototype.postMessage = function () { this.terminate(); };
  const levels = async () => (await fetchPop3Emails(acct, undefined, QUICK)).warnings.map(w => w.level);
  assert.deepEqual(await levels(), ["warn"]);
  assert.deepEqual(await levels(), []);
  assert.deepEqual(await levels(), ["error"]);
  assert.deepEqual(server.retrieved, [1, 2, 1, 2, 1, 2]);
  assert.deepEqual(await levels(), []);
  assert.equal(server.retrieved.length, 6, "it is left alone from now on");
});

test("POP3: an unreadable message arrives once it can be read", async t => {
  const server = await startPop3([message(1)]);
  t.after(server.close);
  const acct = account("pop3", server.port);
  const original = Worker.prototype.postMessage;
  t.after(() => { Worker.prototype.postMessage = original; });
  Worker.prototype.postMessage = function () { this.terminate(); };
  assert.deepEqual(subjects(await fetchPop3Emails(acct, undefined, QUICK)), []);
  Worker.prototype.postMessage = original;
  assert.deepEqual(subjects(await fetchPop3Emails(acct, undefined, QUICK)), ["Message 1"]);
});

test("POP3: a message the server refuses is reported once, and the rest arrive", async t => {
  const server = await startPop3([message(1), message(2)]);
  t.after(server.close);
  server.onCommand = (line, socket) => line === "RETR 1" && socket.write("-ERR not today\r\n");
  const acct = account("pop3", server.port);
  const first = await fetchPop3Emails(acct, undefined, QUICK);
  assert.deepEqual(subjects(first), ["Message 2"]);
  assert.match(first.warnings[0].text, /1 email\(s\) could not be downloaded.*not today/);
  assert.deepEqual((await fetchPop3Emails(acct, undefined, QUICK)).warnings, []);
});

const DAY = 86_400_000;
/** Messages 1 to `count`, one a minute, the last of them now. Older than `oldest` came long ago. */
function mailbox(count: number, oldest = 1): string[] {
  return Array.from({ length: count }, (_, i) => {
    const arrived = new Date(Date.now() - (count - i) * 60_000 - (i + 1 < oldest ? 30 * DAY : 0));
    return `Received: from a by b (c; d)\r\n\tfor <x@example.test>; ${arrived.toUTCString()}\r\n${message(i + 1)}`;
  });
}
/** Serves the headers, which the plain fake server does not. */
const withTop = (server: import("./fakeServers").FakePop3, messages: string[]) => {
  server.onCommand = (line, socket) => {
    const num = /^TOP (\d+) 0/.exec(line)?.[1];
    return num ? socket.write(`+OK\r\n${messages[Number(num) - 1].split("\r\n\r\n")[0]}\r\n\r\n.\r\n`) : false;
  };
};
const numbers = (r: { messages: { email: { subject: string } }[] }) => subjects(r).map(s => Number(s.split(" ")[1]));
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const checkedAt = (daysAgo: number) => ({ lastFetched: new Date(Date.now() - daysAgo * DAY).toISOString() });

test("POP3: after an outage, everything since the last check is collected, in rounds", async t => {
  const mail = mailbox(300, 121);
  const server = await startPop3(mail);
  t.after(server.close);
  withTop(server, mail);
  const acct = { ...account("pop3", server.port), ...checkedAt(5) };
  const first = await fetchPop3Emails(acct, undefined, QUICK);
  assert.deepEqual([numbers(first), first.more], [range(121, 220), true]);
  assert.match(first.warnings[0].text, /found 130 more/);
  const second = await fetchPop3Emails(acct, undefined, QUICK);
  assert.deepEqual([numbers(second), second.more], [range(221, 300), false]);
  assert.deepEqual(numbers(await fetchPop3Emails(acct, undefined, QUICK)), []);
});

test("POP3: a connection that drops during a backlog leaves nothing behind", async t => {
  const mail = mailbox(90);
  const server = await startPop3(mail);
  t.after(server.close);
  withTop(server, mail);
  const top = server.onCommand!;
  let isDown = true;
  server.onCommand = (line, socket) => (isDown && line === "RETR 31" ? (socket.destroy(), true) : top(line, socket));
  const acct = { ...account("pop3", server.port), ...checkedAt(5) };
  const first = await fetchPop3Emails(acct, undefined, QUICK);
  assert.deepEqual(numbers(first), range(1, 30));
  assert.ok(first.interrupted);
  isDown = false;
  assert.deepEqual(numbers(await fetchPop3Emails(acct, undefined, QUICK)), range(31, 90));
});

test("POP3: after a restart, known mail ends the search", async t => {
  const mail = mailbox(200);
  const server = await startPop3(mail);
  t.after(server.close);
  withTop(server, mail);
  let tops = 0;
  const top = server.onCommand!;
  server.onCommand = (line, socket) => { if (line.startsWith("TOP")) tops++; return top(line, socket); };
  const known = new Set(range(1, 200).map(n => `<m${n}@example.test>`));
  assert.deepEqual(numbers(await fetchPop3Emails({ ...account("pop3", server.port), ...checkedAt(5) }, known, QUICK)), []);
  assert.equal(tops, 10);
});

test("POP3: a new account gets only the newest, and a server without headers is reported", async t => {
  const mail = mailbox(60);
  const server = await startPop3(mail);
  t.after(server.close);
  assert.deepEqual(numbers(await fetchPop3Emails(account("pop3", server.port), undefined, QUICK)), range(11, 60));
  server.onCommand = (line, socket) => line.startsWith("TOP") && socket.write("-ERR unknown command\r\n");
  const result = await fetchPop3Emails({ ...account("pop3", server.port), ...checkedAt(5) }, undefined, QUICK);
  assert.deepEqual(numbers(result), range(11, 60));
  assert.match(result.warnings[0].text, /may be missing.*unknown command/);
});

test("IMAP: after an outage, everything since the last check is collected, in rounds", async t => {
  const raw = range(1, 200).map(n => message(n));
  const server = await startImapMailbox(raw.map((text, i) => ({ text, arrived: new Date(Date.now() - (i < 40 ? 30 : 2) * DAY) })));
  t.after(server.close);
  const acct = { ...account("imap", server.port), ...checkedAt(5) };
  const known = new Set(["<other@example.test>"]);
  const first = await fetchImapEmails(acct, known);
  assert.deepEqual([numbers(first), first.more], [range(41, 140), true]);
  numbers(first).forEach(n => known.add(`<m${n}@example.test>`));
  const second = await fetchImapEmails(acct, known);
  assert.deepEqual([numbers(second), second.more], [range(141, 200), false]);
});

test("IMAP: downloads messages", async t => {
  const server = await startImap();
  t.after(server.close);
  const { messages } = await fetchImapEmails(account("imap", server.port));
  assert.deepEqual(subjects({ messages }), ["Message 1"]);
});

for (const [name, drop] of [
  ["reset", (s: import("net").Socket) => { s.resetAndDestroy(); }],
  ["closed", (s: import("net").Socket) => { s.end(); }],
] as const) {
  test(`IMAP: a connection ${name} during a fetch is reported and does not crash the process`, async t => {
    const server = await startImap(drop);
    t.after(server.close);
    await assert.rejects(fetchImapEmails(account("imap", server.port)));
  });
}

test("Parser: a worker that dies fails its message, and the next one parses", async () => {
  const original = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function () { this.terminate(); };
  try {
    await assert.rejects(parseEmailInWorker(Buffer.from(message(1))), /stopped unexpectedly/);
  } finally {
    Worker.prototype.postMessage = original;
  }
  for (const n of [1, 2]) {
    assert.equal((await parseEmailInWorker(Buffer.from(message(n)))).email.subject, `Message ${n}`);
  }
});

test("Parser: received mail keeps who was copied in", async () => {
  const raw = "From: a@x.test\r\nTo: b@x.test\r\nCc: Carol <c@x.test>, d@x.test\r\nSubject: s\r\n\r\nhi\r\n";
  const { email: parsed } = await parseEmailInWorker(Buffer.from(raw));
  assert.deepEqual(parsed.cc, [{ name: "Carol", email: "c@x.test" }, { name: "d@x.test", email: "d@x.test" }]);
  assert.deepEqual(parsed.to, [{ name: "b@x.test", email: "b@x.test" }]);
});
