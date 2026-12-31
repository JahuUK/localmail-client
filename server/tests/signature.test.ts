import { test } from "node:test";
import assert from "node:assert/strict";
import { isBlankSignature, resolveSignature } from "../../client/src/lib/signature";

const accounts = [{ id: "own", signature: "<b>Own</b>" }, { id: "none", signature: "<br>" }, { id: "default" }];

test("signature: an account's own signature wins over the default", () => {
  assert.equal(resolveSignature(accounts, "own", "Default"), "<b>Own</b>");
});

test("signature: accounts without their own, and no account, use the default", () => {
  assert.equal(resolveSignature(accounts, "default", "Default"), "Default");
  assert.equal(resolveSignature(accounts, "", "Default"), "Default");
});

test("signature: an emptied signature means none, not the default", () => {
  assert.equal(resolveSignature(accounts, "none", "Default"), "");
});

test("signature: a picture on its own is not blank", () => {
  assert.equal(isBlankSignature("<div>&nbsp;<br></div>"), true);
  assert.equal(isBlankSignature('<img src="data:image/png;base64,x">'), false);
});
