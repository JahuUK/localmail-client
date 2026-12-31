import "./tempData";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes, randomUUID } from "crypto";
import { readFileSync, statSync } from "fs";
import https from "https";
import { wakeSnoozed } from "../snooze";
import { UserStorage } from "../storage";
import { addDevice, getDevices, getPushPublicKey, pushNewMail, pushSubscriptionSchema, removeAllDevices, removeDevice, type PushSubscription } from "../push";

function device(endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`): PushSubscription {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint, keys: { p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") } };
}

const settings = (notifyNewMail: boolean) => ({ getSettings: async () => ({ notifyNewMail }) });

test("only real push services are accepted, because the server sends requests to them", () => {
  const ok = (endpoint: string) => pushSubscriptionSchema.safeParse(device(endpoint)).success;
  assert.ok(ok("https://fcm.googleapis.com/fcm/send/abc"));
  assert.ok(ok("https://updates.push.services.mozilla.com/wpush/v2/abc"));
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/abc", "https://192.168.1.1/", "https://localhost/x", "not a url",
    "https://fcm.googleapis.com.evil.test/x", "https://fcm.googleapis.com:8443/x", "https://evil.test/fcm.googleapis.com",
    "https://fcm.googleapis.com@evil.test/x",
  ]) assert.ok(!ok(bad), bad);
  assert.ok(!pushSubscriptionSchema.safeParse({ ...device(), keys: { p256dh: "short", auth: "short" } }).success);
});

test("devices are kept in a private file, once each, and belong to the last user to sign in", () => {
  const [anna, ben] = [randomUUID(), randomUUID()];
  const phone = device();
  addDevice(anna, phone);
  addDevice(anna, phone);
  assert.equal(getDevices(anna).length, 1);
  assert.equal(statSync("data/push.json").mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync("data/push.json", "utf-8")).vapid.publicKey, getPushPublicKey());

  addDevice(ben, phone);
  assert.equal(getDevices(anna).length, 0);
  assert.equal(getDevices(ben).length, 1);
  removeDevice(anna, phone.endpoint); // not Anna's to remove
  assert.equal(getDevices(ben).length, 1);
  removeAllDevices(ben);
  assert.equal(getDevices(ben).length, 0);
});

test("a push message holds only ids and a count, and follows the setting", async () => {
  const user = randomUUID();
  addDevice(user, device());
  const sent: string[] = [];
  const send = async (_: unknown, payload: string) => { sent.push(payload); };
  const ids = Array.from({ length: 30 }, () => randomUUID());

  await pushNewMail(user, settings(false), ids, send);
  await pushNewMail(user, settings(true), [], send);
  assert.equal(sent.length, 0);

  await pushNewMail(user, settings(true), ids, send);
  assert.deepEqual(JSON.parse(sent[0]), { type: "new-mail", ids: ids.slice(-20), count: 30 });
});

test("a device is forgotten when the push service says it is gone, but not on other errors", async () => {
  const user = randomUUID();
  const [gone, down] = [device(), device()];
  addDevice(user, gone);
  addDevice(user, down);
  await pushNewMail(user, settings(true), [randomUUID()], async d => {
    throw Object.assign(new Error("failed"), { statusCode: d.endpoint === gone.endpoint ? 410 : 503 });
  });
  assert.deepEqual(getDevices(user).map(d => d.endpoint), [down.endpoint]);
});

test("notification details come from the user's own mailbox, without the message text", async () => {
  const storage = new UserStorage(randomUUID());
  const email = await storage.createEmail({
    sender: { name: "Alice", email: "alice@example.test" }, to: [], subject: "Lunch?", snippet: "secret", body: "secret",
    date: new Date().toISOString(), isUnread: true, isStarred: false, folder: "inbox", accountEmail: "dummy@example.test",
  });
  assert.deepEqual(storage.getNotificationDetails([email.id, randomUUID(), ""]), [
    { id: email.id, from: "Alice", subject: "Lunch?", account: "dummy@example.test", isWaiting: true },
  ]);
  assert.deepEqual(new UserStorage(randomUUID()).getNotificationDetails([email.id]), []);
});

test("mail back from snooze is announced, unless a reply that is announced itself brought it back", async t => {
  const storage = new UserStorage(randomUUID());
  const user = storage.getUserId();
  const phone = device();
  addDevice(user, phone);
  // Stands in for the push service, and records that it was asked
  const asked: string[] = [];
  t.mock.method(https, "request", (options: any) => {
    asked.push(options.hostname);
    throw new Error("offline");
  });
  const base = {
    sender: { name: "Alice", email: "alice@example.test" }, to: [], snippet: "", body: "", isUnread: false,
    isStarred: false, folder: "inbox", date: new Date().toISOString(),
  };
  const [due, answered] = [
    await storage.createEmail({ ...base, subject: "Lunch", messageId: "<a@x>" }),
    await storage.createEmail({ ...base, subject: "Dinner", messageId: "<b@x>" }),
  ];
  await storage.snoozeEmails([due.id], new Date(Date.now() + 1000));
  await storage.snoozeEmails([answered.id], new Date(Date.now() + 9e6));

  const reply = await storage.createEmail({ ...base, subject: "Re: Dinner", inReplyTo: "<b@x>" });
  await wakeSnoozed(storage, [reply.id]);
  assert.equal((await storage.getEmail(answered.id))!.folder, "inbox");
  assert.equal(asked.length, 0);

  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 5000 });
  await wakeSnoozed(storage);
  assert.equal((await storage.getEmail(due.id))!.folder, "inbox");
  assert.deepEqual(asked, ["fcm.googleapis.com"]);
});
