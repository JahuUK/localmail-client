import { useEffect, useState, useSyncExternalStore } from "react";
import { Bell, BellOff, Loader2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingSection } from "@/components/settings/shared";
import { useToast } from "@/hooks/use-toast";
import { isInstalledApp, isIos } from "@/lib/ios";
import {
  canInstall, getPushState, install, onInstallChange, sendTestPush, turnOffPush, turnOnPush, type PushState,
} from "@/lib/push";

const GUIDE_URL = "https://github.com/JahuUK/localmail-client/blob/main/deploy/phone.md";

const GuideLink = () => (
  <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer" className="text-[#1a73e8] underline" data-testid="link-phone-guide">
    Setup steps
  </a>
);

const STATES: Record<PushState, { title: string; text: React.ReactNode }> = {
  "on": {
    title: "On for this device",
    text: "New mail shows up here, also while LocalMail is closed.",
  },
  "off": {
    title: "Off for this device",
    text: "Turn this on to hear about new mail while LocalMail is closed.",
  },
  "blocked": {
    title: "Blocked by the browser",
    text: isIos
      ? "Open the iPhone's Settings app, then Notifications, LocalMail, and allow them. Then come back here."
      : "Allow notifications for LocalMail in the browser's site settings, then come back here.",
  },
  "needs-https": {
    title: "Needs a secure address",
    text: <>Browsers only allow notifications on an https:// address, and this one is http://. Tailscale can give LocalMail a private https:// address. <GuideLink /></>,
  },
  "needs-install": {
    title: "Add LocalMail to the Home Screen first",
    text: "iPhones only allow notifications from an app on the Home Screen. The steps are below. Then open LocalMail from its new icon and come back here.",
  },
  "unsupported": {
    title: "Not supported here",
    text: isIos
      ? "Update this iPhone to iOS 16.4 or later to get notifications."
      : "This browser can't show notifications from a web app. Chrome on Android can.",
  },
};

/** Turns notifications on or off for the browser or phone being used right now. */
export function DeviceNotifications({ enabled }: { enabled: boolean }) {
  const { toast } = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Looks again on return, since permission is changed in the browser's own settings
    const check = () => { getPushState().then(setState, () => setState("unsupported")); };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);
  if (!state) return null;

  const run = async (action: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    try {
      await action();
    } catch (err: any) {
      toast({ title: failed, description: err.message, variant: "destructive" });
    }
    setState(await getPushState());
    setBusy(false);
  };

  const { title, text } = STATES[state];
  const Icon = state === "on" ? Bell : BellOff;
  return (
    <SettingSection label="This device" description="Each phone and computer is turned on separately">
      <div className={`p-4 rounded-xl border space-y-3 ${state === "on" ? "bg-green-50 border-green-200" : "bg-[#f8f9fa] border-[#e0e0e0]"}`}>
        <div className="flex items-start gap-3">
          <Icon className={`h-5 w-5 flex-shrink-0 mt-0.5 ${state === "on" ? "text-green-700" : "text-[#5f6368]"}`} />
          <div>
            <p className="text-sm font-medium text-[#202124]" data-testid="text-push-state">{title}</p>
            <p className="text-xs text-[#5f6368] mt-0.5">{text}</p>
            {state === "on" && !enabled && (
              <p className="text-xs text-[#c5221f] mt-1">New mail notifications are switched off above, so nothing will arrive.</p>
            )}
          </div>
        </div>
        {(state === "on" || state === "off") && (
          <div className="flex flex-wrap items-center gap-2 pl-8">
            {state === "off" ? (
              <Button size="sm" disabled={busy} onClick={() => run(turnOnPush, "Could not turn on notifications")} data-testid="button-push-on">Turn on</Button>
            ) : (
              <>
                <Button size="sm" disabled={busy} onClick={() => run(sendTestPush, "Could not send a test")} data-testid="button-push-test">Send a test</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(turnOffPush, "Could not turn off notifications")} data-testid="button-push-off">Turn off</Button>
              </>
            )}
            {busy && <Loader2 className="h-4 w-4 animate-spin text-[#5f6368]" />}
          </div>
        )}
      </div>
      <p className="text-xs text-[#5f6368]">
        Your browser's notification service (Google's for Chrome, Apple's for iPhone) only passes on an encrypted signal that mail has arrived. This device
        then gets the sender and subject straight from LocalMail. If it can't reach LocalMail, the notification just says there is new mail.
      </p>
    </SettingSection>
  );
}

/** Offers to install LocalMail as an app, when the browser says it can be. */
export function InstallApp() {
  const installable = useSyncExternalStore(onInstallChange, canInstall);
  const isInstalled = isInstalledApp();
  return (
    <SettingSection label="LocalMail as an app" description="Gives LocalMail its own icon and window, on a phone or a computer">
      {isInstalled ? (
        <p className="text-sm text-[#202124]" data-testid="text-installed">You're using the installed app.</p>
      ) : installable ? (
        <Button size="sm" onClick={() => install()} data-testid="button-install-app">
          <Smartphone className="h-4 w-4" />
          Install LocalMail
        </Button>
      ) : isIos ? (
        <ol className="text-sm text-[#5f6368] list-decimal pl-5 space-y-1" data-testid="text-ios-install">
          <li>In Safari, tap the Share button. On newer iPhones it is behind the ••• button.</li>
          <li>Scroll down and tap Add to Home Screen.</li>
          <li>If there is an Open as Web App switch, leave it on. Tap Add.</li>
          <li>Open LocalMail from its new icon and sign in again.</li>
        </ol>
      ) : (
        <p className="text-sm text-[#5f6368]">
          {window.isSecureContext
            ? "In Chrome, open the ⋮ menu and choose Add to Home screen, then Install."
            : <>This also needs an https:// address. <GuideLink /></>}
        </p>
      )}
    </SettingSection>
  );
}
