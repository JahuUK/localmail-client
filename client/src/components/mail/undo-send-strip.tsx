import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import type { UndoableEmail } from "@shared/schema";
import { queryClient } from "@/lib/queryClient";
import { undoSend } from "@/lib/sendEmail";

const timeLeft = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s} second${s === 1 ? "" : "s"}`;
};

/**
 * Offers to take back the email that is about to be sent. It takes up a line of
 * its own instead of floating, so that it can stay for minutes without covering
 * anything, and it comes from the server, so that it survives a reload.
 */
export function UndoSendStrip() {
  const { data, dataUpdatedAt } = useQuery<UndoableEmail[]>({ queryKey: ["/api/outbox/undoable"] });
  const [now, setNow] = useState(Date.now());
  const [undoing, setUndoing] = useState(false);

  // Counted against the clock, because phones slow down timers in the background
  const waiting = (data || []).map(e => ({ ...e, left: dataUpdatedAt + e.msLeft - now })).filter(e => e.left > 0);
  const isWaiting = waiting.length > 0;

  useEffect(() => {
    if (!data?.length) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 250);
    // Shows the email as sent, also when the page was reloaded in the meantime
    const last = Math.max(...data.map(e => e.msLeft));
    const refresh = setTimeout(() => queryClient.invalidateQueries(), last + 3000);
    return () => { clearInterval(tick); clearTimeout(refresh); };
  }, [data]);

  if (!isWaiting) return null;
  const email = waiting.reduce((a, b) => (b.left > a.left ? b : a));

  const undo = async () => {
    setUndoing(true);
    await undoSend(email.id);
    setUndoing(false);
  };

  return (
    <div className="flex items-center gap-3 pl-4 pr-2 py-1.5 bg-[#e8f0fe] border-b border-[#c5d9f7] text-sm text-[#202124] flex-shrink-0" data-testid="undo-send-strip">
      <Send className="h-4 w-4 flex-shrink-0 text-[#0b57d0]" />
      <div className="flex-1 min-w-0 truncate">
        <span className="font-medium tabular-nums">Sending in {timeLeft(email.left)}</span>
        <span className="text-[#3c4043]"> · {email.subject || "(no subject)"}</span>
      </div>
      {waiting.length > 1 && <span className="text-xs text-[#3c4043] whitespace-nowrap">+{waiting.length - 1} in Sent</span>}
      <button
        onClick={undo}
        disabled={undoing}
        className="h-9 md:h-7 px-4 rounded-full text-xs font-medium border border-[#0b57d0] text-[#0b57d0] hover:bg-[#0b57d0]/10 disabled:opacity-60 flex-shrink-0"
        data-testid="button-undo-send"
      >
        Undo
      </button>
    </div>
  );
}
