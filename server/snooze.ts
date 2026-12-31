import type { UserStorage } from "./storage.js";
import { addLog } from "./logger.js";

const CHECK_INTERVAL_MS = 30_000;

/** Brings back snoozed mail that is due, or that belongs with mail that has just arrived. */
export async function wakeSnoozed(storage: UserStorage, arrivedIds?: string[]): Promise<void> {
  const userId = storage.getUserId();
  try {
    for (const subject of await storage.wakeSnoozed(arrivedIds)) {
      addLog(userId, "info", "Snooze", `"${subject}" is back in the inbox`);
    }
  } catch (err: any) {
    addLog(userId, "error", "Snooze", `Could not bring back snoozed email: ${err.message}`);
  }
}

/** Anything that fell due while the app was stopped comes back at the first check. */
export function startSnoozeTimer(getStorages: () => UserStorage[]): void {
  const check = () => { for (const storage of getStorages()) wakeSnoozed(storage); };
  check();
  setInterval(check, CHECK_INTERVAL_MS).unref();
}
