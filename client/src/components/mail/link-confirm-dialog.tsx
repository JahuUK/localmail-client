import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useBackToClose } from "@/hooks/use-back-to-close";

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
  useBackToClose(true, onCancel);
  let domain = "";
  try { domain = new URL(url).hostname; } catch {}

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onCancel(); }}>
      <DialogContent className="sm:max-w-[460px]" aria-describedby="link-confirm-desc">
        <DialogTitle className="flex items-center gap-2 text-base">
          <ExternalLink className="h-4 w-4 text-[#f29900]" />
          Opening external link
        </DialogTitle>
        <div id="link-confirm-desc" className="space-y-3 text-sm">
          <p className="text-[#5f6368]">You are about to leave LocalMail and open:</p>
          <div className="px-3 py-2 bg-[#f6f8fc] border border-[#dadce0] rounded-lg font-mono text-xs break-all text-[#202124]">
            {url}
          </div>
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
        <div className="flex justify-end gap-2 mt-2">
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
