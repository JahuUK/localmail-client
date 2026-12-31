import assert from "node:assert/strict";
import test from "node:test";
import { judgeResponse } from "../../client/src/lib/connection";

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
