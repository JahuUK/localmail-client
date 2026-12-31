import { useState } from "react";
import { X, Bell, BellOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import {
  useSettingsPanel, PanelHeader, SettingRow, TOGGLE, SettingSection, PILL,
} from "@/components/settings/shared";

// ─── Appearance panel ─────────────────────────────────────────────────────────

export function AppearancePanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <div className="p-8 text-sm text-[#5f6368]">Loading…</div>;

  return (
    <div className="p-8 max-w-[700px] space-y-7">
      <PanelHeader title="Appearance" subtitle="Adjust how LocalMail looks and feels" isPending={isPending} />

      <SettingRow label="Dark mode" description="Switch between light and dark colour themes">
        <button onClick={() => update({ darkMode: !s.darkMode })} className={TOGGLE(!!s.darkMode)} data-testid="toggle-dark-mode">
          <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow-sm transition-all ${s.darkMode ? "left-6" : "left-1"}`} />
        </button>
      </SettingRow>

      <Separator />

      <SettingSection label="Display density" description="Controls the vertical spacing between emails in the list view">
        <div className="flex gap-3 flex-wrap">
          {(["default", "comfortable", "compact"] as const).map(d => (
            <button key={d} onClick={() => update({ displayDensity: d })} className={PILL(s.displayDensity === d)} data-testid={`button-density-${d}`}>
              {d.charAt(0).toUpperCase() + d.slice(1)}
            </button>
          ))}
        </div>
        <p className="text-xs text-[#9aa0a6]">
          {s.displayDensity === "compact" ? "Compact: more emails fit on screen with tighter row height." :
           s.displayDensity === "comfortable" ? "Comfortable: larger rows with extra whitespace for easier reading." :
           "Default: balanced row height suitable for most screens."}
        </p>
      </SettingSection>

      <Separator />

      <SettingSection label="Time format" description="How timestamps appear throughout the app">
        <div className="flex gap-3 flex-wrap">
          {(["12h", "24h"] as const).map(cf => (
            <button key={cf} onClick={() => update({ clockFormat: cf })} className={PILL((s.clockFormat || "12h") === cf)} data-testid={`button-clock-${cf}`}>
              {cf === "12h" ? "12-hour  (1:30 PM)" : "24-hour  (13:30)"}
            </button>
          ))}
        </div>
      </SettingSection>

      <Separator />

      <SettingSection label="Emails per page" description="How many emails are shown before pagination kicks in">
        <div className="flex gap-3 flex-wrap">
          {([10, 20, 50, 100] as const).map(n => (
            <button key={n} onClick={() => update({ emailsPerPage: n })} className={PILL((s.emailsPerPage || 20) === n)} data-testid={`button-perpage-${n}`}>
              {n}
            </button>
          ))}
        </div>
      </SettingSection>

      <Separator />

      <SettingRow label="Conversation view" description="Group emails with the same subject into a single thread">
        <button onClick={() => update({ conversationView: !s.conversationView })} className={TOGGLE(!!s.conversationView)} data-testid="toggle-conversation-view">
          <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow-sm transition-all ${s.conversationView ? "left-6" : "left-1"}`} />
        </button>
      </SettingRow>

      <SettingRow label="Show labels on emails" description="Display colour-coded label badges in the list and reading view">
        <button onClick={() => update({ showLabels: !s.showLabels })} className={TOGGLE(!!s.showLabels)} data-testid="toggle-show-labels">
          <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow-sm transition-all ${s.showLabels ? "left-6" : "left-1"}`} />
        </button>
      </SettingRow>

    </div>
  );
}

// ─── Mobile panel ─────────────────────────────────────────────────────────────

export function MobilePanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <div className="p-8 text-sm text-[#5f6368]">Loading…</div>;

  return (
    <div className="p-8 max-w-[700px] space-y-7">
      <PanelHeader title="Mobile" subtitle="Options that only affect how LocalMail looks and behaves on small screens" isPending={isPending} />

      <SettingRow label="Show inbox tag row" description="Display the coloured account and label pills at the bottom of each email card on mobile">
        <button onClick={() => update({ mobileShowTagRow: !(s.mobileShowTagRow !== false) })} className={TOGGLE(s.mobileShowTagRow !== false)} data-testid="toggle-mobile-tag-row">
          <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow-sm transition-all ${s.mobileShowTagRow !== false ? "left-6" : "left-1"}`} />
        </button>
      </SettingRow>
    </div>
  );
}

