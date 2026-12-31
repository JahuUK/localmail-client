import { useEffect, useState } from "react";
import {
  Trash2, ArrowLeft, Settings, Mail, Pencil, Tag, ChevronRight, Code, Folder, Sun, Shield,
  HardDrive, ShieldCheck, Bell, Palmtree, Info, PlusCircle, Smartphone,
} from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useIsMobile } from "@/hooks/use-mobile";
import { AboutPanel } from "@/components/settings/about-panel";
import { MyAccountsPanel, AddAccountPanel } from "@/components/settings/account-panels";
import { BackupSettings } from "@/components/settings/backup-settings";
import { ComposingPanel } from "@/components/settings/composing-panel";
import { FoldersSettings } from "@/components/settings/folders-settings";
import {
  AppearancePanel, NotificationsPanel, VacationPanel, SecurityPanel, MobilePanel, StoragePanel,
} from "@/components/settings/general-panels";
import { LabelsSettings } from "@/components/settings/labels-settings";
import { LogsPanel } from "@/components/settings/logs-panel";
import { RulesSettings } from "@/components/settings/rules-settings";

export type SettingsTab =
  "appearance" | "notifications" | "vacation" | "composing" |
  "accounts" | "add-account" | "rules" | "labels" | "folders" |
  "storage" | "backup" | "logs" | "security" | "mobile" | "about";

/** openOn: go straight to this page, instead of the one last looked at. */
export function SettingsDialog({ open, onOpenChange, openOn }: { open: boolean; onOpenChange: (v: boolean) => void; openOn?: SettingsTab | null }) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");
  const [mobileShowContent, setMobileShowContent] = useState(false);
  const isMobile = useIsMobile();
  useEffect(() => {
    if (!open || !openOn) return;
    setActiveTab(openOn);
    setMobileShowContent(true);
  }, [open, openOn]);
  useBackToClose(open && isMobile && mobileShowContent, () => setMobileShowContent(false));

  const GROUPS = [
    {
      label: "Preferences",
      items: [
        { id: "appearance" as const, label: "Appearance", icon: Sun },
        { id: "notifications" as const, label: "Notifications", icon: Bell },
        { id: "vacation" as const, label: "Vacation Reply", icon: Palmtree },
      ],
    },
    {
      label: "Email",
      items: [
        { id: "composing" as const, label: "Composing", icon: Pencil },
        { id: "accounts" as const, label: "My Accounts", icon: Mail },
        { id: "add-account" as const, label: "Add Account", icon: PlusCircle },
        { id: "rules" as const, label: "Rules", icon: Shield },
      ],
    },
    {
      label: "Organisation",
      items: [
        { id: "labels" as const, label: "Labels", icon: Tag },
        { id: "folders" as const, label: "Folders", icon: Folder },
      ],
    },
    {
      label: "System",
      items: [
        { id: "security" as const, label: "Security", icon: ShieldCheck },
        { id: "mobile" as const, label: "Mobile", icon: Smartphone },
        { id: "storage" as const, label: "Storage", icon: Trash2 },
        { id: "backup" as const, label: "Backup", icon: HardDrive },
        { id: "logs" as const, label: "Logs", icon: Code },
        { id: "about" as const, label: "About", icon: Info },
      ],
    },
  ];

  const allItems = GROUPS.flatMap((g): { id: string; label: string }[] => g.items);
  const activeLabel = allItems.find(i => i.id === activeTab)?.label ?? "Settings";

  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) setMobileShowContent(false); }}>
      <DialogContent className="max-w-full sm:max-w-[1060px] h-[100dvh] sm:h-[90vh] p-0 gap-0 rounded-none sm:rounded-lg flex flex-col" aria-describedby={undefined}>
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <div className="flex flex-1 min-h-0">

          {/* Sidebar — always visible on desktop; on mobile shown only when !mobileShowContent */}
          <div className={`${mobileShowContent ? "hidden" : "flex"} md:flex w-full md:w-[220px] border-r border-[#e0e0e0] bg-[#f6f8fc] flex-col flex-shrink-0 overflow-y-auto`}>
            <div className="px-5 py-4 flex items-center gap-2.5 border-b border-[#e0e0e0]">
              <Settings className="h-5 w-5 text-[#1a73e8]" />
              <span className="text-base font-semibold text-[#202124]">Settings</span>
            </div>
            <nav className="flex-1 py-2">
              {GROUPS.map(group => (
                <div key={group.label} className="mb-1">
                  <div className="px-5 py-2 text-[10px] font-bold uppercase tracking-widest text-[#9aa0a6]">
                    {group.label}
                  </div>
                  {group.items.map(item => (
                    <button
                      key={item.id}
                      onClick={() => { setActiveTab(item.id); setMobileShowContent(true); }}
                      className={`w-full flex items-center gap-3 px-5 py-3 md:py-2.5 text-sm transition-colors text-left rounded-none ${
                        activeTab === item.id
                          ? "bg-[#d3e3fd] text-[#001d35] font-medium"
                          : "text-[#444746] hover:bg-[#e8eaed]/70"
                      }`}
                      data-testid={`tab-settings-${item.id}`}
                    >
                      <item.icon className="w-4 h-4 flex-shrink-0" />
                      <span className="flex-1">{item.label}</span>
                      <ChevronRight className="w-4 h-4 text-[#9aa0a6] md:hidden" />
                    </button>
                  ))}
                </div>
              ))}
            </nav>
          </div>

          {/* Content area — always visible on desktop; on mobile shown only when mobileShowContent */}
          <div className={`${mobileShowContent ? "flex" : "hidden"} md:flex flex-1 flex-col min-h-0 bg-white`}>
            {/* Mobile back header */}
            <div className="flex items-center gap-2 px-4 py-3 border-b border-[#e0e0e0] md:hidden flex-shrink-0">
              <button
                onClick={() => setMobileShowContent(false)}
                className="p-1.5 rounded-full hover:bg-[#f1f3f4] transition-colors -ml-1"
                aria-label="Back to settings list"
                data-testid="button-settings-back"
              >
                <ArrowLeft className="h-5 w-5 text-[#5f6368]" />
              </button>
              <span className="text-base font-semibold text-[#202124]">{activeLabel}</span>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {activeTab === "appearance"    && <AppearancePanel />}
              {activeTab === "notifications" && <NotificationsPanel />}
              {activeTab === "vacation"      && <VacationPanel />}
              {activeTab === "composing"     && <ComposingPanel />}
              {activeTab === "accounts"      && <MyAccountsPanel />}
              {activeTab === "add-account"   && <AddAccountPanel />}
              {activeTab === "rules"         && <RulesSettings />}
              {activeTab === "labels"        && <LabelsSettings />}
              {activeTab === "folders"       && <FoldersSettings />}
              {activeTab === "security"      && <SecurityPanel />}
              {activeTab === "mobile"        && <MobilePanel />}
              {activeTab === "storage"       && <StoragePanel />}
              {activeTab === "backup"        && <BackupSettings />}
              {activeTab === "logs"          && <LogsPanel />}
              {activeTab === "about"         && <AboutPanel />}
            </div>
          </div>

        </div>
      </DialogContent>
    </Dialog>
  );
}
