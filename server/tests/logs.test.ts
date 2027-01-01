import "./tempData";
import assert from "node:assert/strict";
import { appendFileSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import test from "node:test";
import { describeDevice } from "../clientInfo";
import { buildReport, createRedactor } from "../logReport";
import { addLog, clearLogs, recentLogs, savedLogs, startLogFiles, writeLogs } from "../logger";
import { FileSessionStore } from "../sessionStore";

const cipher = {
  encrypt: (text: string) => Buffer.from(text).toString("base64"),
  decrypt: (text: string) => Buffer.from(text, "base64").toString(),
};
const DAY = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const messages = (logs: { message: string }[]) => logs.map(l => l.message);

test("Logs: kept in encrypted files, which outlive a restart, a damaged line and 30 days", async () => {
  mkdirSync("data/logs/u1", { recursive: true });
  writeFileSync("data/logs/u1/2020-01-01.log", "\nold");
  addLog("u1", "info", "Test", "before the files were ready");
  startLogFiles(cipher);
  addLog("u1", "info", "Test", "secret subject");
  addLog("u1", "warn", "Test", "happened earlier", new Date(Date.now() - 2 * DAY));
  addLog("u2", "info", "Test", "somebody else's");
  writeLogs();

  const path = `data/logs/u1/${today()}.log`;
  assert.doesNotMatch(readFileSync(path, "utf-8"), /secret/);
  appendFileSync(path, "\ncut sho");
  addLog("u1", "info", "Test", "after the damage");
  writeLogs();

  assert.equal(readdirSync("data/logs/u1").includes("2020-01-01.log"), false);
  const all = ["happened earlier", "before the files were ready", "secret subject", "after the damage"];
  assert.deepEqual(messages(await savedLogs(["u1"], new Date(Date.now() - 3 * DAY))), all);
  assert.deepEqual(messages(await savedLogs(["u1"], new Date(Date.now() - DAY))), all.slice(1));
  clearLogs("u1");
  assert.deepEqual(recentLogs(["u1"]), []);
  assert.deepEqual(await savedLogs(["u1"], new Date(0)), []);
  assert.deepEqual(messages(recentLogs(["u1", "u2"])), ["somebody else's"]);
});

test("Sign-ins: the server remembers why one ended", () => {
  const entry = (userId: string, expiresAt: number, originalMaxAge: number | null) =>
    ({ data: { userId, device: "Chrome on Android", cookie: { originalMaxAge } }, expiresAt });
  writeFileSync("data/s.json", JSON.stringify({ old: entry("s1", 1, 30 * DAY), current: entry("s1", Date.now() + DAY, null) }));
  const store = new FileSessionStore("data/s.json");
  assert.match(store.whyEnded("old")!, /30 days/);
  assert.match(recentLogs(["s1"])[0].message, /Chrome on Android ended: not used for 30 days/);
  store.destroyForUser("s1");
  assert.match(store.whyEnded("current")!, /password was reset/);
  assert.equal(store.whyEnded("never seen"), undefined);
});

test("Sign-ins: devices are named, and made-up text is not repeated", () => {
  const webkit = "AppleWebKit/537.36 (KHTML, like Gecko)";
  assert.equal(describeDevice(`Mozilla/5.0 (Linux; Android 10; K) ${webkit} Chrome/143.0 Mobile Safari/537.36`), "Chrome on Android");
  assert.equal(describeDevice(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${webkit} Chrome/143.0 Safari/537.36 Edg/143.0`), "Edge on Windows");
  assert.equal(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1"), "Safari on iPhone");
  assert.equal(describeDevice("<script>"), "an unknown device");
});

const account = { id: "a1", name: "Home", email: "dummy.person@home.example", username: "loginname", host: "mail.home.example",
  port: 995, tls: true, protocol: "pop3", lastFetched: null, password: "hunter2",
  failure: { login: true, since: new Date().toISOString(), reason: 'The mail server rejected the username or password: "No such user loginname"' } } as any;
const user = { id: "x", username: "dummy", displayName: "Dummy Person", password: "hash" };

test("Report: private details are replaced, and the same one always by the same name", () => {
  const redact = createRedactor([account], [user]);
  assert.equal(redact("Error for Dummy.Person@home.example: mail.home.example refused loginname"),
    "Error for [account 1]: [account 1 incoming server] refused [account 1]");
  assert.equal(redact('Moved "A "quoted" subject" now'), "Moved [removed] now");
  assert.equal(redact("to friend@else.example, 100.64.0.7 and fd7a:115c::1 at pc.tail12.ts.net"),
    "to [email address 1], [network address 1] and [network address 2] at [server 1]");
  assert.equal(redact("from 100.64.0.7"), "from [network address 1]");
  assert.equal(redact("Stopped. Started version 0.9.0 (2026.12.31-62cf62d)"), "Stopped. Started version 0.9.0 (2026.12.31-62cf62d)");
});

test("Report: holds account health and leaves out what people did with their mail", () => {
  const at = new Date().toISOString();
  const report = buildReport({
    version: "1", users: [user], accounts: [account], problems: [], running: new Map(), emailCount: 3, devices: 0,
    logs: [
      { timestamp: at, level: "info", source: "Email", message: 'Starred "Private matter"' },
      { timestamp: at, level: "info", source: "Auto-fetch", message: 'Saved 1 attachment(s) for "Private matter"' },
      { timestamp: new Date(Date.now() - 5 * DAY).toISOString(), level: "info", source: "Auto-fetch", message: "Routine" },
      { timestamp: new Date(Date.now() - 5 * DAY).toISOString(), level: "error", source: "Auto-fetch", message: "Went wrong" },
    ],
  });
  assert.match(report, /Account 1: POP3 port 995/);
  assert.match(report, /rejected the username or password: No such user \[account 1\]/);
  assert.match(report, /Went wrong/);
  assert.doesNotMatch(report, /Routine|Starred|Private|hunter2|hash|home\.example|[Dd]ummy/);
});
