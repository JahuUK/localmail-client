import { test } from "node:test";
import assert from "node:assert/strict";
import net from "net";
import type { MailAccount } from "@shared/schema";
import { describeFailure, findCollectionProblem, nextFailure } from "../collection";
import { fetchImapEmails, fetchPop3Emails } from "../mail";
import { startPop3 } from "./fakeServers";

const MIN = 60_000;
const NOW = Date.parse("2026-12-31T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString();

function account(changes: Partial<MailAccount> = {}): MailAccount {
  return {
    id: "a1", name: "Dummy", email: "dummy@example.test", protocol: "pop3", host: "127.0.0.1", port: 1,
    username: "dummy", password: "dummy", tls: false, autoFetchEnabled: true, autoFetchInterval: 30,
    lastFetched: ago(10), ...changes,
  };
}
const kind = (changes: Partial<MailAccount>, scheduledMinutesAgo = 600) =>
  findCollectionProblem(account(changes), NOW - scheduledMinutesAgo * MIN, undefined, NOW)?.kind;
const failure = (login: boolean) => ({ since: ago(5), reason: "Nope", login });

async function errorFrom(run: Promise<unknown>): Promise<any> {
  try { await run; } catch (err) { return err; }
  assert.fail("expected an error");
}

test("Collection: an account on schedule raises nothing", () => {
  assert.equal(kind({}), undefined);
  assert.equal(kind({ lastFetched: ago(64) }), undefined);
});

test("Collection: a rejected login is reported at once", () => {
  assert.equal(kind({ failure: failure(true) }), "login");
});

test("Collection: other failures are reported once two checks have been missed", () => {
  assert.equal(kind({ failure: failure(false), lastFetched: ago(31) }), undefined);
  assert.equal(kind({ failure: failure(false), lastFetched: ago(66) }), "failed");
  assert.equal(kind({ failure: failure(false), lastFetched: ago(66), autoFetchInterval: 60 }), undefined);
});

test("Collection: checks that silently never finish are reported", () => {
  const stuck = findCollectionProblem(account({ lastFetched: ago(300) }), NOW - 600 * MIN, NOW - 270 * MIN, NOW);
  assert.equal(stuck?.kind, "missed");
  assert.equal(stuck?.checkingSince, ago(270));
});

test("Collection: after a restart, an old last check is not a missed one until a check was due", () => {
  assert.equal(kind({ lastFetched: ago(5000) }, 34), undefined);
  assert.equal(kind({ lastFetched: ago(5000) }, 36), "missed");
  assert.equal(kind({ lastFetched: null }, 1), undefined);
  assert.equal(kind({ lastFetched: ago(5000), failure: failure(false) }, 1), "failed", "a known failure survives the restart");
});

test("Collection: an account with automatic checks off raises nothing", () => {
  assert.equal(kind({ autoFetchEnabled: false, failure: failure(true), lastFetched: ago(5000) }), undefined);
});

test("Collection: repeated failures keep the time the trouble began", () => {
  const first = nextFailure(undefined, new Error("one"), NOW - 60 * MIN);
  assert.deepEqual(nextFailure(first, new Error("two"), NOW), { since: ago(60), reason: "two", login: false });
});

for (const [reply, login] of [
  ["-ERR [AUTH] Invalid credentials", true],
  ["-ERR [IN-USE] Mailbox locked by another session", false],
  ["-ERR [SYS/TEMP] Try later", false],
] as const) {
  test(`Collection: POP3 "${reply}" is ${login ? "a rejected" : "not a rejected"} login`, async t => {
    const server = await startPop3([]);
    t.after(server.close);
    server.onCommand = (line, socket) => line.startsWith("PASS") && (socket.write(`${reply}\r\n`), true);
    const result = describeFailure(await errorFrom(fetchPop3Emails(account({ port: server.port }))));
    assert.equal(result.login, login);
    assert.match(result.reason, new RegExp(reply.split("] ")[1]));
    assert.doesNotMatch(result.reason, /PASS/);
  });
}

test("Collection: a refused connection is not a rejected login", async t => {
  const server = await startPop3([]);
  await server.close();
  const result = describeFailure(await errorFrom(fetchPop3Emails(account({ port: server.port }))));
  assert.deepEqual(result, { login: false, reason: "The mail server refused the connection." });
});

for (const [code, login] of [["AUTHENTICATIONFAILED", true], ["UNAVAILABLE", false]] as const) {
  test(`Collection: IMAP ${code} is ${login ? "a rejected" : "not a rejected"} login`, async t => {
    const server = net.createServer(socket => {
      socket.on("error", () => {});
      socket.write("* OK [CAPABILITY IMAP4rev1] ready\r\n");
      socket.on("data", data => {
        for (const line of data.toString().split("\r\n").filter(Boolean)) {
          const [tag, cmd] = line.split(" ");
          if (/CAPABILITY/i.test(cmd)) socket.write("* CAPABILITY IMAP4rev1\r\n");
          socket.write(/LOGIN/i.test(cmd) ? `${tag} NO [${code}] Sorry about that\r\n` : `${tag} OK done\r\n`);
        }
      });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const port = (server.address() as net.AddressInfo).port;
    const result = describeFailure(await errorFrom(fetchImapEmails(account({ protocol: "imap", port }))));
    assert.equal(result.login, login);
    assert.match(result.reason, /Sorry about that/);
  });
}
