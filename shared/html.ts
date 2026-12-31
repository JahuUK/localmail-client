const HTML_TAG = /<\/?(?:html|body|div|p|br|span|table|tr|td|ul|ol|li|b|i|u|strong|em|font|h[1-6]|blockquote|pre|hr|center)(?:\s+[a-z-]+\s*=[^<>]*|\s*)\/?>|<(?:a|img)\s[^<>]*=[^<>]*>/i;

/** Whether text without a separate HTML version is HTML. "<https://...>" and "<bob@example.com>" are not. */
export const looksLikeHtml = (text: string) => HTML_TAG.test(text);

const FILE_EXTENSION = /\.(?:html?|php|aspx?|jsp|png|jpe?g|gif|webp|svg|pdf|css|js)$/i;

/**
 * The full address behind a link or picture, or "" if there is nothing it could mean.
 * Left as it is, "www.shop.com" would open a page of LocalMail.
 */
export function resolveUrl(raw: string, base?: string): string {
  const url = raw.trim().replace(/[\t\r\n]/g, "")
    // Mail collected over POP3 by older versions can have a dot doubled anywhere: "shop..com/logo..png"
    .replace(/^(?:https?:)?\/\/[^?#]*/i, address => address.replace(/([^/.])\.\.(?=[^/.])/g, "$1."));
  if (!url || url.startsWith("#")) return url;
  if (url.startsWith("//")) return `https:${url}`;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(url)) return url;
  if (/^www\./i.test(url)) return `https://${url}`;
  if (base) {
    try { return new URL(url, base).href; } catch { return ""; }
  }
  const host = url.match(/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?=[/?#:]|$)/i)?.[0];
  if (host && (url.length > host.length || !FILE_EXTENSION.test(host))) return `https://${url}`;
  return "";
}

/** The first address in a srcset, where each is followed by a size. */
export const firstOfSet = (srcset: string) => srcset.trim().split(/\s+/)[0].replace(/,+$/, "");

/** Where LocalMail serves its saved copy of a picture. The server turns this back into the original in mail that is sent. */
export const savedPictureUrl = (address: string) =>
  `/api/pictures?url=${encodeURIComponent(address).replace(/['()]/g, c => `%${c.charCodeAt(0).toString(16)}`)}`;
