import { useRef, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Loader2 } from "lucide-react";
import type { GeneralSettings } from "@shared/schema";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useToast } from "@/hooks/use-toast";

// ─── Shared layout helpers ────────────────────────────────────────────────────

export function SettingRow({ label, description, children }: { label: string; description: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-0.5">
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-[#202124]">{label}</div>
        <div className="text-xs text-[#5f6368] mt-0.5">{description}</div>
      </div>
      <div className="flex-shrink-0">{children}</div>
    </div>
  );
}

export function SettingSection({ label, description, children }: { label: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <div>
        <div className="text-sm font-medium text-[#202124]">{label}</div>
        {description && <div className="text-xs text-[#5f6368] mt-0.5">{description}</div>}
      </div>
      {children}
    </div>
  );
}

/** The frame of every settings page. On a phone the bar above it already shows the title. */
export function SettingsPage({ title, subtitle, isPending, action, className = "max-w-[700px]", children }: {
  title: string; subtitle?: string; isPending?: boolean; action?: React.ReactNode; className?: string; children: React.ReactNode;
}) {
  return (
    <div className={`px-4 py-5 md:p-8 space-y-6 md:space-y-7 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 md:pb-5 border-b border-[#e0e0e0]">
        <div className="flex-1 basis-[260px] min-w-0">
          <h3 className="hidden md:block text-lg font-semibold text-[#202124] mb-0.5">{title}</h3>
          {subtitle && <p className="text-sm text-[#5f6368]">{subtitle}</p>}
        </div>
        {isPending && (
          <div className="flex items-center gap-1.5 text-xs text-[#5f6368] mt-1">
            <Loader2 className="h-3 w-3 animate-spin" />
            Saving…
          </div>
        )}
        {action && <div className="flex flex-wrap gap-2">{action}</div>}
      </div>
      {children}
    </div>
  );
}

export const SettingsLoading = () => <div className="px-4 py-5 md:p-8 text-sm text-[#5f6368]">Loading…</div>;

/** A heading over several related settings on one page. */
export const GroupHeading = ({ children }: { children: React.ReactNode }) => (
  <h4 className="text-xs font-semibold uppercase tracking-wide text-[#5f6368]">{children}</h4>
);

export function ToggleRow({ label, description, checked, onChange, testId }: {
  label: string; description: string; checked: boolean; onChange: (checked: boolean) => void; testId: string;
}) {
  return (
    <SettingRow label={label} description={description}>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} data-testid={testId}
        className="[&>span]:bg-white data-[state=unchecked]:bg-[#bdc1c6] dark:data-[state=unchecked]:bg-[#5f6368]" />
    </SettingRow>
  );
}

/** Asks before something is removed. Pass null as the title to keep it closed. */
export function ConfirmRemove({ title, description, action, onConfirm, onClose }: {
  title: string | null; description: string; action: string; onConfirm: () => void; onClose: () => void;
}) {
  useBackToClose(title !== null, onClose);
  // Keeps the words in place while the dialog fades out
  const shown = useRef({ title, description });
  if (title !== null) shown.current = { title, description };
  return (
    <AlertDialog open={title !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent data-testid="dialog-confirm-remove">
        <AlertDialogHeader>
          <AlertDialogTitle>{shown.current.title}</AlertDialogTitle>
          <AlertDialogDescription>{shown.current.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} data-testid="button-confirm-remove">{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function useSettingsPanel() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingUpdatesRef = useRef<Partial<GeneralSettings>>({});

  const settingsQuery = useQuery<GeneralSettings>({ queryKey: ["/api/settings"] });

  const updateMutation = useMutation({
    mutationFn: async (updates: Partial<GeneralSettings>) => {
      const res = await apiRequest("PUT", "/api/settings", updates);
      return res.json();
    },
    onSuccess: (data: GeneralSettings, updates) => {
      queryClient.setQueryData(["/api/settings"], data);
      // Emails opened before were loaded under the old setting
      if ("blockTrackingPixels" in updates || "savePictures" in updates) queryClient.resetQueries({ predicate: q => /^\/api\/emails\/[\w-]{36}$/.test(String(q.queryKey[0])) });
    },
    onError: (err: Error) => toast({ title: "Failed to save setting", description: err.message, variant: "destructive" }),
  });

  const update = useCallback((updates: Partial<GeneralSettings>) => {
    queryClient.setQueryData(["/api/settings"], (old: GeneralSettings | undefined) => old ? { ...old, ...updates } : old);
    pendingUpdatesRef.current = { ...pendingUpdatesRef.current, ...updates };
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      const batch = { ...pendingUpdatesRef.current };
      pendingUpdatesRef.current = {};
      updateMutation.mutate(batch);
    }, 300);
  }, [queryClient, updateMutation]);

  return { s: settingsQuery.data, update, isPending: updateMutation.isPending };
}

export const PILL = (active: boolean) =>
  `px-5 py-2 text-sm rounded-full border transition-all font-medium ${
    active ? "border-[#0b57d0] bg-[#e8f0fe] text-[#0b57d0]" : "border-[#dadce0] text-[#5f6368] hover:bg-[#f1f3f4]"
  }`;
