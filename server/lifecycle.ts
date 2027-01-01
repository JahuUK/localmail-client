import { existsSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { ADMIN_LOG, SERVER_LOG, addLog, writeLogs } from "./logger.js";
import { writePrivateFile } from "./sessionStore";

/** Exists while LocalMail runs. Found at a start, it means that the last run was cut off. */
const RUNNING_FILE = join("data", ".running");
const ALIVE_INTERVAL_MS = 60_000;

const usedMb = () => Math.round(process.memoryUsage().rss / 1024 / 1024);

/** The release, with the exact build when GitHub made it. */
export const VERSION = [process.env.LOCALMAIL_RELEASE || "development", process.env.LOCALMAIL_BUILD && `(${process.env.LOCALMAIL_BUILD})`]
  .filter(Boolean).join(" ");

/** Records starts, stops and crashes, so that a gap in the log can be explained. */
export function recordLifecycle(beforeStop: () => void): void {
  reportLastRun();
  addLog(SERVER_LOG, "info", "LocalMail", `Started version ${VERSION}`);

  const startedAt = new Date().toISOString();
  const stillAlive = () => {
    try {
      writePrivateFile(RUNNING_FILE, JSON.stringify({ startedAt, aliveAt: new Date().toISOString(), usedMb: usedMb() }));
    } catch {}
  };
  stillAlive();
  setInterval(stillAlive, ALIVE_INTERVAL_MS).unref();

  // Only looks on: Node still prints the error and ends the process
  process.on("uncaughtExceptionMonitor", err => {
    const where = err?.stack?.split("\n").find(line => line.trim().startsWith("at "))?.trim();
    addLog(SERVER_LOG, "error", "LocalMail", "Crashed because of an error it did not expect");
    // The error may name somebody's mail account, so only admins see it
    addLog(ADMIN_LOG, "error", "LocalMail", `The error behind the crash: ${err?.message ?? err}${where ? ` (${where})` : ""}`);
    writeLogs();
    rmSync(RUNNING_FILE, { force: true });
  });

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      try {
        beforeStop();
      } catch (err) {
        console.error("Could not save everything before stopping:", err);
      }
      addLog(SERVER_LOG, "info", "LocalMail", "Stopped normally, as when it is updated or restarted");
      writeLogs();
      rmSync(RUNNING_FILE, { force: true });
      process.exit(0);
    });
  }
}

function reportLastRun(): void {
  if (!existsSync(RUNNING_FILE)) return;
  let details = "";
  try {
    const last = JSON.parse(readFileSync(RUNNING_FILE, "utf-8"));
    const minutes = Math.max(0, Math.round((Date.now() - new Date(last.aliveAt).getTime()) / 60_000));
    details = `. It was last known to be running ${minutes} min before this start, using ${last.usedMb} MB of memory`;
  } catch {}
  addLog(SERVER_LOG, "warn", "LocalMail",
    `The last run ended without warning, as in a power cut, a forced stop or running out of memory${details}`);
}
