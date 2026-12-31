import { test } from "node:test";
import assert from "node:assert/strict";
import { makeSnippet } from "@shared/snippet";
import { looksLikeHtml, resolveUrl } from "@shared/html";
import { blockTrackingPixels } from "../trackingPixels";
import { adaptCss, normaliseCid, parseMailto, splitLinks } from "../../client/src/lib/emailText";

const isBlocked = (img: string) => blockTrackingPixels(`<p>a</p>${img}<p>b</p>`).count === 1;

test("tracking pixels are removed", () => {
  for (const img of [
    '<img src="https://x.test/a" width="1" height="1">',
    "<img src='https://x.test/a' width=1 height=1 alt=''/>",
    '<img src="https://x.test/a" style="width:1px;height:1px">',
    '<img src="https://x.test/a" style="border:0; height: 0 !important; width: 0px">',
    '<img src="https://x.test/a" style="display:none">',
    '<img src="https://x.test/wf/open?upn=1">',
    '<img alt="a > b" src="https://x.test/a" width="1" height="1">',
    '<img src="https://x.us1.list-manage.com/track/open.php?u=1" height="1">',
    '<img src="https://track.customer.io/e/o/abc">',
    '<img src="https://abc.r.eu-west-1.awstrack.me/I0/0102/x=1" alt="logo">',
    '<img src="https://x.test/a" height="1">',
    '<img src="https://x.test/a" width="2" height="2">',
    '<img src="https://x.test/a" style="width:0.1em;height:0.1em">',
    '<img src="https://x.test/a" style="opacity:0">',
    '<img src="https://x.test/a" style="max-height:0">',
    '<img class="x" src="https://x.test/a" style="display:none">',
    '<style>.x{width:1px;height:1px}</style><img class="x" src="https://x.test/a">',
    '<div style="display:none"><table><tr><td><img src="https://x.test/a"></table></div>',
    '<image src="https://x.test/a" width="1" height="1">',
    '<img/src="https://x.test/a"/width="1"/height="1">',
    '<table background="https://x.test/a" width="1" height="1"></table>',
    '<div style="background:url(https://x.test/a);width:1px;height:1px"></div>',
    '<video poster="https://x.test/a" width="1" height="1"></video>',
    '<style>@media print{#_t{background-image:url("https://x.emltrk.com/x?p")}}</style>',
  ]) assert.ok(isBlocked(img), img);
});

test("real pictures are not mistaken for tracking pixels", () => {
  for (const img of [
    '<img src="https://x.test/portrait.jpg" width="100" height="150">',
    '<img src="https://x.test/product.png">',
    '<img src="https://x.test/chart.gif">',
    '<img src="https://image.s7.exacttarget.com/lib/hero.jpg">',
    '<img src="https://mcusercontent.com/gallery.png" width="100%" height="1">',
    '<img src="https://files.constantcontact.ctct.net/logo.png" width="180">',
    '<img src="https://x.test/open/hero.png" width="600">',
    '<img src="https://x.test/track/map.png" alt="Where your parcel is">',
    '<style>@media (max-width:600px){.mobile-only{display:block !important}}</style><img class="mobile-only" src="https://x.test/m.png" style="display:none">',
    '<style>.m{display:none} @media (max-width:600px){ .m{display:block} }</style><div class="m"><img src="https://x.test/m.png"></div>',
    '<style>@media all{.desktop{color:red}} .outer .x{width:1px;height:1px}</style><img class="x desktop" src="https://x.test/m.png">',
    '<div style="font-size:0;max-height:100px"><img src="https://x.test/m.png" style="opacity:1;max-width:100%"></div>',
    '<table background="https://x.test/bg.jpg" width="600" height="1"></table>',
  ]) assert.ok(!isBlocked(img), img);
  assert.equal(blockTrackingPixels('<img src="a" width="1" height="1">x').html, "x");
});

test("links and pictures get a full address", () => {
  assert.equal(resolveUrl("www.shop.test/a"), "https://www.shop.test/a");
  assert.equal(resolveUrl("shop.com"), "https://shop.com");
  assert.equal(resolveUrl("//cdn.test/a.png"), "https://cdn.test/a.png");
  assert.equal(resolveUrl(" https://a.test/\r\nb "), "https://a.test/b");
  assert.equal(resolveUrl("page.html", "https://a.test/news/"), "https://a.test/news/page.html");
  assert.equal(resolveUrl("www.b.test", "https://a.test/news/"), "https://www.b.test");
  assert.equal(resolveUrl("shop.com:8080/a"), "https://shop.com:8080/a");
  for (const same of ["mailto:a@b.test", "tel:+44123", "#top", "data:image/png;base64,AA=="]) assert.equal(resolveUrl(same), same);
  assert.equal(resolveUrl("http://a..test/img/../logo..png?r=1..5"), "http://a.test/img/../logo.png?r=1..5");
  // Would otherwise lead into LocalMail itself
  for (const lost of ["page.html", "logo.png", "/api/emails", "images/logo.png", ""]) assert.equal(resolveUrl(lost), "");
});

