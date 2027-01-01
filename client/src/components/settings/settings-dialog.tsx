import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Trash2, ArrowLeft, Settings, Mail, Pencil, ChevronRight, ScrollText, Folder, Sun, Filter,
  HardDrive, ShieldCheck, Bell, Palmtree, Info,
} from "lucide-react";
import type { GeneralSettings } from "@shared/schema";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCollectionProblems } from "@/lib/collection";
import { AboutPanel } from "@/components/settings/about-panel";
import { AccountsPanel } from "@/components/settings/account-panels";
import { BackupSettings } from "@/components/settings/backup-settings";
import { ComposingPanel } from "@/components/settings/composing-panel";
import {
  AppearancePanel, NotificationsPanel, RetentionPanel, SecurityPanel, VacationPanel,
} from "@/components/settings/general-panels";
import { LogsPanel } from "@/components/settings/logs-panel";
import { OrganisePanel } from "@/components/settings/organise-panel";
import { RulesSettings } from "@/components/settings/rules-settings";

// The hints are shown on phones, where the menu fills the screen.
const GROUPS = [
  {
    label: "General",
    items: [
      { id: "appearance", label: "Appearance", hint: "Dark mode, time format, email list", icon: Sun, Panel: AppearancePanel },
      { id: "notifications", label: "Notifications", hint: "New mail alerts, install as an app", icon: Bell, Panel: NotificationsPanel },
      { id: "security", label: "Privacy & security", hint: "Tracking, links, attachments", icon: ShieldCheck, Panel: SecurityPanel },
    ],
  },
  {
    label: "Mail",
    items: [
      { id: "accounts", label: "Accounts", hint: "Add, edit, automatic collection", icon: Mail, Panel: AccountsPanel },
      { id: "composing", label: "Composing & signatures", hint: "Send account, undo send, reminders", icon: Pencil, Panel: ComposingPanel },
      { id: "vacation", label: "Vacation reply", hint: "Automatic answer while you are away", icon: Palmtree, Panel: VacationPanel },
    ],
  },
  {
    label: "Organising",
    items: [
      { id: "organise", label: "Folders & labels", hint: "Create, rename, colours", icon: Folder, Panel: OrganisePanel },
      { id: "rules", label: "Rules", hint: "Sort incoming mail automatically", icon: Filter, Panel: RulesSettings },
      { id: "retention", label: "Trash & spam", hint: "Blocked senders, how long mail is kept", icon: Trash2, Panel: RetentionPanel },
    ],
  },
  {
    label: "System",
    items: [
      { id: "backup", label: "Backup", hint: "Download, cloud, restore", icon: HardDrive, Panel: BackupSettings },
      { id: "logs", label: "Logs", hint: "What LocalMail has been doing", icon: ScrollText, Panel: LogsPanel },
      { id: "about", label: "About", hint: "Version history", icon: Info, Panel: AboutPanel },
    ],
  },
] as const;

const ITEMS = GROUPS.flatMap(g => [...g.items]);
export type SettingsTab = (typeof ITEMS)[number]["id"];

/** Whether vacation replies are being sent, or will be once their start date comes. */
function isVacationOn(s: GeneralSettings | undefined): boolean {
  if (!s?.vacationReplyEnabled) return false;
  return !s.vacationEndDate || new Date(s.vacationEndDate).setHours(23, 59, 59, 999) >= Date.now();
}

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

  const problems = useCollectionProblems();
  const settings = useQuery<GeneralSettings>({ queryKey: ["/api/settings"] }).data;
  const badges: Partial<Record<SettingsTab, { text: string; className: string }>> = {};
  if (problems.length > 0) badges.accounts = { text: `${problems.length} not collecting`, className: "bg-[#fce8e6] text-[#c5221f]" };
  if (isVacationOn(settings)) badges.vacation = { text: "On", className: "bg-[#e8f0fe] text-[#0b57d0]" };

  const active = ITEMS.find(i => i.id === activeTab)!;

  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) setMobileShowContent(false); }}>
      <DialogContent className="max-w-full sm:max-w-[1060px] h-[100dvh] max-h-none sm:h-[90vh] overflow-hidden p-0 gap-0 rounded-none sm:rounded-lg flex flex-col" aria-describedby={undefined}>
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <div className="flex flex-1 min-h-0">

          {/* Sidebar — always visible on desktop; on mobile shown only when !mobileShowContent */}
          <div className={`${mobileShowContent ? "hidden" : "flex"} md:flex w-full md:w-[240px] border-r border-[#e0e0e0] bg-[#f6f8fc] flex-col flex-shrink-0 overflow-y-auto`}>
            <div className="px-5 py-4 flex items-center gap-2.5 border-b border-[#e0e0e0]">
              <Settings className="h-5 w-5 text-[#1a73e8]" />
              <span className="text-base font-semibold text-[#202124]">Settings</span>
            </div>
            <nav className="flex-1 py-2">
              {GROUPS.map(group => (
                <div key={group.label} className="mb-1">
                  <div className="px-5 pt-2 pb-1.5 text-[10px] font-bold uppercase tracking-widest text-[#9aa0a6]">
                    {group.label}
                  </div>
                  {group.items.map(item => (
                    <button
                      key={item.id}
                      onClick={() => { setActiveTab(item.id); setMobileShowContent(true); }}
                      className={`w-full flex items-center gap-3 px-5 py-2 md:py-2.5 text-sm transition-colors text-left rounded-none ${
                        activeTab === item.id && !isMobile
                          ? "bg-[#d3e3fd] text-[#001d35] font-medium"
                          : "text-[#444746] hover:bg-[#e8eaed]/70"
                      }`}
                      data-testid={`tab-settings-${item.id}`}
                    >
                      <item.icon className="w-4 h-4 flex-shrink-0" />
                      <span className="flex-1 min-w-0">
                        <span className="block">{item.label}</span>
                        <span className="block text-xs font-normal text-[#5f6368] md:hidden">{item.hint}</span>
                      </span>
                      {badges[item.id] && (
                        <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full flex-shrink-0 ${badges[item.id]!.className}`} data-testid={`badge-settings-${item.id}`}>
                          {badges[item.id]!.text}
                        </span>
                      )}
                      <ChevronRight className="w-4 h-4 text-[#9aa0a6] md:hidden" />
                    </button>
                  ))}
                </div>
              ))}
            </nav>
          </div>

          {/* Content area — always visible on desktop; on mobile shown only when mobileShowContent */}
          <div className={`${mobileShowContent ? "flex" : "hidden"} md:flex flex-1 flex-col min-h-0 min-w-0 bg-white`}>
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
              <span className="text-base font-semibold text-[#202124]">{active.label}</span>
            </div>
            <div key={activeTab} className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              <active.Panel />
            </div>
          </div>

        </div>
      </DialogContent>
    </Dialog>
  );
}
