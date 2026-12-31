import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  useSettingsPanel, GroupHeading, PILL, SettingRow, SettingSection, SettingsLoading, SettingsPage, ToggleRow,
} from "@/components/settings/shared";
import { BlockedSenders } from "@/components/settings/blocked-senders";
import { ReviewList } from "@/components/settings/review-list";
import { DeviceNotifications, InstallApp } from "@/components/settings/device-notifications";

// ─── Appearance panel ─────────────────────────────────────────────────────────

export function AppearancePanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <SettingsLoading />;

  return (
    <SettingsPage title="Appearance" subtitle="Adjust how LocalMail looks and feels" isPending={isPending}>
      <ToggleRow
        label="Dark mode"
        description="Switch between light and dark colour themes"
        checked={s.darkMode}
        onChange={(v) => update({ darkMode: v })}
        testId="toggle-dark-mode"
      />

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

      <GroupHeading>Email list</GroupHeading>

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

      <SettingSection label="Emails per page" description="How many emails the list shows at a time">
        <div className="flex gap-3 flex-wrap">
          {([10, 20, 50, 100] as const).map(n => (
            <button key={n} onClick={() => update({ emailsPerPage: n })} className={PILL((s.emailsPerPage || 20) === n)} data-testid={`button-perpage-${n}`}>
              {n}
            </button>
          ))}
        </div>
      </SettingSection>

      <Separator />

      <ToggleRow
        label="Conversation view"
        description="Show an email and its replies together as one item"
        checked={s.conversationView !== false}
        onChange={(v) => update({ conversationView: v })}
        testId="toggle-conversation-view"
      />

      <ToggleRow
        label="Show labels on emails"
        description="Display colour-coded label badges in the list and reading view"
        checked={s.showLabels !== false}
        onChange={(v) => update({ showLabels: v })}
        testId="toggle-show-labels"
      />

      <ToggleRow
        label="Account and label tags on phones"
        description="Show the coloured tags under each email in the list on small screens"
        checked={s.mobileShowTagRow !== false}
        onChange={(v) => update({ mobileShowTagRow: v })}
        testId="toggle-mobile-tag-row"
      />
    </SettingsPage>
  );
}

/** Mail from before pictures were saved shows none until they are loaded, one email at a time or all at once here. */
function OlderPictures() {
  const { toast } = useToast();
  const start = useMutation({
    mutationFn: async (): Promise<{ count: number }> => (await apiRequest("POST", "/api/pictures/older")).json(),
    onSuccess: ({ count }) => toast({ title: count ? `Saving the pictures of ${count} email${count === 1 ? "" : "s"} in the background` : "Those pictures are already saved" }),
    onError: (err: Error) => toast({ title: "Could not start", description: err.message, variant: "destructive" }),
  });
  return (
    <SettingRow label="Pictures in mail you already have" description="Save them for the last 90 days of mail in one go. Senders see all of it load at once, which says nothing about what you read. Spam and Trash are left out.">
      <Button variant="outline" size="sm" onClick={() => start.mutate()} disabled={start.isPending} data-testid="button-save-older-pictures">Save pictures</Button>
    </SettingRow>
  );
}

// ─── Security panel ───────────────────────────────────────────────────────────

