import "./tempData";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { existsSync, readdirSync, writeFileSync } from "fs";
import { join } from "path";
import { decodeAttachment, deleteAttachmentFile, getAttachmentPath, saveAttachmentsToDisk } from "../mail";

const HOSTILE = ["../../evil", "..\\..\\evil", "/tmp/evil", "..", ".", "a/../../../evil", "%2e%2e%2fevil", "evil\0.txt", ""];
const file = (name: string) => decodeAttachment({ name, size: 5, type: "", dataUrl: "data:;base64,aGVsbG8=" });

test("file names can't place an attachment outside its email's folder", () => {
  for (const name of HOSTILE) {
    const base = join("paths", randomUUID());
    const emailId = randomUUID();
    const att = file(name);
    saveAttachmentsToDisk(emailId, [att], base);
    const stored = readdirSync(".", { recursive: true, encoding: "utf-8" }).filter(p => p.includes(att.id));
    assert.equal(stored.length, 1);
    assert.ok(stored[0].startsWith(join(base, emailId) + "/"), stored[0]);
    assert.equal(getAttachmentPath(emailId, att.id, name, base), stored[0]);
    deleteAttachmentFile(emailId, att, base);
    assert.equal(existsSync(stored[0]), false);
  }
});

test("ids that are paths are refused", () => {
  writeFileSync("keep.txt", "keep");
  const att = file("a.txt");
  for (const id of ["..", "../..", "/tmp", `${randomUUID()}/..`, `../${randomUUID()}`, `${randomUUID()}\n`]) {
    assert.throws(() => saveAttachmentsToDisk(id, [att], "paths"), /Invalid email ID/);
    assert.equal(getAttachmentPath(id, att.id, "a.txt", "paths"), null);
    assert.equal(getAttachmentPath(randomUUID(), id, "keep.txt", "paths"), null);
  }
  assert.ok(existsSync("keep.txt"));
});
