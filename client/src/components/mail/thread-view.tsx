import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Trash2, Archive, Star, Reply, ReplyAll, Forward, ChevronDown, Loader2, MailOpen, ChevronUp,
  ShieldCheck, AlarmClock,
} from "lucide-react";
import { format } from "date-fns";
import type { Email, EmailLabel, GeneralSettings, MailAccount } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { wrapForwarded } from "@/lib/signature";
import { AttachmentPreview, FilesNotKeptNote } from "@/components/mail/attachments";
import { RepliedIcon } from "@/components/mail/replied";
import { snoozable } from "@/components/mail/snooze";
import { EmailBody } from "@/components/mail/email-body";
import { emailHtml, escapeHtml, quotableHtml } from "@/lib/emailHtml";
import { makeSnippet } from "@shared/snippet";
import { getAvatarColor, formatEmailDate, type ComposeDefaults } from "@/lib/mail";

function ThreadEmailCard({
  email,
  expanded,
  onToggle,
  clockFormat,
  onStar,
  onReply,
  onReplyAll,
  onForward,
  onCompose,
}: {
  email: Email;
  expanded: boolean;
  onToggle: () => void;
  clockFormat: "12h" | "24h";
  onStar: () => void;
  onReply: (fullEmail: Email) => void;
  onReplyAll: (fullEmail: Email) => void;
  onForward: (fullEmail: Email) => void;
  onCompose: (defaults: ComposeDefaults) => void;
}) {
  const settingsQuery = useQuery<GeneralSettings>({ queryKey: ["/api/settings"] });

  const fullEmailQuery = useQuery<Email>({
    queryKey: [`/api/emails/${email.id}`],
    enabled: expanded,
  });
  const fullEmail = fullEmailQuery.data || email;

  const toLine = email.to?.map(t => t.name || t.email).join(", ") || "";

  return (
    <div className="border border-[#dadce0] rounded-xl overflow-hidden bg-white dark:bg-[#2d2e30] dark:border-[#3c4043] shadow-sm">
      <div
        className="flex items-center px-4 py-3 cursor-pointer hover:bg-[#f6f8fc] dark:hover:bg-[#35363a] gap-3 select-none"
        onClick={onToggle}
        data-testid={`thread-card-${email.id}`}
      >
        <div className="w-8 h-8 rounded-full text-white flex items-center justify-center text-sm font-bold flex-shrink-0" style={{ backgroundColor: getAvatarColor(email.sender.email) }}>
          {(email.sender.name || email.sender.email).charAt(0).toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`text-sm truncate flex-shrink-0 max-w-[60%] md:max-w-none ${email.isUnread ? "font-bold text-[#202124] dark:text-[#e8eaed]" : "text-[#3c4043] dark:text-[#bdc1c6]"}`}>
              {email.sender.name || email.sender.email}
            </span>
            <RepliedIcon repliedAt={email.repliedAt} clockFormat={clockFormat} />
            {!expanded && (
              <span className="text-xs text-[#5f6368] truncate">{makeSnippet(email.snippet || "")}</span>
            )}
          </div>
          {expanded && toLine && (
            <div className="text-xs text-[#5f6368] truncate">to {toLine}</div>
          )}
        </div>
        <div className="flex items-center gap-2 ml-2 flex-shrink-0">
          <button
            onClick={(e) => { e.stopPropagation(); onStar(); }}
            title={email.isStarred ? "Remove star" : "Add star"}
            className="p-1 rounded-full hover:bg-[#f1f3f4] dark:hover:bg-[#3c4043]"
          >
            <Star className={`h-4 w-4 ${email.isStarred ? "fill-[#f4b400] text-[#f4b400]" : "text-[#c4c7c5]"}`} />
          </button>
          <span className="text-xs text-[#5f6368] whitespace-nowrap">{formatEmailDate(email.date, clockFormat)}</span>
          {expanded ? <ChevronUp className="h-4 w-4 text-[#5f6368]" /> : <ChevronDown className="h-4 w-4 text-[#5f6368]" />}
        </div>
      </div>

      {expanded && (
        <div className="border-t border-[#f0f0f0] dark:border-[#3c4043]">
          {fullEmailQuery.isLoading ? (
            <div className="py-12 text-center text-sm text-[#5f6368]">
              <Loader2 className="h-5 w-5 animate-spin mx-auto" />
            </div>
          ) : (
            <div className="px-4 md:px-6 py-4">
              {(fullEmail.trackingPixelsBlocked ?? 0) > 0 && settingsQuery.data?.showTrackingPixelNotice !== false && (
                <div className="flex items-center gap-2 mb-3 px-3 py-2 rounded-lg bg-[#e8f5e9] border border-[#c8e6c9] text-[#2e7d32] text-xs font-medium" data-testid={`banner-tracking-blocked-thread-${email.id}`}>
                  <ShieldCheck className="h-3.5 w-3.5 flex-shrink-0" />
                  {fullEmail.trackingPixelsBlocked} tracking pixel{fullEmail.trackingPixelsBlocked !== 1 ? "s" : ""} blocked
                </div>
              )}
              <EmailBody email={fullEmail} onCompose={onCompose} />
              {fullEmail.attachments && <AttachmentPreview attachments={fullEmail.attachments} html={emailHtml(fullEmail)} emailId={email.id} />}
              <FilesNotKeptNote email={fullEmail} />
              <div className="mt-5 flex gap-2 flex-wrap">
                <Button size="sm" variant="outline" className="rounded-full px-4 h-8 text-[#3c4043] border-[#dadce0] hover:bg-[#f1f3f4]" onClick={() => onReply(fullEmail)} data-testid={`thread-reply-${email.id}`}>
                  <Reply className="h-3.5 w-3.5 mr-1.5" />Reply
                </Button>
                <Button size="sm" variant="outline" className="rounded-full px-4 h-8 text-[#3c4043] border-[#dadce0] hover:bg-[#f1f3f4]" onClick={() => onReplyAll(fullEmail)} data-testid={`thread-replyall-${email.id}`}>
                  <ReplyAll className="h-3.5 w-3.5 mr-1.5" />Reply all
                </Button>
                <Button size="sm" variant="outline" className="rounded-full px-4 h-8 text-[#3c4043] border-[#dadce0] hover:bg-[#f1f3f4]" onClick={() => onForward(fullEmail)} data-testid={`thread-forward-${email.id}`}>
                  <Forward className="h-3.5 w-3.5 mr-1.5" />Forward
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ThreadView({
  emails,
  onBack,
  onArchiveAll,
  onSnooze,
  onDeleteAll,
  onStar,
  onToggleRead,
  clockFormat,
  onOpenCompose,
}: {
  emails: Email[];
  labels: EmailLabel[];
  showLabels: boolean;
  onBack: () => void;
  onArchiveAll: (ids: string[]) => void;
  onSnooze: (emails: Email[]) => void;
  onDeleteAll: (ids: string[]) => void;
  onStar: (id: string) => void;
  onToggleRead: (id: string, isUnread: boolean) => void;
  clockFormat: "12h" | "24h";
  onOpenCompose: (defaults: ComposeDefaults) => void;
}) {
  const sorted = useMemo(() =>
    [...emails].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()),
    [emails]
  );
  const accountsQuery = useQuery<MailAccount[]>({ queryKey: ["/api/accounts"] });
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set([sorted[sorted.length - 1]?.id]));

  const toggleExpanded = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const threadSubject = sorted[0]?.subject.replace(/^(Re|Fwd?|RE|FW?)(\[\d+\])?:\s*/gi, "").trim() || "(no subject)";

  const buildQuotedBody = (em: Email) => {
    const dateStr = escapeHtml(format(new Date(em.date), "EEE, MMM d, yyyy 'at' h:mm a"));
    const senderStr = `${escapeHtml(em.sender.name)} &lt;${escapeHtml(em.sender.email)}&gt;`;
    return `<br><br><div class="gmail_quote"><div style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex"><p>On ${dateStr}, ${senderStr} wrote:</p>${quotableHtml(em)}</div></div>`;
  };

  const handleReply = (fullEmail: Email) => {
    const reSubject = fullEmail.subject.startsWith("Re:") ? fullEmail.subject : `Re: ${fullEmail.subject}`;
    onOpenCompose({
      to: fullEmail.sender.email,
      subject: reSubject,
      body: buildQuotedBody(fullEmail),
      inReplyTo: fullEmail.messageId,
      accountEmail: fullEmail.accountEmail,
    });
  };

  const handleReplyAll = (fullEmail: Email) => {
    const myAccounts = (accountsQuery.data || []).map(a => a.email.toLowerCase());
    const allTo = [fullEmail.sender, ...(fullEmail.to || []), ...(fullEmail.cc || [])]
      .filter(p => !myAccounts.includes(p.email.toLowerCase()))
      .filter((p, i, arr) => arr.findIndex(x => x.email === p.email) === i)
      .map(p => p.email)
      .join(", ");
    const reSubject = fullEmail.subject.startsWith("Re:") ? fullEmail.subject : `Re: ${fullEmail.subject}`;
    onOpenCompose({
      to: allTo,
      subject: reSubject,
      body: buildQuotedBody(fullEmail),
      inReplyTo: fullEmail.messageId,
      accountEmail: fullEmail.accountEmail,
    });
  };

  const handleForward = (fullEmail: Email) => {
    const dateStr = format(new Date(fullEmail.date), "EEE, MMM d, yyyy 'at' h:mm a");
    const toStr = (fullEmail.to || []).map(t => `${escapeHtml(t.name)} &lt;${escapeHtml(t.email)}&gt;`).join(", ");
    const fwdHeader = `<br><br>---------- Forwarded message ---------<br>From: ${escapeHtml(fullEmail.sender.name)} &lt;${escapeHtml(fullEmail.sender.email)}&gt;<br>Date: ${dateStr}<br>Subject: ${escapeHtml(fullEmail.subject)}<br>To: ${toStr}<br><br>`;
    const fwdSubject = fullEmail.subject.startsWith("Fwd:") ? fullEmail.subject : `Fwd: ${fullEmail.subject}`;
    onOpenCompose({
      subject: fwdSubject,
      body: wrapForwarded(fwdHeader + quotableHtml(fullEmail)),
    });
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#f6f8fc] dark:bg-[#1f2123]">
      {/* Header */}
      <div className="bg-white dark:bg-[#2d2e30] border-b border-[#e0e0e0] dark:border-[#3c4043] px-4 py-3 flex items-center gap-3 flex-shrink-0">
        <h2 className="text-lg md:text-xl font-normal text-[#202124] dark:text-[#e8eaed] flex-1 break-words line-clamp-2">{threadSubject}</h2>
        <span className="hidden md:inline text-sm text-[#5f6368] flex-shrink-0">{emails.length} message{emails.length !== 1 ? "s" : ""}</span>
        <div className="flex items-center gap-1 ml-2">
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Archive all" onClick={() => onArchiveAll(emails.map(e => e.id))} data-testid="thread-archive-all">
            <Archive className="h-[18px] w-[18px] text-[#5f6368]" />
          </Button>
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Delete all" onClick={() => onDeleteAll(emails.map(e => e.id))} data-testid="thread-delete-all">
            <Trash2 className="h-[18px] w-[18px] text-[#5f6368]" />
          </Button>
          {snoozable(emails).length > 0 && (
            <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Snooze" onClick={() => onSnooze(emails)} data-testid="thread-snooze">
              <AlarmClock className="h-[18px] w-[18px] text-[#5f6368]" />
            </Button>
          )}
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Mark all as read" onClick={() => emails.filter(e => e.isUnread).forEach(e => onToggleRead(e.id, false))} data-testid="thread-mark-read-all">
            <MailOpen className="h-[18px] w-[18px] text-[#5f6368]" />
          </Button>
        </div>
      </div>

      {/* Email cards */}
      <div className="flex-1 overflow-y-auto px-2 md:px-4 lg:px-8 pt-2 md:pt-4 pb-16 space-y-2" data-testid="thread-email-list">
        {sorted.map(email => (
          <ThreadEmailCard
            key={email.id}
            email={email}
            expanded={expandedIds.has(email.id)}
            onToggle={() => toggleExpanded(email.id)}
            clockFormat={clockFormat}
            onStar={() => onStar(email.id)}
            onReply={handleReply}
            onReplyAll={handleReplyAll}
            onForward={handleForward}
            onCompose={onOpenCompose}
          />
        ))}
      </div>
    </div>
  );
}
