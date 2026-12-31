import type { NextFunction, Request, Response } from "express";

/**
 * Refuses changes that another website, or another app on the same server, asks
 * the browser to make. The browser adds the login cookie to such requests, but it
 * also names the page they came from in the Origin header, which pages can't fake.
 *
 * Requests without an Origin don't come from a web page, so they carry nobody's
 * cookie by accident. Proxies may change Host; they then pass on the original one.
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || origin === undefined || isOwnOrigin(req, origin)) {
    next();
    return;
  }
  res.status(403).json({ message: "This request came from a different address than LocalMail's own" });
}

function isOwnOrigin(req: Request, origin: string): boolean {
  // Browsers compute this one themselves, so it is right behind any proxy
  if (req.headers["sec-fetch-site"] === "same-origin") return true;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false; // "null", from a sandboxed page such as an email's
  }
  const forwarded = String(req.headers["x-forwarded-host"] ?? "").split(",")[0].trim();
  return [req.headers.host, forwarded].some(own => own && withoutDefaultPort(own) === withoutDefaultPort(host));
}

/** Some proxies add the default port to Host, and browsers leave it out of Origin. */
const withoutDefaultPort = (host: string) => host.toLowerCase().replace(/:(80|443)$/, "");