test("addresses in plain text become links, without the punctuation around them", () => {
  const links = (text: string) => splitLinks(text).filter(p => p.href).map(p => p.href);
  assert.deepEqual(links("See https://a.test/x?y=1&z=2. Or (www.b.test/q), or <https://c.test/>."),
    ["https://a.test/x?y=1&z=2", "https://www.b.test/q", "https://c.test/"]);
  assert.deepEqual(links("https://en.wikipedia.org/wiki/Mail_(disambiguation) by bob.smith@d.test, thanks"),
    ["https://en.wikipedia.org/wiki/Mail_(disambiguation)", "mailto:bob.smith@d.test"]);
  const text = "a https://a.test b\nc@d.test!";
  assert.equal(splitLinks(text).map(p => p.text).join(""), text);
});

test("plain text with addresses in brackets is not taken for HTML", () => {
  assert.equal(looksLikeHtml("Reset it at <https://a.test/x> or write to <bob@a.test>"), false);
  assert.equal(looksLikeHtml("if a <b and c> d"), false);
  assert.equal(looksLikeHtml("Hello<br>there"), true);
  assert.equal(looksLikeHtml('<a href="https://a.test">x</a>'), true);
});

test("sender's CSS is adapted, and otherwise left alone", () => {
  const same = (url: string) => url;
  assert.equal(adaptCss("<!-- p.MsoNormal {margin:0} -->", same).trim(), "p.MsoNormal {margin:0}");
  assert.ok(!adaptCss("<<!--!-- a{} </style><script> --!>", same).includes("<"));
  assert.equal(adaptCss("a{min-height:100vh;color:red}", same), "a{;color:red}");
  assert.equal(adaptCss("a{line-height:20px;height:40px}", same), "a{line-height:20px;height:40px}");
  assert.equal(adaptCss("background:url( 'cid:x' ) no-repeat", () => "/p"), 'background:url("/p") no-repeat');
  assert.match(adaptCss("@media (prefers-color-scheme: dark){a{color:#fff}}", same), /max-width:0px/);
});

test("content ids match however they are written", () => {
  for (const cid of ["cid:Logo%40Mail", "<logo@mail>", "CID:logo@mail"]) assert.equal(normaliseCid(cid), "logo@mail");
});

test("mailto links fill in a new message", () => {
  assert.deepEqual(parseMailto("mailto:a@b.test?subject=Hi%20there&body=1%0D%0A2&cc=c@d.test"),
    { to: "a@b.test", cc: "c@d.test", bcc: "", subject: "Hi there", body: "1\r\n2" });
  assert.equal(parseMailto("mailto:a@b.test").to, "a@b.test");
});

test("previews skip picture and link addresses", () => {
  assert.equal(makeSnippet("[https://a.test/logo.png]\n\nWinter  sale [https://a.test/x] now on"), "Winter sale now on");
  assert.equal(makeSnippet("Hello [https://a.test/cut-off-by-an-old-vers"), "Hello");
  assert.equal(makeSnippet("Meet [Bob] at 5"), "Meet [Bob] at 5");
});

test("previews skip a sender's styles at the start", () => {
  assert.equal(makeSnippet("\n96\n\ntd, th, div, p, a {font-family: Arial;}\n@media (max-width: 600px) { .a { width: 100% } }\nYour order is ready"), "Your order is ready");
  assert.equal(makeSnippet("96 people came to the show"), "96 people came to the show");
  assert.equal(makeSnippet("Use the tag {name: x} here"), "Use the tag {name: x} here");
});

test("removing trackers leaves the rest of the message exactly as it was", () => {
  const rest = `<P Class=a>1 &lt; 2 &amp caf&eacute;<br/>é\r\n<b><i>x</b></i><td style='background:none;color:"red"'>`;
  const { html, count, pictures } = blockTrackingPixels(`${rest}<img src="https://x.test/a" width=1 height=1>${rest}`);
  assert.equal(html, rest + rest);
  assert.equal(count, 1);
  assert.deepEqual(pictures, []);
  assert.deepEqual(blockTrackingPixels(`<img src="https://x.test/hero.jpg">`).pictures, ["https://x.test/hero.jpg"]);
  assert.equal(blockTrackingPixels("<div>".repeat(20000)).count, 0);
});
