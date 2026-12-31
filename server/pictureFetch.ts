/**
 * Downloads a picture whose address a sender chose. LocalMail runs inside a home network, so
 * this must never reach anything but the public internet: not by a local address, not by a
 * name that leads to one, and not by a redirect.
 */
import http from "http";
import https from "https";
import dns from "dns";
import net from "net";
import { networkInterfaces } from "os";

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 20_000;

const blockedV4 = new net.BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10] /* Tailscale */, ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blockedV4.addSubnet(address, bits, "ipv4");

const publicV6 = new net.BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
const blockedV6 = new net.BlockList();
// Documentation, and tunnels that carry an IPv4 address inside
for (const [address, bits] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) blockedV6.addSubnet(address, bits, "ipv6");

/** Devices at home can have public IPv6 addresses too, next to this computer's own. */
function isNeighbour(address: string): boolean {
  const own = new net.BlockList();
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list || []) if (i.family === "IPv6") own.addSubnet(i.address, 48, "ipv6");
  }
  return own.check(address, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return !blockedV4.check(address, "ipv4");
  if (family === 6) return publicV6.check(address, "ipv6") && !blockedV6.check(address, "ipv6") && !isNeighbour(address);
  return false;
}

/** Replaced only in tests, where the pictures are on this computer. */
export const network = {
  isAllowed: isPublicAddress,
  lookup: (host: string) => dns.promises.lookup(host, { all: true }),
  ports: ["", "80", "443"],
};

/** `permanent` when trying again won't help. */
export class PictureError extends Error {
  constructor(message: string, readonly permanent: boolean) { super(message); }
}

// The connection is made to the very address that was checked, so a name can't change its answer in between
const checkedLookup: net.LookupFunction = (host, options, callback) => {
  network.lookup(host).then(found => {
    const allowed = found.filter(a => network.isAllowed(a.address) && (!options.family || a.family === options.family));
    if (allowed.length === 0) return callback(new PictureError("not on the public internet", true), "", 0);
    if (options.all) callback(null, allowed);
    else callback(null, allowed[0].address, allowed[0].family);
  }, err => callback(err, "", 0));
};

function request(url: URL, signal: AbortSignal): Promise<http.IncomingMessage> {
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !network.ports.includes(url.port)) {
    throw new PictureError("address not supported", true);
  }
  // An address written as numbers is never looked up
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && !network.isAllowed(host)) throw new PictureError("not on the public internet", true);
  return new Promise((resolve, reject) => {
    (url.protocol === "https:" ? https : http).get(url, {
      agent: false,
      lookup: checkedLookup,
      signal,
      headers: {
        // Nothing here says that this is LocalMail
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
        Accept: "image/webp,image/png,image/svg+xml,image/*;q=0.8",
        "Accept-Encoding": "identity",
      },
    }, resolve).on("error", reject);
  });
}

/** The kind of picture, going by its contents first, as servers often get it wrong. */
function pictureType(data: Buffer, declared = ""): string | undefined {
  const start = data.toString("latin1", 0, 16);
  if (start.startsWith("\x89PNG")) return "image/png";
  if (start.startsWith("GIF8")) return "image/gif";
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (start.startsWith("RIFF") && start.slice(8, 12) === "WEBP") return "image/webp";
  if (start.slice(4, 12) === "ftypavif") return "image/avif";
  return declared.toLowerCase().match(/^\s*(image\/[a-z0-9.+-]+)/)?.[1];
}

export async function fetchPicture(address: string, outer?: AbortSignal): Promise<{ data: Buffer; type: string }> {
  const signal = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(outer ? [outer] : [])]);
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await request(url, signal);
    const status = res.statusCode || 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      url = new URL(res.headers.location, url);
      continue;
    }
    if (status !== 200) {
      res.destroy();
      throw new PictureError(`status ${status}`, status >= 400 && status < 500 && status !== 408 && status !== 429);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > MAX_BYTES) {
        res.destroy();
        throw new PictureError("too large", true);
      }
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    const encoded = !["", "identity"].includes(res.headers["content-encoding"] || "");
    const type = encoded ? undefined : pictureType(data, res.headers["content-type"]);
    if (!type || size === 0) throw new PictureError("not a picture", true);
    return { data, type };
  }
  throw new PictureError("too many redirects", true);
}
