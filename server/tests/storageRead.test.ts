import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { InsertEmail } from "@shared/schema";

// Storage uses ./data, so work in a throwaway folder.
const home = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "localmail-read-"));
process.chdir(dir);
after(() => {
  process.chdir(home);
  rmSync(dir, { recursive: true, force: true });
});
const { UserStorage } = await import("../storage");

const userId = randomUUID();
const file = (id: string) => join("data", "users", userId, "emails", `${id}.json`);

function email(subject: string, body: string): InsertEmail {
  return {
    sender: { name: "Sender", email: "sender@example.test" }, to: [], subject, snippet: "", body,
    date: new Date().toISOString(), isUnread: true, isStarred: false, folder: "inbox",
  } as InsertEmail;
}

const subjects = (emails: { subject: string }[]) => emails.map(e => e.subject).sort();

test("reads encrypted files, encrypts plain ones and leaves damaged ones untouched", async () => {
  const first = new UserStorage(userId);
  const kept = await first.createEmail(email("Encrypted", "naïve café ✓"));
  const plain = await first.createEmail(email("Plain", "from an old version"));
  const damaged = await first.createEmail(email("Damaged", "cut short"));
  writeFileSync(file(plain.id), JSON.stringify(plain, null, 2));
  const cut = readFileSync(file(damaged.id), "utf-8").slice(0, -7) + "\n";
  writeFileSync(file(damaged.id), cut);

  const reloaded = new UserStorage(userId);
  assert.deepEqual(subjects((await reloaded.getEmails("inbox")).emails), ["Encrypted", "Plain"]);
  assert.equal((await reloaded.getEmail(kept.id))?.body, "naïve café ✓");
  assert.match(readFileSync(file(plain.id), "utf-8"), /^[0-9a-f]{32}:[0-9a-f]+$/);
  assert.equal((await reloaded.getEmail(plain.id))?.body, "from an old version");
  assert.equal(readFileSync(file(damaged.id), "utf-8"), cut);
});

test("searching message text lets other work run and finds every match", async () => {
  const storage = new UserStorage(randomUUID());
  const filler = "<p>lorem ipsum</p>".repeat(5000);
  for (let i = 0; i < 150; i++) await storage.createEmail(email(`Message ${i}`, i % 50 === 0 ? `${filler} needle` : filler));

  let turns = 0, searching = true;
  const tick = () => { turns++; if (searching) setImmediate(tick); };
  setImmediate(tick);
  const found = await storage.searchEmails({ query: "needle", searchBody: true });
  searching = false;
  assert.deepEqual(subjects(found), ["Message 0", "Message 100", "Message 50"]);
  assert.ok(turns > 0, "nothing else ran during the search");
});
