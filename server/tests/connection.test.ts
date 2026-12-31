import assert from "node:assert/strict";
import test from "node:test";
import { getConnection, judgeResponse, onRecovery, probeConnection, setConnection, trackedFetch } from "../../client/src/lib/connection";

test("a proxy's error page means LocalMail can't be reached", () => {
  assert.equal(judgeResponse(502, "text/html"), "unreachable");
  assert.equal(judgeResponse(404, "text/plain; charset=utf-8"), "unreachable");
  assert.equal(judgeResponse(503, null), "unreachable");
});

test("LocalMail's own errors don't look like a lost connection", () => {
  assert.equal(judgeResponse(404, "application/json; charset=utf-8"), "ok");
  assert.equal(judgeResponse(502, "application/json; charset=utf-8"), "ok");
  assert.equal(judgeResponse(500, "application/json"), "ok");
  assert.equal(judgeResponse(401, "application/json"), "signed-out");
});

/** Requests hang until the returned function brings the network back, like after a switch of VPN. */
function hangingNetwork(t: test.TestContext) {
  let isUp = false;
  t.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => isUp
    ? Promise.resolve(Response.json({}))
    : new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
  return () => { isUp = true; };
}

test("a hanging request is dropped, and the page catches up once LocalMail answers", async t => {
  const restoreNetwork = hangingNetwork(t);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  let recoveries = 0;
  t.after(onRecovery(() => { recoveries++; }));

  const list = assert.rejects(trackedFetch("/api/emails?folder=inbox"), /did not answer/);
  const check = assert.rejects(trackedFetch("/api/accounts/1/fetch", { method: "POST" }), /did not answer/);
  t.mock.timers.tick(8_000); // slow, so it asks whether LocalMail is there
  t.mock.timers.tick(5_000); // no answer to that either
  await Promise.all([list, check]);
  assert.equal(getConnection(), "unreachable");
  assert.equal(recoveries, 0);

  restoreNetwork();
  await probeConnection();
  assert.equal(getConnection(), "ok");
  assert.equal(recoveries, 1);
});

test("sending is never cut short, as the message may already be on its way", async t => {
  hangingNetwork(t);
  t.after(() => setConnection("ok"));
  let isSettled = false;
  trackedFetch("/api/emails/send", { method: "POST" }).catch(() => {}).finally(() => { isSettled = true; });
  setConnection("unreachable");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(isSettled, false);
});
