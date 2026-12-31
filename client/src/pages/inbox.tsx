import { useState, useRef, useEffect, useMemo } from "react";
import ReactDOM from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { quotableHtml, showSavedPictures } from "@/lib/emailHtml";
import {
  Inbox as InboxIcon, Send, FileText, Trash2, Archive, Search, Star, ArrowLeft, MoreVertical, X,
  Settings, RefreshCw, Mail, Pencil, AlertCircle, ChevronDown, ChevronLeft, ChevronRight, Loader2,
  Download, LogOut, AtSign, SquareCheck, Minus, FolderInput, MailOpen, Filter, Menu, Folder,
  ShieldCheck, AlarmClock,
} from "lucide-react";
import { format } from "date-fns";
import type { Email, EmailLabel, GeneralSettings, MailAccount, CustomFolder } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { clearShownNotifications, isPushOn, syncPush, turnOffPush } from "@/lib/push";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { FORWARD_CLASS, wrapForwarded } from "@/lib/signature";
import brandIcon from "@/assets/localmail.png";
import { SEND_UNDONE_EVENT } from "@/lib/sendEmail";
import { ConnectionAlert } from "@/components/mail/connection-alert";
import { UndoSendStrip } from "@/components/mail/undo-send-strip";
import { CollectionAlert } from "@/components/mail/collection-alert";
import { ComposePanel } from "@/components/mail/compose-panel";
import { CheckMailMenu } from "@/components/mail/check-mail-menu";
import { PullToRefresh } from "@/components/mail/pull-to-refresh";
import { EmailList } from "@/components/mail/email-list";
import { EmailView } from "@/components/mail/email-view";
import { CreateLabelButton } from "@/components/mail/label-controls";
import { ThreadView } from "@/components/mail/thread-view";
import { FollowUpBanner } from "@/components/mail/follow-ups";
import { SnoozeDialog, snoozable } from "@/components/mail/snooze";
import { formatSnoozeTime } from "@/lib/snooze";
import { type ComposeDefaults, FOLDERS, type ComposeAttachment, groupByThread, movableInThread, arrivalTime } from "@/lib/mail";
import { SettingsDialog, type SettingsTab } from "@/components/settings/settings-dialog";
import { getConnection } from "@/lib/connection";
import { explainProblem, useCollectionProblems } from "@/lib/collection";

/** How many of the newest inbox messages are watched for new-mail notifications */
const NOTIFY_WINDOW = 50;

/** Which folder, label or account a list request is for, ignoring page and search */
function viewOf(listUrl: string): string {
  const p = new URLSearchParams(listUrl.split("?")[1]);
  return ["label", "account", "folder"].map(k => p.get(k) ?? "").join("|");
}

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    // Clearing the box takes effect at once
    const timer = setTimeout(() => setSettled(value), value ? ms : 0);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

interface InboxProps {
  user: { id: string; username: string; displayName?: string };
  onLogout: () => void;
}

