import express, { type Request, Response, NextFunction } from "express";
import compression from "compression";
import session from "express-session";
import { registerRoutes, addLog } from "./routes";
import { serveStatic } from "./static";
import { REMEMBER_ME_MS, getSessionSecret, sessionStore } from "./sessionStore";
import { csrfProtection } from "./csrfProtection";
import { createServer } from "http";
import { startLogFiles } from "./logger.js";
import { recordLifecycle } from "./lifecycle";
import { decryptString, encryptString, globalStorage } from "./storage";

startLogFiles({ encrypt: encryptString, decrypt: decryptString });
recordLifecycle(() => globalStorage.getAllActiveStorages().forEach(storage => storage.flush()));

const app = express();
const httpServer = createServer(app);

// Trust the first reverse-proxy hop (Caddy, Nginx, etc.) so that
// express-rate-limit can read X-Forwarded-For without throwing a fatal
// ERR_ERL_UNEXPECTED_X_FORWARDED_FOR unhandled rejection that crashes the process.
app.set("trust proxy", 1);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

declare module "express-session" {
  interface SessionData {
    userId?: string;
    /** What was signed in, such as "Chrome on Android". */
    device?: string;
  }
}

app.use(compression());

app.use(
  express.json({
    limit: "50mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);
app.use(express.urlencoded({ extended: false, limit: "50mb" }));

app.use(
  session({
    // Browsers share cookies between every port on the same host, so the default
    // name ("connect.sid") gets overwritten by other Express apps on a home server.
    name: "localmail.sid",
    secret: getSessionSecret(),
    resave: false,
    // Renew the cookie on each visit, so the 30 days count from the last use.
    rolling: true,
    saveUninitialized: false,
    store: sessionStore,
    cookie: {
      maxAge: REMEMBER_ME_MS,
      httpOnly: true,
      sameSite: "lax",
    },
  })
);
app.use(csrfProtection);

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let errorMessage: string | undefined;

  // Keep only the error text. Response bodies hold people's mail, which must
  // not end up unencrypted in the container log.
  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    if (res.statusCode >= 400) errorMessage = bodyJson?.message;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (errorMessage) logLine += ` :: ${errorMessage}`;

      log(logLine);

      if (res.statusCode >= 400 && req.session?.userId) {
        const errMsg = errorMessage || `HTTP ${res.statusCode}`;
        const level = res.statusCode >= 500 ? "error" as const : "warn" as const;
        const source = res.statusCode >= 500 ? "Server error" : "Request error";
        addLog(req.session.userId, level, source, `${req.method} ${path} → ${res.statusCode}: ${errMsg}`);
      }
    }
  });

  next();
});

(async () => {
  await registerRoutes(httpServer, app);

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Internal Server Error:", err);

    if (_req.session?.userId) {
      addLog(_req.session.userId, "error", "Server error", `Unhandled: ${_req.method} ${_req.path} → ${status}: ${message}`);
    }

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  const port = parseInt(process.env.PORT || "5000", 10);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true,
    },
    () => {
      log(`serving on port ${port}`);
    },
  );
})();
