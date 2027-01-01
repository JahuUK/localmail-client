import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, X } from "lucide-react";
import type { GeneralSettings } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { useRecovery } from "@/components/settings/backup-recovery";

/**
 * Suggests letting the password open backups, since that only helps if it is
 * turned on before the server is lost. Once hidden, it stays hidden on every device.
 */
export function RecoveryReminder({ settings, onOpenBackup }: { settings?: GeneralSettings; onOpenBackup: () => void }) {
  const queryClient = useQueryClient();
  const recovery = useRecovery();
  if (!settings || settings.hideRecoveryReminder || recovery?.state !== "off") return null;

  const hide = () => {
    queryClient.setQueryData<GeneralSettings>(["/api/settings"], old => old && { ...old, hideRecoveryReminder: true });
    // If saving fails, it is only shown again later.
    apiRequest("PUT", "/api/settings", { hideRecoveryReminder: true }).catch(() => {});
  };

  return (
    <div role="status" className="flex items-start gap-3 pl-4 pr-2 py-2.5 bg-[#e8f0fe] border-b border-[#c5d8fd] text-sm" data-testid="recovery-reminder">
      <ShieldCheck className="h-5 w-5 flex-shrink-0 text-[#1a73e8]" />
      <div className="flex-1 min-w-0 md:flex md:items-center md:gap-4">
        <div className="flex-1 min-w-0">
          <div className="font-medium text-[#202124]">Could you get your mail back if this server broke?</div>
          <div className="text-xs text-[#3c4043] mt-0.5">Let your LocalMail password open your backups, so you don't need the encryption key.</div>
        </div>
        <button onClick={onOpenBackup} className="mt-2 md:mt-0 h-9 md:h-7 px-3 rounded-full text-xs font-medium border border-[#1a73e8] text-[#1a73e8] hover:bg-[#1a73e8]/10" data-testid="button-recovery-reminder-open">
          Set up in Backup
        </button>
      </div>
      <button onClick={hide} className="p-1.5 rounded-full hover:bg-[#1a73e8]/10 text-[#5f6368] flex-shrink-0" title="Don't show again" aria-label="Don't show this again" data-testid="button-recovery-reminder-hide">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
