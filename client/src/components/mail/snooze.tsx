import { useState } from "react";
import { AlarmClock, Inbox as InboxIcon } from "lucide-react";
import { format } from "date-fns";
import type { Email } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { formatSnoozeTime, snoozePresets } from "@/lib/snooze";

const NOT_SNOOZABLE = ["sent", "drafts", "scheduled", "trash", "spam"];

/** The messages of a selection that can be snoozed. Replies in Sent stay where they are. */
export function snoozable(emails: Email[]): Email[] {
  return emails.filter(e => !NOT_SNOOZABLE.includes(e.folder));
}

const ROW = "w-full flex items-center justify-between gap-4 px-3 py-3 md:py-2.5 rounded-lg text-sm text-[#3c4043] hover:bg-[#f1f3f4] text-left";

function SnoozeChoices({ isSnoozed, clockFormat, onSnooze, onReturn }: {
  isSnoozed: boolean;
  clockFormat: "12h" | "24h";
  onSnooze: (until: Date) => void;
  onReturn: () => void;
}) {
  const [custom, setCustom] = useState("");
  const customTime = custom ? new Date(custom) : null;
  const inFuture = !!customTime && customTime.getTime() > Date.now();
  return (
    <div className="min-w-0">
      {isSnoozed && (
        <button className={ROW} onClick={onReturn} data-testid="snooze-return">
          <span className="flex items-center gap-3"><InboxIcon className="h-4 w-4 text-[#5f6368]" />Return to inbox now</span>
        </button>
      )}
      {snoozePresets().map(({ id, label, time }) => (
        <button key={id} className={ROW} onClick={() => onSnooze(time)} data-testid={`snooze-${id}`}>
          <span>{label}</span>
          <span className="text-[#5f6368] whitespace-nowrap">{formatSnoozeTime(time, clockFormat)}</span>
        </button>
      ))}
      <div className="border-t border-[#e0e0e0] mt-2 pt-3 px-3">
        <label className="text-xs text-[#5f6368]" htmlFor="snooze-custom">Pick a date and time</label>
        <div className="flex gap-2 mt-1.5">
          <input
            id="snooze-custom"
            type="datetime-local"
            className="flex-1 min-w-0 text-sm border border-[#dadce0] rounded-lg px-3 py-2 focus:outline-none focus:border-[#0b57d0] bg-white text-[#202124]"
            value={custom}
            min={format(new Date(Date.now() + 60_000), "yyyy-MM-dd'T'HH:mm")}
            onChange={e => setCustom(e.target.value)}
            data-testid="input-snooze-time"
          />
          <Button disabled={!inFuture} onClick={() => onSnooze(customTime!)} className="rounded-full" style={{ backgroundColor: "#0b57d0" }} data-testid="button-snooze-custom">
            Snooze
          </Button>
        </div>
        {customTime && !inFuture && <p className="text-xs text-[#c5221f] mt-1.5">Choose a time in the future.</p>}
      </div>
    </div>
  );
}

/** Asks when the given messages should come back. */
export function SnoozeDialog({ emails, clockFormat, onClose, onSnooze, onReturn }: {
  emails: Email[] | null;
  clockFormat: "12h" | "24h";
  onClose: () => void;
  onSnooze: (ids: string[], until: Date) => void;
  onReturn: (ids: string[]) => void;
}) {
  useBackToClose(!!emails, onClose);
  const ids = emails?.map(e => e.id) || [];
  const isSnoozed = !!emails?.length && emails.every(e => e.folder === "snoozed");
  return (
    <Dialog open={!!emails} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-sm w-[calc(100%-2rem)] rounded-2xl p-4 gap-3" data-testid="dialog-snooze">
        <DialogHeader className="px-3 pt-1 text-left min-w-0">
          <DialogTitle className="text-base font-medium">{isSnoozed ? "Change snooze" : "Snooze until"}</DialogTitle>
          <DialogDescription className="text-xs">It comes back to the top of your inbox then, or sooner if someone replies.</DialogDescription>
        </DialogHeader>
        <SnoozeChoices isSnoozed={isSnoozed} clockFormat={clockFormat} onSnooze={(until) => onSnooze(ids, until)} onReturn={() => onReturn(ids)} />
      </DialogContent>
    </Dialog>
  );
}

/** Marks mail that is snoozed, or that has just come back and hasn't been read. */
export function SnoozeChip({ email, clockFormat }: { email: Email; clockFormat: "12h" | "24h" }) {
  const waiting = email.folder === "snoozed" && email.snoozedUntil;
  const returned = email.folder === "inbox" && email.snoozeReturnedAt && email.isUnread;
  if (!waiting && !returned) return null;
  return (
    <span className="inline-flex items-center gap-1 mr-1.5 px-1.5 py-0.5 rounded text-[10px] font-medium flex-shrink-0 bg-[#fef7e0] text-[#b06000] border border-[#f5d565]" data-testid={`status-snoozed-${email.id}`}>
      <AlarmClock className="h-2.5 w-2.5" />
      {waiting ? formatSnoozeTime(email.snoozedUntil!, clockFormat) : "Snoozed earlier"}
    </span>
  );
}
