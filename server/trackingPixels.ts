/** Removes invisible images that tell the sender when an email is opened, and leaves real pictures alone. */

const IMG = /<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const ATTRIBUTE = /([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

/** Addresses used for reporting opens. Only these are matched, as the same companies also host real pictures. */
const TRACKING_URLS = [
  /\/(?:track|trk|pixel|open|opens|beacon|wf\/open)(?:[/?.]|$)/,
  /\/(?:t|o|open|pixel|track|tracker|blank)\.(?:gif|png)(?:[?#]|$)/,
  /[/.](?:mktoresp|mktoinsights)\.com\//,
  /\/\/track\.customer\.io\//,
  /[/.]eloqua\.com\/e\/f/,
  /[/.]pardot\.com\/l\//,
  /[/.]drip\.com\/p\//,
  /[/.]rs6\.net\/(?:tn|on)/,
  /[/.](?:cmail\d*|createsend\d*|campaignmonitor)\.com\/t\//,
  /[/.]activecampaign\.com\/lt/,
  /[/.]mailgun\.(?:com|org)\/o\//,
  /[/.]pstmrk\.it\/open/,
];

function parseAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const [, name, a, b, c] of source.matchAll(ATTRIBUTE)) {
    const key = name.toLowerCase();
    if (!attributes.has(key)) attributes.set(key, a ?? b ?? c ?? "");
  }
  return attributes;
}

/** A side's length in pixels, or undefined if it isn't given in pixels. */
function pixels(attributes: Map<string, string>, side: "width" | "height"): number | undefined {
  const style = attributes.get("style")?.match(new RegExp(`(?:^|;)\\s*${side}\\s*:\\s*([\\d.]+)(?:px)?\\s*(?:!important\\s*)?(?:;|$)`, "i"));
  const size = style ?? attributes.get(side)?.match(/^\s*([\d.]+)\s*(?:px)?\s*$/i);
  return size ? parseFloat(size[1]) : undefined;
}

function isTrackingPixel(attributes: Map<string, string>): boolean {
  const width = pixels(attributes, "width");
  const height = pixels(attributes, "height");
  if (width !== undefined && height !== undefined && width <= 1 && height <= 1) return true;

  // A hidden image with a class is one that the sender's styles show on phones or in dark mode
  const hidden = /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attributes.get("style") || "");
  if (hidden) return !attributes.has("class") && !attributes.has("id");

  const meantToBeSeen = Math.max(width ?? 0, height ?? 0) > 2 || !!attributes.get("alt")?.trim();
  const src = (attributes.get("src") || "").toLowerCase();
  return !meantToBeSeen && !src.startsWith("data:") && TRACKING_URLS.some(pattern => pattern.test(src));
}

export function blockTrackingPixels(html: string): { html: string; count: number } {
  let count = 0;
  const kept = html.replace(IMG, (tag, attributes: string) => {
    if (!isTrackingPixel(parseAttributes(attributes))) return tag;
    count++;
    return "";
  });
  return { html: kept, count };
}
