import { useState, useRef, useMemo, useEffect } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Trash2, Archive, Inbox, Star, Clock, Mail, Tag, AlertCircle, ChevronRight, Paperclip, FolderInput,
  MailOpen, ShieldCheck, Ban, AlarmClock,
} from "lucide-react";
import type { Email, EmailLabel, CustomFolder } from "@shared/schema";
import { makeSnippet } from "@shared/snippet";
import { markMatches, parseSearchQuery } from "@shared/search";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useIsMobile } from "@/hooks/use-mobile";
import { SwipeRow, type SwipeAction } from "@/components/mail/swipe-row";
import { RepliedIcon } from "@/components/mail/replied";
import { SnoozeChip, snoozable } from "@/components/mail/snooze";
import { FOLDERS, formatEmailDate } from "@/lib/mail";

function HighlightText({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  return (
    <>
      {markMatches(text, terms).map((piece, i) => piece.match
        ? <mark key={i} className="bg-[#fff2a8] text-inherit rounded-sm px-0 font-semibold">{piece.text}</mark>
        : piece.text)}
    </>
  );
}

export function EmailList({
  threads,
  isLoading,
  hasFailed,
  onRetry,
  labels,
  onSelect,
  onStar,
  displayDensity,
  showLabels,
  mobileShowTagRow,
  selectedIds,
  onToggleSelect,
  clockFormat,
  conversationView,
  customFolders,
  activeFolder,
  onArchive,
  onSnooze,
  onDelete,
  onMarkRead,
  onMoveToFolder,
  onAddLabel,
  onMarkAsSpam,
  onNotSpam,
  onBlockSender,
  onSelectThread,
  searchQuery = "",
}: {
  /** Conversations, or single messages when conversation view is off */
  threads: Email[][];
  isLoading: boolean;
  /** The emails could not be loaded, which must not look like an empty folder. */
  hasFailed: boolean;
  onRetry: () => void;
  labels: EmailLabel[];
  onSelect: (email: Email) => void;
  onStar: (thread: Email[]) => void;
  displayDensity: "default" | "comfortable" | "compact";
  showLabels: boolean;
  mobileShowTagRow: boolean;
  selectedIds: Set<string>;
  onToggleSelect: (ids: string[]) => void;
  clockFormat: "12h" | "24h";
  conversationView: boolean;
  customFolders: CustomFolder[];
  activeFolder: string;
  onArchive: (ids: string[]) => void;
  onSnooze: (emails: Email[]) => void;
  onDelete: (ids: string[]) => void;
  onMarkRead: (ids: string[], isUnread: boolean) => void;
  onMoveToFolder: (ids: string[], folder: string) => void;
  onAddLabel: (ids: string[], labelId: string) => void;
  onMarkAsSpam: (ids: string[]) => void;
  onNotSpam: (ids: string[]) => void;
  onBlockSender: (id: string, senderEmail: string, senderName: string) => void;
  onSelectThread: (emails: Email[]) => void;
  searchQuery?: string;
}) {
  const getLabelById = (id: string) => labels.find(l => l.id === id);
  const rowHeight = displayDensity === "compact" ? "h-8" : displayDensity === "comfortable" ? "h-12" : "h-10";
  const estimatedRowHeight = displayDensity === "compact" ? 32 : displayDensity === "comfortable" ? 48 : 40;

  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; thread: Email[] } | null>(null);
  const [ctxSubMenu, setCtxSubMenu] = useState<"folder" | "label" | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  // Holding a finger on a row opens its menu, so it must not start a drag as well
  const canDrag = useMemo(() => !window.matchMedia("(pointer: coarse)").matches, []);
  useBackToClose(!!ctxMenu, () => setCtxMenu(null));

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    document.addEventListener("click", close);
    const onScroll = (e: Event) => { if (!ctxMenuRef.current?.contains(e.target as Node)) close(); };
    document.addEventListener("scroll", onScroll, true);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [ctxMenu]);

  const query = useMemo(() => parseSearchQuery(searchQuery), [searchQuery]);
  const fromTerms = [...query.terms, ...query.from];
  const subjectTerms = [...query.terms, ...query.subject];

  const parentRef = useRef<HTMLDivElement>(null);
  const rowVirtualizer = useVirtualizer({
    count: threads.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 10,
    measureElement: (el) => el.getBoundingClientRect().height,
  });

  const allFolders = [
    ...FOLDERS.filter(f => !["starred", "snoozed", "all"].includes(f.id)),
    ...customFolders.map(cf => ({ id: `custom:${cf.id}`, label: cf.name })),
  ];

  const swipeRight = (thread: Email[]): SwipeAction | undefined => {
    const { folder } = thread[thread.length - 1];
    const ids = thread.map(e => e.id);
    // Moving a scheduled message anywhere would quietly stop it being sent
    if (folder === "scheduled" || folder === "drafts") return undefined;
    if (folder === "spam") return { label: "Not spam", icon: ShieldCheck, color: "#188038", run: () => onNotSpam(ids) };
    if (folder === "archive" || folder === "trash" || folder === "snoozed") return { label: "Move to Inbox", icon: Inbox, color: "#1a73e8", run: () => onMoveToFolder(ids, "inbox") };
    return { label: "Archive", icon: Archive, color: "#188038", run: () => onArchive(ids) };
  };
  const swipeLeft = (thread: Email[]): SwipeAction | undefined => {
    const { folder } = thread[thread.length - 1];
    if (folder === "scheduled") return undefined;
    const isForever = thread.some(e => e.folder === "trash");
    return { label: isForever ? "Delete forever" : "Delete", icon: Trash2, color: "#c5221f", asksFirst: isForever, run: () => onDelete(thread.map(e => e.id)) };
  };

  const ctxIds = ctxMenu?.thread.map(e => e.id) || [];
  const ctxStarred = !!ctxMenu?.thread.some(e => e.isStarred);
  const ctxUnread = !!ctxMenu?.thread.some(e => e.isUnread);
  // The person to block is whoever wrote last, not the user's own reply
  const ctxReceived = ctxMenu?.thread.filter(e => e.folder !== "sent").pop() || ctxMenu?.thread[ctxMenu.thread.length - 1];

  if (isLoading) {
    return <div className="flex-1 flex items-center justify-center text-sm text-[#5f6368]">Loading...</div>;
  }

  if (hasFailed) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-[#5f6368] px-6 text-center" data-testid="list-failed">
        <AlertCircle className="h-12 w-12 mb-4 opacity-40" />
        <p className="text-lg">Couldn't load these emails</p>
        <button onClick={onRetry} className="mt-3 h-9 px-4 rounded-full text-sm font-medium text-[#0b57d0] border border-[#dadce0] hover:bg-[#f1f3f4]" data-testid="button-list-retry">Try again</button>
      </div>
    );
  }

  if (threads.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-[#5f6368]">
        <Mail className="h-16 w-16 mb-4 opacity-20" />
        <p className="text-lg">No conversations</p>
      </div>
    );
  }

  return (
    <div ref={parentRef} data-scroller className="flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain relative pb-20 md:pb-0">
      <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, width: "100%", position: "relative" }}>
        {rowVirtualizer.getVirtualItems().map((virtualItem) => {
          const threadEmails = threads[virtualItem.index];
          const latestEmail = threadEmails[threadEmails.length - 1];
          const ids = threadEmails.map(e => e.id);
          const isSelected = ids.every(id => selectedIds.has(id));
          // About the newest message somebody else wrote, so an unanswered follow-up shows no arrow
          const repliedAt = (threadEmails.filter(e => e.folder !== "sent").pop() || latestEmail).repliedAt;
          const isStarred = threadEmails.some(e => e.isStarred);
          const hasUnread = threadEmails.some(e => e.isUnread);
          const snippet = makeSnippet(latestEmail.snippet || "");
          const hasAttachments = threadEmails.some(e => e.hasAttachments);
          const count = threadEmails.length;
          const uniqueSenders = Array.from(new Set(threadEmails.map(e => e.sender.name)));
          const senderDisplay = uniqueSenders.length > 2
            ? `${uniqueSenders[0]}, ${uniqueSenders[1]} +${uniqueSenders.length - 2}`
            : uniqueSenders.join(", ");

          return (
            <div
              key={virtualItem.key}
              data-index={virtualItem.index}
              ref={rowVirtualizer.measureElement}
              style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${virtualItem.start}px)` }}
              onClick={() => {
                if (count > 1 && conversationView) {
                  onSelectThread(threadEmails);
                } else {
                  onSelect(latestEmail);
                }
              }}
              draggable={canDrag}
              onDragStart={(e) => {
                const dragged = isSelected ? threads.filter(t => t.every(m => selectedIds.has(m.id))) : [threadEmails];
                e.dataTransfer.setData("application/localmail-ids", JSON.stringify(dragged.flat().map(m => m.id)));
                e.dataTransfer.effectAllowed = "move";
                const ghost = document.createElement("div");
                ghost.textContent = dragged.length > 1 ? `${dragged.length} conversations` : (latestEmail.subject || "(no subject)");
                ghost.style.cssText = "position:absolute;top:-1000px;padding:6px 12px;background:#1a73e8;color:white;border-radius:8px;font-size:13px;font-family:sans-serif;white-space:nowrap;";
                document.body.appendChild(ghost);
                e.dataTransfer.setDragImage(ghost, 0, 0);
                requestAnimationFrame(() => document.body.removeChild(ghost));
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setCtxMenu({ x: e.clientX, y: e.clientY, thread: threadEmails });
                setCtxSubMenu(null);
              }}
              className={`border-b border-[#f0f0f0] cursor-pointer group transition-colors relative ${
                isSelected ? "bg-[#c2dbff]" : hasUnread ? "bg-white" : "bg-[#f2f2f2]"
              } hover:shadow-[inset_1px_0_0_#dadce0,_inset_-1px_0_0_#dadce0,_0_1px_2px_0_rgba(60,64,67,.3),_0_1px_3px_1px_rgba(60,64,67,.15)] hover:z-10`}
              data-testid={`email-row-${latestEmail.id}`}
            >
              {/* ── MOBILE CARD (visible below md breakpoint) ── */}
              <SwipeRow key={latestEmail.id} right={swipeRight(threadEmails)} left={swipeLeft(threadEmails)}>
              <div className="flex items-start px-3 py-3 gap-1">
                {/* Checkbox */}
                <label className="flex-shrink-0 -ml-3 -my-3 pl-3 pr-2 py-4" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={isSelected} onChange={() => onToggleSelect(ids)} className="block w-[18px] h-[18px] accent-[#1a73e8] cursor-pointer rounded-sm" data-testid={`checkbox-email-mobile-${latestEmail.id}`} />
                </label>
                {/* Content */}
                <div className="flex-1 min-w-0 space-y-1">
                  {/* Row 1: Sender + Date */}
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={`text-[15px] min-w-0 flex items-baseline leading-snug ${hasUnread ? "font-bold text-[#202124]" : "font-normal text-[#444746]"}`}>
                      <RepliedIcon repliedAt={repliedAt} clockFormat={clockFormat} />
                      <span className="truncate"><HighlightText text={senderDisplay} terms={fromTerms} /></span>
                      {conversationView && count > 1 && (
                        <span data-testid="text-thread-count" className={`ml-1.5 flex-shrink-0 text-[12px] font-normal ${hasUnread ? "text-[#444746]" : "text-[#9aa0a6]"}`}>{count}</span>
                      )}
                    </span>
                    <span className={`text-[12px] whitespace-nowrap flex-shrink-0 ${hasUnread ? "font-semibold text-[#0b57d0]" : "text-[#9aa0a6]"}`}>
                      {formatEmailDate(latestEmail.date, clockFormat)}
                    </span>
                  </div>
                  {/* Row 2: Subject */}
                  <div className={`text-[13.5px] truncate leading-snug ${hasUnread ? "font-semibold text-[#202124]" : "font-normal text-[#3c4043]"}`}>
                    <SnoozeChip email={latestEmail} clockFormat={clockFormat} />
                    {latestEmail.scheduledFor && latestEmail.folder === "scheduled" && (
                      <span className="inline-flex items-center gap-1 mr-1.5 px-1.5 py-0 rounded text-[10px] font-medium bg-[#e8f0fe] text-[#0b57d0] border border-[#c5d9f7]">
                        <Clock className="h-2.5 w-2.5" />
                        {new Date(latestEmail.scheduledFor).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </span>
                    )}
                    {latestEmail.sendStatus === "failed" && (
                      <span className="inline-flex items-center mr-1.5 px-1.5 py-0 rounded text-[10px] font-medium bg-[#fce8e6] text-[#c5221f] border border-[#f5c6c2]">Send failed</span>
                    )}
                    <HighlightText text={latestEmail.subject || "(no subject)"} terms={subjectTerms} />
                  </div>
                  {/* Row 3: Snippet (standalone full-width line) */}
                  <div className="text-[12.5px] text-[#9aa0a6] truncate leading-snug flex items-center gap-1.5">
                    <span className="truncate"><HighlightText text={snippet} terms={query.terms} /></span>
                    {hasAttachments && <Paperclip className="h-3 w-3 flex-shrink-0" />}
                  </div>
                  {/* Row 4: Labels / account tag + Star (shown only when mobileShowTagRow is on) */}
                  {mobileShowTagRow && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    {/* Account inbox pill — always shown, identifies which account received this */}
                    {latestEmail.accountEmail && (() => {
                      const accountLabel = labels.find(l => l.name === latestEmail.accountEmail);
                      const tagColor = accountLabel?.color || "#1a73e8";
                      return (
                        <span
                          className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold flex-shrink-0 text-white"
                          style={{ backgroundColor: tagColor }}
                          title={latestEmail.accountEmail}
                          data-testid={`account-tag-mobile-${latestEmail.id}`}
                        >
                          {latestEmail.accountEmail}
                        </span>
                      );
                    })()}
                    {/* User label pills */}
                    {showLabels && latestEmail.labels && latestEmail.labels.map(lId => {
                      const lbl = getLabelById(lId);
                      if (!lbl) return null;
                      if (latestEmail.accountEmail && lbl.name === latestEmail.accountEmail) return null;
                      return (
                        <span key={lId} className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold flex-shrink-0 text-white" style={{ backgroundColor: lbl.color }} data-testid={`label-pill-${latestEmail.id}-${lId}`}>
                          {lbl.name}
                        </span>
                      );
                    })}
                    {/* Star pushed to the right */}
                    <button
                      onClick={(e) => { e.stopPropagation(); onStar(threadEmails); }}
                      className="flex-shrink-0 ml-auto -my-3 -mr-3 p-3"
                      title={isStarred ? "Starred" : "Not starred"}
                      data-testid={`button-star-mobile-${latestEmail.id}`}
                    >
                      <Star className={`h-[18px] w-[18px] ${isStarred ? "fill-[#f4b400] text-[#f4b400]" : "text-[#c4c7c5]"}`} />
                    </button>
                  </div>
                  )}
                </div>
              </div>

              </SwipeRow>

              {/* ── DESKTOP ROW (visible at md and above) ── */}
              <div className={`hidden md:flex items-center ${rowHeight} px-2 min-w-0 overflow-hidden`}>
                {/* Checkbox */}
                <div className="w-10 flex-shrink-0 flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={isSelected} onChange={() => onToggleSelect(ids)} className="w-[18px] h-[18px] accent-[#1a73e8] cursor-pointer rounded-sm" data-testid={`checkbox-email-${latestEmail.id}`} />
                </div>

                {/* Star */}
                <button
                  onClick={(e) => { e.stopPropagation(); onStar(threadEmails); }}
                  className="w-8 flex-shrink-0 flex items-center justify-center"
                  title={isStarred ? "Starred" : "Not starred"}
                  data-testid={`button-star-${latestEmail.id}`}
                >
                  <Star className={`h-[18px] w-[18px] ${isStarred ? "fill-[#f4b400] text-[#f4b400]" : "text-[#c4c7c5] group-hover:text-[#5f6368]"}`} />
                </button>

                {/* Sender(s) */}
                <div className={`w-[100px] lg:w-[140px] xl:w-[200px] flex-shrink-0 flex items-center text-[13px] pl-2 ${hasUnread ? "font-bold text-[#202124]" : "font-normal text-[#5f6368]"}`}>
                  <RepliedIcon repliedAt={repliedAt} clockFormat={clockFormat} />
                  <span className="truncate"><HighlightText text={senderDisplay} terms={fromTerms} /></span>
                  {conversationView && count > 1 && (
                    <span data-testid="text-thread-count" className="ml-1 flex-shrink-0 text-[11px] text-[#5f6368] font-normal">({count})</span>
                  )}
                </div>

                {/* Account tag + Subject + Labels + Snippet */}
                <div className="flex-1 flex items-center min-w-0 gap-1 px-2 overflow-hidden">
                  {latestEmail.accountEmail && (() => {
                    const accountLabel = labels.find(l => l.name === latestEmail.accountEmail);
                    const tagColor = accountLabel?.color || "#1a73e8";
                    return (
                      <span className="inline-flex items-center px-1.5 py-0 rounded text-[11px] font-medium flex-shrink-0" style={{ backgroundColor: tagColor + "18", color: tagColor, borderWidth: 1, borderColor: tagColor + "40" }} data-testid={`tag-account-${latestEmail.id}`}>
                        {latestEmail.accountEmail}
                      </span>
                    );
                  })()}
                  <SnoozeChip email={latestEmail} clockFormat={clockFormat} />
                  {latestEmail.sendStatus === "sending" && (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium flex-shrink-0 bg-[#fef7e0] text-[#b06000] border border-[#f5d565]" data-testid={`status-sending-${latestEmail.id}`}>Sending...</span>
                  )}
                  {latestEmail.sendStatus === "failed" && (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium flex-shrink-0 bg-[#fce8e6] text-[#c5221f] border border-[#f5c6c2]" title={latestEmail.sendError} data-testid={`status-failed-${latestEmail.id}`}>Send failed</span>
                  )}
                  {latestEmail.scheduledFor && latestEmail.folder === "scheduled" && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium flex-shrink-0 bg-[#e8f0fe] text-[#0b57d0] border border-[#c5d9f7]" data-testid={`status-scheduled-${latestEmail.id}`}>
                      <Clock className="h-2.5 w-2.5" />
                      {new Date(latestEmail.scheduledFor).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    </span>
                  )}
                  <span className={`truncate text-[13px] ${hasUnread ? "font-bold text-[#202124]" : "font-normal text-[#5f6368]"}`}>
                    <HighlightText text={latestEmail.subject || ""} terms={subjectTerms} />
                  </span>
                  {showLabels && latestEmail.labels && latestEmail.labels.length > 0 && latestEmail.labels.map(lId => {
                    const lbl = getLabelById(lId);
                    if (!lbl) return null;
                    if (latestEmail.accountEmail && lbl.name === latestEmail.accountEmail) return null;
                    return (
                      <span key={lId} className="inline-flex items-center px-1.5 py-0 rounded text-[11px] font-medium flex-shrink-0" style={{ backgroundColor: lbl.color + "18", color: lbl.color, border: `1px solid ${lbl.color}40` }}>
                        {lbl.name}
                      </span>
                    );
                  })}
                  {/* Takes the space that is left, so a long preview doesn't squeeze out the subject */}
                  <span className="flex-1 min-w-0 text-[13px] text-[#5f6368] truncate font-normal">{snippet && <>&mdash; <HighlightText text={snippet} terms={query.terms} /></>}</span>
                </div>

                {/* Attachment indicator */}
                {hasAttachments && (
                  <div className="w-5 flex-shrink-0 flex items-center justify-center" title="Has attachments">
                    <Paperclip className="h-3.5 w-3.5 text-[#5f6368]" />
                  </div>
                )}

                {/* Date */}
                <div className={`w-[88px] flex-shrink-0 text-right text-[12px] pr-2 xl:pr-4 whitespace-nowrap ${hasUnread ? "font-bold text-[#202124]" : "text-[#5f6368]"}`}>
                  {formatEmailDate(latestEmail.date, clockFormat)}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Context Menu */}
      {ctxMenu && (
        <>
        {isMobile && <div className="fixed inset-0 bg-black/40 z-40" />}
        <div
          ref={ctxMenuRef}
          className={`fixed z-50 bg-white border border-[#dadce0] shadow-xl text-sm text-[#3c4043] ${
            isMobile
              ? "inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto overscroll-contain rounded-t-2xl py-2 [&_button]:py-3"
              : "rounded-lg py-1 min-w-[190px]"
          }`}
          style={isMobile ? undefined : { left: Math.min(ctxMenu.x, window.innerWidth - 200), top: Math.max(8, Math.min(ctxMenu.y, window.innerHeight - 416)) }}
          onClick={(e) => e.stopPropagation()}
          data-testid="context-menu"
        >
          {ctxMenu.thread.length > 1 && (
            <div className="px-4 pt-1.5 pb-2 text-xs text-[#5f6368]" data-testid="ctx-thread-count">Conversation of {ctxMenu.thread.length} messages</div>
          )}
          <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center gap-2.5" onClick={() => { onStar(ctxMenu.thread); setCtxMenu(null); }} data-testid="ctx-star">
            <Star className="h-4 w-4 flex-shrink-0" />{ctxStarred ? "Remove star" : "Add star"}
          </button>
          <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center gap-2.5" onClick={() => { onMarkRead(ctxIds, !ctxUnread); setCtxMenu(null); }} data-testid="ctx-read">
            <MailOpen className="h-4 w-4 flex-shrink-0" />{ctxUnread ? "Mark as read" : "Mark as unread"}
          </button>
          <div className="border-t border-[#f0f0f0] my-1" />
          {activeFolder === "spam" ? (
            <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center gap-2.5" onClick={() => { onNotSpam(ctxIds); setCtxMenu(null); }} data-testid="ctx-not-spam">
              <ShieldCheck className="h-4 w-4 flex-shrink-0" />Not spam
            </button>
          ) : (
            <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center gap-2.5" onClick={() => { onArchive(ctxIds); setCtxMenu(null); }} data-testid="ctx-archive">
              <Archive className="h-4 w-4 flex-shrink-0" />Archive
            </button>
          )}
          {snoozable(ctxMenu.thread).length > 0 && (
            <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center gap-2.5" onClick={() => { onSnooze(ctxMenu.thread); setCtxMenu(null); }} data-testid="ctx-snooze">
              <AlarmClock className="h-4 w-4 flex-shrink-0" />{activeFolder === "snoozed" ? "Change snooze" : "Snooze"}
            </button>
          )}
          {activeFolder !== "spam" && (
            <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center gap-2.5" onClick={() => { onMarkAsSpam(ctxIds); setCtxMenu(null); }} data-testid="ctx-spam">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />Mark as spam
            </button>
          )}
          <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center gap-2.5" onClick={() => { onDelete(ctxIds); setCtxMenu(null); }} data-testid="ctx-delete">
            <Trash2 className="h-4 w-4 flex-shrink-0" />{activeFolder === "trash" ? "Delete forever" : "Move to Trash"}
          </button>
          <div className="border-t border-[#f0f0f0] my-1" />
          <div className="relative" onMouseEnter={isMobile ? undefined : () => setCtxSubMenu("folder")} onMouseLeave={isMobile ? undefined : () => setCtxSubMenu(null)}>
            <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center justify-between gap-2" onClick={() => setCtxSubMenu(isMobile && ctxSubMenu === "folder" ? null : "folder")} data-testid="ctx-move">
              <span className="flex items-center gap-2.5"><FolderInput className="h-4 w-4 flex-shrink-0" />Move to</span>
              <ChevronRight className="h-3.5 w-3.5 text-[#5f6368]" />
            </button>
            {ctxSubMenu === "folder" && (
              <div className={isMobile ? "pl-6 bg-[#f6f8fc]" : `absolute ${ctxMenu.x > window.innerWidth - 400 ? "right-full" : "left-full"} bottom-0 max-h-[60vh] overflow-y-auto bg-white border border-[#dadce0] rounded-lg shadow-xl py-1 min-w-[150px] z-50`}>
                {allFolders.map(f => (
                  <button key={f.id} className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] text-sm" onClick={() => { onMoveToFolder(ctxIds, f.id); setCtxMenu(null); }}>
                    {f.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {labels.length > 0 && (
            <div className="relative" onMouseEnter={isMobile ? undefined : () => setCtxSubMenu("label")} onMouseLeave={isMobile ? undefined : () => setCtxSubMenu(null)}>
              <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center justify-between gap-2" onClick={() => setCtxSubMenu(isMobile && ctxSubMenu === "label" ? null : "label")} data-testid="ctx-label">
                <span className="flex items-center gap-2.5"><Tag className="h-4 w-4 flex-shrink-0" />Label as</span>
                <ChevronRight className="h-3.5 w-3.5 text-[#5f6368]" />
              </button>
              {ctxSubMenu === "label" && (
                <div className={isMobile ? "pl-6 bg-[#f6f8fc]" : `absolute ${ctxMenu.x > window.innerWidth - 400 ? "right-full" : "left-full"} bottom-0 max-h-[60vh] overflow-y-auto bg-white border border-[#dadce0] rounded-lg shadow-xl py-1 min-w-[150px] z-50`}>
                  {labels.map(l => (
                    <button key={l.id} className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center gap-2.5 text-sm" onClick={() => { onAddLabel(ctxIds, l.id); setCtxMenu(null); }}>
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: l.color }} />
                      {l.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="border-t border-[#f0f0f0] my-1" />
          <button className="w-full text-left px-4 py-2 hover:bg-[#f1f3f4] flex items-center gap-2.5 text-[#c5221f]" onClick={() => { if (ctxReceived) onBlockSender(ctxReceived.id, ctxReceived.sender.email, ctxReceived.sender.name); setCtxMenu(null); }} data-testid="ctx-block-sender">
            <Ban className="h-4 w-4 flex-shrink-0" />Block sender
          </button>
        </div>
        </>
      )}
    </div>
  );
}
