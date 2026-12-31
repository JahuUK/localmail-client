/**
 * Removes invisible images that tell the sender when an email is opened, and leaves real
 * pictures alone. The HTML is read the way a browser reads it, because senders have many
 * ways to write an image that a search through the text would miss. Everything that is
 * not a tracker keeps its exact original text.
 */
import { firstOfSet } from "@shared/html";
import { parse, type DefaultTreeAdapterMap } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

/** Services whose addresses under these paths only ever report opens. */
const TRACKING_SERVICES = [
  /\/wf\/open(?:[/?]|$)/, // SendGrid, also under the sender's own domain
  /[/.](?:list-manage|mandrillapp)\.com\/track\/open/,
  /[/.]awstrack\.me\/i0\//, // Amazon SES
  /[/.]hubspotlinks\.com\//,
  /[/.]mailtrack\.io\/trace\//,
  /[/.]yesware\.com\/t\//,
  /[/.]superhuman\.com\/~\//,
  /[/.]klaviyomail\.com\/o\//,
  /[/.]emltrk\.com\//, // Litmus
  /[/.](?:mktoresp|mktoinsights)\.com\//,
  /\/\/track\.customer\.io\//,
  /[/.]eloqua\.com\/e\/f/,
  /[/.]rs6\.net\/on/,
  /[/.]mailgun\.(?:com|org)\/o\//,
  /[/.]pstmrk\.it\/open/,
];

