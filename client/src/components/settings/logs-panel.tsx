import { useState, useRef, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useConnection } from "@/lib/connection";
import { isInstalledApp, isIos } from "@/lib/ios";
import { Search, X, AlertCircle, ExternalLink, Loader2, Code } from "lucide-react";
import { ClearLogsButton, ConnectionHistory, LOG_PERIODS, ReportButton } from "@/components/settings/log-tools";

type LogEntry = { timestamp: string; level: "info" | "warn" | "error" | "success"; source: string; message: string };

export function LogsPanel() {
  const queryClient = useQueryClient();
  const connection = useConnection();
  const [logSearch, setLogSearch] = useState("");
  const [logLevelFilter, setLogLevelFilter] = useState<string>("all");
  const [logSourceFilter, setLogSourceFilter] = useState<string>("all");

  const [period, setPeriod] = useState("");

  const queryParams = new URLSearchParams();
  if (period) queryParams.set("days", period);
  if (logLevelFilter !== "all") queryParams.set("level", logLevelFilter);
  if (logSourceFilter !== "all") queryParams.set("source", logSourceFilter);
  if (logSearch) queryParams.set("search", logSearch);
  const queryString = queryParams.toString();

  const { data: logs = [], isLoading, isError, refetch } = useQuery<LogEntry[]>({
    queryKey: ["logs", queryString],
    queryFn: () => apiRequest("GET", `/api/logs${queryString ? `?${queryString}` : ""}`).then(r => r.json()),
    refetchInterval: period ? false : 5000,
  });

  const { data: allLogs = [] } = useQuery<LogEntry[]>({
    queryKey: ["logs", period && `days=${period}`],
    queryFn: () => apiRequest("GET", `/api/logs${period && `?days=${period}`}`).then(r => r.json()),
    refetchInterval: period ? false : 10000,
  });

  const sources = useMemo(() => {
    const s = new Set(allLogs.map(l => l.source));
    return Array.from(s).sort();
  }, [allLogs]);

  const clearMutation = useMutation({
    mutationFn: () => apiRequest("DELETE", "/api/logs"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["logs"] }),
  });

  const logEndRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  useEffect(() => {
    if (autoScroll) logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs.length, autoScroll]);

  const levelColor = (level: LogEntry["level"]) => {
    switch (level) {
      case "error": return "text-red-400";
      case "warn": return "text-yellow-400";
      case "success": return "text-green-400";
      default: return "text-gray-400";
    }
  };

  const levelBadge = (level: LogEntry["level"]) => {
    switch (level) {
      case "error": return "ERR";
      case "warn": return "WRN";
      case "success": return "OK ";
      default: return "INF";
    }
  };

  const errorCount = allLogs.filter(l => l.level === "error").length;
  const warnCount = allLogs.filter(l => l.level === "warn").length;

  return (
    <div className="px-4 py-5 md:p-8 flex flex-col h-full" data-testid="panel-logs">
      <div className="flex items-center justify-between mb-3">
        <div>
          <h3 className="hidden md:block text-lg font-semibold text-[#202124]">Logs</h3>
          <p className="text-sm text-[#5f6368] mt-0.5">
            {allLogs.length} total entries
            {errorCount > 0 && <span className="text-red-500 ml-2">{errorCount} error{errorCount !== 1 ? "s" : ""}</span>}
            {warnCount > 0 && <span className="text-yellow-600 ml-2">{warnCount} warning{warnCount !== 1 ? "s" : ""}</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ReportButton className="flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#dadce0] text-xs font-medium text-[#3c4043] hover:bg-[#f1f3f4] disabled:opacity-50" />
          <ClearLogsButton
            onClear={() => clearMutation.mutate()}
            disabled={allLogs.length === 0}
            className="flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#dadce0] text-xs font-medium text-[#3c4043] hover:bg-[#f1f3f4] disabled:opacity-50"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="relative flex-1 basis-[200px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#5f6368]" />
          <input
            type="text"
            value={logSearch}
            onChange={(e) => setLogSearch(e.target.value)}
            placeholder="Search logs..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#dadce0] rounded-lg bg-white focus:outline-none focus:border-[#0b57d0] focus:ring-1 focus:ring-[#0b57d0]"
            data-testid="input-log-search"
          />
          {logSearch && (
            <button onClick={() => setLogSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#202124]">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          className="text-xs border border-[#dadce0] rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:border-[#0b57d0]"
          data-testid="select-log-period"
        >
          {LOG_PERIODS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
        <select
          value={logLevelFilter}
          onChange={(e) => setLogLevelFilter(e.target.value)}
          className="text-xs border border-[#dadce0] rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:border-[#0b57d0]"
          data-testid="select-log-level"
        >
          <option value="all">All levels</option>
          <option value="error">Errors only</option>
          <option value="warn">Warnings only</option>
          <option value="error,warn">Errors + Warnings</option>
          <option value="success">Success only</option>
          <option value="info">Info only</option>
        </select>
        <select
          value={logSourceFilter}
          onChange={(e) => setLogSourceFilter(e.target.value)}
          className="text-xs border border-[#dadce0] rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:border-[#0b57d0]"
          data-testid="select-log-source"
        >
          <option value="all">All sources</option>
          {sources.map(s => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      <div className="mb-3 empty:hidden"><ConnectionHistory isOpen={connection === "unreachable"} /></div>

      <div className="flex-1 bg-[#1e1e1e] rounded-lg font-mono text-xs overflow-auto min-h-[300px] max-h-[calc(85vh-240px)]">
        {isLoading ? (
          <div className="flex items-center justify-center h-full text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading logs...
          </div>
        ) : isError ? (
          <div className="flex flex-col items-center justify-center h-full text-gray-500">
            <AlertCircle className="w-8 h-8 mb-2 text-red-400 opacity-70" />
            <p>{connection === "unreachable" ? "Can't reach LocalMail, so its logs can't be shown" : connection === "signed-out" ? "You have been signed out. Sign in again to see the logs" : "Failed to load logs"}</p>
            <button onClick={() => refetch()} className="text-blue-400 text-[11px] mt-1 hover:underline">Retry</button>
          </div>
        ) : logs.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-gray-500">
            <Code className="w-8 h-8 mb-2 opacity-50" />
            <p>{queryString ? "No matching log entries" : "No log entries yet"}</p>
            <p className="text-[10px] mt-1 opacity-60">{queryString ? "Try adjusting your filters" : "Events will appear here as they occur"}</p>
          </div>
        ) : (
          <div className="p-3 space-y-0.5">
            {logs.map((log, i) => {
              const ts = new Date(log.timestamp);
              const timeStr = ts.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
              const dateStr = ts.toLocaleDateString("en-US", { month: "short", day: "numeric" });
              return (
                <div key={i} className={`flex gap-2 leading-5 hover:bg-white/5 px-1 rounded ${log.level === "error" ? "bg-red-950/20" : ""}`} data-testid={`log-entry-${i}`}>
                  <span className="text-gray-600 shrink-0">{dateStr} {timeStr}</span>
                  <span className={`shrink-0 font-bold ${levelColor(log.level)}`}>[{levelBadge(log.level)}]</span>
                  <span className="text-blue-400 shrink-0">{log.source}</span>
                  <span className="text-gray-300 min-w-0 break-words">{log.message}</span>
                </div>
              );
            })}
            <div ref={logEndRef} />
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between">
        <label className="flex items-center gap-1.5 text-xs text-[#5f6368] cursor-pointer">
          <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} className="accent-[#0b57d0]" />
          Auto-scroll
        </label>
        <div className="flex items-center gap-2">
          <span className="text-xs text-[#5f6368]">{logs.length} shown</span>
          {/* The installed iPhone app has no second window to come back from */}
          {!(isIos && isInstalledApp()) && (
            <button
              onClick={() => window.open("/logs", "localmail-logs", "width=1000,height=600")}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2d2d2d] hover:bg-[#3d3d3d] text-gray-400 hover:text-gray-200 text-xs font-medium transition-colors border border-[#404040]"
              data-testid="button-open-logs-window"
            >
              <ExternalLink className="w-3 h-3" />
              Pop out
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