// ─── Security panel ───────────────────────────────────────────────────────────

export function SecurityPanel() {
  const { s, update, isPending } = useSettingsPanel();
  const [newDomain, setNewDomain] = useState("");
  if (!s) return <div className="p-8 text-sm text-[#5f6368]">Loading…</div>;

  const trustedDomains: string[] = s.trustedDomains || [];

  const removeTrustedDomain = (domain: string) => {
    update({ trustedDomains: trustedDomains.filter(d => d !== domain) });
  };

  const addTrustedDomain = () => {
    const d = newDomain.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
    if (!d || trustedDomains.includes(d)) { setNewDomain(""); return; }
    update({ trustedDomains: [...trustedDomains, d] });
    setNewDomain("");
  };

  return (
    <div className="p-8 max-w-[700px] space-y-7">
      <PanelHeader title="Security" subtitle="Protect your privacy and guard against threats in incoming emails" isPending={isPending} />

      <SettingRow label="Block tracking pixels" description="Silently remove invisible 1×1 images senders embed to detect if and when you open their email.">
        <button onClick={() => update({ blockTrackingPixels: !(s.blockTrackingPixels !== false) })} className={TOGGLE(s.blockTrackingPixels !== false)} data-testid="toggle-block-tracking-pixels">
          <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow-sm transition-all ${s.blockTrackingPixels !== false ? "left-6" : "left-1"}`} />
        </button>
      </SettingRow>

      <SettingRow label="Show tracking blocked notice" description="Display a green notice inside an email when tracking pixels were found and removed.">
        <button onClick={() => update({ showTrackingPixelNotice: !(s.showTrackingPixelNotice !== false) })} className={TOGGLE(s.showTrackingPixelNotice !== false)} data-testid="toggle-show-tracking-notice">
          <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow-sm transition-all ${s.showTrackingPixelNotice !== false ? "left-6" : "left-1"}`} />
        </button>
      </SettingRow>

      <SettingRow label="Confirm external links" description="Show a confirmation dialog before opening any link in an email. You can trust specific domains to skip the prompt for them.">
        <button onClick={() => update({ confirmExternalLinks: !(s.confirmExternalLinks !== false) })} className={TOGGLE(s.confirmExternalLinks !== false)} data-testid="toggle-confirm-external-links">
          <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow-sm transition-all ${s.confirmExternalLinks !== false ? "left-6" : "left-1"}`} />
        </button>
      </SettingRow>

      <SettingRow label="Warn on dangerous attachments" description="Highlight attachments with executable or script file types (e.g. .exe, .bat, .ps1, .js) that could run malicious code.">
        <button onClick={() => update({ warnDangerousAttachments: !(s.warnDangerousAttachments !== false) })} className={TOGGLE(s.warnDangerousAttachments !== false)} data-testid="toggle-warn-dangerous-attachments">
          <div className={`w-4 h-4 bg-white rounded-full absolute top-1 shadow-sm transition-all ${s.warnDangerousAttachments !== false ? "left-6" : "left-1"}`} />
        </button>
      </SettingRow>

      {s.confirmExternalLinks !== false && (
        <SettingSection label="Trusted domains" description="Links to these domains will open directly without confirmation. Domains are added automatically when you click 'Don't warn me again' in the link dialog.">
          <div className="space-y-2">
            {trustedDomains.length === 0 ? (
              <p className="text-sm text-[#5f6368] italic">No trusted domains yet. Open an email link and tick "Don't warn me again" to add one.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {trustedDomains.map(domain => (
                  <div key={domain} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#e8f0fe] border border-[#c5d8fd] rounded-full text-sm text-[#1a73e8] font-medium">
                    <span data-testid={`trusted-domain-${domain}`}>{domain}</span>
                    <button onClick={() => removeTrustedDomain(domain)} className="text-[#5f6368] hover:text-[#c5221f] transition-colors" data-testid={`remove-trusted-domain-${domain}`} title="Remove">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addTrustedDomain(); }}
                placeholder="example.com"
                className="flex-1 px-3 py-2 text-sm border border-[#dadce0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1a73e8] focus:border-transparent"
                data-testid="input-new-trusted-domain"
              />
              <Button size="sm" onClick={addTrustedDomain} disabled={!newDomain.trim()} data-testid="button-add-trusted-domain">Add</Button>
            </div>
          </div>
        </SettingSection>
      )}
    </div>
  );
}

// ─── Notifications panel ──────────────────────────────────────────────────────

export function NotificationsPanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <div className="p-8 text-sm text-[#5f6368]">Loading…</div>;

  return (
    <div className="p-8 max-w-[700px] space-y-7">
      <PanelHeader title="Notifications" subtitle="Control how and when LocalMail alerts you to new activity" isPending={isPending} />

      <SettingSection label="Desktop notifications" description="Show a system pop-up when new emails arrive in your inbox">
        <SettingRow label="New mail notifications" description="Receive a desktop alert each time a new message lands">
          <Switch checked={!!s.notifyNewMail} onCheckedChange={(v) => update({ notifyNewMail: v })} data-testid="switch-notify-new-mail" />
        </SettingRow>

        {"Notification" in window && (
          <div className={`flex items-center justify-between gap-4 p-4 rounded-xl border mt-2 ${
            Notification.permission === "granted" ? "bg-green-50 border-green-200" :
            Notification.permission === "denied"  ? "bg-red-50 border-red-200" :
            "bg-amber-50 border-amber-200"
          }`}>
            <div className="flex items-center gap-3">
              <div className={`w-9 h-9 rounded-full flex items-center justify-center ${
                Notification.permission === "granted" ? "bg-green-100" : "bg-[#fce8e6]"
              }`}>
                {Notification.permission === "granted"
                  ? <Bell className="h-4 w-4 text-green-700" />
                  : <BellOff className="h-4 w-4 text-[#c5221f]" />}
              </div>
              <div>
                <p className="text-sm font-medium text-[#202124]">
                  Browser permission:{" "}
                  <span className={Notification.permission === "granted" ? "text-green-700" : Notification.permission === "denied" ? "text-[#c5221f]" : "text-amber-700"}>
                    {Notification.permission === "granted" ? "Allowed" : Notification.permission === "denied" ? "Blocked" : "Not yet asked"}
                  </span>
                </p>
                <p className="text-xs text-[#5f6368] mt-0.5">
                  {Notification.permission === "denied"
                    ? "Open your browser's site settings to unblock notifications."
                    : Notification.permission === "granted"
                    ? "Notifications are ready — they fire when new emails arrive."
                    : "Click Enable to grant permission for desktop alerts."}
                </p>
              </div>
            </div>
            {Notification.permission === "default" && (
              <Button size="sm" onClick={() => Notification.requestPermission()} data-testid="button-request-notification-permission">
                Enable
              </Button>
            )}
          </div>
        )}
      </SettingSection>
    </div>
  );
}

// ─── Vacation Reply panel ─────────────────────────────────────────────────────

export function VacationPanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <div className="p-8 text-sm text-[#5f6368]">Loading…</div>;

  const inputCls = "w-full px-3 py-2.5 text-sm border border-[#dadce0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1a73e8] focus:border-transparent bg-white";

  return (
    <div className="p-8 max-w-[700px] space-y-7">
      <PanelHeader title="Vacation Reply" subtitle="Automatically send a reply when you receive emails while away" isPending={isPending} />

      <SettingRow label="Enable vacation auto-reply" description="Sends a canned reply to every new sender while active">
        <Switch checked={!!s.vacationReplyEnabled} onCheckedChange={(v) => update({ vacationReplyEnabled: v })} data-testid="switch-vacation-enabled" />
      </SettingRow>

      {s.vacationReplyEnabled && (
        <div className="space-y-5 p-5 bg-[#f8f9fa] rounded-xl border border-[#e0e0e0]">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#5f6368] uppercase tracking-wide">Reply subject</label>
            <input
              type="text"
              value={s.vacationSubject || ""}
              onChange={(e) => update({ vacationSubject: e.target.value })}
              placeholder="Out of office"
              className={inputCls}
              data-testid="input-vacation-subject"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#5f6368] uppercase tracking-wide">Message body</label>
            <textarea
              value={s.vacationBody || ""}
              onChange={(e) => update({ vacationBody: e.target.value })}
              placeholder="I'm currently out of office and will reply when I return."
              rows={4}
              className={`${inputCls} resize-none`}
              data-testid="textarea-vacation-body"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#5f6368] uppercase tracking-wide">Start date (optional)</label>
              <input
                type="date"
                value={s.vacationStartDate ? s.vacationStartDate.split("T")[0] : ""}
                onChange={(e) => update({ vacationStartDate: e.target.value ? new Date(e.target.value).toISOString() : "" })}
                className={inputCls}
                data-testid="input-vacation-start"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#5f6368] uppercase tracking-wide">End date (optional)</label>
              <input
                type="date"
                value={s.vacationEndDate ? s.vacationEndDate.split("T")[0] : ""}
                onChange={(e) => update({ vacationEndDate: e.target.value ? new Date(e.target.value).toISOString() : "" })}
                className={inputCls}
                data-testid="input-vacation-end"
              />
            </div>
          </div>

          <p className="text-xs text-[#9aa0a6]">
            If dates are set, replies only fire within that window. Each unique sender gets at most one auto-reply per server session.
          </p>
        </div>
      )}
    </div>
  );
}

// ─── Storage panel ────────────────────────────────────────────────────────────

export function StoragePanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <div className="p-8 text-sm text-[#5f6368]">Loading…</div>;

  return (
    <div className="p-8 max-w-[700px] space-y-7">
      <PanelHeader title="Storage & Retention" subtitle="Control how long deleted and spam emails are kept before permanent removal" isPending={isPending} />

      <SettingSection label="Trash retention" description="Emails moved to Trash are permanently deleted after this period">
        <div className="flex gap-3 flex-wrap">
          {[30, 60, 90, 180].map(days => (
            <button key={days} onClick={() => update({ trashRetentionDays: days })} className={PILL((s.trashRetentionDays || 30) === days)} data-testid={`button-trash-${days}`}>
              {days} days
            </button>
          ))}
        </div>
        <p className="text-xs text-[#9aa0a6]">Trashed emails older than {s.trashRetentionDays || 30} days are removed permanently on the next cleanup cycle.</p>
      </SettingSection>

      <Separator />

      <SettingSection label="Spam retention" description="Emails in Spam are automatically purged after this period">
        <div className="flex gap-3 flex-wrap">
          {[7, 30, 60, 90].map(days => (
            <button key={days} onClick={() => update({ spamRetentionDays: days })} className={PILL((s.spamRetentionDays || 30) === days)} data-testid={`button-spam-${days}`}>
              {days} days
            </button>
          ))}
        </div>
        <p className="text-xs text-[#9aa0a6]">Spam older than {s.spamRetentionDays || 30} days is removed permanently on the next cleanup cycle.</p>
      </SettingSection>
    </div>
  );
}
