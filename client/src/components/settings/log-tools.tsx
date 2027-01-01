import { useState } from "react";
import { FileDown, Loader2 } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { saveBlob } from "@/lib/ios";
import { describeOutage, useOutages, type Outage } from "@/lib/outages";
import { useToast } from "@/hooks/use-toast";

/** How far back the logs go. "" is the latest entries, which keep updating. */
export const LOG_PERIODS = [
  { value: "", label: "Latest" },
  { value: "1", label: "Last 24 hours" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
];

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function duration({ from, to }: Outage): string {
  if (!to) return "still going on";
  const seconds = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000);
  return seconds < 120 ? `${seconds} seconds` : seconds < 7200 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3600)} hours`;
}

/** What this browser remembers about losing LocalMail. Works without a connection. */
export function ConnectionHistory({ isOpen = false }: { isOpen?: boolean }) {
  const outages = useOutages();
  if (outages.length === 0) return null;
  return (
    <details key={String(isOpen)} open={isOpen} className="shrink-0 rounded-lg bg-[#252525] border border-[#404040] text-xs text-gray-300" data-testid="connection-history">
      <summary className="px-3 py-2 cursor-pointer select-none">Connection history of this device ({outages.length})</summary>
      <ul className="px-3 pb-2 space-y-1.5 max-h-40 overflow-auto">
        {[...outages].reverse().map(outage => (
          <li key={outage.from}>
            <span className="text-gray-400">{time(outage.from)}, {duration(outage)}.</span> {describeOutage(outage)}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ReportButton({ className }: { className: string }) {
  const { toast } = useToast();
  const [isMaking, setIsMaking] = useState(false);

  const make = async () => {
    setIsMaking(true);
    try {
      const res = await apiRequest("GET", "/api/logs/report");
      saveBlob(new Blob([await res.text()], { type: "text/plain" }), `localmail-report-${new Date().toISOString().slice(0, 10)}.txt`);
      toast({ title: "Report made", description: "Addresses, names and subjects were taken out. Read it through before you share it." });
    } catch (err: any) {
      toast({ title: "Could not make the report", description: err.message, variant: "destructive" });
    } finally {
      setIsMaking(false);
    }
  };

  return (
    <button onClick={make} disabled={isMaking} className={className} title="A file for getting help, with private details taken out" data-testid="button-log-report">
      {isMaking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
      Report
    </button>
  );
}

/** Asks for a second press, because clearing now removes 30 days. */
export function ClearLogsButton({ onClear, disabled, className, children }: { onClear: () => void; disabled: boolean; className: string; children?: React.ReactNode }) {
  const [isAsking, setIsAsking] = useState(false);
  return (
    <button
      onClick={() => { if (isAsking) onClear(); setIsAsking(!isAsking); }}
      onBlur={() => setIsAsking(false)}
      disabled={disabled}
      className={className}
      title="Delete your saved logs"
      data-testid="button-clear-logs"
    >
      {children}
      {isAsking ? "Delete all 30 days?" : "Clear"}
    </button>
  );
}
