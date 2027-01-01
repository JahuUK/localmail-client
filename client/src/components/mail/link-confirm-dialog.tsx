import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useBackToClose } from "@/hooks/use-back-to-close";

// About three lines on a phone. Links carrying tracking or ticket data can run to thousands of characters.
const LONG_ADDRESS = 120;

// ─── External link confirmation dialog ───────────────────────────────────────

export function LinkConfirmDialog({
  url,
  onConfirm,
  onCancel,
  onTrust,
}: {
  url: string;
  onConfirm: () => void;
  onCancel: () => void;
  onTrust: (domain: string) => void;
}) {
  const [addToTrusted, setAddToTrusted] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const isLong = url.length > LONG_ADDRESS;
  useBackToClose(true, onCancel);
  let domain = "";
  try { domain = new URL(url).hostname; } catch {}

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onCancel(); }}>
      <DialogContent className="flex flex-col w-[calc(100%-2rem)] sm:max-w-[460px] rounded-lg" aria-describedby="link-confirm-desc">
        <DialogTitle className="flex items-center gap-2 pr-6 text-base">
          <ExternalLink className="h-4 w-4 text-[#f29900]" />
          Opening external link
        </DialogTitle>
        <div id="link-confirm-desc" className="min-h-0 -mx-1 px-1 overflow-y-auto space-y-3 text-sm">
          <p className="text-[#5f6368]">You are about to leave LocalMail and open{domain ? " a page on" : ""}:</p>
          {domain && <p className="text-base font-semibold break-all text-[#202124]" data-testid="text-link-domain">{domain}</p>}
          <div className="bg-[#f6f8fc] border border-[#dadce0] rounded-lg font-mono text-xs text-[#202124]">
            <div
              id="link-address"
              className={showAll ? "px-3 py-2 break-all max-h-[40dvh] overflow-y-auto overscroll-contain" : "mx-3 my-2 break-all line-clamp-3"}
              tabIndex={showAll ? 0 : undefined}
              data-testid="text-link-address"
            >
              {url}
            </div>
          </div>
          {isLong && (
            <button
              type="button"
              onClick={() => setShowAll(v => !v)}
              aria-expanded={showAll}
              aria-controls="link-address"
              className="py-1 text-[#1a73e8] font-medium hover:underline"
              data-testid="button-link-show-all"
            >
              {showAll ? "Show less" : "Show full address"}
            </button>
          )}
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={addToTrusted}
              onChange={(e) => setAddToTrusted(e.target.checked)}
              className="w-4 h-4 rounded"
              data-testid="checkbox-trust-domain"
            />
            <span className="text-[#5f6368]">
              Don't warn me about <span className="font-medium text-[#202124]">{domain}</span> again
            </span>
          </label>
        </div>
        <div className="flex flex-shrink-0 justify-end gap-2 mt-2">
          <Button variant="outline" onClick={onCancel} data-testid="button-link-cancel">Cancel</Button>
          <Button
            onClick={() => { if (addToTrusted && domain) onTrust(domain); onConfirm(); }}
            className="bg-[#1a73e8] hover:bg-[#1557b0] text-white"
            data-testid="button-link-open"
          >
            <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
            Open link
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