export default function InboxPage({ user, onLogout }: InboxProps) {
  const [activeFolder, setActiveFolder] = useState("inbox");
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const [activeAccount, setActiveAccount] = useState<string | null>(null);
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [selectedThreadEmails, setSelectedThreadEmails] = useState<Email[] | null>(null);
  const [openedEmail, setOpenedEmail] = useState<Email | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebounced(searchQuery, 250);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeDefaults, setComposeDefaults] = useState<ComposeDefaults | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const openSettings = (tab: SettingsTab | null = null) => { setSettingsTab(tab); setSettingsOpen(true); };
  const [labelsExpanded, setLabelsExpanded] = useState(true);
  const [accountsExpanded, setAccountsExpanded] = useState(true);
  const [moreExpanded, setMoreExpanded] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedEmailIds, setSelectedEmailIds] = useState<Set<string>>(new Set());
  const [selectMenuOpen, setSelectMenuOpen] = useState(false);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const isMobile = useIsMobile();
  const [sidebarCollapsedSetting, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem("sidebarCollapsed") === "1"; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem("sidebarCollapsed", sidebarCollapsedSetting ? "1" : "0"); } catch {}
  }, [sidebarCollapsedSetting]);
  // On a phone the sidebar is a slide-out menu, which is always shown in full
  const sidebarCollapsed = sidebarCollapsedSetting && !isMobile;
  const [toolbarMenuOpen, setToolbarMenuOpen] = useState(false);
  /** The accounts being checked for new mail at the moment. */
  const [checkingIds, setCheckingIds] = useState<ReadonlySet<string>>(new Set());
  const checkingMail = checkingIds.size > 0;
  /** Results of the checks since mail was last idle: only one toast shows at a time, so each has to cover the ones before it. */
  const checkResultsRef = useRef({ checked: [] as string[], found: 0, failed: [] as string[] });
  const [snoozing, setSnoozing] = useState<Email[] | null>(null);
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [filterScope, setFilterScope] = useState<"current" | "all">("current");
  const [filterHasAttachment, setFilterHasAttachment] = useState(false);
  const [filterUnread, setFilterUnread] = useState(false);
  const [filterStarred, setFilterStarred] = useState(false);
  const [filterDateRange, setFilterDateRange] = useState("");
  const [filterFrom, setFilterFrom] = useState("");
  const debouncedFrom = useDebounced(filterFrom, 250);

  const queryClient = useQueryClient();
  const { toast, dismiss } = useToast();

  const settingsQuery = useQuery<GeneralSettings>({
    queryKey: ["/api/settings"],
  });
  const settings = settingsQuery.data;

  const activeFiltersCount = [filterHasAttachment, filterUnread, filterStarred, !!filterDateRange, filterScope === "all", !!filterFrom].filter(Boolean).length;
  const isFiltering = !!(debouncedSearch || filterHasAttachment || filterUnread || filterStarred || filterDateRange || debouncedFrom);

  const perPage = settings?.emailsPerPage || 20;
  const conversationView = settings?.conversationView !== false && activeFolder !== "drafts";

  const queryKey = (() => {
    const p = new URLSearchParams();
    // Always pass current context
    if (activeLabel) p.set("label", activeLabel);
    else if (activeAccount) p.set("account", activeAccount);
    else p.set("folder", activeFolder);

    if (isFiltering) {
      const combinedSearch = [debouncedFrom.trim() ? `from:"${debouncedFrom.replace(/"/g, "")}"` : "", debouncedSearch].filter(Boolean).join(" ");
      if (combinedSearch) p.set("search", combinedSearch);
      if (filterScope === "all") p.set("scope", "all");
      if (filterHasAttachment) p.set("hasAttachment", "1");
      if (filterUnread) p.set("unread", "1");
      if (filterStarred) p.set("starred", "1");
      if (filterDateRange) p.set("dateRange", filterDateRange);
    } else {
      // Server-side pagination — only applies when not filtering (search handles its own results)
      p.set("page", String(currentPage));
      p.set("limit", String(perPage));
      if (conversationView) p.set("byThread", "1");
    }
    return `/api/emails?${p.toString()}`;
  })();

  const emailsQuery = useQuery<{ emails: Email[]; total: number }>({
    queryKey: [queryKey],
    refetchInterval: 30_000,
    // While searching or paging, keep showing the current list until the new one
    // arrives. Never carry a list over from a different folder, label or account.
    placeholderData: (previous, previousQuery) =>
      previousQuery && viewOf(String(previousQuery.queryKey[0])) === viewOf(queryKey) ? previous : undefined,
  });

  const labelsQuery = useQuery<EmailLabel[]>({
    queryKey: ["/api/labels"],
  });

  const accountsQuery = useQuery<MailAccount[]>({
    queryKey: ["/api/accounts"],
  });

  const customFoldersQuery = useQuery<CustomFolder[]>({
    queryKey: ["/api/custom-folders"],
  });

  useEffect(() => {
    if (settings?.darkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [settings?.darkMode]);

  // Track inbox unread count for document title
  const allEmails = emailsQuery.data?.emails || [];
  const serverTotal = emailsQuery.data?.total ?? allEmails.length;

  // Browser notifications. This watches the inbox itself, whatever is on screen,
  // so changing folder, page or search never looks like new mail arriving.
  const notifyEnabled = !!settings?.notifyNewMail && "Notification" in window && Notification.permission === "granted";
  const inboxWatchQuery = useQuery<{ emails: Email[]; total: number }>({
    queryKey: [`/api/emails?folder=inbox&page=1&limit=${NOTIFY_WINDOW}`],
    refetchInterval: 30_000,
    enabled: notifyEnabled,
  });
  // Mail that comes back from being snoozed is announced again
  const arrivalKey = (e: Email) => `${e.id} ${e.snoozeReturnedAt || ""}`;
  const knownInboxIdsRef = useRef<Set<string> | null>(null);
  const oldestWatchedRef = useRef(0);
  const openFromNotificationRef = useRef<(email: Email) => void>(() => {});
  useEffect(() => {
    const latest = inboxWatchQuery.data?.emails;
    if (!latest) return;
    const known = knownInboxIdsRef.current;
    // Older mail slides into the window when newer mail is deleted; that isn't new
    const fresh = known
      ? latest.filter(e => !known.has(arrivalKey(e)) && e.isUnread && arrivalTime(e) >= oldestWatchedRef.current)
      : [];
    knownInboxIdsRef.current = new Set([...Array.from(known || []), ...latest.map(arrivalKey)]);
    oldestWatchedRef.current = latest.length < NOTIFY_WINDOW ? 0 : Math.min(...latest.map(arrivalTime));
    // With push on, the service worker shows these, also while LocalMail is closed
    if (!notifyEnabled || fresh.length === 0 || isPushOn()) return;
    const single = fresh.length === 1 ? fresh[0] : null;
    try {
      const n = new Notification(single?.snoozeReturnedAt ? "Back from snooze" : single ? `New email from ${single.sender.name || single.sender.email}` : `${fresh.length} new messages`, {
        body: fresh.map(e => e.subject).join(", "),
        icon: "/favicon.ico",
        tag: "localmail-new",
      });
      n.onclick = () => {
        window.focus();
        n.close();
        if (single) openFromNotificationRef.current(single);
      };
    } catch {
      // Android browsers have Notification but refuse to create one from a page
    }
  }, [inboxWatchQuery.data]);

  const collectionProblems = useCollectionProblems();
  const notifiedProblemsRef = useRef<Set<string> | null>(null);
  const problemKeys = collectionProblems.map(p => `${p.accountId} ${p.kind}`).join("|");
  useEffect(() => {
    const known = notifiedProblemsRef.current;
    const fresh = known ? collectionProblems.filter(p => !known.has(p.accountId)) : [];
    notifiedProblemsRef.current = new Set(collectionProblems.map(p => p.accountId));
    if (!notifyEnabled || fresh.length === 0) return;
    try {
      const n = new Notification(`LocalMail is not collecting mail for ${fresh.map(p => p.email).join(", ")}`, {
        body: fresh.length === 1 ? explainProblem(fresh[0], settings?.clockFormat) : undefined,
        icon: "/favicon.ico",
        tag: "localmail-collection",
      });
      n.onclick = () => { window.focus(); n.close(); };
    } catch {
      // Android browsers have Notification but refuse to create one from a page
    }
  }, [problemKeys]);

  const labels = labelsQuery.data || [];
  const accounts = accountsQuery.data || [];
  const customFolders = customFoldersQuery.data || [];

  const totalPages = Math.max(1, Math.ceil(serverTotal / perPage));
  const emails = allEmails;
  const threads = useMemo(
    () => conversationView ? groupByThread(allEmails) : allEmails.map(e => [e]),
    [emailsQuery.data, conversationView],
  );
  const selectedEmails = allEmails.filter(e => selectedEmailIds.has(e.id));
  const selectedThreadCount = threads.filter(t => t.some(e => selectedEmailIds.has(e.id))).length;

  // The open message can drop out of the list behind it, for example when reading it
  // removes it from an "Unread only" search. Keep it open until it is closed.
  const openedFullQuery = useQuery<Email>({
    queryKey: [`/api/emails/${selectedEmailId}`],
    enabled: !!selectedEmailId,
  });
  const selectedEmail = selectedEmailId
    ? allEmails.find(e => e.id === selectedEmailId)
      || (openedFullQuery.data?.id === selectedEmailId ? openedFullQuery.data : null)
      || (openedEmail?.id === selectedEmailId ? openedEmail : null)
    : null;
  const threadEmails = selectedThreadEmails?.map(e => allEmails.find(x => x.id === e.id) || e) || null;
  const isDetailOpen = !!(selectedEmail || threadEmails);

  // Deleting the last messages on the last page should not leave an empty page behind
  useEffect(() => {
    if (!isFiltering && emailsQuery.data && !emailsQuery.isPlaceholderData && currentPage > totalPages) setCurrentPage(totalPages);
  }, [isFiltering, emailsQuery.data, emailsQuery.isPlaceholderData, currentPage, totalPages]);

  // Never act on ticked messages that are no longer on screen
  useEffect(() => { setSelectedEmailIds(new Set()); }, [queryKey]);

  const unreadCountsQuery = useQuery<Record<string, number>>({
    queryKey: ["/api/emails/unread-counts"],
    refetchInterval: 30000,
  });
  const unreadCounts = unreadCountsQuery.data || {};
  const inboxUnread = unreadCounts["inbox"] || 0;

  useEffect(() => {
    const totalUnread = inboxUnread;
    document.title = totalUnread > 0 ? `(${totalUnread}) LocalMail` : "LocalMail";

    // ── Favicon badge ────────────────────────────────────────────────────────
    const SIZE = 32;
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const img = document.createElement("img") as HTMLImageElement;
    img.src = "/favicon.ico";
    img.onload = () => {
      ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.drawImage(img, 0, 0, SIZE, SIZE);

      if (totalUnread > 0) {
        const BADGE = 13;
        const cx = SIZE - BADGE / 2 - 1;
        const cy = BADGE / 2 + 1;
        // Red circle
        ctx.beginPath();
        ctx.arc(cx, cy, BADGE / 2, 0, 2 * Math.PI);
        ctx.fillStyle = "#d93025";
        ctx.fill();
        // White count
        const label = totalUnread > 99 ? "99+" : String(totalUnread);
        ctx.fillStyle = "#ffffff";
        ctx.font = `bold ${label.length > 2 ? 6 : label.length > 1 ? 7 : 9}px Arial`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, cx, cy + 0.5);
      }

      let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
      if (!link) {
        link = document.createElement("link");
        link.rel = "icon";
        document.head.appendChild(link);
      }
      link.type = "image/png";
      link.href = canvas.toDataURL("image/png");
    };
  }, [inboxUnread]);

  const starMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      await Promise.all(ids.map(id => apiRequest("PATCH", `/api/emails/${id}/star`)));
    },
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (err: Error) => toast({ title: "Failed to update star", description: err.message, variant: "destructive" }),
  });

  const readMutation = useMutation({
    mutationFn: async ({ id, isUnread }: { id: string; isUnread: boolean }) => {
      const res = await apiRequest("PATCH", `/api/emails/${id}/read`, { isUnread });
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (err: Error) => toast({ title: "Failed to update", description: err.message, variant: "destructive" }),
  });

  const closeDetail = () => {
    setSelectedEmailId(null);
    setSelectedThreadEmails(null);
  };

  const folderName = (folder: string) => FOLDERS.find(f => f.id === folder)?.label
    || customFolders.find(cf => `custom:${cf.id}` === folder)?.name
    || folder;

  const undoMove = async (origin: Map<string, string[]>) => {
    try {
      for (const [folder, ids] of Array.from(origin)) {
        await apiRequest("POST", "/api/emails/batch/move", { ids, folder });
      }
      toast({ title: "Undone." });
    } catch (err: any) {
      toast({ title: "Undo failed", description: err.message, variant: "destructive" });
    }
    queryClient.invalidateQueries();
  };

  /** Moves messages to a folder, then offers to put each one back where it was. */
  const moveMutation = useMutation({
    mutationFn: async ({ ids, folder }: { ids: string[]; folder: string }) => {
      const origin = new Map<string, string[]>();
      for (const id of ids) {
        const from = [selectedEmail, ...(threadEmails || []), ...allEmails].find(e => e?.id === id)?.folder;
        if (from && from !== folder) origin.set(from, [...(origin.get(from) || []), id]);
      }
      if (folder === "trash") await apiRequest("POST", "/api/emails/batch/delete", { ids });
      else await apiRequest("POST", "/api/emails/batch/move", { ids, folder });
      return { count: ids.length, folder, origin };
    },
    onSuccess: ({ count, folder, origin }) => {
      queryClient.invalidateQueries();
      setSelectedEmailIds(new Set());
      closeDetail();
      const what = count === 1 ? "Message" : `${count} messages`;
      toast({
        title: folder === "archive" ? `${what} archived.` : `${what} moved to ${folderName(folder)}.`,
        duration: 8000,
        action: origin.size > 0
          ? <ToastAction altText="Undo" onClick={() => undoMove(origin)} data-testid="button-undo-move">Undo</ToastAction>
          : undefined,
      });
    },
    onError: (err: Error) => toast({ title: "That didn't work", description: err.message, variant: "destructive" }),
  });

  /** Files messages from the list or an open conversation, leaving the replies in Sent where they are. */
  const moveEmails = (ids: string[], folder: string) => {
    if (folder === "trash") { deleteEmails(ids); return; }
    const known = new Map([...allEmails, ...(threadEmails || [])].map(e => [e.id, e]));
    const chosen = ids.map(id => known.get(id)).filter((e): e is Email => !!e);
    const moving = conversationView ? groupByThread(chosen).flatMap(movableInThread) : chosen;
    if (moving.length > 0) moveMutation.mutate({ ids: moving.map(e => e.id), folder });
  };

  const snoozeMutation = useMutation({
    mutationFn: async ({ ids, until }: { ids: string[]; until: Date }) => {
      const origin = new Map<string, string[]>();
      for (const { id, folder } of snoozing || []) {
        if (folder !== "snoozed") origin.set(folder, [...(origin.get(folder) || []), id]);
      }
      await apiRequest("POST", "/api/emails/batch/snooze", { ids, until: until.toISOString() });
      return origin;
    },
    onSuccess: (origin, { until }) => {
      queryClient.invalidateQueries();
      setSnoozing(null);
      setSelectedEmailIds(new Set());
      closeDetail();
      toast({
        title: `Snoozed until ${formatSnoozeTime(until, settings?.clockFormat)}.`,
        duration: 8000,
        action: origin.size > 0
          ? <ToastAction altText="Undo" onClick={() => undoMove(origin)} data-testid="button-undo-snooze">Undo</ToastAction>
          : undefined,
      });
    },
    onError: (err: Error) => toast({ title: "Not snoozed", description: err.message, variant: "destructive" }),
  });

  const permanentDeleteMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await apiRequest("POST", "/api/emails/batch/delete", { ids });
      return res.json() as Promise<{ trashed: number; deleted: number }>;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries();
      setSelectedEmailIds(new Set());
      closeDetail();
      toast({ title: `${data.deleted} message${data.deleted === 1 ? "" : "s"} permanently deleted.` });
    },
    onError: (err: Error) => toast({ title: "Delete failed", description: err.message, variant: "destructive" }),
  });

  /** Deleting from Trash is permanent, so that asks first. Anywhere else moves to Trash. */
  const deleteEmails = (ids: string[]) => {
    const inTrash = [selectedEmail, ...(threadEmails || []), ...allEmails].some(e => e && ids.includes(e.id) && e.folder === "trash");
    if (inTrash) setConfirmDeleteIds(ids);
    else moveMutation.mutate({ ids, folder: "trash" });
  };

  const addLabelMutation = useMutation({
    mutationFn: async ({ ids, labelId }: { ids: string[]; labelId: string }) => {
      await Promise.all(ids.map(id => apiRequest("POST", `/api/emails/${id}/labels/${labelId}`)));
    },
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (err: Error) => toast({ title: "Failed to add label", description: err.message, variant: "destructive" }),
  });

  const removeLabelMutation = useMutation({
    mutationFn: async ({ emailId, labelId }: { emailId: string; labelId: string }) => {
      const res = await apiRequest("DELETE", `/api/emails/${emailId}/labels/${labelId}`);
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (err: Error) => toast({ title: "Failed to remove label", description: err.message, variant: "destructive" }),
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      await turnOffPush(); // while still signed in, so the server forgets this device
      const res = await apiRequest("POST", "/api/auth/logout");
      return res.json();
    },
    onSuccess: () => onLogout(),
  });

  const bulkReadMutation = useMutation({
    mutationFn: async ({ ids, isUnread }: { ids: string[]; isUnread: boolean }) => {
      setSelectedEmailIds(new Set());
      await apiRequest("POST", "/api/emails/batch/read", { ids, isUnread });
    },
    onSuccess: () => {
      queryClient.invalidateQueries();
    },
  });

  const bulkStarMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      setSelectedEmailIds(new Set());
      await apiRequest("POST", "/api/emails/batch/star", { ids });
    },
    onSuccess: () => {
      queryClient.invalidateQueries();
    },
  });

  const blockSenderMutation = useMutation({
    mutationFn: async ({ emailId, senderEmail, senderName }: { emailId: string; senderEmail: string; senderName: string }) => {
      await apiRequest("POST", "/api/rules", {
        name: `Block ${senderName || senderEmail}`,
        enabled: true,
        conditions: [{ field: "from", match: "contains", value: senderEmail }],
        conditionLogic: "all",
        action: "move",
        targetFolder: "spam",
      });
      await apiRequest("PATCH", `/api/emails/${emailId}/move`, { folder: "spam" });
    },
    onSuccess: (_data, { senderEmail }) => {
      queryClient.invalidateQueries();
      closeDetail();
      toast({ title: `Sender blocked. Future emails from ${senderEmail} will go to Spam.` });
    },
  });

  const unsubscribeMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/emails/${id}/unsubscribe`);
      return res.json() as Promise<{ type: "success" | "url" | "mailto"; url?: string; to?: string; subject?: string }>;
    },
    onSuccess: (data) => {
      if (data.type === "success") {
        toast({ title: "Unsubscribed successfully." });
      } else if (data.type === "url") {
        window.open(data.url, "_blank", "noopener,noreferrer");
        toast({ title: "Unsubscribe page opened in a new tab." });
      } else if (data.type === "mailto") {
        setComposeDefaults({ to: data.to, subject: data.subject });
        setComposeOpen(true);
        toast({ title: "Compose your unsubscribe email and send it." });
      }
    },
    onError: () => {
      toast({ title: "Unsubscribe failed", description: "Could not process the unsubscribe request.", variant: "destructive" });
    },
  });

  const isBulkBusy = moveMutation.isPending || permanentDeleteMutation.isPending || bulkReadMutation.isPending || bulkStarMutation.isPending || snoozeMutation.isPending;

  const checkForNewMail = async (only?: string[]) => {
    const accounts = accountsQuery.data || [];
    if (accounts.length === 0) {
      toast({ title: "No mail accounts yet", description: "Add one in Settings." });
      return;
    }
    const list = accounts.filter(a => (!only || only.includes(a.id)) && !checkingIds.has(a.id));
    if (list.length === 0) return;
    setCheckingIds(prev => new Set([...Array.from(prev), ...list.map(a => a.id)]));
    if (!checkingMail) checkResultsRef.current = { checked: [], found: 0, failed: [] };
    const results = checkResultsRef.current;
    let newMessages = 0;
    const failures: string[] = [];
    await Promise.all(list.map(async account => {
      try {
        const res = await apiRequest("POST", `/api/accounts/${account.id}/fetch`);
        const { jobId } = await res.json();
        const giveUpAt = Date.now() + 3 * 60_000;
        for (;;) {
          await new Promise(resolve => setTimeout(resolve, 1000));
          const job = await (await apiRequest("GET", `/api/jobs/${jobId}`)).json();
          if (job.status === "done") { newMessages += job.count || 0; return; }
          if (job.status === "error" || Date.now() > giveUpAt) { failures.push(account.email); return; }
        }
      } catch {
        failures.push(account.email);
      }
    }));
    setCheckingIds(prev => new Set(Array.from(prev).filter(id => !list.some(a => a.id === id))));
    if (getConnection() !== "ok") {
      // Not the accounts' fault, and the logs can't be opened either
      toast({ title: "Could not check for mail", description: "LocalMail did not answer.", variant: "destructive" });
      return;
    }
    queryClient.invalidateQueries();
    results.found += newMessages;
    results.failed = [...results.failed.filter(email => !list.some(a => a.email === email)), ...failures];
    results.checked = Array.from(new Set([...results.checked, ...list.map(a => a.email)]));
    const { checked, found, failed } = results;
    const where = checked.length >= accounts.length ? "" : checked.length === 1 ? ` in ${checked[0]}` : ` in ${checked.length} accounts`;
    toast({
      title: found > 0 ? `${found} new message${found === 1 ? "" : "s"}${where}` : failed.length < checked.length ? `No new mail${where}` : "Could not check for mail",
      description: failed.length > 0 ? `Could not check ${failed.join(", ")}. See Settings > Logs.` : undefined,
      variant: failed.length > 0 ? "destructive" : "default",
    });
  };

  const checkingText = (() => {
    const accounts = accountsQuery.data || [];
    const checked = accounts.filter(a => checkingIds.has(a.id));
    if (checked.length === accounts.length) return "Checking for new mail...";
    return checked.length === 1 ? `Checking ${checked[0].email} for new mail...` : `Checking ${checked.length} accounts for new mail...`;
  })();

  const toggleSelection = (ids: string[]) => {
    setSelectedEmailIds(prev => {
      const next = new Set(prev);
      const isSelected = ids.every(id => next.has(id));
      for (const id of ids) {
        if (isSelected) next.delete(id); else next.add(id);
      }
      return next;
    });
  };

  /** Ticks every whole conversation that matches. */
  const selectThreads = (matches: (thread: Email[]) => boolean) => {
    setSelectedEmailIds(new Set(threads.filter(matches).flat().map(e => e.id)));
    setSelectMenuOpen(false);
  };
  const selectAllEmails = () => selectThreads(() => true);
  const selectNoneEmails = () => selectThreads(() => false);
  const selectReadEmails = () => selectThreads(t => t.every(e => !e.isUnread));
  const selectUnreadEmails = () => selectThreads(t => t.some(e => e.isUnread));
  const selectStarredEmails = () => selectThreads(t => t.some(e => e.isStarred));
  const selectUnstarredEmails = () => selectThreads(t => t.every(e => !e.isStarred));

  /** Drafts open in the compose window, ready to carry on writing. */
  const openDraft = async (id: string) => {
    if (composeOpen) {
      toast({ title: "Another message is open", description: "Send or close it first, then open this draft." });
      return;
    }
    try {
      const draft: Email = await (await apiRequest("GET", `/api/emails/${id}`)).json();
      const attachments = await Promise.all((draft.attachments || []).filter(a => !a.cid).map(async (a): Promise<ComposeAttachment> => {
        const blob = await (await apiRequest("GET", `/api/emails/${id}/attachments/${a.id}`)).blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        return { name: a.filename, size: a.size, type: a.contentType, dataUrl, savedId: a.id };
      }));
      const addresses = (list?: { email: string }[]) => (list || []).map(p => p.email).join(", ");
      setComposeDefaults({
        draftId: draft.id,
        to: addresses(draft.to),
        cc: addresses(draft.cc),
        bcc: addresses(draft.bcc),
        subject: draft.subject === "(no subject)" ? "" : draft.subject,
        body: showSavedPictures(draft.bodyHtml || draft.body, draft.pictures, `.gmail_quote, .${FORWARD_CLASS}`),
        inReplyTo: draft.inReplyTo,
        references: draft.references,
        followUpDays: draft.followUpDays,
        // Drafts saved by older versions hold the account's id here, not its address
        accountId: accounts.find(a => a.email === draft.accountEmail || a.id === draft.accountEmail)?.id,
        attachments,
        hasSignature: true,
      });
      dismiss();
      setComposeOpen(true);
    } catch (err: any) {
      toast({ title: "Could not open the draft", description: err.message, variant: "destructive" });
    }
  };

  /** Opens a message that was taken back after pressing Send. */
  const reopenUndone = (id: string) => {
    if (selectedEmailId === id) closeDetail();
    if (composeOpen) toast({ title: "Not sent", description: "The message is in Drafts, because you have another one open." });
    else openDraft(id);
  };
  const reopenUndoneRef = useRef(reopenUndone);
  reopenUndoneRef.current = reopenUndone;
  useEffect(() => {
    const handler = (e: Event) => reopenUndoneRef.current((e as CustomEvent<string>).detail);
    window.addEventListener(SEND_UNDONE_EVENT, handler);
    return () => window.removeEventListener(SEND_UNDONE_EVENT, handler);
  }, []);

  const handleSelectEmail = (email: Email) => {
    if (email.folder === "drafts") {
      openDraft(email.id);
      return;
    }
    setOpenedEmail(email);
    setSelectedThreadEmails(null);
    setSelectedEmailId(email.id);
    if (email.isUnread) {
      readMutation.mutate({ id: email.id, isUnread: false });
    }
  };
  openFromNotificationRef.current = handleSelectEmail;

  /** Opens what a phone notification was about: one email, or the inbox for several. */
  const openFromPush = async (emailId: string | null) => {
    setSettingsOpen(false);
    handleFolderClick("inbox");
    queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith("/api/emails") });
    if (!emailId) return;
    try {
      handleSelectEmail(await (await apiRequest("GET", `/api/emails/${encodeURIComponent(emailId)}`)).json());
    } catch {
      toast({ title: "Could not open that message", description: "It may have been deleted." });
    }
  };
  const openFromPushRef = useRef(openFromPush);
  openFromPushRef.current = openFromPush;

  useEffect(() => {
    // Started from a notification while LocalMail was closed
    const url = new URL(window.location.href);
    const emailId = url.searchParams.get("email");
    if (emailId) {
      url.searchParams.delete("email");
      window.history.replaceState(window.history.state, "", url);
      openFromPushRef.current(emailId);
    }

    syncPush();
    clearShownNotifications();
    // Only the mail lists: refreshing everything would reset a settings form being filled in
    const refreshMail = () => queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith("/api/emails") });
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      clearShownNotifications();
      if (isPushOn()) refreshMail();
    };
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "open") openFromPushRef.current(event.data.emailId ?? null);
      if (event.data?.type === "new-mail") refreshMail();
    };
    document.addEventListener("visibilitychange", onVisible);
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onMessage);
    };
  }, []);

  const handleSelectThread = (emailsInThread: Email[]) => {
    setSelectedThreadEmails(emailsInThread);
    setSelectedEmailId(null);
    const unread = emailsInThread.filter(e => e.isUnread).map(e => e.id);
    if (unread.length > 0) bulkReadMutation.mutate({ ids: unread, isUnread: false });
  };

  const buildQuotedBody = (email: Email, full: Email) => {
    const dateStr = format(new Date(email.date), "EEE, MMM d, yyyy 'at' h:mm a");
    const senderStr = `${email.sender.name} &lt;${email.sender.email}&gt;`;
    return `<br><br><div class="gmail_quote"><div style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex"><p>On ${dateStr}, ${senderStr} wrote:</p>${quotableHtml(full)}</div></div>`;
  };

  const handleReply = async () => {
    if (!selectedEmail) return;
    try {
      const res = await fetch(`/api/emails/${selectedEmail.id}`, { credentials: "include" });
      const full = await res.json();
      const quotedBody = buildQuotedBody(selectedEmail, full);
      const reSubject = selectedEmail.subject.startsWith("Re:") ? selectedEmail.subject : `Re: ${selectedEmail.subject}`;
      setComposeDefaults({
        to: selectedEmail.sender.email,
        subject: reSubject,
        body: quotedBody,
        inReplyTo: selectedEmail.messageId,
        references: selectedEmail.messageId,
        accountEmail: selectedEmail.accountEmail,
      });
      setComposeOpen(true);
    } catch {}
  };

  const handleReplyAll = async () => {
    if (!selectedEmail) return;
    try {
      const res = await fetch(`/api/emails/${selectedEmail.id}`, { credentials: "include" });
      const full = await res.json();
      const quotedBody = buildQuotedBody(selectedEmail, full);
      const reSubject = selectedEmail.subject.startsWith("Re:") ? selectedEmail.subject : `Re: ${selectedEmail.subject}`;
      const myAccounts = (accountsQuery.data || []).map(a => a.email.toLowerCase());
      const allTo = [selectedEmail.sender, ...(selectedEmail.to || []), ...(selectedEmail.cc || [])]
        .filter(r => !myAccounts.includes(r.email.toLowerCase()))
        .filter((r, i, arr) => arr.findIndex(x => x.email.toLowerCase() === r.email.toLowerCase()) === i);
      const toStr = allTo.map(r => r.email).join(", ");
      setComposeDefaults({
        to: toStr,
        subject: reSubject,
        body: quotedBody,
        inReplyTo: selectedEmail.messageId,
        references: selectedEmail.messageId,
        accountEmail: selectedEmail.accountEmail,
      });
      setComposeOpen(true);
    } catch {}
  };

  /** Writes again to the people who haven't answered a sent email. */
  const handleFollowUp = async (sent: Email) => {
    if (composeOpen) {
      toast({ title: "Another message is open", description: "Send or close it first." });
      return;
    }
    try {
      const full: Email = await (await apiRequest("GET", `/api/emails/${sent.id}`)).json();
      const addresses = (list?: { email: string }[]) => (list || []).map(p => p.email).join(", ");
      setComposeDefaults({
        to: addresses(full.to),
        cc: addresses(full.cc),
        subject: /^re:/i.test(full.subject) ? full.subject : `Re: ${full.subject}`,
        body: buildQuotedBody(full, full),
        inReplyTo: full.sentMessageId,
        references: [full.references || full.inReplyTo, full.sentMessageId].filter(Boolean).join(" ") || undefined,
        accountEmail: full.accountEmail,
      });
      setComposeOpen(true);
    } catch (err: any) {
      toast({ title: "Could not open the email", description: err.message, variant: "destructive" });
    }
  };

  const handleForward = async () => {
    if (!selectedEmail) return;
    try {
      const res = await fetch(`/api/emails/${selectedEmail.id}`, { credentials: "include" });
      const full = await res.json();
      const dateStr = format(new Date(selectedEmail.date), "EEE, MMM d, yyyy 'at' h:mm a");
      const toStr = selectedEmail.to.map((r: any) => `${r.name} &lt;${r.email}&gt;`).join(", ");
      const fwdHeader = `<br><br>---------- Forwarded message ---------<br>From: ${selectedEmail.sender.name} &lt;${selectedEmail.sender.email}&gt;<br>Date: ${dateStr}<br>Subject: ${selectedEmail.subject}<br>To: ${toStr}<br><br>`;
      const fwdSubject = selectedEmail.subject.startsWith("Fwd:") ? selectedEmail.subject : `Fwd: ${selectedEmail.subject}`;
      setComposeDefaults({
        subject: fwdSubject,
        body: wrapForwarded(fwdHeader + quotableHtml(full)),
      });
      setComposeOpen(true);
    } catch {}
  };

  const handleForwardAsAttachment = async () => {
    if (!selectedEmail) return;
    try {
      const res = await fetch(`/api/emails/${selectedEmail.id}/eml`, { credentials: "include" });
      const blob = await res.blob();
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        const fwdSubject = selectedEmail.subject.startsWith("Fwd:") ? selectedEmail.subject : `Fwd: ${selectedEmail.subject}`;
        setComposeDefaults({
          subject: fwdSubject,
          body: "",
        });
        setComposeOpen(true);
        setTimeout(() => {
          const event = new CustomEvent("add-attachment", {
            detail: {
              name: `${selectedEmail.subject.replace(/[^a-zA-Z0-9 ]/g, "_")}.eml`,
              size: blob.size,
              type: "message/rfc822",
              dataUrl,
            }
          });
          window.dispatchEvent(event);
        }, 100);
      };
      reader.readAsDataURL(blob);
    } catch {}
  };

  const resetSearchAndFilters = () => {
    setSearchQuery("");
    setFilterPanelOpen(false);
    setFilterScope("current");
    setFilterHasAttachment(false);
    setFilterUnread(false);
    setFilterStarred(false);
    setFilterDateRange("");
    setFilterFrom("");
  };

  const handleFolderClick = (folderId: string) => {
    setActiveFolder(folderId);
    setActiveLabel(null);
    setActiveAccount(null);
    setSelectedEmailId(null);
    setSelectedThreadEmails(null);
    setSelectedEmailIds(new Set());
    resetSearchAndFilters();
    setCurrentPage(1);
    setMobileSidebarOpen(false);
  };

  const handleLabelClick = (labelId: string) => {
    setActiveLabel(labelId);
    setActiveFolder("");
    setActiveAccount(null);
    setSelectedEmailId(null);
    setSelectedThreadEmails(null);
    setSelectedEmailIds(new Set());
    resetSearchAndFilters();
    setCurrentPage(1);
    setMobileSidebarOpen(false);
  };

  const handleAccountClick = (accountEmail: string) => {
    setActiveAccount(accountEmail);
    setActiveFolder("");
    setActiveLabel(null);
    setSelectedEmailId(null);
    setSelectedThreadEmails(null);
    setSelectedEmailIds(new Set());
    resetSearchAndFilters();
    setCurrentPage(1);
    setMobileSidebarOpen(false);
  };

  useEffect(() => {
    const handleClickOutside = () => { setSelectMenuOpen(false); };
    if (selectMenuOpen) {
      document.addEventListener("click", handleClickOutside);
      return () => document.removeEventListener("click", handleClickOutside);
    }
  }, [selectMenuOpen]);

  useEffect(() => {
    const handleClickOutside = () => { setMoveMenuOpen(false); };
    if (moveMenuOpen) {
      document.addEventListener("click", handleClickOutside);
      return () => document.removeEventListener("click", handleClickOutside);
    }
  }, [moveMenuOpen]);

  useEffect(() => {
    const handleClickOutside = () => { setFilterPanelOpen(false); };
    if (filterPanelOpen) {
      document.addEventListener("click", handleClickOutside);
      return () => document.removeEventListener("click", handleClickOutside);
    }
  }, [filterPanelOpen]);

  useEffect(() => {
    const handleClickOutside = () => { setToolbarMenuOpen(false); };
    if (toolbarMenuOpen) {
      document.addEventListener("click", handleClickOutside);
      return () => document.removeEventListener("click", handleClickOutside);
    }
  }, [toolbarMenuOpen]);

  // The Back button closes the most recently opened of these first
  const isAwayFromInbox = !!(activeLabel || activeAccount || activeFolder !== "inbox");
  useBackToClose(isAwayFromInbox, () => handleFolderClick("inbox"));
  useBackToClose(isFiltering, resetSearchAndFilters);
  useBackToClose(selectedEmailIds.size > 0, () => setSelectedEmailIds(new Set()));
  useBackToClose(isDetailOpen, closeDetail);
  useBackToClose(mobileSidebarOpen, () => setMobileSidebarOpen(false));
  useBackToClose(toolbarMenuOpen, () => setToolbarMenuOpen(false));
  useBackToClose(settingsOpen, () => setSettingsOpen(false));
  useBackToClose(!!confirmDeleteIds, () => setConfirmDeleteIds(null));

  const getLabelById = (id: string) => labels.find(l => l.id === id);

  const moveTargets: { id: string; label: string; icon: typeof Folder; color?: string }[] = [
    ...FOLDERS.filter(f => !["starred", "snoozed", "all"].includes(f.id)),
    ...customFolders.map(cf => ({ id: `custom:${cf.id}`, label: cf.name, icon: Folder, color: cf.color })),
  ];

  const startCompose = () => {
    setMobileSidebarOpen(false);
    if (composeOpen) return;
    dismiss(); // on a phone it would cover the Send button
    setComposeDefaults(null);
    setComposeOpen(true);
  };

  const visibleFolders = (moreExpanded || sidebarCollapsed) ? FOLDERS : FOLDERS.slice(0, 7);
  const hiddenFolders = FOLDERS.slice(7);

  const accountEmails = accounts.map(a => a.email).filter(Boolean);

  return (
    <div className="flex h-dvh w-full max-w-full overflow-hidden bg-[#f6f8fc]" onDragEnd={() => setDragOverFolder(null)}>
      {/* Mobile sidebar backdrop */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-30 md:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}
      {/* Gmail-style Sidebar */}
      <div className={`flex-shrink-0 flex flex-col h-full pt-2 pl-2 bg-[#f6f8fc] dark:bg-[#1f1f1f]
        fixed md:static inset-y-0 left-0 z-40 md:z-auto
        ${sidebarCollapsed ? "w-[280px] md:w-[68px]" : "w-[280px] md:w-[256px]"}
        transition-transform duration-300
        ${mobileSidebarOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"}
      `}>
        {/* Branding Header */}
        <div className={`flex items-center ${sidebarCollapsed ? "px-1" : "px-3"} h-12 mb-1`}>
          <button
            onClick={() => isMobile ? setMobileSidebarOpen(false) : setSidebarCollapsed(!sidebarCollapsed)}
            className="p-2 rounded-full hover:bg-[#e8eaed]/60 text-[#5f6368] transition-colors flex-shrink-0"
            title="Main menu"
            aria-label="Main menu"
            aria-expanded={!sidebarCollapsed}
            data-testid="button-toggle-sidebar"
          >
            <Menu className="w-5 h-5" />
          </button>
          {!sidebarCollapsed && (
            <button
              onClick={() => handleFolderClick("inbox")}
              className="flex items-center gap-1.5 ml-1 cursor-pointer hover:opacity-80 transition-opacity"
              data-testid="button-brand-home"
              title="Go to Inbox"
            >
              <img src={brandIcon} alt="LocalMail" className="w-8 h-8 rounded-full" />
              <span className="text-[22px] text-[#5f6368]" style={{ fontFamily: "'Product Sans', 'Google Sans', Arial, sans-serif" }}>LocalMail</span>
            </button>
          )}
        </div>

        {/* Compose Button */}
        <div className={sidebarCollapsed ? "px-1 py-2 flex justify-center" : "px-3 py-2"}>
          <button
            onClick={startCompose}
            className={`flex items-center ${sidebarCollapsed ? "justify-center w-12 h-12 p-0 rounded-2xl" : "gap-3 px-6 py-3.5 rounded-2xl"} bg-[#c2e7ff] shadow-md hover:shadow-lg transition-shadow`}
            title={sidebarCollapsed ? "Compose" : undefined}
            aria-label="Compose"
            data-testid="button-compose"
          >
            <Pencil className="w-5 h-5 text-[#001d35]" />
            {!sidebarCollapsed && <span className="text-sm font-medium text-[#001d35]">Compose</span>}
          </button>
        </div>

        {/* Folder Navigation */}
        <ScrollArea className="flex-1 mt-2">
          <div className={sidebarCollapsed ? "px-1" : "pr-4"}>
            {visibleFolders.map((folder) => {
              const isActive = !activeLabel && !activeAccount && activeFolder === folder.id;
              const isDropTarget = !["starred", "snoozed", "all"].includes(folder.id);
              const isDragOver = dragOverFolder === folder.id;
              return (
                <button
                  key={folder.id}
                  onClick={() => handleFolderClick(folder.id)}
                  onDragOver={(e) => {
                    if (!isDropTarget) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                  }}
                  onDragEnter={(e) => {
                    if (!isDropTarget) return;
                    e.preventDefault();
                    setDragOverFolder(folder.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverFolder === folder.id) setDragOverFolder(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverFolder(null);
                    if (!isDropTarget) return;
                    const data = e.dataTransfer.getData("application/localmail-ids");
                    if (!data) return;
                    try {
                      const ids: string[] = JSON.parse(data);
                      if (ids.length > 0) {
                        moveEmails(ids, folder.id);
                      }
                    } catch {}
                  }}
                  className={`w-full flex items-center ${sidebarCollapsed ? "justify-center h-10 rounded-full" : "justify-between pl-6 pr-3 h-11 md:h-8 rounded-r-full"} text-sm transition-colors ${
                    isDragOver
                      ? "bg-[#c2e7ff] text-[#001d35] font-semibold ring-2 ring-[#1a73e8] ring-inset"
                      : isActive
                        ? "bg-[#d3e3fd] text-[#001d35] font-semibold"
                        : "text-[#444746] hover:bg-[#e8eaed]/60"
                  }`}
                  title={sidebarCollapsed ? folder.label : undefined}
                  data-testid={`folder-${folder.id}`}
                >
                  <div className={`flex items-center ${sidebarCollapsed ? "" : "gap-4"}`}>
                    <div className="relative flex-shrink-0">
                      <folder.icon className="w-[18px] h-[18px]" />
                      {sidebarCollapsed && folder.id !== "trash" && (unreadCounts[folder.id] || 0) > 0 && (
                        <span className="absolute -bottom-1 -right-1.5 w-[9px] h-[9px] bg-[#d93025] rounded-full border-2 border-white" />
                      )}
                    </div>
                    {!sidebarCollapsed && <span>{folder.label}</span>}
                  </div>
                  {!sidebarCollapsed && folder.id !== "trash" && (unreadCounts[folder.id] || 0) > 0 && (
                    <span className="text-xs font-semibold">{unreadCounts[folder.id]}</span>
                  )}
                </button>
              );
            })}

            {!sidebarCollapsed && !moreExpanded && hiddenFolders.length > 0 && (
              <button
                onClick={() => setMoreExpanded(true)}
                className="w-full flex items-center gap-4 pl-6 pr-3 h-11 md:h-8 text-sm rounded-r-full text-[#444746] hover:bg-[#e8eaed]/60"
              >
                <ChevronDown className="w-[18px] h-[18px]" />
                <span>More</span>
              </button>
            )}

            {/* Custom Folders Section */}
            {!sidebarCollapsed && customFolders.length > 0 && (
              <div className="mt-2 border-t border-[#e0e0e0] dark:border-[#3c4043] pt-2">
                {customFolders.map((cf) => {
                  const isActive = activeFolder === `custom:${cf.id}`;
                  const isDragOver = dragOverFolder === `custom:${cf.id}`;
                  return (
                    <button
                      key={cf.id}
                      onClick={() => handleFolderClick(`custom:${cf.id}`)}
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }}
                      onDragEnter={(e) => { e.preventDefault(); setDragOverFolder(`custom:${cf.id}`); }}
                      onDragLeave={() => { if (dragOverFolder === `custom:${cf.id}`) setDragOverFolder(null); }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverFolder(null);
                        const data = e.dataTransfer.getData("application/localmail-ids");
                        if (!data) return;
                        try {
                          const ids: string[] = JSON.parse(data);
                          if (ids.length > 0) moveEmails(ids, `custom:${cf.id}`);
                        } catch {}
                      }}
                      className={`w-full flex items-center gap-4 pl-6 pr-3 h-11 md:h-8 text-sm rounded-r-full transition-colors ${
                        isDragOver
                          ? "bg-[#c2e7ff] text-[#001d35] font-semibold ring-2 ring-[#1a73e8] ring-inset"
                          : isActive
                            ? "bg-[#d3e3fd] text-[#001d35] font-semibold dark:bg-[#004a77] dark:text-[#c2e7ff]"
                            : "text-[#444746] hover:bg-[#e8eaed]/60 dark:text-[#bdc1c6] dark:hover:bg-[#3c4043]/60"
                      }`}
                      data-testid={`folder-custom-${cf.id}`}
                    >
                      <Folder className="w-[18px] h-[18px]" style={{ color: cf.color }} />
                      <span className="truncate flex-1 text-left">{cf.name}</span>
                      {(unreadCounts[`custom:${cf.id}`] || 0) > 0 && (
                        <span className="text-xs font-semibold">{unreadCounts[`custom:${cf.id}`]}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Mail Accounts Section */}
            {!sidebarCollapsed && accountEmails.length > 0 && (
              <div className="mt-4 border-t border-[#e0e0e0] pt-2">
                <button
                  onClick={() => setAccountsExpanded(!accountsExpanded)}
                  className="w-full flex items-center justify-between pl-6 pr-3 h-11 md:h-8 text-sm text-[#444746] hover:bg-[#e8eaed]/60 rounded-r-full"
                >
                  <span className="font-medium text-xs tracking-wide uppercase">Mail Accounts</span>
                  <ChevronDown className={`w-4 h-4 transition-transform ${accountsExpanded ? "" : "-rotate-90"}`} />
                </button>

                {accountsExpanded && (
                  <div>
                    {accountEmails.map((email) => {
                      const isActive = activeAccount === email;
                      const accLabel = labels.find(l => l.name === email);
                      const accColor = accLabel?.color || "#1a73e8";
                      return (
                        <button
                          key={email}
                          onClick={() => handleAccountClick(email)}
                          className={`w-full flex items-center gap-4 pl-6 pr-3 h-11 md:h-8 text-sm rounded-r-full transition-colors ${
                            isActive
                              ? "bg-[#d3e3fd] text-[#001d35] font-semibold"
                              : "text-[#444746] hover:bg-[#e8eaed]/60"
                          }`}
                          data-testid={`account-filter-${email}`}
                        >
                          <AtSign className="w-3.5 h-3.5 flex-shrink-0" style={{ color: accColor }} />
                          <span className="truncate text-xs">{email}</span>
                          {collectionProblems.some(p => p.email === email) && (
                            <span title="Not collecting mail" className="ml-auto flex-shrink-0">
                              <AlertCircle className="w-4 h-4 text-[#c5221f]" aria-label="Not collecting mail" data-testid={`account-warning-${email}`} />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Labels Section */}
            {!sidebarCollapsed && (
            <div className="mt-4 border-t border-[#e0e0e0] pt-2">
              <button
                onClick={() => setLabelsExpanded(!labelsExpanded)}
                className="w-full flex items-center justify-between pl-6 pr-3 h-11 md:h-8 text-sm text-[#444746] hover:bg-[#e8eaed]/60 rounded-r-full"
              >
                <span className="font-medium text-xs tracking-wide uppercase">Labels</span>
                <ChevronDown className={`w-4 h-4 transition-transform ${labelsExpanded ? "" : "-rotate-90"}`} />
              </button>

              {labelsExpanded && (
                <div>
                  {labels.filter(l => !accountEmails.includes(l.name)).map((label) => {
                    const isActive = activeLabel === label.id;
                    return (
                      <button
                        key={label.id}
                        onClick={() => handleLabelClick(label.id)}
                        className={`w-full flex items-center gap-4 pl-6 pr-3 h-11 md:h-8 text-sm rounded-r-full transition-colors ${
                          isActive
                            ? "bg-[#d3e3fd] text-[#001d35] font-semibold"
                            : "text-[#444746] hover:bg-[#e8eaed]/60"
                        }`}
                        data-testid={`label-${label.id}`}
                      >
                        <div
                          className="w-3 h-3 rounded-sm flex-shrink-0"
                          style={{ backgroundColor: label.color }}
                        />
                        <span className="truncate flex-1 text-left">{label.name}</span>
                        {(unreadCounts[`label:${label.id}`] || 0) > 0 && (
                          <span className="text-xs font-semibold">{unreadCounts[`label:${label.id}`]}</span>
                        )}
                      </button>
                    );
                  })}
                  <CreateLabelButton />
                </div>
              )}
            </div>
            )}
          </div>

        </ScrollArea>

        {/* User info + logout */}
        <div className={`border-t border-[#e0e0e0] py-3 flex items-center ${sidebarCollapsed ? "justify-center px-1" : "justify-between px-4"}`}>
          {!sidebarCollapsed && (
            <div className="truncate">
              <div className="text-sm font-medium text-[#202124] truncate">{user.displayName || user.username}</div>
              <div className="text-xs text-[#5f6368]">@{user.username}</div>
            </div>
          )}
          <button
            onClick={() => logoutMutation.mutate()}
            className="p-2 rounded-full hover:bg-[#e8eaed]/60 text-[#5f6368] hover:text-[#202124] transition-colors flex-shrink-0"
            title="Sign out"
            data-testid="button-logout"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col h-full pb-14 md:pb-0 md:mr-2 md:my-2 md:rounded-2xl bg-white overflow-hidden shadow-sm">
        <ConnectionAlert />
        <UndoSendStrip />
        <CollectionAlert
          problems={collectionProblems}
          clockFormat={settings?.clockFormat}
          checkingIds={checkingIds}
          onCheck={checkForNewMail}
          onOpenAccounts={() => openSettings("accounts")}
        />
        {/* Top Search Bar */}
        <header className="flex flex-col">
          <div className="h-14 flex items-center px-2 gap-2">
            {/* Mobile hamburger — visible only on small screens when sidebar is hidden */}
            <button
              className="md:hidden flex-shrink-0 p-2 rounded-full hover:bg-[#f1f3f4] transition-colors"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open menu"
              data-testid="button-mobile-menu"
            >
              <Menu className="h-5 w-5 text-[#5f6368]" />
            </button>
            {isDetailOpen && (
              <Button variant="ghost" size="icon" className="h-10 w-10 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={closeDetail} title="Back to list" data-testid="button-back">
                <ArrowLeft className="h-5 w-5 text-[#444746]" />
              </Button>
            )}
            {!isDetailOpen && (
              <div className="w-full sm:w-[40%] relative">
                <Search className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-[#5f6368]" />
                <input
                  placeholder="Search mail"
                  className="w-full h-12 pl-12 pr-12 rounded-full text-sm outline-none bg-[#eaf1fb]"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => setFilterPanelOpen(false)}
                  autoComplete="off"
                  name="search"
                  data-testid="input-search"
                />
                {(searchQuery || isFiltering) && (
                  <button
                    onClick={() => resetSearchAndFilters()}
                    className="absolute right-12 top-1/2 -translate-y-1/2 p-1 rounded-full hover:bg-[#dadce0]/60"
                    data-testid="button-clear-search"
                    title="Clear search and filters"
                  >
                    <X className="w-4 h-4 text-[#5f6368]" />
                  </button>
                )}
                <button
                  className={`absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-full hover:bg-[#dadce0]/60 ${filterPanelOpen ? "bg-[#d3e3fd]" : ""}`}
                  title="Search filters"
                  data-testid="button-search-options"
                  onClick={(e) => { e.stopPropagation(); setFilterPanelOpen(v => !v); }}
                >
                  <Filter className={`w-4 h-4 ${activeFiltersCount > 0 ? "text-[#0b57d0]" : "text-[#5f6368]"}`} />
                  {activeFiltersCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 bg-[#0b57d0] text-white text-[9px] font-bold rounded-full w-3.5 h-3.5 flex items-center justify-center leading-none">{activeFiltersCount}</span>
                  )}
                </button>

                {/* Filter panel dropdown */}
                {filterPanelOpen && (
                  <div className="absolute top-14 right-0 z-50 w-72 bg-white border border-[#dadce0] rounded-2xl shadow-xl p-4 text-sm text-[#3c4043]" onClick={e => e.stopPropagation()} data-testid="filter-panel">
                    <div className="font-medium text-[#202124] mb-3 text-[13px]">Search filters</div>

                    {/* Scope */}
                    <div className="mb-3">
                      <div className="text-[11px] font-medium text-[#5f6368] uppercase tracking-wide mb-1.5">Scope</div>
                      <div className="flex rounded-lg border border-[#dadce0] overflow-hidden">
                        <button
                          className={`flex-1 py-1.5 text-[12px] transition-colors ${filterScope === "current" ? "bg-[#d3e3fd] text-[#0b57d0] font-medium" : "hover:bg-[#f1f3f4]"}`}
                          onClick={() => setFilterScope("current")}
                          data-testid="filter-scope-current"
                        >
                          {activeLabel ? "Current label" : activeAccount ? "Current account" : `Current folder`}
                        </button>
                        <button
                          className={`flex-1 py-1.5 text-[12px] transition-colors ${filterScope === "all" ? "bg-[#d3e3fd] text-[#0b57d0] font-medium" : "hover:bg-[#f1f3f4]"}`}
                          onClick={() => setFilterScope("all")}
                          data-testid="filter-scope-all"
                        >
                          All mail
                        </button>
                      </div>
                    </div>

                    {/* From / Sender filter */}
                    <div className="mb-3">
                      <div className="text-[11px] font-medium text-[#5f6368] uppercase tracking-wide mb-1.5">From / Sender</div>
                      <input
                        type="text"
                        className="w-full border border-[#dadce0] rounded-lg px-3 py-1.5 text-[12px] bg-white focus:outline-none focus:border-[#0b57d0]"
                        placeholder="Name or email address…"
                        value={filterFrom}
                        onChange={e => setFilterFrom(e.target.value)}
                        data-testid="filter-from"
                      />
                    </div>

                    {/* Date range */}
                    <div className="mb-3">
                      <div className="text-[11px] font-medium text-[#5f6368] uppercase tracking-wide mb-1.5">Date range</div>
                      <select
                        className="w-full border border-[#dadce0] rounded-lg px-3 py-1.5 text-[12px] bg-white focus:outline-none focus:border-[#0b57d0]"
                        value={filterDateRange}
                        onChange={e => setFilterDateRange(e.target.value)}
                        data-testid="filter-date-range"
                      >
                        <option value="">All time</option>
                        <option value="7d">Last 7 days</option>
                        <option value="30d">Last 30 days</option>
                        <option value="90d">Last 3 months</option>
                        <option value="1y">Last year</option>
                      </select>
                    </div>

                    {/* Toggles */}
                    <div className="space-y-2 mb-3">
                      <div className="text-[11px] font-medium text-[#5f6368] uppercase tracking-wide mb-1.5">Show only</div>
                      {[
                        { label: "Has attachment", value: filterHasAttachment, setter: setFilterHasAttachment, testId: "filter-has-attachment" },
                        { label: "Unread only", value: filterUnread, setter: setFilterUnread, testId: "filter-unread" },
                        { label: "Starred only", value: filterStarred, setter: setFilterStarred, testId: "filter-starred" },
                      ].map(({ label, value, setter, testId }) => (
                        <label key={testId} className="flex items-center gap-2.5 cursor-pointer group">
                          <input
                            type="checkbox"
                            checked={value}
                            onChange={e => setter(e.target.checked)}
                            className="w-4 h-4 accent-[#0b57d0] cursor-pointer rounded"
                            data-testid={testId}
                          />
                          <span className="text-[13px] group-hover:text-[#0b57d0] transition-colors">{label}</span>
                        </label>
                      ))}
                    </div>

                    {/* Operator hint */}
                    <div className="border-t border-[#f0f0f0] pt-3 mt-1">
                      <div className="text-[11px] font-medium text-[#5f6368] uppercase tracking-wide mb-1.5">Search operators</div>
                      <div className="text-[11px] text-[#80868b] space-y-0.5">
                        <div><span className="font-mono bg-[#f1f3f4] px-1 rounded">from:alice</span> — filter by sender</div>
                        <div><span className="font-mono bg-[#f1f3f4] px-1 rounded">to:bob</span> — sent or copied to</div>
                        <div><span className="font-mono bg-[#f1f3f4] px-1 rounded">subject:invoice</span> — match subject</div>
                        <div><span className="font-mono bg-[#f1f3f4] px-1 rounded">filename:pdf</span> — attachment name</div>
                        <div><span className="font-mono bg-[#f1f3f4] px-1 rounded">"exact words"</span> — words together</div>
                        <div><span className="font-mono bg-[#f1f3f4] px-1 rounded">has:attachment</span> — has files</div>
                      </div>
                    </div>

                    {/* Clear button */}
                    {activeFiltersCount > 0 && (
                      <button
                        className="mt-3 w-full text-center text-[12px] text-[#c5221f] hover:text-[#a50e0e] font-medium"
                        onClick={() => { setFilterScope("current"); setFilterHasAttachment(false); setFilterUnread(false); setFilterStarred(false); setFilterDateRange(""); setFilterFrom(""); }}
                        data-testid="filter-clear-all"
                      >
                        Clear all filters
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="flex-1" />
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="h-10 w-10 rounded-full"
                onClick={() => openSettings()}
                title="Settings"
                data-testid="button-settings"
              >
                <Settings className="h-5 w-5 text-[#444746]" />
              </Button>
            </div>
          </div>

          {/* Select toolbar - only show in list view */}
          {!isDetailOpen && (
            <div className="h-10 flex items-center px-2 gap-0.5 border-b border-[#e0e0e0]">
              <div className="relative">
                <div className="flex items-center">
                  <button
                    onClick={() => {
                      if (selectedEmailIds.size === 0) selectAllEmails();
                      else selectNoneEmails();
                    }}
                    className="p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]"
                    title={selectedEmailIds.size > 0 ? "Deselect all" : "Select all"}
                    data-testid="button-select-toggle"
                  >
                    {selectedEmailIds.size === 0 ? (
                      <div className="w-[18px] h-[18px] border-2 border-[#5f6368] rounded-sm" />
                    ) : selectedEmailIds.size === emails.length ? (
                      <SquareCheck className="w-[18px] h-[18px]" />
                    ) : (
                      <Minus className="w-[18px] h-[18px]" />
                    )}
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); setSelectMenuOpen(!selectMenuOpen); }}
                    className="p-0.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]"
                    data-testid="button-select-dropdown"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                </div>
                {selectMenuOpen && (
                  <div className="absolute top-full left-0 mt-1 bg-white border border-[#dadce0] rounded-lg shadow-lg py-1 w-32 z-20" data-testid="select-dropdown-menu">
                    <button onClick={selectAllEmails} className="w-full text-left px-4 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4]" data-testid="select-all">All</button>
                    <button onClick={selectNoneEmails} className="w-full text-left px-4 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4]" data-testid="select-none">None</button>
                    <button onClick={selectReadEmails} className="w-full text-left px-4 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4]" data-testid="select-read">Read</button>
                    <button onClick={selectUnreadEmails} className="w-full text-left px-4 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4]" data-testid="select-unread">Unread</button>
                    <button onClick={selectStarredEmails} className="w-full text-left px-4 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4]" data-testid="select-starred">Starred</button>
                    <button onClick={selectUnstarredEmails} className="w-full text-left px-4 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4]" data-testid="select-unstarred">Unstarred</button>
                  </div>
                )}
              </div>

              {selectedEmailIds.size > 0 ? (
                <>
                  {activeFolder === "trash" && (
                    <button
                      onClick={() => deleteEmails(Array.from(selectedEmailIds))}
                      disabled={isBulkBusy}
                      className="flex items-center gap-1 px-3 py-1 text-sm text-[#3c4043] border border-[#dadce0] rounded hover:bg-[#f1f3f4] hover:shadow-sm transition-colors disabled:opacity-50 disabled:pointer-events-none"
                      data-testid="button-bulk-permanent-delete"
                    >
                      {permanentDeleteMutation.isPending ? "Deleting..." : "Delete forever"}
                    </button>
                  )}
                  {activeFolder === "spam" ? (
                    <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Not spam" data-testid="button-bulk-not-spam"
                      disabled={isBulkBusy}
                      onClick={() => moveEmails(Array.from(selectedEmailIds), "inbox")}>
                      <ShieldCheck className="h-[18px] w-[18px] text-[#5f6368]" />
                    </Button>
                  ) : (
                    <>
                      <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Archive" data-testid="button-bulk-archive"
                        disabled={isBulkBusy}
                        onClick={() => moveEmails(Array.from(selectedEmailIds), "archive")}>
                        <Archive className="h-[18px] w-[18px] text-[#5f6368]" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Mark as spam" data-testid="button-bulk-spam"
                        disabled={isBulkBusy}
                        onClick={() => moveEmails(Array.from(selectedEmailIds), "spam")}>
                        <AlertCircle className="h-[18px] w-[18px] text-[#5f6368]" />
                      </Button>
                    </>
                  )}
                  <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Delete" data-testid="button-bulk-delete"
                    disabled={isBulkBusy}
                    onClick={() => deleteEmails(Array.from(selectedEmailIds))}>
                    <Trash2 className="h-[18px] w-[18px] text-[#5f6368]" />
                  </Button>
                  {snoozable(selectedEmails).length > 0 && (
                    <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Snooze" data-testid="button-bulk-snooze"
                      disabled={isBulkBusy}
                      onClick={() => setSnoozing(snoozable(selectedEmails))}>
                      <AlarmClock className="h-[18px] w-[18px] text-[#5f6368]" />
                    </Button>
                  )}
                  <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Mark as read" data-testid="button-bulk-read"
                    disabled={isBulkBusy}
                    onClick={() => bulkReadMutation.mutate({ ids: Array.from(selectedEmailIds), isUnread: false })}>
                    <MailOpen className="h-[18px] w-[18px] text-[#5f6368]" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Mark as unread" data-testid="button-bulk-unread"
                    disabled={isBulkBusy}
                    onClick={() => bulkReadMutation.mutate({ ids: Array.from(selectedEmailIds), isUnread: true })}>
                    <Mail className="h-[18px] w-[18px] text-[#5f6368]" />
                  </Button>
                  <Separator orientation="vertical" className="h-5 mx-1" />
                  <div className="relative">
                    <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Move to" data-testid="button-bulk-move"
                      disabled={isBulkBusy}
                      onClick={(e) => { e.stopPropagation(); setMoveMenuOpen(!moveMenuOpen); }}>
                      <FolderInput className="h-[18px] w-[18px] text-[#5f6368]" />
                    </Button>
                    {moveMenuOpen && (
                      <div className="absolute top-full left-0 mt-1 bg-white border border-[#dadce0] rounded-lg shadow-lg py-1 w-48 max-h-[60dvh] overflow-y-auto z-20 max-md:-translate-x-1/2" data-testid="move-dropdown-menu">
                        {moveTargets.filter(f => f.id !== activeFolder).map(folder => (
                          <button
                            key={folder.id}
                            onClick={() => moveEmails(Array.from(selectedEmailIds), folder.id)}
                            className="w-full text-left px-4 py-1.5 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3"
                            data-testid={`move-to-${folder.id}`}
                          >
                            <folder.icon className="w-4 h-4 flex-shrink-0 text-[#5f6368]" style={{ color: folder.color }} />
                            <span className="truncate">{folder.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Add star" data-testid="button-bulk-star"
                    disabled={isBulkBusy}
                    onClick={() => bulkStarMutation.mutate(Array.from(selectedEmailIds))}>
                    <Star className="h-[18px] w-[18px] text-[#5f6368]" />
                  </Button>
                  <span className="ml-1 md:ml-2 text-xs text-[#5f6368] whitespace-nowrap" data-testid="text-selected-count">{selectedThreadCount}<span className="hidden md:inline"> selected</span></span>
                </>
              ) : (
                <>
                  <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="Refresh"
                    onClick={() => queryClient.invalidateQueries()} data-testid="button-toolbar-refresh">
                    <RefreshCw className={`h-[18px] w-[18px] text-[#5f6368] ${emailsQuery.isFetching ? "animate-spin" : ""}`} />
                  </Button>
                  <div className="relative">
                    <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" title="More" data-testid="button-toolbar-more"
                      onClick={(e) => { e.stopPropagation(); setToolbarMenuOpen(!toolbarMenuOpen); }}>
                      {checkingMail
                        ? <Loader2 className="h-[18px] w-[18px] text-[#5f6368] animate-spin" />
                        : <MoreVertical className="h-[18px] w-[18px] text-[#5f6368]" />}
                    </Button>
                    {toolbarMenuOpen && (
                      <div className="absolute top-full left-0 mt-1 bg-white border border-[#dadce0] rounded-lg shadow-lg py-1 w-72 z-20 max-md:-translate-x-10" data-testid="toolbar-more-menu">
                        <CheckMailMenu
                          accounts={accountsQuery.data || []}
                          checkingIds={checkingIds}
                          colorOf={email => labels.find(l => l.name === email)?.color || "#1a73e8"}
                          onCheck={checkForNewMail}
                        />
                        <button onClick={() => bulkReadMutation.mutate({ ids: emails.filter(e => e.isUnread).map(e => e.id), isUnread: false })} disabled={!emails.some(e => e.isUnread)} className="w-full text-left px-4 py-2 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3 disabled:opacity-50" data-testid="menu-mark-page-read">
                          <MailOpen className="w-4 h-4 text-[#5f6368]" />
                          Mark this page as read
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
              <div className="flex-1" />
              <div className={`${selectedEmailIds.size > 0 ? "hidden md:flex" : "flex"} items-center gap-0.5 text-xs text-[#5f6368] whitespace-nowrap`}>
                <span data-testid="text-pagination-info">
                  {emailsQuery.isError && !emailsQuery.data ? "–" : serverTotal === 0 ? "0 of 0" : `${(currentPage - 1) * perPage + 1}–${Math.min(currentPage * perPage, serverTotal)} of ${serverTotal}`}
                </span>
                <button
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                  className="p-1.5 rounded-full hover:bg-[#f1f3f4] disabled:opacity-30 disabled:cursor-default"
                  data-testid="button-page-prev"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages}
                  className="p-1.5 rounded-full hover:bg-[#f1f3f4] disabled:opacity-30 disabled:cursor-default"
                  data-testid="button-page-next"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </header>

        {/* Email List OR Thread View OR Email View */}
        {!isDetailOpen ? (
          <div className="flex-1 flex flex-col min-h-0">
            {isFiltering && !emailsQuery.isLoading && (
              <div className="flex items-center gap-2 px-4 py-1.5 bg-[#f6f8fc] border-b border-[#e0e0e0] text-[12px] text-[#5f6368]" data-testid="search-result-count">
                <Search className="h-3.5 w-3.5 flex-shrink-0" />
                <span>
                  <span className="font-medium text-[#202124]">{allEmails.length}</span> result{allEmails.length !== 1 ? "s" : ""}
                  {searchQuery && <span> for &ldquo;<span className="font-medium text-[#202124]">{searchQuery}</span>&rdquo;</span>}
                  {filterScope === "current" && <span className="ml-1 text-[#80868b]">· {activeLabel ? "Current label" : activeAccount ? "Current account" : activeFolder.charAt(0).toUpperCase() + activeFolder.slice(1)}</span>}
                  {filterScope === "all" && <span className="ml-1 text-[#80868b]">· All mail</span>}
                  {filterScope === "current" && (activeLabel || activeAccount || activeFolder !== "all") && (
                    <button className="ml-2 font-medium text-[#0b57d0] hover:underline" onClick={() => setFilterScope("all")} data-testid="button-search-all-mail">
                      Search all mail
                    </button>
                  )}
                </span>
              </div>
            )}
            {activeFolder === "spam" && (
              <div className="flex items-center gap-2 px-4 py-2 bg-[#fef7e0] border-b border-[#f5d565] text-[12px] text-[#7a5c00]" data-testid="spam-banner">
                <AlertCircle className="h-3.5 w-3.5 flex-shrink-0 text-[#b06000]" />
                <span>Spam is automatically emptied after <strong>{settings?.spamRetentionDays || 30} days</strong>. Messages in here will not appear in search results.</span>
              </div>
            )}
            {checkingMail && (
              <div className="flex items-center gap-2 px-4 py-1.5 bg-[#f6f8fc] border-b border-[#e0e0e0] text-[12px] text-[#5f6368]" role="status" data-testid="checking-mail">
                <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin" />
                <span className="truncate">{checkingText}</span>
              </div>
            )}
            <FollowUpBanner
              visible={!isAwayFromInbox && !isFiltering}
              notify={notifyEnabled}
              onOpen={handleSelectEmail}
              onFollowUp={handleFollowUp}
            />
            <PullToRefresh onRefresh={() => { queryClient.invalidateQueries(); checkForNewMail(); }}>
            <EmailList
              threads={threads}
              isLoading={emailsQuery.isLoading}
              hasFailed={emailsQuery.isError && !emailsQuery.data}
              onRetry={() => emailsQuery.refetch()}
              labels={labels}
              onSelect={handleSelectEmail}
              onStar={(thread) => {
                const starred = thread.filter(e => e.isStarred);
                starMutation.mutate((starred.length > 0 ? starred : thread.slice(-1)).map(e => e.id));
              }}
              displayDensity={settings?.displayDensity || "default"}
              showLabels={settings?.showLabels !== false}
              mobileShowTagRow={settings?.mobileShowTagRow !== false}
              selectedIds={selectedEmailIds}
              onToggleSelect={toggleSelection}
              clockFormat={settings?.clockFormat || "12h"}
              conversationView={conversationView}
              customFolders={customFolders}
              activeFolder={activeFolder}
              onArchive={(ids) => moveEmails(ids, "archive")}
              onSnooze={(emails) => setSnoozing(snoozable(emails))}
              onDelete={deleteEmails}
              onMarkRead={(ids, isUnread) => bulkReadMutation.mutate({ ids, isUnread })}
              onMoveToFolder={moveEmails}
              onAddLabel={(ids, labelId) => addLabelMutation.mutate({ ids, labelId })}
              onMarkAsSpam={(ids) => moveEmails(ids, "spam")}
              onNotSpam={(ids) => moveEmails(ids, "inbox")}
              onBlockSender={(id, email, name) => blockSenderMutation.mutate({ emailId: id, senderEmail: email, senderName: name })}
              onSelectThread={handleSelectThread}
              searchQuery={searchQuery}
            />
            </PullToRefresh>
          </div>
        ) : threadEmails ? (
          <ThreadView
            emails={threadEmails}
            labels={labels}
            showLabels={settings?.showLabels !== false}
            onBack={closeDetail}
            onArchiveAll={(ids) => moveEmails(ids, "archive")}
            onSnooze={(emails) => setSnoozing(snoozable(emails))}
            onDeleteAll={deleteEmails}
            onStar={(id) => starMutation.mutate([id])}
            onToggleRead={(id, isUnread) => readMutation.mutate({ id, isUnread })}
            clockFormat={settings?.clockFormat || "12h"}
            onOpenCompose={(defaults) => { setComposeDefaults(defaults); setComposeOpen(true); }}
          />
        ) : (
          <EmailView
            email={selectedEmail!}
            labels={labels}
            showLabels={settings?.showLabels !== false}
            activeFolder={activeFolder}
            onBack={closeDetail}
            onArchive={() => moveMutation.mutate({ ids: [selectedEmail!.id], folder: "archive" })}
            onSnooze={() => setSnoozing([selectedEmail!])}
            onDelete={() => deleteEmails([selectedEmail!.id])}
            onStar={() => starMutation.mutate([selectedEmail!.id])}
            onToggleRead={() => readMutation.mutate({ id: selectedEmail!.id, isUnread: !selectedEmail!.isUnread })}
            onAddLabel={(labelId) => addLabelMutation.mutate({ ids: [selectedEmail!.id], labelId })}
            onRemoveLabel={(labelId) => removeLabelMutation.mutate({ emailId: selectedEmail!.id, labelId })}
            onMarkAsSpam={() => moveMutation.mutate({ ids: [selectedEmail!.id], folder: "spam" })}
            onNotSpam={() => moveMutation.mutate({ ids: [selectedEmail!.id], folder: "inbox" })}
            onBlockSender={() => blockSenderMutation.mutate({ emailId: selectedEmail!.id, senderEmail: selectedEmail!.sender.email, senderName: selectedEmail!.sender.name })}
            onUnsubscribe={() => unsubscribeMutation.mutate(selectedEmail!.id)}
            isUnsubscribing={unsubscribeMutation.isPending}
            onReply={handleReply}
            onReplyAll={handleReplyAll}
            onForward={handleForward}
            onForwardAsAttachment={handleForwardAsAttachment}
            clockFormat={settings?.clockFormat || "12h"}
            signature={settings?.signature || ""}
            defaultSendAccountId={settings?.defaultSendAccountId || ""}
            replyStyle={settings?.replyStyle || "popout"}
            onPopOutCompose={(defaults) => {
              setComposeDefaults(defaults);
              setComposeOpen(true);
            }}
          />
        )}
      </div>

      {/* Compose button for phones, where the sidebar is hidden */}
      {!isDetailOpen && selectedEmailIds.size === 0 && (
        <button
          onClick={startCompose}
          className="fixed right-4 bottom-[72px] z-20 md:hidden flex items-center gap-2 h-14 px-5 rounded-2xl bg-[#c2e7ff] text-[#001d35] shadow-lg text-sm font-medium"
          aria-label="Compose"
          data-testid="button-compose-mobile"
        >
          <Pencil className="w-5 h-5" />
          Compose
        </button>
      )}

      <SnoozeDialog
        emails={snoozing}
        clockFormat={settings?.clockFormat || "12h"}
        onClose={() => setSnoozing(null)}
        onSnooze={(ids, until) => snoozeMutation.mutate({ ids, until })}
        onReturn={(ids) => { setSnoozing(null); moveMutation.mutate({ ids, folder: "inbox" }); }}
      />

      <AlertDialog open={!!confirmDeleteIds} onOpenChange={(v) => { if (!v) setConfirmDeleteIds(null); }}>
        <AlertDialogContent data-testid="dialog-confirm-delete">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {confirmDeleteIds?.length === 1 ? "this message" : `these ${confirmDeleteIds?.length} messages`} forever?</AlertDialogTitle>
            <AlertDialogDescription>This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (confirmDeleteIds) permanentDeleteMutation.mutate(confirmDeleteIds); }} data-testid="button-confirm-delete">Delete forever</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Mobile bottom navigation bar */}
      <nav className="fixed bottom-0 left-0 right-0 h-14 bg-white dark:bg-[#2d2e30] border-t border-[#e0e0e0] dark:border-[#3c4043] flex items-center justify-around px-1 z-20 md:hidden" aria-label="Mobile navigation">
        {[
          { folder: "inbox", Icon: InboxIcon, label: "Inbox" },
          { folder: "starred", Icon: Star, label: "Starred" },
          { folder: "sent", Icon: Send, label: "Sent" },
          { folder: "drafts", Icon: FileText, label: "Drafts" },
        ].map(({ folder, Icon, label }) => (
          <button
            key={folder}
            onClick={() => handleFolderClick(folder)}
            className={`flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl transition-colors ${activeFolder === folder && !activeLabel && !activeAccount ? "text-[#0b57d0]" : "text-[#5f6368]"}`}
            data-testid={`mobile-nav-${folder}`}
          >
            <Icon className="h-5 w-5" />
            <span className="text-[10px] font-medium">{label}</span>
          </button>
        ))}
        <button
          onClick={() => setMobileSidebarOpen(true)}
          className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl transition-colors text-[#5f6368]"
          data-testid="mobile-nav-more"
        >
          <Menu className="h-5 w-5" />
          <span className="text-[10px] font-medium">More</span>
        </button>
      </nav>

      {ReactDOM.createPortal(
        <ComposePanel open={composeOpen} onClose={() => { setComposeOpen(false); setComposeDefaults(null); }} signature={settings?.signature || ""} defaultSendAccountId={settings?.defaultSendAccountId || ""} defaults={composeDefaults} />,
        document.body
      )}
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} openOn={settingsTab} />
    </div>
  );
}
