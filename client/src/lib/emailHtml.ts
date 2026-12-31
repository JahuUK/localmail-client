import DOMPurify from "dompurify";
import type { Email, EmailAttachment } from "@shared/schema";
import { looksLikeHtml } from "@shared/html";
import { adaptCss, normaliseCid, resolveUrl, splitLinks } from "@/lib/emailText";

const FORBID_TAGS = ["script", "iframe", "object", "embed", "form", "input", "textarea", "button"];

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** The HTML of an email, or "" for one that is plain text. */
export const emailHtml = (email: Pick<Email, "body" | "bodyHtml">): string =>
  email.bodyHtml || (looksLikeHtml(email.body || "") ? email.body : "");

export const sanitizeForCompose = (html: string): string =>
  DOMPurify.sanitize(html, { FORBID_TAGS: [...FORBID_TAGS, "style", "video", "audio"], ALLOW_DATA_ATTR: false });

/** An email's contents to quote or forward. Plain text keeps its line breaks and anything in <brackets>. */
export function quotableHtml(email: Pick<Email, "body" | "bodyHtml">): string {
  const html = emailHtml(email);
  return html ? sanitizeForCompose(html) : `<div style="white-space:pre-wrap">${escapeHtml(email.body || "").replace(/\r?\n/g, "<br>")}</div>`;
}

/**
 * Attachments that are not already shown in the message itself. Pictures placed in
 * the text are stored inside the HTML, without a mark on the attachment.
 */
export function separateAttachments(attachments: EmailAttachment[], html: string): EmailAttachment[] {
  const embedded = new Set<string>();
  for (const [, type, data] of html.matchAll(/data:(image\/[^;,"']+);base64,([a-z0-9+/]+=*)/gi)) {
    embedded.add(`${type.toLowerCase()} ${data.length * 3 / 4 - (data.match(/=+$/)?.[0].length ?? 0)}`);
  }
  return attachments.filter(a => !a.cid && !embedded.has(`${a.contentType.toLowerCase()} ${a.size}`));
}

// Comes before the sender's own styles, so it only fills in what they leave open.
const BASE_CSS = `
:root { color-scheme: light; }
html { background: #fff; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body { margin: 0; color: #202124; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; overflow-wrap: break-word; }
a { color: #1a73e8; }
pre { white-space: pre-wrap; }
blockquote[type=cite] { margin: 8px 0; padding-left: 12px; border-left: 3px solid #dadce0; }
`;

// Wins over the sender's styles: the frame around the message takes its height.
const FRAME_CSS = `
html, body { height: auto !important; min-height: 0 !important; max-height: none !important; }
html { overflow-x: auto !important; overflow-y: hidden !important; }
body { overflow: visible !important; }
html.lm-narrow :is(table, td, th, div, p, section) { max-width: var(--lm-width) !important; min-width: 0 !important; box-sizing: border-box !important; }
@media print { html { overflow: visible !important; } img { max-width: 100% !important; } }
`;

// Scripts can't run even if the sanitiser misses one, and forms can't be sent.
const CONTENT_POLICY = "default-src 'none'; img-src http: https: data: blob:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https: data:; form-action 'none'";

/** Prepares the sender's HTML: finds its pictures and completes its links. Nothing loads or runs while it does. */
function prepare(html: string, emailId: string, attachments: EmailAttachment[]): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const baseHref = doc.querySelector("base[href]")?.getAttribute("href") || "";
  const base = /^https?:\/\//i.test(baseHref) ? baseHref : undefined;

  const pictures = new Map<string, string>();
  for (const a of attachments) {
    if (!a.cid) continue;
    const address = `/api/emails/${emailId}/attachments/${a.id}`;
    const id = normaliseCid(a.cid);
    // Some senders leave out the part after the @
    for (const key of [id.split("@")[0], id]) pictures.set(key, address);
  }
  const resolve = (url: string) => {
    if (!/^\s*cid:/i.test(url)) return resolveUrl(url, base);
    const id = normaliseCid(url);
    return pictures.get(id) ?? pictures.get(id.split("@")[0]) ?? "";
  };

  doc.querySelectorAll("[href]").forEach(el => el.setAttribute("href", resolve(el.getAttribute("href")!)));
  doc.querySelectorAll("[src]").forEach(el => {
    const src = resolve(el.getAttribute("src")!);
    if (src) el.setAttribute("src", src);
    else el.removeAttribute("src"); // shows the description instead of a broken picture
  });
  doc.querySelectorAll("[srcset]").forEach(el => {
    if (/cid:|data:/i.test(el.getAttribute("srcset")!)) el.removeAttribute("srcset");
  });
  doc.querySelectorAll("[style]").forEach(el => el.setAttribute("style", adaptCss(el.getAttribute("style")!, resolve)));
  doc.querySelectorAll("[background]").forEach(el => {
    const image = adaptCss(`background-image:url("${el.getAttribute("background")}")`, resolve);
    el.removeAttribute("background");
    el.setAttribute("style", `${image};${el.getAttribute("style") || ""}`);
  });
  doc.querySelectorAll("style").forEach(el => { el.textContent = adaptCss(el.textContent || "", resolve); });

  // Make bare addresses clickable
  const texts: Text[] = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (/www\.|:\/\/|@/i.test(node.data) && !node.parentElement?.closest("a, style, script, title, textarea, button")) texts.push(node);
  }
  for (const node of texts) {
    const parts = splitLinks(node.data);
    if (!parts.some(p => p.href)) continue;
    node.replaceWith(...parts.map(({ text, href }) => {
      if (!href) return doc.createTextNode(text);
      const a = doc.createElement("a");
      a.setAttribute("href", href);
      a.textContent = text;
      return a;
    }));
  }
  return doc.documentElement.outerHTML;
}

/**
 * A complete, safe page showing an email's HTML, to be written into a frame or window
 * of its own. There the sender's styles apply as intended and can't touch LocalMail.
 * `heading` is trusted HTML to put above the message.
 */
export function buildEmailDocument(html: string, emailId: string, attachments: EmailAttachment[] = [], heading = "", title = ""): string {
  const root = DOMPurify.sanitize(prepare(html, emailId, attachments), {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    FORBID_TAGS,
    ADD_ATTR: ["target", "bgcolor", "valign", "cellpadding", "cellspacing", "border"],
    ALLOW_DATA_ATTR: false,
  }) ?? document.createElement("html");
  root.querySelectorAll("a, area").forEach(el => {
    el.setAttribute("target", "_blank");
    el.setAttribute("rel", "noopener noreferrer");
  });
  // Some image servers refuse pictures requested by a site they don't know
  root.querySelectorAll("img").forEach(el => el.setAttribute("referrerpolicy", "no-referrer"));
  const body = root.querySelector("body") ?? root.appendChild(document.createElement("body"));
  if (heading) body.insertAdjacentHTML("afterbegin", heading);
  root.querySelectorAll("title").forEach(el => el.remove());
  // With this doctype browsers leave no gaps between the slices of a picture cut up into table cells
  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CONTENT_POLICY}"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title>
<style>${BASE_CSS}</style>${root.querySelector("head")?.innerHTML ?? ""}<style>${FRAME_CSS}</style></head>${body.outerHTML}</html>`;
}
