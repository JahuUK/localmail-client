/** Rules for reading what senders write. Free of the DOM, so that they can be tested on their own. */

/** Content-IDs are written with other capitals, brackets or escapes than in the attachment they name. */
export function normaliseCid(cid: string): string {
  let id = cid.trim().replace(/^cid:/i, "");
  try { id = decodeURIComponent(id); } catch { /* not escaped after all */ }
  return id.replace(/^<|>$/g, "").toLowerCase();
}

/** Makes a sender's CSS work inside LocalMail. `resolve` gives the address to use for each url(). */
export function adaptCss(css: string, resolve: (url: string) => string): string {
  return css
    // Outlook wraps its styles in an HTML comment. The sanitiser drops all of an email's
    // styles if anything in them looks like a tag, so leave no "<" at all.
    .replace(/</g, "")
    .replace(/!--|--!?>/g, "")
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/gi, (_all, a, b, c) =>
      `url("${resolve(a ?? b ?? c ?? "").replace(/["\\]/g, encodeURIComponent)}")`)
    // Mail is shown on white, also when the device is in dark mode
    .replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, "(max-width:0px)")
    .replace(/\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi, "(min-width:0px)")
    // The frame is as tall as the message, so a height measured in screens would never stop growing
    .replace(/(^|[;{\s])(?:min-|max-)?height\s*:[^;{}]*\d[dsl]?vh\b[^;{}]*/gi, "$1");
}

export type TextPart = { text: string; href?: string };

const LINK = /\bhttps?:\/\/[^\s<>"]+|\bwww\.[a-z0-9-]+\.[^\s<>"]+|\b[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi;

/** Splits text at the web and email addresses in it. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let from = 0;
  for (const match of text.matchAll(LINK)) {
    let link = match[0];
    // Punctuation after an address belongs to the sentence, and so does a bracket opened before it
    while (/[.,;:!?'*_]$/.test(link) || (link.endsWith(")") && !link.includes("(")) || (link.endsWith("]") && !link.includes("["))) {
      link = link.slice(0, -1);
    }
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    const href = /^https?:/i.test(link) ? link : /^www\./i.test(link) ? `https://${link}` : `mailto:${link}`;
    parts.push({ text: link, href });
    from = match.index + link.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** What a mailto: link asks to be filled in. */
export function parseMailto(href: string): { to: string; cc: string; bcc: string; subject: string; body: string } {
  const [address, query = ""] = href.replace(/^mailto:/i, "").split(/\?(.*)/s);
  const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const fields: Record<string, string> = {};
  for (const pair of query.split("&")) {
    const [key, value = ""] = pair.split(/=(.*)/s);
    if (key) fields[key.toLowerCase()] = decode(value);
  }
  const { cc = "", bcc = "", subject = "", body = "" } = fields;
  return { to: [decode(address), fields.to].filter(Boolean).join(", "), cc, bcc, subject, body };
}
