import { differenceInDays, format } from "date-fns";

/** The next morning, or a later one, at 8:00 local time. */
function morningIn(days: number, now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 8);
}

/** The usual times to choose from. Ones that have passed or would repeat another are left out. */
export function snoozePresets(now = new Date()): { id: string; label: string; time: Date }[] {
  const day = now.getDay(); // 0 is Sunday
  const evening = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18);
  const presets = [];
  if (now.getHours() < 17) presets.push({ id: "evening", label: "This evening", time: evening });
  presets.push({ id: "tomorrow", label: "Tomorrow", time: morningIn(1, now) });
  if (day >= 1 && day <= 4) presets.push({ id: "weekend", label: "This weekend", time: morningIn(6 - day, now) });
  if (day !== 0) presets.push({ id: "next-week", label: "Next week", time: morningIn(8 - day, now) });
  return presets;
}

export function formatSnoozeTime(time: Date | string, clockFormat: "12h" | "24h" = "12h"): string {
  const d = new Date(time);
  const isFarOff = Math.abs(differenceInDays(d, new Date())) > 180;
  return format(d, `EEE d MMM${isFarOff ? " yyyy" : ""}, ${clockFormat === "24h" ? "HH:mm" : "h:mm a"}`);
}
