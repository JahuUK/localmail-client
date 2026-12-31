import { test } from "node:test";
import assert from "node:assert/strict";
import { csrfProtection } from "../csrfProtection";

function allows(method: string, headers: Record<string, string>): boolean {
  let passed = false;
  const res = { status: () => res, json: () => res };
  csrfProtection({ method, headers } as any, res as any, () => { passed = true; });
  return passed;
}

test("changes are accepted only from LocalMail's own address", () => {
  const host = "192.168.1.10:5000";
  assert.ok(allows("POST", { host, origin: "http://192.168.1.10:5000" }));
  assert.ok(allows("POST", { host }), "not from a web page");
  assert.ok(allows("GET", { host, origin: "http://192.168.1.10:8096" }));
  assert.ok(allows("DELETE", { host: "127.0.0.1:5000", "x-forwarded-host": "home.example.ts.net", origin: "https://home.example.ts.net" }));
  assert.ok(allows("POST", { host: "mail.example.test:443", origin: "https://mail.example.test" }));
  assert.ok(allows("POST", { host: "localmail:5000", origin: "https://mail.example.test", "sec-fetch-site": "same-origin" }));

  for (const origin of ["http://192.168.1.10:8096", "https://evil.example", "null"]) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.ok(!allows(method, { host, origin }), `${method} ${origin}`);
  }
  assert.ok(!allows("POST", { host, origin: "http://192.168.1.10:8096", "sec-fetch-site": "same-site" }));
});