/** Addresses that usually report opens, but could belong to a picture that is meant to be seen. */
const TRACKING_URLS = [
  /\/(?:track|trk|pixel|open|opens|beacon)(?:[/?.]|$)/,
  /\/(?:t|o|open|pixel|track|tracker|blank)\.(?:gif|png)(?:[?#]|$)/,
  /[/.]pardot\.com\/l\//,
  /[/.]drip\.com\/p\//,
  /[/.]rs6\.net\/tn/,
  /[/.](?:cmail\d*|createsend\d*|campaignmonitor)\.com\/t\//,
  /[/.]activecampaign\.com\/lt/,
];

const matches = (patterns: RegExp[], url: string) => patterns.some(pattern => pattern.test(url.toLowerCase()));

/**
 * Splits CSS into its url(...) addresses and the text without them. A single pass, as
 * senders choose this text and a search that backtracks could keep the server busy.
 */
function takeUrls(css: string, replacement = ""): { urls: string[]; rest: string } {
  const urls: string[] = [];
  let rest = "";
  let position = 0;
  for (const { index } of css.matchAll(/url\(/gi)) {
    if (index < position) continue;
    let start = index + 4;
    while (/\s/.test(css[start] || "")) start++;
    const quote = css[start] === '"' || css[start] === "'" ? css[start] : "";
    const closing = quote ? css.indexOf(quote, start + 1) : start;
    const end = closing === -1 ? -1 : css.indexOf(")", closing);
    if (end === -1) break;
    urls.push(quote ? css.slice(start + 1, closing) : css.slice(start, end).trim());
    rest += css.slice(position, index) + replacement;
    position = end + 1;
  }
  return { urls, rest: rest + css.slice(position) };
}

const cssUrls = (css: string) => takeUrls(css).urls;

type Declarations = Map<string, string>;

function parseDeclarations(css: string): Declarations {
  const found: Declarations = new Map();
  // Addresses may hold semicolons, and say nothing about size
  for (const part of takeUrls(css).rest.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    found.set(part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).replace(/!\s*important/i, "").trim().toLowerCase());
  }
  return found;
}

const PIXELS_PER_UNIT: Record<string, number> = { "": 1, px: 1, pt: 4 / 3, em: 16, rem: 16 };

/** A length in pixels, or undefined if it isn't an absolute one. */
function toPixels(value: string | undefined): number | undefined {
  const parts = value?.trim().match(/^(\d*\.?\d+)\s*([a-z]*|%)$/i);
  if (!parts) return undefined;
  const size = parseFloat(parts[1]);
  if (size === 0) return 0;
  const unit = PIXELS_PER_UNIT[parts[2].toLowerCase()];
  return unit && size * unit;
}

const isHiding = (d: Declarations) =>
  d.get("display") === "none" || d.get("visibility") === "hidden" || toPixels(d.get("opacity")) === 0
  || toPixels(d.get("max-height")) === 0 || toPixels(d.get("max-width")) === 0;

/** Whether these styles can bring back something that is hidden elsewhere, as on phones or in dark mode. */
function isRevealing(d: Declarations): boolean {
  if (d.has("display") && d.get("display") !== "none") return true;
  if (d.get("visibility") === "visible" || (toPixels(d.get("opacity")) ?? 0) > 0) return true;
  return ["width", "height", "max-width", "max-height"].some(side => d.has(side) && !((toPixels(d.get(side)) ?? Infinity) <= 2));
}

interface Styles {
  /** Styles by ".class" or "#id", from rules that always apply. */
  always: Map<string, Declarations>;
  /** Every ".class" and "#id" that some rule reveals. */
  revealed: Set<string>;
}

interface Rule {
  selector: string;
  body: string;
  /** Where the body starts. */
  start: number;
  /** Whether it is inside an @media or the like. */
  nested: boolean;
}

function readRules(css: string): Rule[] {
  const rules: Rule[] = [];
  let depth = 0;
  let previous = 0;
  let open = -1;
  for (const { 0: brace, index } of css.matchAll(/[{}]/g)) {
    if (brace === "{") {
      if (open !== -1) previous = open + 1; // the one before was an @media
      open = index;
      depth++;
    } else {
      if (open !== -1) rules.push({ selector: css.slice(previous, open), body: css.slice(open + 1, index), start: open + 1, nested: depth > 1 });
      open = -1;
      previous = index + 1;
      depth = Math.max(0, depth - 1);
    }
  }
  return rules;
}

function readStyles(sheets: string[]): Styles {
  const styles: Styles = { always: new Map(), revealed: new Set() };
  for (const sheet of sheets) {
    const css = sheet.split("/*").map((part, i) => i === 0 ? part : part.slice(part.indexOf("*/") === -1 ? part.length : part.indexOf("*/") + 2)).join("");
    for (const { selector: selectors, body, nested } of readRules(css)) {
      const declarations = parseDeclarations(body);
      const revealing = isRevealing(declarations);
      for (const selector of selectors.split(",")) {
        const names = selector.match(/[.#][\w-]+/g) || [];
        if (revealing) names.forEach(name => styles.revealed.add(name));
        const only = !nested && selector.trim().match(/^[a-z]*([.#][\w-]+)$/i);
        if (only) styles.always.set(only[1], new Map([...(styles.always.get(only[1]) || []), ...declarations]));
      }
    }
  }
  return styles;
}

const attribute = (el: Element, name: string) => el.attrs.find(a => a.name === name)?.value;

const namesOf = (el: Element) => [
  ...(attribute(el, "class") || "").split(/\s+/).filter(Boolean).map(name => `.${name}`),
  ...(attribute(el, "id") ? [`#${attribute(el, "id")!.trim()}`] : []),
];

interface Look {
  /** Lengths in pixels. "other" is a size that isn't given in pixels, such as 100%. */
  width?: number | "other";
  height?: number | "other";
  hidden: boolean;
}

function lookOf(el: Element, styles: Styles): Look {
  const names = namesOf(el);
  const inline = parseDeclarations(attribute(el, "style") || "");
  const css: Declarations = new Map([...names.flatMap(name => [...(styles.always.get(name) || [])]), ...inline]);
  const side = (name: "width" | "height") => {
    const value = css.get(name) ?? attribute(el, name);
    return value === undefined || value === "" || value === "auto" ? undefined : toPixels(value) ?? "other";
  };
  const revealed = names.some(name => styles.revealed.has(name));
  return {
    width: side("width"),
    height: side("height"),
    hidden: !revealed && (isHiding(css) || attribute(el, "hidden") !== undefined),
  };
}

const atMost = (size: Look["width"], limit: number) => typeof size === "number" && size <= limit;
const isTiny = ({ width, height }: Look) => atMost(width, 2) && atMost(height, 2);

const imageUrls = (el: Element) => [
  attribute(el, "src") || "",
  firstOfSet(attribute(el, "srcset") || ""),
  attribute(el, "href") || "",
  attribute(el, "xlink:href") || "",
];

function isTrackingImage(el: Element, look: Look, insideHidden: boolean): boolean {
  if (isTiny(look) || look.hidden || insideHidden) return true;
  // With one side given, the other follows from it. A line across the page has both.
  if (look.width === undefined ? atMost(look.height, 1) : look.height === undefined && atMost(look.width, 1)) return true;

  const urls = imageUrls(el).filter(isRemote);
  if (urls.some(url => matches(TRACKING_SERVICES, url))) return true;
  const meantToBeSeen = [look.width, look.height].some(size => typeof size === "number" && size > 2) || !!attribute(el, "alt")?.trim();
  return !meantToBeSeen && urls.some(url => matches(TRACKING_URLS, url));
}

/** For a style as written in the HTML, where the quotes around an address may be written as &quot; */
const withoutUrls = (attribute: string) => attribute.replace(/url\([^)]*(?:\)|$)/gi, "none");
const isRemote = (url: string) => !!url.trim() && !/^\s*(?:data|cid):/i.test(url);
const isTrackingUrl = (url: string) => matches(TRACKING_SERVICES, url);

export interface BlockResult {
  html: string;
  count: number;
  /** Addresses, as written, of the pictures that are left. Loading those tells the sender something too. */
  pictures: string[];
  /** What addresses that aren't complete start from. */
  base?: string;
}

export function blockTrackingPixels(html: string): BlockResult {
  const cuts: { start: number; end: number; text: string }[] = [];
  let count = 0;
  const pictures: string[] = [];
  let base: string | undefined;
  const cut = (start: number, end: number, text = "") => {
    cuts.push({ start, end, text });
    count++;
  };

  const document = parse(html, { sourceCodeLocationInfo: true });
  const childrenOf = (node: Node): Node[] =>
    "content" in node ? [node.content] : "childNodes" in node ? node.childNodes : [];

  // Walked with a list rather than by recursion, as some mail is nested thousands deep
  const elements: { el: Element; insideHidden: boolean }[] = [];
  const sheets: string[] = [];
  const queue: Node[] = [document];
  for (let node = queue.pop(); node; node = queue.pop()) {
    if ("tagName" in node && node.tagName === "style") {
      for (const child of node.childNodes) if ("value" in child) sheets.push(child.value);
    }
    queue.push(...childrenOf(node));
  }
  const styles = readStyles(sheets);

  const visit: { node: Node; insideHidden: boolean }[] = [{ node: document, insideHidden: false }];
  for (let next = visit.pop(); next; next = visit.pop()) {
    let { insideHidden } = next;
    if ("tagName" in next.node) {
      elements.push({ el: next.node, insideHidden });
      insideHidden ||= lookOf(next.node, styles).hidden;
    }
    for (const child of childrenOf(next.node)) visit.push({ node: child, insideHidden });
  }

  for (const { el, insideHidden } of elements) {
    const location = el.sourceCodeLocation;
    if (!location) continue;
    if (el.tagName === "base" && /^https?:\/\//i.test(attribute(el, "href") || "")) base ??= attribute(el, "href");
    if (el.tagName === "style") {
      for (const child of el.childNodes) {
        if (!("value" in child) || !child.sourceCodeLocation) continue;
        const { startOffset, endOffset } = child.sourceCodeLocation;
        for (const rule of readRules(html.slice(startOffset, endOffset))) {
          const urls = cssUrls(rule.body);
          if (!urls.some(isRemote)) continue;
          const d = parseDeclarations(rule.body);
          const tiny = (toPixels(d.get("width")) ?? 9) <= 2 && (toPixels(d.get("height")) ?? 9) <= 2;
          if (!tiny && !urls.some(isTrackingUrl)) {
            if (!/@font-face/i.test(rule.selector)) pictures.push(...urls.filter(isRemote));
            continue;
          }
          const start = startOffset + rule.start;
          cut(start, start + rule.body.length, takeUrls(rule.body, "none").rest);
        }
      }
      continue;
    }

    const look = lookOf(el, styles);
    const tag = "startTag" in location && location.startTag ? location.startTag : location;
    if (el.tagName === "img" || el.tagName === "image") {
      if (isTrackingImage(el, look, insideHidden)) cut(tag.startOffset, tag.endOffset);
      else pictures.push(...imageUrls(el).filter(isRemote).slice(0, 1));
      continue;
    }

    // Any other element can load a picture as its background, and a video as its preview
    const unseen = isTiny(look);
    for (const name of ["background", "poster", "style"]) {
      const value = attribute(el, name);
      const place = location.attrs?.[name];
      if (!value || !place) continue;
      const urls = (name === "style" ? cssUrls(value) : [value]).filter(isRemote);
      if (urls.length === 0) continue;
      if (!unseen && !urls.some(isTrackingUrl)) {
        pictures.push(...urls);
        continue;
      }
      cut(place.startOffset, place.endOffset,
        name === "style" ? withoutUrls(html.slice(place.startOffset, place.endOffset)) : "");
    }
  }

  let kept = "";
  let position = 0;
  for (const { start, end, text } of cuts.sort((a, b) => a.start - b.start)) {
    if (start < position) continue;
    kept += html.slice(position, start) + text;
    position = end;
  }
  kept += html.slice(position);
  return { html: kept, count, pictures, base };
}
