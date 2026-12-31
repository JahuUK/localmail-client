import "./tempData";
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { savedPictureUrl } from "@shared/html";
import type { Email } from "@shared/schema";
import { blockTrackingPixels } from "../trackingPixels";

const { fetchPicture, isPublicAddress, network } = await import("../pictureFetch");
const { limits, pictureAddresses, picturesOf, removeAllPictures, restorePictureAddresses, startPictures } = await import("../pictures");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let requests: string[] = [];
let broken = new Set<string>();
const server = http.createServer((req, res) => {
  requests.push(req.url!);
  if (req.url === "/to-router") return void res.writeHead(302, { Location: "http://192.168.1.1/admin" }).end();
  if (req.url === "/to-name") return void res.writeHead(302, { Location: `http://router.test:${port}/x.png` }).end();
  if (req.url === "/moved") return void res.writeHead(301, { Location: "/a.png" }).end();
  if (req.url === "/page") return void res.writeHead(200, { "Content-Type": "text/html" }).end("<script>");
  if (req.url === "/none") return void res.writeHead(404).end();
  if (req.url === "/huge") {
    res.writeHead(200, { "Content-Type": "image/png" });
    const chunk = Buffer.alloc(1024 * 1024);
    res.on("error", () => {});
    const more = () => { if (!res.destroyed) res.write(chunk, () => setImmediate(more)); };
    return more();
  }
  if (broken.has(req.url!)) return void res.writeHead(503).end();
  res.writeHead(200, { "Content-Type": "application/octet-stream" }).end(PNG);
});
let port = 0;
const real = { ...network };
const emails = new Map<string, Email>();
let user = "";

before(async () => {
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
});
after(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => {
  requests = [];
  broken = new Set();
  // "sender.test" stands for a server on the internet, any other name for one at home
  Object.assign(network, {
    ports: ["", "80", "443", String(port)],
    lookup: async (host: string) => [{ address: host === "sender.test" ? "127.0.0.1" : "192.168.1.1", family: 4 }],
    isAllowed: (address: string) => address === "127.0.0.1",
  });
  user = randomUUID();
  emails.clear();
  startPictures(async (_user, id) => emails.get(id), []);
});

const at = (path: string) => `http://sender.test:${port}${path}`;
function addEmail(html: string): string {
  const id = randomUUID();
  emails.set(id, { id, subject: "x", body: "", bodyHtml: html } as Email);
  return id;
}
const stateOf = (id: string) => picturesOf(user).state(id, pictureAddresses(blockTrackingPixels(emails.get(id)!.bodyHtml!)));
async function save(id: string, reason: "arrival" | "asked" | "older" = "arrival") {
  picturesOf(user).add(id, reason);
  while (picturesOf(user).isWaiting(id)) await new Promise(done => setTimeout(done, 10));
}

