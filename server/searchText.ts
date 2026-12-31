import type { Email } from "@shared/schema";
import { fold, type SearchQuery } from "@shared/search";

/** The searchable words of one email. Kept in memory only, because emails are encrypted on disk. */
export interface SearchText {
  from: string;
  recipients: { email: string; text: string }[];
  subject: string;
  files: string;
  /** Bytes, as these take half the memory of a string and are quicker to search. */
  body: Buffer;
}

const INLINE_TAGS = new Set([
  "a", "abbr", "b", "big", "code", "del", "em", "font", "i", "ins", "mark", "s", "small", "span", "strong", "sub", "sup", "u", "wbr",
]);

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", pound: "£", euro: "€", yen: "¥", cent: "¢",
  copy: "©", reg: "®", trade: "™", hellip: "…", ndash: "–", mdash: "—", lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"',
  szlig: "ß", aelig: "æ", oslash: "ø", shy: "", zwnj: "", zwj: "",
};

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,10}));/gi, (whole, decimal, hex, name) => {
    if (name) {
      const accented = /^([a-z])(?:acute|grave|circ|uml|tilde|cedil|ring|caron)$/i.exec(name);
      return accented ? accented[1] : ENTITIES[name.toLowerCase()] ?? whole;
    }
    const code = decimal ? parseInt(decimal, 10) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/**
 * The text a reader sees in an HTML email, in lower case. Reads forward once, so a malformed
 * email cannot make it slow the way a pattern over the whole text could.
 */
export function htmlToText(source: string): string {
  const html = source.toLowerCase();
  let text = "";
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) break;
    text += html.slice(at, open);
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      if (end === -1) return decodeEntities(text);
      at = end + 3;
      continue;
    }
    const tag = /^<\/?([a-z][a-z0-9:]*)/.exec(html.slice(open, open + 30))?.[1];
    if (!tag && html[open + 1] !== "!" && html[open + 1] !== "?") {
      text += "<";
      at = open + 1;
      continue;
    }
    const close = html.indexOf(">", open);
    if (close === -1) return decodeEntities(text);
    at = close + 1;
    if ((tag === "style" || tag === "script") && html[open + 1] !== "/") {
      const end = html.indexOf(`</${tag}`, at);
      if (end === -1) return decodeEntities(text);
      at = end;
    }
    if (!tag || !INLINE_TAGS.has(tag)) text += " ";
  }
  return decodeEntities(text + html.slice(at));
}

/** Drops the long random codes in tracking links, which would match almost any short word. */
function dropLinkCodes(text: string): string {
  return text.replace(/https?:\/\/[^\s<>"]+/g, link => link.replace(/[a-z0-9_%=+~]{32,}/g, ""));
}

const addressText = (a?: { name: string; email: string }) => `${fold(a?.name || "")}\n${fold(a?.email || "")}`;

export function toSearchText(email: Email): SearchText {
  const plain = email.body || "";
  // Drafts and sent mail keep the editor's HTML in the body
  const isHtml = /<(?:p|div|br|span|table|html|body|ul|ol|li|b|i|u|a|strong|em|h[1-6]|blockquote|img)\b[^<>]*>/i.test(plain);
  let body = dropLinkCodes(fold(isHtml ? htmlToText(plain) : plain));
  if (email.bodyHtml && email.bodyHtml !== plain) {
    // Usually the same words again, but some senders put only "view in browser" in the plain version
    const visible = dropLinkCodes(fold(htmlToText(email.bodyHtml)));
    const known = new Set(body.split(" "));
    if (visible.split(" ").some(word => !known.has(word))) body += `\n${visible}`;
  }
  return {
    from: addressText(email.sender),
    recipients: [...(email.to || []), ...(email.cc || []), ...(email.bcc || [])]
      .map(r => ({ email: (r.email || "").toLowerCase(), text: addressText(r) })),
    subject: fold(email.subject || ""),
    files: (email.attachments || []).map(a => fold(a.filename || "")).join("\n"),
    body: Buffer.from(body || fold(email.snippet || "")),
  };
}

/**
 * Returns a check for one query. Every email in an account is addressed to that
 * account, so the user's own addresses count only when a whole address is being
 * searched for. Otherwise "james" would find everything sent to james@.
 */
export function createMatcher(query: SearchQuery, ownAddresses: Set<string>) {
  const terms = query.terms.map(dropLinkCodes).filter(Boolean)
    .map(text => ({ text, bytes: Buffer.from(text), isAddress: text.includes("@") }));

  return (email: SearchText, accountEmail: string, labels: string[]): boolean =>
    query.from.every(t => email.from.includes(t)) &&
    query.to.every(t => email.recipients.some(r => r.text.includes(t))) &&
    query.subject.every(t => email.subject.includes(t)) &&
    query.filename.every(t => email.files.includes(t)) &&
    terms.every(({ text, bytes, isAddress }) =>
      email.subject.includes(text) ||
      email.from.includes(text) ||
      email.files.includes(text) ||
      email.recipients.some(r => (isAddress || !ownAddresses.has(r.email)) && r.text.includes(text)) ||
      labels.some(l => (isAddress || !ownAddresses.has(l)) && l.includes(text)) ||
      (isAddress && accountEmail.includes(text)) ||
      email.body.includes(bytes));
}
