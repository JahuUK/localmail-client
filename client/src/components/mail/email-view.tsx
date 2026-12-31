import { useState, useCallback, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { reportSendResult, undoSend } from "@/lib/sendEmail";
import DOMPurify from "dompurify";
import {
  Trash2, Archive, Star, Clock, Reply, ReplyAll, Forward, Printer, MoreVertical, X, RefreshCw, Mail,
  AlertCircle, Loader2, Paperclip, Download, Eye, Code, MailOpen, ShieldCheck, Ban, AlarmClock,
} from "lucide-react";
import { format } from "date-fns";
import type { Email, Pop3Account, EmailLabel, GeneralSettings } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { wrapForwarded } from "@/lib/signature";
import { RepliedLine } from "@/components/mail/replied";
import { FollowUpLine } from "@/components/mail/follow-ups";
import { SnoozeChip, snoozable } from "@/components/mail/snooze";
import { AttachmentPreview } from "@/components/mail/attachments";
import { InlineReplyComposer } from "@/components/mail/inline-reply-composer";
import { LabelPopover } from "@/components/mail/label-controls";
import { LinkConfirmDialog } from "@/components/mail/link-confirm-dialog";
import type { ComposeDefaults } from "@/lib/mail";

export function EmailView({
  email,
  labels,
  showLabels,
  activeFolder,
  onBack,
  onArchive,
  onSnooze,
  onDelete,
  onStar,
  onToggleRead,
  onAddLabel,
  onRemoveLabel,
  onMarkAsSpam,
  onNotSpam,
  onBlockSender,
  onUnsubscribe,
  isUnsubscribing,
  onReply,
  onReplyAll,
  onForward,
  onForwardAsAttachment,
  clockFormat,
  signature,
  defaultSendAccountId,
  replyStyle,
  onPopOutCompose,
}: {
  email: Email;
  labels: EmailLabel[];
  showLabels: boolean;
  activeFolder: string;
  onBack: () => void;
  onArchive: () => void;
  onSnooze: () => void;
  onDelete: () => void;
  onStar: () => void;
  onToggleRead: () => void;
  onAddLabel: (labelId: string) => void;
  onRemoveLabel: (labelId: string) => void;
  onMarkAsSpam: () => void;
  onNotSpam: () => void;
  onBlockSender: () => void;
  onUnsubscribe: () => void;
  isUnsubscribing: boolean;
  onReply: () => void;
  onReplyAll: () => void;
  onForward: () => void;
  onForwardAsAttachment: () => void;
  clockFormat: "12h" | "24h";
  signature: string;
  defaultSendAccountId: string;
  replyStyle: "popout" | "inline";
  onPopOutCompose: (defaults: ComposeDefaults) => void;
}) {
  const [viewMode, setViewMode] = useState<"html" | "text">("html");
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [inlineReplyMode, setInlineReplyMode] = useState<"reply" | "replyAll" | "forward" | null>(null);
  const [inlineReplyDefaults, setInlineReplyDefaults] = useState<ComposeDefaults | null>(null);
  const [inlineReplyKey, setInlineReplyKey] = useState(0);
  const [linkConfirmUrl, setLinkConfirmUrl] = useState<string | null>(null);
  const getLabelById = (id: string) => labels.find(l => l.id === id);

  const settingsQuery = useQuery<GeneralSettings>({ queryKey: ["/api/settings"] });
  const confirmExternalLinks = settingsQuery.data?.confirmExternalLinks !== false;
  const trustedDomains: string[] = settingsQuery.data?.trustedDomains || [];

  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { toast: emailViewToast } = useToast();
  const [isRedownloading, setIsRedownloading] = useState(false);

  const handleRedownload = async () => {
    setIsRedownloading(true);
    setMoreMenuOpen(false);
    try {
      const res = await apiRequest("POST", `/api/emails/${email.id}/redownload`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Re-download failed");
      // Push the fresh email directly into the cache so the view updates immediately
      // without waiting for a background refetch
      if (data.email) {
        queryClient.setQueryData([`/api/emails/${email.id}`], data.email);
      }
      queryClient.invalidateQueries({ queryKey: ["/api/emails"] });
      emailViewToast({ title: data.message });
    } catch (err: any) {
      emailViewToast({ title: "Re-download failed", description: err.message, variant: "destructive" });
    } finally {
      setIsRedownloading(false);
    }
  };

  const addTrustedDomainMutation = useMutation({
    mutationFn: async (domain: string) => {
      const current: string[] = settingsQuery.data?.trustedDomains || [];
      if (current.includes(domain)) return;
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trustedDomains: [...current, domain] }),
      });
      if (!res.ok) throw new Error("Failed to save trusted domain");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/settings"] }),
  });

  const handleEmailBodyClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement).closest("a");
    if (!anchor) return;
    const href = anchor.href;
    if (!href || href.startsWith("mailto:")) return;
    if (!confirmExternalLinks) return;
    let domain = "";
    try { domain = new URL(href).hostname; } catch { return; }
    if (trustedDomains.includes(domain)) return;
    e.preventDefault();
    e.stopPropagation();
    setLinkConfirmUrl(href);
  }, [confirmExternalLinks, trustedDomains]);

  useEffect(() => {
    const handleClickOutside = () => { setMoreMenuOpen(false); };
    if (moreMenuOpen) {
      document.addEventListener("click", handleClickOutside);
      return () => document.removeEventListener("click", handleClickOutside);
    }
  }, [moreMenuOpen]);

  const fullEmailQuery = useQuery<Email>({
    queryKey: [`/api/emails/${email.id}`],
    enabled: !!email.id,
  });

  const fullEmail = fullEmailQuery.data || email;
  const canUndoSend = fullEmail.sendStatus === "sending" && !!fullEmail.nextSendAt && !fullEmail.sendError;
  const bodyHtmlContent = fullEmail.bodyHtml || (/<[a-z][\s\S]*>/i.test(fullEmail.body) ? fullEmail.body : "");
  const hasHtml = !!bodyHtmlContent;

  const sanitizedHtml = useMemo(() => {
    if (!bodyHtmlContent) return "";
    let html = bodyHtmlContent;
    if (fullEmail.attachments) {
      for (const att of fullEmail.attachments) {
        if (att.cid) {
          html = html.replace(
            new RegExp(`cid:${att.cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g'),
            `/api/emails/${email.id}/attachments/${att.id}`
          );
        }
      }
    }
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    });
    const result = DOMPurify.sanitize(html, {
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'textarea', 'button'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur'],
      ADD_ATTR: ['target', 'rel', 'align', 'valign', 'width', 'height', 'bgcolor', 'cellpadding', 'cellspacing', 'border', 'background', 'style'],
      ADD_TAGS: ['img', 'picture', 'source'],
      ALLOW_DATA_ATTR: false,
    });
    DOMPurify.removeHook('afterSanitizeAttributes');
    return result;
  }, [bodyHtmlContent, fullEmail.attachments, email.id]);

  const accountsQuery = useQuery<Pop3Account[]>({ queryKey: ["/api/accounts"] });
  const accounts = accountsQuery.data || [];
  const smtpAccounts = accounts.filter(a => a.smtpHost);

  const sanitizeForCompose = (html: string) => {
    return DOMPurify.sanitize(html, {
      FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'textarea', 'button'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur'],
      ALLOW_DATA_ATTR: false,
    });
  };

  const escapeHtml = (str: string) => {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  };

  const handlePrint = () => {
    const dateStr = format(new Date(fullEmail.date), "EEE, MMM d, yyyy 'at' h:mm a");
    const senderEmail = fullEmail.sender?.email || "";
    const senderName = fullEmail.sender?.name || "";
    const senderDisplay = senderName ? `${senderName} <${senderEmail}>` : senderEmail;
    const toList = (fullEmail.to || []).map((r: {name?: string; email: string}) =>
      r.name ? `${r.name} <${r.email}>` : r.email
    ).join(", ");
    const ccList = (fullEmail.cc || []).map((r: {name?: string; email: string}) =>
      r.name ? `${r.name} <${r.email}>` : r.email
    ).join(", ");
    const bodyHtml = sanitizedHtml
      ? sanitizedHtml
      : `<pre style="white-space:pre-wrap;font-family:inherit;font-size:11pt">${escapeHtml(fullEmail.body || "")}</pre>`;

    const win = window.open("", "_blank", "width=900,height=700");
    if (!win) return;
    win.document.write(`<!DOCTYPE html>
<html lang="en"><head>
  <meta charset="UTF-8">
  <title>${escapeHtml(fullEmail.subject || "(no subject)")}</title>
  <style>
    @page { margin: 2cm; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 11pt; color: #000; margin: 0; background: #fff; }
    h1 { font-size: 16pt; font-weight: bold; margin: 0 0 12pt 0; line-height: 1.3; }
    table.meta { border-collapse: collapse; font-size: 10pt; margin-bottom: 0; }
    table.meta td { vertical-align: top; padding: 2pt 0; }
    table.meta td.label { font-weight: bold; width: 52pt; padding-right: 8pt; white-space: nowrap; }
    hr { border: none; border-top: 2px solid #000; margin: 12pt 0 16pt 0; }
    .body { font-size: 11pt; line-height: 1.6; word-break: break-word; }
    .body img { max-width: 100% !important; height: auto !important; }
    .body a { color: #1a0dab; }
    * { box-sizing: border-box; }
  </style>
</head><body>
  <h1>${escapeHtml(fullEmail.subject || "(no subject)")}</h1>
  <table class="meta">
    <tr><td class="label">From:</td><td>${escapeHtml(senderDisplay)}</td></tr>
    <tr><td class="label">To:</td><td>${escapeHtml(toList)}</td></tr>
    ${ccList ? `<tr><td class="label">Cc:</td><td>${escapeHtml(ccList)}</td></tr>` : ""}
    <tr><td class="label">Date:</td><td>${escapeHtml(dateStr)}</td></tr>
  </table>
  <hr>
  <div class="body">${bodyHtml}</div>
</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => { win.print(); }, 300);
  };

  const buildQuotedBody = (em: Email, fullBody: string) => {
    const dateStr = escapeHtml(format(new Date(em.date), "EEE, MMM d, yyyy 'at' h:mm a"));
    const senderStr = `${escapeHtml(em.sender.name)} &lt;${escapeHtml(em.sender.email)}&gt;`;
    const sanitized = sanitizeForCompose(fullBody);
    return `<br><br><div class="gmail_quote"><div style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex"><p>On ${dateStr}, ${senderStr} wrote:</p>${sanitized}</div></div>`;
  };

  const openInlineReply = async (mode: "reply" | "replyAll" | "forward") => {
    try {
      const res = await fetch(`/api/emails/${email.id}`, { credentials: "include" });
      const full = await res.json();
      let defaults: ComposeDefaults = {};

      if (mode === "reply") {
        const quotedBody = buildQuotedBody(email, full.bodyHtml || full.body);
        const reSubject = email.subject.startsWith("Re:") ? email.subject : `Re: ${email.subject}`;
        defaults = {
          to: email.sender.email,
          subject: reSubject,
          body: quotedBody,
          inReplyTo: email.messageId,
          references: email.messageId,
          accountEmail: email.accountEmail,
        };
      } else if (mode === "replyAll") {
        const quotedBody = buildQuotedBody(email, full.bodyHtml || full.body);
        const reSubject = email.subject.startsWith("Re:") ? email.subject : `Re: ${email.subject}`;
        const myAccounts = accounts.map(a => a.email.toLowerCase());
        const allTo = [email.sender, ...(email.to || []), ...(email.cc || [])]
          .filter(r => !myAccounts.includes(r.email.toLowerCase()))
          .filter((r, i, arr) => arr.findIndex(x => x.email.toLowerCase() === r.email.toLowerCase()) === i);
        defaults = {
          to: allTo.map(r => r.email).join(", "),
          subject: reSubject,
          body: quotedBody,
          inReplyTo: email.messageId,
          references: email.messageId,
          accountEmail: email.accountEmail,
        };
      } else {
        const dateStr = escapeHtml(format(new Date(email.date), "EEE, MMM d, yyyy 'at' h:mm a"));
        const toStr = email.to.map((r: any) => `${escapeHtml(r.name)} &lt;${escapeHtml(r.email)}&gt;`).join(", ");
        const fwdHeader = `<br><br>---------- Forwarded message ---------<br>From: ${escapeHtml(email.sender.name)} &lt;${escapeHtml(email.sender.email)}&gt;<br>Date: ${dateStr}<br>Subject: ${escapeHtml(email.subject)}<br>To: ${toStr}<br><br>`;
        defaults = {
          subject: email.subject.startsWith("Fwd:") ? email.subject : `Fwd: ${email.subject}`,
          body: wrapForwarded(fwdHeader + sanitizeForCompose(full.bodyHtml || full.body)),
        };
      }

      if (replyStyle === "popout") {
        onPopOutCompose(defaults);
      } else {
        setInlineReplyDefaults(defaults);
        setInlineReplyMode(mode);
        setInlineReplyKey(k => k + 1);
      }
    } catch {}
  };

  const handlePopOut = (currentState: ComposeDefaults) => {
    setInlineReplyMode(null);
    setInlineReplyDefaults(null);
    onPopOutCompose(currentState);
  };

  const handleInlineClose = () => {
    setInlineReplyMode(null);
    setInlineReplyDefaults(null);
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden" data-testid="email-view">
      {/* Toolbar */}
      <div className="h-12 flex items-center px-2 gap-1 border-b border-[#e0e0e0] no-print">
        {activeFolder === "spam" ? (
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={onNotSpam} title="Not spam" data-testid="button-not-spam">
            <ShieldCheck className="h-[18px] w-[18px] text-[#5f6368]" />
          </Button>
        ) : (
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={onArchive} title="Archive" data-testid="button-archive">
            <Archive className="h-[18px] w-[18px] text-[#5f6368]" />
          </Button>
        )}
        <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={onDelete} title="Delete" data-testid="button-delete">
          <Trash2 className="h-[18px] w-[18px] text-[#5f6368]" />
        </Button>
        {snoozable([email]).length > 0 && (
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={onSnooze} title={email.folder === "snoozed" ? "Change snooze" : "Snooze"} data-testid="button-snooze">
            <AlarmClock className="h-[18px] w-[18px] text-[#5f6368]" />
          </Button>
        )}
        <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={onToggleRead} title={email.isUnread ? "Mark as read" : "Mark as unread"} data-testid="button-toggle-read">
          {email.isUnread ? <MailOpen className="h-[18px] w-[18px] text-[#5f6368]" /> : <Mail className="h-[18px] w-[18px] text-[#5f6368]" />}
        </Button>
        <Separator orientation="vertical" className="h-5 mx-1" />

        <LabelPopover email={email} labels={labels} onAddLabel={onAddLabel} onRemoveLabel={onRemoveLabel} />

        <Separator orientation="vertical" className="h-5 mx-1" />
        <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={() => openInlineReply("reply")} title="Reply" data-testid="button-reply">
          <Reply className="h-[18px] w-[18px] text-[#5f6368]" />
        </Button>
        <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={() => openInlineReply("replyAll")} title="Reply all" data-testid="button-reply-all">
          <ReplyAll className="h-[18px] w-[18px] text-[#5f6368]" />
        </Button>
        <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={() => openInlineReply("forward")} title="Forward" data-testid="button-forward">
          <Forward className="h-[18px] w-[18px] text-[#5f6368]" />
        </Button>

        {hasHtml && (
          <>
            <Separator orientation="vertical" className="h-5 mx-1" />
            <button
              onClick={() => setViewMode(viewMode === "html" ? "text" : "html")}
              className="flex items-center gap-1.5 px-2 py-1 rounded text-xs text-[#5f6368] hover:bg-[#f1f3f4] transition-colors"
              data-testid="button-toggle-view-mode"
              title={viewMode === "html" ? "View plain text" : "View HTML"}
            >
              {viewMode === "html" ? <Code className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span className="hidden md:inline">{viewMode === "html" ? "Plain text" : "HTML view"}</span>
            </button>
          </>
        )}

        <div className="relative ml-auto">
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" title="More actions" data-testid="button-more-actions"
            onClick={(e) => { e.stopPropagation(); setMoreMenuOpen(!moreMenuOpen); }}>
            <MoreVertical className="h-[18px] w-[18px] text-[#5f6368]" />
          </Button>
          {moreMenuOpen && (
            <div className="absolute right-0 top-full mt-1 bg-white border border-[#dadce0] rounded-lg shadow-lg py-1.5 w-52 z-20" data-testid="more-actions-menu">
              {/* Status */}
              <div className="px-3 pt-0.5 pb-1">
                <span className="text-[10px] font-semibold text-[#9aa0a6] uppercase tracking-wider">Status</span>
              </div>
              <button onClick={() => { onToggleRead(); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-toggle-read">
                {email.isUnread ? <MailOpen className="h-4 w-4 flex-shrink-0" /> : <Mail className="h-4 w-4 flex-shrink-0" />}
                {email.isUnread ? "Mark as read" : "Mark as unread"}
              </button>
              <button onClick={() => { onStar(); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-toggle-star">
                <Star className="h-4 w-4 flex-shrink-0" />
                {email.isStarred ? "Remove star" : "Add star"}
              </button>

              {/* Organize */}
              <div className="border-t border-[#e0e0e0] my-1" />
              <div className="px-3 pt-0.5 pb-1">
                <span className="text-[10px] font-semibold text-[#9aa0a6] uppercase tracking-wider">Organize</span>
              </div>
              {activeFolder === "spam" ? (
                <button onClick={() => { onNotSpam(); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-not-spam">
                  <ShieldCheck className="h-4 w-4 flex-shrink-0" />
                  Not spam
                </button>
              ) : (
                <>
                  <button onClick={() => { onArchive(); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-archive">
                    <Archive className="h-4 w-4 flex-shrink-0" />
                    Archive
                  </button>
                  <button onClick={() => { onMarkAsSpam(); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-mark-spam">
                    <AlertCircle className="h-4 w-4 flex-shrink-0" />
                    Mark as spam
                  </button>
                </>
              )}
              <button onClick={() => { onDelete(); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-delete">
                <Trash2 className="h-4 w-4 flex-shrink-0" />
                Delete
              </button>
              <button onClick={() => { onBlockSender(); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#c5221f] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-block-sender">
                <Ban className="h-4 w-4 flex-shrink-0" />
                Block sender
              </button>

              {/* Export & Share */}
              <div className="border-t border-[#e0e0e0] my-1" />
              <div className="px-3 pt-0.5 pb-1">
                <span className="text-[10px] font-semibold text-[#9aa0a6] uppercase tracking-wider">Export &amp; Share</span>
              </div>
              <button onClick={() => { onForwardAsAttachment(); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-forward-attachment">
                <Paperclip className="h-4 w-4 flex-shrink-0" />
                Forward as attachment
              </button>
              <button onClick={() => { window.open(`/api/emails/${email.id}/eml`, "_blank"); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-download-eml">
                <Download className="h-4 w-4 flex-shrink-0" />
                Download as .eml
              </button>
              <button onClick={() => { handlePrint(); setMoreMenuOpen(false); }} className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3" data-testid="menu-print">
                <Printer className="h-4 w-4 flex-shrink-0" />
                Print
              </button>
              {email.accountEmail && email.messageId && (
                <>
                  <div className="border-t border-[#e0e0e0] my-1" />
                  <button
                    onClick={handleRedownload}
                    disabled={isRedownloading}
                    className="w-full text-left px-3 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3 disabled:opacity-50"
                    data-testid="menu-redownload"
                  >
                    {isRedownloading
                      ? <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin" />
                      : <RefreshCw className="h-4 w-4 flex-shrink-0" />
                    }
                    Re-download from server
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Re-download in-progress banner */}
      {isRedownloading && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-[#e8f0fd] border-b border-[#c5d8f6] text-[#1a73e8] text-xs font-medium no-print" data-testid="banner-redownloading">
          <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin" />
          Re-downloading email from server — this may take a moment...
        </div>
      )}

      {/* Tracking pixel badge */}
      {(fullEmail.trackingPixelsBlocked ?? 0) > 0 && settingsQuery.data?.showTrackingPixelNotice !== false && (
        <div className="flex items-center gap-2 px-4 py-2 bg-[#e8f5e9] border-b border-[#c8e6c9] text-[#2e7d32] text-xs font-medium no-print" data-testid="banner-tracking-blocked">
          <ShieldCheck className="h-3.5 w-3.5 flex-shrink-0" />
          {fullEmail.trackingPixelsBlocked} tracking pixel{fullEmail.trackingPixelsBlocked !== 1 ? "s" : ""} blocked — sender cannot see if or when you opened this email.
        </div>
      )}

      {/* A plain scroller: ScrollArea grows to fit a wide newsletter, which cuts the message off on phones */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden" data-testid="email-scroll">
        <div className="px-4 md:px-6 py-4 md:py-6 min-w-0">
          {/* Subject + Labels */}
          <div className="flex items-start gap-2 mb-6">
            <div className="flex-1 min-w-0">
              <h1 className="text-lg md:text-[22px] font-normal text-[#202124] leading-6 md:leading-7 break-words">
                {fullEmail.subject}
              </h1>
              <RepliedLine repliedAt={email.repliedAt} clockFormat={clockFormat} />
              {fullEmail.folder === "sent" && fullEmail.sendStatus !== "failed" && fullEmail.sendStatus !== "sending" && <FollowUpLine email={fullEmail} clockFormat={clockFormat} />}
              {email.folder === "snoozed" && <div className="mt-1.5"><SnoozeChip email={email} clockFormat={clockFormat} /></div>}
            </div>
            <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full flex-shrink-0 hover:bg-[#f1f3f4] transition-colors" onClick={onStar} title={email.isStarred ? "Remove star" : "Add star"}>
              <Star className={`h-5 w-5 ${email.isStarred ? "fill-[#f4b400] text-[#f4b400]" : "text-[#c4c7c5]"}`} />
            </Button>
          </div>

          {fullEmail.scheduledFor && fullEmail.folder === "scheduled" && (
            <div className={`flex flex-wrap items-center gap-2 mb-4 px-3 py-2 rounded-lg border text-sm ${fullEmail.scheduleHeld ? "bg-[#fef7e0] border-[#f5d565] text-[#b06000]" : "bg-[#e8f0fe] border-[#c5d9f7] text-[#0b57d0]"}`} data-testid="banner-scheduled">
              <Clock className="h-4 w-4 flex-shrink-0" />
              <span className="flex-1 min-w-[200px]">
                {fullEmail.scheduleHeld && <>{fullEmail.scheduleHeld}<br /></>}
                {fullEmail.scheduleHeld ? "It was scheduled for " : "Scheduled to send "}{new Date(fullEmail.scheduledFor).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="text-xs h-7 border-current bg-transparent"
                onClick={async () => {
                  try {
                    await apiRequest("POST", `/api/emails/${email.id}/retry-send`);
                    reportSendResult(email.id);
                  } catch (err: any) {
                    toast({ title: "Not sent", description: err.message, variant: "destructive" });
                  }
                }}
                data-testid="button-send-scheduled-now"
              >
                Send now
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="text-xs h-7 border-current bg-transparent"
                onClick={async () => {
                  try {
                    await apiRequest("PATCH", `/api/emails/${email.id}/cancel-scheduled`);
                    queryClient.invalidateQueries();
                    toast({ title: "Schedule cancelled", description: "Moved to Drafts" });
                  } catch (err: any) {
                    toast({ title: "Cancel failed", description: err.message, variant: "destructive" });
                  }
                }}
                data-testid="button-cancel-scheduled"
              >
                Move to Drafts
              </Button>
            </div>
          )}
          {fullEmail.sendStatus === "sending" && (
            <div className="flex items-center gap-2 mb-4 px-3 py-2 rounded-lg bg-[#fef7e0] border border-[#f5d565] text-sm text-[#b06000]" data-testid="banner-sending">
              <div className="w-3 h-3 border-2 border-[#b06000] border-t-transparent rounded-full animate-spin flex-shrink-0" />
              <span className="flex-1">
                {canUndoSend
                  ? "This email is about to be sent."
                  : fullEmail.nextSendAt
                  ? `Not sent yet: ${fullEmail.sendError}. Trying again at ${new Date(fullEmail.nextSendAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}.`
                  : "Sending this email..."}
              </span>
              {canUndoSend && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs h-7 border-[#b06000] text-[#b06000] hover:bg-[#b06000] hover:text-white"
                  onClick={() => undoSend(email.id)}
                  data-testid="button-undo-sending"
                >
                  Undo
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                className="text-xs h-7 border-[#b06000] text-[#b06000] hover:bg-[#b06000] hover:text-white"
                onClick={async () => {
                  try {
                    await apiRequest("POST", `/api/emails/${email.id}/retry-send`);
                    reportSendResult(email.id);
                  } catch (err: any) {
                    toast({ title: "Retry failed", description: err.message, variant: "destructive" });
                  }
                }}
                data-testid="button-retry-sending"
              >
                {canUndoSend ? "Send now" : "Retry"}
              </Button>
            </div>
          )}
          {fullEmail.sendStatus === "failed" && (
            <div className="flex items-center gap-2 mb-4 px-3 py-2 rounded-lg bg-[#fce8e6] border border-[#f5c6c2] text-sm text-[#c5221f]" data-testid="banner-send-failed">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <span className="flex-1">
                Failed to send: {fullEmail.sendError || "Unknown error"}
                {!fullEmail.sendAccountId && " Files attached to this older email were not saved, so a retry sends it without them."}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="text-xs h-7 border-[#c5221f] text-[#c5221f] hover:bg-[#c5221f] hover:text-white"
                onClick={async () => {
                  try {
                    await apiRequest("POST", `/api/emails/${email.id}/retry-send`);
                    reportSendResult(email.id);
                  } catch (err: any) {
                    toast({ title: "Retry failed", description: err.message, variant: "destructive" });
                  }
                }}
                data-testid="button-retry-send"
              >
                Retry
              </Button>
            </div>
          )}

          {/* Label badges */}
          {showLabels && email.labels && email.labels.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-4">
              {email.labels.map(lId => {
                const lbl = getLabelById(lId);
                if (!lbl) return null;
                return (
                  <span
                    key={lId}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-xs font-medium"
                    style={{
                      backgroundColor: lbl.color + "18",
                      color: lbl.color,
                      border: `1px solid ${lbl.color}40`,
                    }}
                  >
                    {lbl.name}
                    <button
                      onClick={() => onRemoveLabel(lId)}
                      className="hover:opacity-70"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          {/* Print-only email header — hidden in screen view, visible when printing */}
          <div className="print-email-header" style={{ display: "none" }}>
            <h1>{fullEmail.subject}</h1>
            <table>
              <tbody>
                <tr><td>From:</td><td>{fullEmail.sender.name} &lt;{fullEmail.sender.email}&gt;</td></tr>
                <tr><td>To:</td><td>{fullEmail.to.map(t => `${t.name} <${t.email}>`).join(", ")}</td></tr>
                {fullEmail.cc && fullEmail.cc.length > 0 && (
                  <tr><td>Cc:</td><td>{fullEmail.cc.map(t => `${t.name} <${t.email}>`).join(", ")}</td></tr>
                )}
                <tr><td>Date:</td><td>{format(new Date(fullEmail.date), clockFormat === "24h" ? "PPpp" : "PPpp")}</td></tr>
              </tbody>
            </table>
          </div>

          {/* Sender info */}
          <div className="flex flex-wrap md:flex-nowrap items-start justify-between gap-x-2 gap-y-1 mb-6">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full flex items-center justify-center text-white text-sm font-medium flex-shrink-0" style={{ backgroundColor: "#1a73e8" }}>
                {fullEmail.sender.name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-[#202124]">{fullEmail.sender.name}</span>
                  <span className="text-xs text-[#5f6368] truncate">&lt;{fullEmail.sender.email}&gt;</span>
                  {(fullEmail.listUnsubscribeUrl || fullEmail.listUnsubscribeMail) && (
                    <button
                      onClick={onUnsubscribe}
                      disabled={isUnsubscribing}
                      className="text-xs text-[#c5221f] hover:underline disabled:opacity-50 flex-shrink-0"
                      data-testid="button-unsubscribe"
                    >
                      {isUnsubscribing ? "Unsubscribing..." : "Unsubscribe"}
                    </button>
                  )}
                </div>
                <div className="text-xs text-[#5f6368] truncate">
                  to {(fullEmail.to && fullEmail.to.length > 0 ? fullEmail.to.map((t: {name: string; email: string}) => t.name || t.email).join(", ") : fullEmail.accountEmail) || ""}
                </div>
              </div>
            </div>
            <div className="text-xs text-[#5f6368] flex-shrink-0 whitespace-nowrap">
              {format(new Date(fullEmail.date), clockFormat === "24h" ? "MMM d, yyyy, HH:mm" : "MMM d, yyyy, h:mm a")}
            </div>
          </div>

          {/* Email body */}
          <div className="text-sm text-[#202124] leading-relaxed">
            {hasHtml && viewMode === "html" ? (
              <div
                className="email-html-body"
                onClick={handleEmailBodyClick}
                dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
              />
            ) : (
              <pre className="whitespace-pre-wrap font-sans">{fullEmail.body}</pre>
            )}
          </div>

          {/* Attachments */}
          {fullEmail.attachments && fullEmail.attachments.length > 0 && (
            <AttachmentPreview attachments={fullEmail.attachments} emailId={email.id} />
          )}

          {/* Reply / Forward buttons or Inline Composer */}
          {inlineReplyMode && inlineReplyDefaults ? (
            <InlineReplyComposer
              key={`inline-reply-${inlineReplyKey}`}
              mode={inlineReplyMode}
              defaults={inlineReplyDefaults}
              email={email}
              smtpAccounts={smtpAccounts}
              defaultSendAccountId={defaultSendAccountId}
              signature={signature}
              onClose={handleInlineClose}
              onPopOut={handlePopOut}
            />
          ) : (
            <div className="mt-8 flex flex-wrap gap-2 no-print">
              <button onClick={() => openInlineReply("reply")} className="flex items-center gap-2 px-4 md:px-5 py-2.5 border border-[#dadce0] rounded-full text-sm text-[#202124] hover:bg-[#f1f3f4] transition-colors" data-testid="button-reply-bottom">
                <Reply className="h-4 w-4" /> Reply
              </button>
              <button onClick={() => openInlineReply("replyAll")} className="flex items-center gap-2 px-4 md:px-5 py-2.5 border border-[#dadce0] rounded-full text-sm text-[#202124] hover:bg-[#f1f3f4] transition-colors" data-testid="button-reply-all-bottom">
                <ReplyAll className="h-4 w-4" /> Reply all
              </button>
              <button onClick={() => openInlineReply("forward")} className="flex items-center gap-2 px-4 md:px-5 py-2.5 border border-[#dadce0] rounded-full text-sm text-[#202124] hover:bg-[#f1f3f4] transition-colors" data-testid="button-forward-bottom">
                <Forward className="h-4 w-4" /> Forward
              </button>
            </div>
          )}
        </div>
      </div>

      {/* External link confirmation dialog */}
      {linkConfirmUrl && (
        <LinkConfirmDialog
          url={linkConfirmUrl}
          onConfirm={() => { window.open(linkConfirmUrl, "_blank", "noopener,noreferrer"); setLinkConfirmUrl(null); }}
          onCancel={() => setLinkConfirmUrl(null)}
          onTrust={(domain) => addTrustedDomainMutation.mutate(domain)}
        />
      )}
    </div>
  );
}