export function SecurityPanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <SettingsLoading />;

  const trustedDomains: string[] = s.trustedDomains || [];

  const addTrustedDomain = (text: string) => {
    const d = text.toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
    if (d && !trustedDomains.includes(d)) update({ trustedDomains: [...trustedDomains, d] });
    return true;
  };

  return (
    <SettingsPage title="Privacy & security" subtitle="Protection against tracking, unsafe links and dangerous attachments in the emails you receive" isPending={isPending}>
      <ToggleRow
        label="Block tracking pixels"
        description="Remove the invisible images that senders embed to detect if and when you open their email."
        checked={s.blockTrackingPixels !== false}
        onChange={(v) => update({ blockTrackingPixels: v })}
        testId="toggle-block-tracking-pixels"
      />

      {s.blockTrackingPixels !== false && (
        <ToggleRow
          label="Show tracking blocked notice"
          description="Display a green notice inside an email when tracking pixels were found and removed."
          checked={s.showTrackingPixelNotice !== false}
          onChange={(v) => update({ showTrackingPixelNotice: v })}
          testId="toggle-show-tracking-notice"
        />
      )}

      <ToggleRow
        label="Save pictures when mail arrives"
        description="Load the pictures in every new email as soon as it arrives, and show those copies when you open it. The sender can't tell whether or when you read it, only that your address works. Copies take up to 2 GB, then the oldest go first. They are not in backups."
        checked={s.savePictures !== false}
        onChange={(v) => update({ savePictures: v })}
        testId="toggle-save-pictures"
      />

      {s.savePictures !== false && <OlderPictures />}

      <ToggleRow
        label="Warn on dangerous attachments"
        description="Highlight attachments with executable or script file types (e.g. .exe, .bat, .ps1, .js) that could run malicious code."
        checked={s.warnDangerousAttachments !== false}
        onChange={(v) => update({ warnDangerousAttachments: v })}
        testId="toggle-warn-dangerous-attachments"
      />

      <ToggleRow
        label="Confirm external links"
        description="Show a confirmation dialog before opening any link in an email. You can trust specific domains to skip the prompt for them."
        checked={s.confirmExternalLinks !== false}
        onChange={(v) => update({ confirmExternalLinks: v })}
        testId="toggle-confirm-external-links"
      />

      {s.confirmExternalLinks !== false && (
        <ReviewList
          title="Trusted domains"
          noun={["domain", "domains"]}
          items={trustedDomains}
          empty={`Links to a trusted domain open without asking. Tick "Don't warn me again" when you open a link to add one.`}
          placeholder="example.com"
          addLabel="Add"
          onAdd={addTrustedDomain}
          onRemove={(domains) => update({ trustedDomains: trustedDomains.filter(d => !domains.includes(d)) })}
          removeNote="LocalMail will ask again before it opens links to them."
          testId="trusted-domains"
        />
      )}
    </SettingsPage>
  );
}

// ─── Notifications panel ──────────────────────────────────────────────────────

export function NotificationsPanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <SettingsLoading />;

  return (
    <SettingsPage title="Notifications" subtitle="Control how and when LocalMail alerts you to new activity" isPending={isPending}>
      <ToggleRow
        label="New mail notifications"
        description="Alert me on my devices when new email arrives in the inbox. Turn this off to silence all of them."
        checked={s.notifyNewMail}
        onChange={(v) => update({ notifyNewMail: v })}
        testId="switch-notify-new-mail"
      />

      <Separator />

      <DeviceNotifications enabled={!!s.notifyNewMail} />

      <Separator />

      <InstallApp />
    </SettingsPage>
  );
}

// ─── Vacation Reply panel ─────────────────────────────────────────────────────

export function VacationPanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <SettingsLoading />;

  const inputCls = "w-full px-3 py-2.5 text-sm border border-[#dadce0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1a73e8] focus:border-transparent bg-white";

  return (
    <SettingsPage title="Vacation reply" subtitle="Automatically send a reply when you receive emails while away" isPending={isPending}>
      <ToggleRow
        label="Enable vacation auto-reply"
        description="Sends a canned reply to every new sender while active"
        checked={s.vacationReplyEnabled}
        onChange={(v) => update({ vacationReplyEnabled: v })}
        testId="switch-vacation-enabled"
      />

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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
    </SettingsPage>
  );
}

// ─── Trash and spam panel ────────────────────────────────────────────────────────────

export function RetentionPanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <SettingsLoading />;

  return (
    <SettingsPage title="Trash & spam" subtitle="Who is blocked, and how long deleted and spam emails are kept" isPending={isPending}>
      <BlockedSenders />

      <Separator />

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
    </SettingsPage>
  );
}
