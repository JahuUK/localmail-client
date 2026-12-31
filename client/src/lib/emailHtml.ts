import DOMPurify from "dompurify";
import type { Email, EmailAttachment, PicturesState } from "@shared/schema";
import { firstOfSet, looksLikeHtml, resolveUrl, savedPictureUrl } from "@shared/html";
import { adaptCss, normaliseCid, splitLinks } from "@/lib/emailText";

const FORBID_TAGS = ["script", "iframe", "object", "embed", "form", "input", "textarea", "button"];

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** The HTML of an email, or "" for one that is plain text. */
export const emailHtml = (email: Pick<Email, "body" | "bodyHtml">): string =>
  email.bodyHtml || (looksLikeHtml(email.body || "") ? email.body : "");

export const sanitizeForCompose = (html: string): string =>
  DOMPurify.sanitize(html, { FORBID_TAGS: [...FORBID_TAGS, "style", "video", "audio"], ALLOW_DATA_ATTR: false });

/** The address to load a picture from: LocalMail's own copy, where pictures are saved. */
function pictureUrl(url: string, pictures?: PicturesState): string {
  if (!pictures || !/^https?:/i.test(url) || /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//i.test(url)) return url;
  return savedPictureUrl(url);
}

/**
 * Lets a message being written show quoted pictures without asking their sender for them.
 * The server puts the original addresses back when it stores or sends the message.
 */
export function showSavedPictures(html: string, pictures: PicturesState | undefined, within = "body"): string {
  if (!pictures) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const own = (url: string) => {
    const full = /^\s*(?:cid|data|blob):/i.test(url) ? "" : resolveUrl(url);
    return full ? pictureUrl(full, pictures) : url;
  };
  const inside = (selector: string) => Array.from(doc.querySelectorAll(selector)).filter(el => el.closest(within));
  for (const el of inside("[srcset]")) {
    if (el.localName === "img" && !el.getAttribute("src")) el.setAttribute("src", firstOfSet(el.getAttribute("srcset")!));
    el.removeAttribute("srcset");
  }
  for (const name of ["src", "background", "poster"]) {
    for (const el of inside(`[${name}]`)) el.setAttribute(name, own(el.getAttribute(name)!));
  }
  for (const el of inside("image")) {
    for (const name of ["href", "xlink:href"]) if (el.hasAttribute(name)) el.setAttribute(name, own(el.getAttribute(name)!));
  }
  for (const el of inside("[style]")) {
    if (/url\(/i.test(el.getAttribute("style")!)) el.setAttribute("style", adaptCss(el.getAttribute("style")!, own));
  }
  return doc.body.innerHTML;
}

/** An email's contents to quote or forward. Plain text keeps its line breaks and anything in <brackets>. */
export function quotableHtml(email: Pick<Email, "body" | "bodyHtml" | "pictures">): string {
  const html = emailHtml(email);
  return html ? showSavedPictures(sanitizeForCompose(html), email.pictures) : `<div style="white-space:pre-wrap">${escapeHtml(email.body || "").replace(/\r?\n/g, "<br>")}</div>`;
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
const contentPolicy = (pictures: string, fonts: string) =>
  `default-src 'none'; img-src ${pictures} data: blob:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src ${fonts} data:; form-action 'none'`;
const OPEN_POLICY = contentPolicy("http: https:", "https:");
// Where pictures are saved, the browser itself refuses to contact the sender, whatever the rest of this file misses
const SAVED_POLICY = contentPolicy("'self'", "https://fonts.gstatic.com");

/** Prepares the sender's HTML: finds its pictures and completes its links. Nothing loads or runs while it does. */
function prepare(html: string, emailId: string, attachments: EmailAttachment[], state?: PicturesState): string {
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

  // Without any saved, descriptions are better than a page of broken pictures
  const noneYet = !!state && (state.saving || (state.total > 0 && state.missing === state.total));
  const picture = (url: string) => {
    const full = resolve(url);
    const shown = pictureUrl(full, state);
    return noneYet && shown !== full ? "" : shown;
  };

  doc.querySelectorAll("[href]").forEach(el => el.setAttribute("href", (el.localName === "image" ? picture : resolve)(el.getAttribute("href")!)));
  if (state) {
    doc.querySelectorAll("[srcset]").forEach(el => {
      if (el.localName === "img" && !el.getAttribute("src")) el.setAttribute("src", firstOfSet(el.getAttribute("srcset")!));
      el.removeAttribute("srcset");
    });
    doc.querySelectorAll("[poster]").forEach(el => el.setAttribute("poster", picture(el.getAttribute("poster")!)));
  }
  doc.querySelectorAll("[src]").forEach(el => {
    const src = picture(el.getAttribute("src")!);
    if (src) el.setAttribute("src", src);
    else el.removeAttribute("src"); // shows the description instead of a broken picture
  });
  doc.querySelectorAll("[srcset]").forEach(el => {
    if (/cid:|data:/i.test(el.getAttribute("srcset")!)) el.removeAttribute("srcset");
  });
  doc.querySelectorAll("[style]").forEach(el => el.setAttribute("style", adaptCss(el.getAttribute("style")!, picture)));
  doc.querySelectorAll("[background]").forEach(el => {
    const image = adaptCss(`background-image:url("${el.getAttribute("background")}")`, picture);
    el.removeAttribute("background");
    el.setAttribute("style", `${image};${el.getAttribute("style") || ""}`);
  });
  doc.querySelectorAll("style").forEach(el => { el.textContent = adaptCss(el.textContent || "", picture); });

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
 * `heading` is trusted HTML to put above the message. With `pictures`, only saved copies are shown.
 */
export function buildEmailDocument(html: string, emailId: string, attachments: EmailAttachment[] = [], pictures?: PicturesState, heading = "", title = ""): string {
  const root = DOMPurify.sanitize(prepare(html, emailId, attachments, pictures), {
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
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${pictures ? SAVED_POLICY : OPEN_POLICY}"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title>
<style>${BASE_CSS}</style>${root.querySelector("head")?.innerHTML ?? ""}<style>${FRAME_CSS}</style></head>${body.outerHTML}</html>`;
}
