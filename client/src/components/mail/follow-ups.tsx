import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import { format } from "date-fns";
import type { Email, GeneralSettings } from "@shared/schema";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { formatSnoozeTime } from "@/lib/snooze";

const CHOICES = [1, 2, 3, 5, 7, 14];
const inDays = (days: number) => days === 7 ? "1 week" : days === 14 ? "2 weeks" : `${days} day${days === 1 ? "" : "s"}`;

/** The reminder for a message being written. New emails start with the one from the settings, replies with none. */
export function useFollowUpChoice(isReply: boolean, initial?: number) {
  const settings = useQuery<GeneralSettings>({ queryKey: ["/api/settings"] }).data;
  const [chosen, setDays] = useState<number | null>(null);
  const days = chosen ?? initial ?? (isReply ? 0 : settings?.followUpDays ?? 0);
  return { days, setDays, reset: () => setDays(null) };
}

/** A bell that opens the device's own menu, so it works the same on a phone. */
export function FollowUpPicker({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  const title = days ? `Remind me if nobody replies within ${inDays(days)}` : "Remind me if nobody replies";
  return (
    <label className={`relative flex items-center gap-1 p-2 rounded-full hover:bg-[#f1f3f4] cursor-pointer focus-within:ring-2 focus-within:ring-[#0b57d0] ${days ? "text-[#0b57d0]" : "text-[#5f6368]"}`} title={title}>
      <BellRing className="h-4 w-4" />
      {days > 0 && <span className="text-xs whitespace-nowrap">{inDays(days)}</span>}
      <select
        className="absolute inset-0 w-full opacity-0 cursor-pointer text-base text-[#202124]"
        value={days}
        onChange={e => onChange(Number(e.target.value))}
        aria-label={title}
        data-testid="select-follow-up"
      >
        <option value={0}>No reminder</option>
        {Array.from(new Set([...CHOICES, ...(days ? [days] : [])])).sort((a, b) => a - b).map(d => (
          <option key={d} value={d}>If no reply in {inDays(d)}</option>
        ))}
      </select>
    </label>
  );
}

function useSetFollowUp() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async ({ id, days }: { id: string; days: number }) => {
      await apiRequest("PATCH", `/api/emails/${id}/follow-up`, { days });
    },
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (err: Error) => toast({ title: "Reminder not changed", description: err.message, variant: "destructive" }),
  });
}

/** The reminder on an open sent email. */
export function FollowUpLine({ email, clockFormat }: { email: Email; clockFormat: "12h" | "24h" }) {
  const setFollowUp = useSetFollowUp();
  const due = !!email.followUpAt && new Date(email.followUpAt).getTime() <= Date.now();
  return (
    <div className="flex items-center gap-x-1 text-xs text-[#5f6368] mt-1 -ml-2" data-testid="line-follow-up">
      <FollowUpPicker days={0} onChange={(days) => setFollowUp.mutate({ id: email.id, days })} />
      <span>
        {due ? "Nobody has replied yet"
          : email.followUpAt ? `Reminder ${formatSnoozeTime(email.followUpAt, clockFormat)} if nobody replies`
          : "No follow-up reminder"}
      </span>
      {email.followUpAt && (
        <button className="py-2 px-1 text-[#0b57d0] font-medium" onClick={() => setFollowUp.mutate({ id: email.id, days: 0 })} data-testid="button-follow-up-clear">Clear</button>
      )}
    </div>
  );
}

const SHOWN = 2;
const LATER_DAYS = 3;

/** The reminders seen so far. Outside the component, which goes away while a message is open. */
let announced: Set<string> | null = null;

/** Sent emails nobody has answered, shown above the inbox once their reminder is due. */
export function FollowUpBanner({ visible, notify, onOpen, onFollowUp }: {
  visible: boolean;
  notify: boolean;
  onOpen: (email: Email) => void;
  onFollowUp: (email: Email) => void;
}) {
  const { data: due } = useQuery<Email[]>({ queryKey: ["/api/follow-ups"], refetchInterval: 60_000 });
  const setFollowUp = useSetFollowUp();
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!due) return;
    const known = announced;
    const fresh = known ? due.filter(e => !known.has(e.id)) : [];
    announced = new Set(due.map(e => e.id));
    if (!notify || fresh.length === 0) return;
    try {
      new Notification("No reply yet", { body: fresh.map(e => e.subject).join(", "), icon: "/favicon.ico", tag: "localmail-follow-up" });
    } catch {
      // Android browsers have Notification but refuse to create one from a page
    }
  }, [due, notify]);

  if (!visible || !due?.length) return null;
  const action = "px-2 py-2 md:py-1 rounded text-xs font-medium text-[#0b57d0] hover:bg-[#e8eaed]/60 whitespace-nowrap";
  return (
    <div className="border-b border-[#e0e0e0] bg-[#fafbfd] max-h-[40dvh] overflow-y-auto flex-shrink-0" data-testid="follow-up-banner">
      {(showAll ? due : due.slice(0, SHOWN)).map(email => (
        <div key={email.id} className="flex flex-wrap md:flex-nowrap items-center gap-x-2 px-3 md:px-4 py-1.5" data-testid={`follow-up-${email.id}`}>
          <button className="flex items-center gap-2.5 min-w-0 w-full md:w-auto md:flex-1 text-left text-[13px] text-[#5f6368] py-1" onClick={() => onOpen(email)}>
            <BellRing className="h-4 w-4 flex-shrink-0 text-[#b06000]" />
            <span className="truncate">
              <span className="font-medium text-[#202124]">{email.subject || "(no subject)"}</span>
              {" "}No reply from {email.to.map(p => p.name || p.email).join(", ")} since {format(new Date(email.date), "d MMM")}
            </span>
          </button>
          <div className="flex items-center ml-5 md:ml-0">
            <button className={action} onClick={() => onFollowUp(email)} data-testid="button-follow-up-write">Follow up</button>
            <button className={action} disabled={setFollowUp.isPending} onClick={() => setFollowUp.mutate({ id: email.id, days: LATER_DAYS })} data-testid="button-follow-up-later">In {LATER_DAYS} days</button>
            <button className={action} disabled={setFollowUp.isPending} onClick={() => setFollowUp.mutate({ id: email.id, days: 0 })} data-testid="button-follow-up-dismiss">Dismiss</button>
          </div>
        </div>
      ))}
      {due.length > SHOWN && (
        <button className="w-full px-4 py-2 text-xs font-medium text-[#0b57d0] text-left" onClick={() => setShowAll(v => !v)} data-testid="button-follow-up-all">
          {showAll ? "Show fewer" : `Show all ${due.length} waiting for a reply`}
        </button>
      )}
    </div>
  );
}