test("only public addresses may be contacted", () => {
  for (const home of ["127.0.0.1", "10.0.0.5", "172.17.0.1", "192.168.1.1", "169.254.169.254", "100.100.100.100", "0.0.0.0",
    "::1", "::", "fe80::1", "fd7a:115c:a1e0::1", "::ffff:192.168.1.1", "::ffff:c0a8:101", "64:ff9b::c0a8:101", "2002:c0a8:101::", "localhost", ""]) {
    assert.equal(isPublicAddress(home), false, home);
  }
  for (const web of ["1.1.1.1", "100.63.0.1", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPublicAddress(web), true, web);
});

test("nothing at home is contacted, however it is addressed", async () => {
  const refused = (url: string) => assert.rejects(fetchPicture(url), /public internet|not supported/, url);
  await refused(`http://router.test:${port}/a.png`);
  await refused(at("/to-router"));
  await refused(at("/to-name"));
  assert.deepEqual(requests, ["/to-router", "/to-name"]);
  Object.assign(network, real);
  for (const url of ["http://127.0.0.1/a.png", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/",
    "http://192.168.1.1/", "http://localhost/", "http://93.184.216.34:22/", "ftp://a.test/x.png", "http://user:pass@1.1.1.1/"]) await refused(url);
});

test("pictures are recognised, and other things refused", async () => {
  assert.equal((await fetchPicture(at("/moved"))).type, "image/png");
  await assert.rejects(fetchPicture(at("/page")), /not a picture/);
  await assert.rejects(fetchPicture(at("/none")), /404/);
  await assert.rejects(fetchPicture(at("/huge")), /too large/);
});

test("an email's pictures are saved once, without its trackers", async () => {
  const html = `<style>.b{background:url(${at("/css.png")})}</style><img src="${at("/a.png")}"><img src="${at("/pixel")}" width="1" height="1">
    <img src="${at("/a.png#again")}"><table background="${at("/bg.png")}"></table><img srcset="${at("/set.png")} 2x"><img src="cid:x">`;
  const id = addEmail(html);
  assert.deepEqual(stateOf(id), { saving: false, total: 4, missing: 4, asked: undefined });
  await save(id);
  assert.deepEqual(requests.sort(), ["/a.png", "/bg.png", "/css.png", "/set.png"]);
  assert.equal(stateOf(id).missing, 0);
  assert.equal(picturesOf(user).find(at("/a.png"))?.type, "image/png");
  assert.equal(picturesOf(user).find(at("/pixel")), undefined);
  await save(addEmail(html));
  assert.equal(requests.length, 4);
});

test("deleting an email removes pictures that no other email has", async () => {
  const one = addEmail(`<img src="${at("/shared.png")}"><img src="${at("/one.png")}">`);
  const two = addEmail(`<img src="${at("/shared.png")}">`);
  await save(one);
  await save(two);
  picturesOf(user).forget(one);
  assert.ok(picturesOf(user).find(at("/shared.png")));
  assert.equal(picturesOf(user).find(at("/one.png")), undefined);
  picturesOf(user).forget(two);
  picturesOf(user).save();
  assert.deepEqual(readdirSync(picturesOf(user).dir), ["index.json"]);
  const dir = picturesOf(user).dir;
  removeAllPictures(user);
  assert.equal(existsSync(dir), false);
});

test("a picture that failed is offered again, until the user has asked for it", async () => {
  broken.add("/late.png");
  const id = addEmail(`<img src="${at("/late.png")}"><img src="${at("/none")}">`);
  await save(id);
  assert.equal(requests.filter(r => r === "/late.png").length, 2);
  assert.deepEqual(stateOf(id), { saving: false, total: 2, missing: 1, asked: undefined });
  broken.clear();
  await save(id, "asked");
  assert.deepEqual(stateOf(id), { saving: false, total: 2, missing: 0, asked: true });
});

test("the oldest pictures go when there are too many", async () => {
  const total = limits.total;
  limits.total = PNG.length * 2;
  try {
    const ids = ["/1", "/2", "/3"].map(p => addEmail(`<img src="${at(p)}">`));
    for (const id of ids) await save(id);
    assert.deepEqual(ids.map(id => stateOf(id).missing), [1, 0, 0]);
    const older = addEmail(`<img src="${at("/4")}">`);
    await save(older, "older");
    assert.deepEqual(ids.map(id => stateOf(id).missing), [1, 0, 0]);
  } finally {
    limits.total = total;
  }
});

test("mail that goes out has the original addresses", () => {
  const original = `https://a.test/x(1).png?a=1&b='2"`;
  const copy = savedPictureUrl(original);
  const expected = `<img src="https://a.test/x(1).png?a=1&#38;b=&#39;2&#34;">`;
  assert.equal(restorePictureAddresses(`<img src="${copy}">`), expected);
  assert.equal(restorePictureAddresses(`<img src="http://192.168.1.5:5000${copy}">`), expected);
  assert.equal(restorePictureAddresses(`<p style="background:url(&quot;${savedPictureUrl("https://a.test/b.png")}&quot;)">`), `<p style="background:url(&quot;https://a.test/b.png&quot;)">`);
  assert.equal(restorePictureAddresses("<p>no pictures</p>"), "<p>no pictures</p>");
});
