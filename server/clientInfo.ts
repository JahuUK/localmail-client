import type { Request } from "express";

const BROWSERS: [RegExp, string][] = [
  [/Edg/, "Edge"], [/OPR\//, "Opera"], [/SamsungBrowser/, "Samsung Internet"],
  [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"], [/Macintosh/, "Mac"], [/Linux/, "Linux"],
];

/** "Chrome on Android". Only ever one of the names above, because anyone can send any text here. */
export function describeDevice(userAgent = ""): string {
  const find = (list: [RegExp, string][]) => list.find(([pattern]) => pattern.test(userAgent))?.[1];
  const browser = find(BROWSERS);
  const system = find(SYSTEMS);
  if (browser && system) return `${browser} on ${system}`;
  return browser || system || "an unknown device";
}

export function getClientIp(req: Request): string {
  const fwd = req.headers["x-forwarded-for"];
  const ip = fwd ? (Array.isArray(fwd) ? fwd[0] : fwd).split(",")[0].trim() : req.socket?.remoteAddress;
  return ip && /^[\w.:%]{2,60}$/.test(ip) ? ip : "unknown";
}

/** The name LocalMail was opened under. Each name has its own sign-in, because cookies belong to one. */
export function getAddress(req: Request): string {
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").split(",")[0].trim();
  return /^[\w.:[\]-]{1,100}$/.test(host) ? host : "an unknown address";
}

export const describeClient = (req: Request) =>
  `${getClientIp(req)}, ${describeDevice(req.headers["user-agent"])} at ${getAddress(req)}`;
