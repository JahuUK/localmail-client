import { useState, useRef, useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { NO_ACCOUNT_TOAST, reportSendResult, submitEmail } from "@/lib/sendEmail";
import {
  Trash2, Clock, X, Paperclip, Maximize2, Minimize2, Bold, Italic, Underline, Type, List,
  ListOrdered, Link as LinkIcon, Undo2, Redo2,
} from "lucide-react";
import { format } from "date-fns";
import type { Pop3Account } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useIsMobile } from "@/hooks/use-mobile";
import { adoptSignature, applySignature, resolveSignature, type AppliedSignature } from "@/lib/signature";
import { formatFileSize } from "@/components/mail/attachments";
import { FollowUpPicker, useFollowUpChoice } from "@/components/mail/follow-ups";
import { UndoSendStrip } from "@/components/mail/undo-send-strip";
import { ChipInput } from "@/components/mail/chip-input";
import { type ComposeDefaults, type ComposeAttachment, SIGNATURE_KEPT_TOAST, whyFileDoesNotFit } from "@/lib/mail";

export function ComposePanel({ open, onClose, signature: defaultSignature, defaultSendAccountId, defaults }: {
  open: boolean; onClose: () => void;
  signature: string;
  defaultSendAccountId: string;
  defaults?: ComposeDefaults | null;
}) {
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  const [expanded, setExpanded] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<ComposeAttachment[]>([]);
  // Holds the same list, for work that is still running after the list has changed
  const attachmentsRef = useRef<ComposeAttachment[]>([]);
  const changeAttachments = (change: (current: ComposeAttachment[]) => ComposeAttachment[]) => {
    attachmentsRef.current = change(attachmentsRef.current);
    setAttachments(attachmentsRef.current);
  };
  // The files that the saved draft has, with their ids there
  const savedFilesRef = useRef(new Map<ComposeAttachment, string>());
  // Files the browser is still reading, which are not in the list yet
  const readingRef = useRef<Promise<unknown>>(Promise.resolve());
  const stopSavingRef = useRef(false);
  const [showFontMenu, setShowFontMenu] = useState(false);
  const [inReplyTo, setInReplyTo] = useState<string | undefined>();
  const [references, setReferences] = useState<string | undefined>();
  const [contactSuggestions, setContactSuggestions] = useState<{name: string; email: string}[]>([]);
  const [activeContactField, setActiveContactField] = useState<"to" | "cc" | "bcc" | null>(null);
  const [contactQuery, setContactQuery] = useState("");
  const contactDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef<Promise<boolean> | null>(null);
  const isMobile = useIsMobile();
  const draftIdRef = useRef<string | null>(null);
  const userHasEditedRef = useRef(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [scheduledFor, setScheduledFor] = useState<string>("");
  const [showScheduleMenu, setShowScheduleMenu] = useState(false);
  const followUp = useFollowUpChoice(!!inReplyTo, defaults?.followUpDays);
  const [quotedContent, setQuotedContent] = useState("");
  const [showQuotedText, setShowQuotedText] = useState(false);
  const [showLinkDialog, setShowLinkDialog] = useState(false);
  const [linkDialogUrl, setLinkDialogUrl] = useState("");
  const quotedContentRef = useRef("");
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const doContactSearch = (field: "to" | "cc" | "bcc", query: string) => {
    userHasEditedRef.current = true;
    setActiveContactField(field);
    if (contactDebounceRef.current) clearTimeout(contactDebounceRef.current);
    if (!query || query.length < 2) { setContactSuggestions([]); return; }
    contactDebounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/contacts?q=${encodeURIComponent(query)}`, { credentials: "include" });
        setContactSuggestions((await res.json()).slice(0, 8));
      } catch { setContactSuggestions([]); }
    }, 150);
  };

  const addAttachment = (file: ComposeAttachment) => {
    const problem = whyFileDoesNotFit(file, attachmentsRef.current);
    if (problem) {
      toast(problem);
      return;
    }
    userHasEditedRef.current = true;
    changeAttachments(prev => [...prev, file]);
  };

  const processFiles = (files: FileList | File[]) => {
    const reads = Array.from(files).map(file => new Promise<void>(resolve => {
      const reader = new FileReader();
      reader.onload = () => {
        addAttachment({ name: file.name, size: file.size, type: file.type, dataUrl: reader.result as string });
        resolve();
      };
      reader.onerror = () => {
        toast({ title: "File not attached", description: `"${file.name}" could not be read.`, variant: "destructive" });
        resolve();
      };
      reader.readAsDataURL(file);
    }));
    readingRef.current = Promise.all([readingRef.current, ...reads]);
  };

  const appliedSignatureRef = useRef<AppliedSignature | null>(null);
  const defaultsAppliedRef = useRef(false);
  useEffect(() => {
    if (open && defaults && !defaultsAppliedRef.current) {
      defaultsAppliedRef.current = true;
      if (defaults.to) setTo(defaults.to);
      if (defaults.cc) { setCc(defaults.cc); setShowCcBcc(true); }
      if (defaults.bcc) { setBcc(defaults.bcc); setShowCcBcc(true); }
      if (defaults.subject) setSubject(defaults.subject);
      if (defaults.draftId) {
        setDraftId(defaults.draftId);
        draftIdRef.current = defaults.draftId;
        if (!defaults.body) setBody("");
      }
      if (defaults.attachments) {
        const opened = defaults.attachments;
        changeAttachments(() => opened);
        for (const file of opened) if (file.savedId) savedFilesRef.current.set(file, file.savedId);
      }
      if (defaults.body) {
        const quoteIdx = defaults.body.indexOf('<div class="gmail_quote">');
        if (quoteIdx > -1) {
          const editorPart = defaults.body.substring(0, quoteIdx);
          const quotePart = defaults.body.substring(quoteIdx);
          quotedContentRef.current = quotePart;
          setQuotedContent(quotePart);
          setBody(editorPart + quotePart);
          if (editorRef.current) editorRef.current.innerHTML = editorPart;
        } else {
          setBody(defaults.body);
          if (editorRef.current) editorRef.current.innerHTML = defaults.body;
        }
      }
      if (defaults.inReplyTo) setInReplyTo(defaults.inReplyTo);
      if (defaults.references) setReferences(defaults.references);
    }
    if (!open) {
      defaultsAppliedRef.current = false;
      userHasEditedRef.current = false;
      appliedSignatureRef.current = null;
      quotedContentRef.current = "";
      setQuotedContent("");
      setShowQuotedText(false);
    }
  }, [open, defaults]);

  useEffect(() => {
    if (open && defaults?.to) {
      requestAnimationFrame(() => {
        if (editorRef.current) {
          editorRef.current.focus();
          const range = document.createRange();
          range.selectNodeContents(editorRef.current);
          range.collapse(true);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
      });
    }
  }, [open]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) addAttachment(detail);
    };
    window.addEventListener("add-attachment", handler);
    return () => window.removeEventListener("add-attachment", handler);
  }, []);

  const accountsQuery = useQuery<Pop3Account[]>({
    queryKey: ["/api/accounts"],
  });
  const accounts = accountsQuery.data || [];
  const smtpAccounts = accounts.filter(a => a.smtpHost);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (open && !initialized && smtpAccounts.length > 0) {
      const onlyAccountId = smtpAccounts.length === 1 ? smtpAccounts[0].id : "";
      if (defaults?.accountId !== undefined) {
        setSelectedAccountId(defaults.accountId);
      } else if (defaultSendAccountId === "__smart__" && defaults?.accountEmail) {
        const match = smtpAccounts.find(a => a.email.toLowerCase() === defaults.accountEmail!.toLowerCase());
        setSelectedAccountId(match?.id || onlyAccountId);
      } else {
        const defaultExists = smtpAccounts.some(a => a.id === defaultSendAccountId);
        setSelectedAccountId(defaultExists ? defaultSendAccountId : onlyAccountId);
      }
      setInitialized(true);
    }
    if (!open) {
      setInitialized(false);
    }
  }, [open, initialized, smtpAccounts, defaultSendAccountId]);

  useEffect(() => { draftIdRef.current = draftId; }, [draftId]);

  const signature = resolveSignature(smtpAccounts, selectedAccountId, defaultSignature);
  // Wait for the account to be pre-selected, so that the last message's account isn't used
  const accountReady = initialized || (accountsQuery.isFetched && smtpAccounts.length === 0);
  useEffect(() => {
    if (!open || !accountReady || !editorRef.current) return;
    if (defaults?.hasSignature && !appliedSignatureRef.current) {
      appliedSignatureRef.current = adoptSignature(editorRef.current, signature);
      return;
    }
    const { applied, kept } = applySignature(editorRef.current, appliedSignatureRef.current, signature);
    appliedSignatureRef.current = applied;
    syncBody();
    if (kept) toast(SIGNATURE_KEPT_TOAST);
  }, [open, accountReady, signature]);

  const refreshDrafts = () => {
    queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith("/api/emails") });
  };

  const textOf = (html: string) => (new DOMParser().parseFromString(html, "text/html").body.textContent || "").trim();
  const bodyText = textOf(body);
  const hasContent = to || attachments.length > 0 || subject || (bodyText !== "" && bodyText !== textOf(appliedSignatureRef.current?.rendered || ""));

  /** Brings the saved draft's files in line with the list. A file is only uploaded once. */
  const saveFiles = async (id: string) => {
    const saved = savedFilesRef.current;
    for (const [file, fileId] of Array.from(saved)) {
      if (stopSavingRef.current) return;
      if (attachmentsRef.current.includes(file)) continue;
      await apiRequest("DELETE", `/api/drafts/${id}/attachments/${fileId}`);
      saved.delete(file);
    }
    for (const file of attachmentsRef.current) {
      if (stopSavingRef.current) return;
      if (saved.has(file)) continue;
      const res = await apiRequest("POST", `/api/drafts/${id}/attachments`, file);
      saved.set(file, (await res.json()).id);
    }
  };

  /** Saves the message as a draft. Answers false if it could not be saved. */
  const saveDraft = useCallback(async (): Promise<boolean> => {
    // An emptied message still has to lose the files that its draft holds
    if (!hasContent && attachmentsRef.current.length === 0 && savedFilesRef.current.size === 0) return true;
    // Let a save that is already running finish, so this one isn't skipped
    while (savingRef.current) await savingRef.current;
    if (stopSavingRef.current) return true;
    const draftData = { to, cc: cc || undefined, bcc: bcc || undefined, subject, body, accountId: selectedAccountId || undefined, inReplyTo, references, followUpDays: followUp.days };
    const save = async () => {
      try {
        const currentDraftId = draftIdRef.current;
        if (currentDraftId) {
          await apiRequest("PUT", `/api/drafts/${currentDraftId}`, draftData);
        } else {
          const res = await apiRequest("POST", "/api/drafts", draftData);
          const saved = await res.json();
          setDraftId(saved.id);
          draftIdRef.current = saved.id;
        }
        await saveFiles(draftIdRef.current!);
        return true;
      } catch {
        return false;
      }
    };
    savingRef.current = save();
    const ok = await savingRef.current;
    savingRef.current = null;
    refreshDrafts();
    return ok;
  }, [to, cc, bcc, subject, body, selectedAccountId, inReplyTo, references, followUp.days, hasContent, queryClient]);

  useEffect(() => {
    if (!open || (!hasContent && savedFilesRef.current.size === 0) || !userHasEditedRef.current) return;
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      saveDraft();
    }, 2000);
    return () => { if (draftTimerRef.current) clearTimeout(draftTimerRef.current); };
  }, [to, cc, bcc, subject, body, attachments, selectedAccountId, followUp.days, open, hasContent, saveDraft]);

  /** alreadyDeleted: the draft that the server has deleted itself, on sending the message. */
  const deleteDraft = async (alreadyDeleted?: string | null) => {
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    stopSavingRef.current = true;
    // A first save still running would otherwise leave a draft behind
    while (savingRef.current) await savingRef.current;
    const id = draftIdRef.current;
    if (id && id !== alreadyDeleted) {
      try {
        await apiRequest("DELETE", `/api/drafts/${id}`);
        refreshDrafts();
      } catch {}
    }
  };

  const resetForm = () => {
    setTo(""); setCc(""); setBcc(""); setShowCcBcc(false);
    setSubject(""); setBody("");
    changeAttachments(() => []); setShowFontMenu(false);
    savedFilesRef.current = new Map(); readingRef.current = Promise.resolve(); stopSavingRef.current = false;
    setDraftId(null); draftIdRef.current = null; setExpanded(false);
    setInReplyTo(undefined); setReferences(undefined);
    setContactSuggestions([]); setActiveContactField(null); setContactQuery("");
    setScheduledFor(""); setShowScheduleMenu(false);
    followUp.reset();
    if (editorRef.current) editorRef.current.innerHTML = "";
  };

  const searchContacts = (query: string) => {
    if (contactDebounceRef.current) clearTimeout(contactDebounceRef.current);
    if (!query || query.length < 1) {
      setContactSuggestions([]);
      return;
    }
    contactDebounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/contacts?q=${encodeURIComponent(query)}`, { credentials: "include" });
        const data = await res.json();
        setContactSuggestions(data.slice(0, 8));
      } catch {
        setContactSuggestions([]);
      }
    }, 150);
  };

  const handleContactFieldChange = (field: "to" | "cc" | "bcc", value: string) => {
    userHasEditedRef.current = true;
    if (field === "to") setTo(value);
    else if (field === "cc") setCc(value);
    else setBcc(value);
    const parts = value.split(",");
    const lastPart = parts[parts.length - 1].trim();
    setActiveContactField(field);
    setContactQuery(lastPart);
    searchContacts(lastPart);
  };

  const selectContact = (contact: {name: string; email: string}) => {
    const field = activeContactField;
    if (!field) return;
    const getter = field === "to" ? to : field === "cc" ? cc : bcc;
    const setter = field === "to" ? setTo : field === "cc" ? setCc : setBcc;
    const parts = getter.split(",").map(s => s.trim()).filter(Boolean);
    parts.pop();
    parts.push(contact.email);
    setter(parts.join(", ") + ", ");
    setContactSuggestions([]);
    setActiveContactField(null);
  };

  const execCommand = (command: string, value?: string) => {
    // Save the current selection before focus() resets it (critical for list commands)
    const sel = window.getSelection();
    const savedRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;
    editorRef.current?.focus();
    if (savedRange && sel) { sel.removeAllRanges(); sel.addRange(savedRange); }
    document.execCommand(command, false, value);
    syncBody();
  };

  const toggleList = (tag: "ul" | "ol") => {
    const editor = editorRef.current;
    if (!editor) return;
    const sel2 = window.getSelection();
    if (!sel2) return;
    if (sel2.rangeCount === 0 || !editor.contains(sel2.anchorNode)) {
      editor.focus();
      const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false);
      sel2.removeAllRanges(); sel2.addRange(r);
    }
    const range = sel2.getRangeAt(0);
    let node: Node | null = range.startContainer;
    let existingList: HTMLElement | null = null;
    while (node && node !== editor) {
      if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName === tag.toUpperCase()) { existingList = node as HTMLElement; break; }
      node = node.parentNode;
    }
    if (existingList) {
      const parent = existingList.parentNode!;
      const items = Array.from(existingList.querySelectorAll("li"));
      const frag = document.createDocumentFragment();
      (items.length ? items : [existingList]).forEach(item => {
        const div = document.createElement("div");
        div.innerHTML = (item as HTMLElement).innerHTML || "<br>";
        frag.appendChild(div);
      });
      parent.replaceChild(frag, existingList);
    } else {
      let directChild: Node | null = range.startContainer === editor
        ? null
        : range.startContainer;
      if (directChild) {
        while (directChild && directChild.parentNode !== editor) directChild = directChild.parentNode;
      }
      const list = document.createElement(tag);
      const li = document.createElement("li");
      if (directChild && directChild !== editor) {
        const content = directChild.nodeType === Node.TEXT_NODE
          ? (directChild.textContent || "")
          : ((directChild as HTMLElement).innerHTML || "");
        li.innerHTML = content || "<br>";
        list.appendChild(li);
        editor.insertBefore(list, directChild);
        editor.removeChild(directChild);
      } else {
        li.innerHTML = "<br>";
        list.appendChild(li);
        editor.innerHTML = "";
        editor.appendChild(list);
      }
      const nr = document.createRange(); nr.selectNodeContents(li); nr.collapse(false);
      sel2.removeAllRanges(); sel2.addRange(nr);
    }
    syncBody();
  };

  const handleAutoList = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== " ") return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const container = range.startContainer;
    if (container.nodeType !== Node.TEXT_NODE) return;
    const text = (container.textContent ?? "").slice(0, range.startOffset);
    let listTag: "ul" | "ol" | null = null;
    let prefixLen = 0;
    if (text === "-" || text === "*") { listTag = "ul"; prefixLen = text.length; }
    else if (text === "1." || text === "1)") { listTag = "ol"; prefixLen = text.length; }
    if (!listTag) return;
    e.preventDefault();
    const del = document.createRange();
    del.setStart(container, range.startOffset - prefixLen);
    del.setEnd(container, range.startOffset);
    del.deleteContents();
    toggleList(listTag);
  };

  const syncBody = () => {
    if (editorRef.current) {
      setBody(editorRef.current.innerHTML + quotedContentRef.current);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith("image/")) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;
        const reader = new FileReader();
        reader.onload = (ev) => {
          const dataUrl = ev.target?.result as string;
          if (editorRef.current) {
            const img = document.createElement("img");
            img.src = dataUrl;
            img.style.maxWidth = "100%";
            img.style.borderRadius = "4px";
            img.style.margin = "4px 0";
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
              const range = sel.getRangeAt(0);
              range.deleteContents();
              range.insertNode(img);
              range.setStartAfter(img);
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
            } else {
              editorRef.current.appendChild(img);
            }
            syncBody();
          }
        };
        reader.readAsDataURL(file);
        return;
      }
    }
  };

  const handleFileAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) processFiles(e.target.files);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeAttachment = (index: number) => {
    userHasEditedRef.current = true;
    changeAttachments(prev => prev.filter((_, i) => i !== index));
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  };

  /** Hands the email to the server. The window and the draft stay until it is accepted. */
  const submit = async (sendAt?: Date) => {
    if (!to || !subject || sending) return;
    if (!selectedAccountId) {
      toast(NO_ACCOUNT_TOAST);
      return;
    }
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    setSending(true);
    try {
      await readingRef.current;
      const draftId = draftIdRef.current;
      const saved = await submitEmail({
        accountId: selectedAccountId,
        to,
        cc: cc || undefined,
        bcc: bcc || undefined,
        subject,
        body,
        inReplyTo,
        references,
        scheduledFor: sendAt?.toISOString(),
        followUpDays: followUp.days,
        attachments: attachmentsRef.current.length > 0 ? attachmentsRef.current : undefined,
        draftId: draftId || undefined,
      });
      if (sendAt) {
        const label = sendAt.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        toast({ title: "Email scheduled", description: `Will send ${label}` });
      } else {
        reportSendResult(saved.id, saved.undoSeconds);
      }
      await deleteDraft(draftId);
      resetForm();
      onClose();
    } catch (err: any) {
      toast({ title: sendAt ? "Not scheduled" : "Not sent", description: err.message, variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  const handleSend = () => submit();

  const handleScheduleSend = () => {
    // The field holds local time. Sending it as it is would make the server read it in its own time zone.
    if (scheduledFor) submit(new Date(scheduledFor));
  };

  const closingRef = useRef(false);
  /** Answers false if the message could not be saved and so stays open. */
  const handleClose = async (): Promise<boolean> => {
    if (closingRef.current) return true;
    if (sending) return false;
    closingRef.current = true;
    try {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
      // A reply that was opened and closed again untouched isn't worth a draft
      await readingRef.current;
      const hasFiles = attachmentsRef.current.length > 0;
      if ((hasContent || hasFiles || savedFilesRef.current.size > 0) && (userHasEditedRef.current || hasFiles)) {
        if (!(await saveDraft())) {
          toast({ title: "Draft could not be saved", description: "Your message is still open. Check your connection and try again.", variant: "destructive" });
          return false;
        }
        toast({ title: "Draft saved" });
      }
      resetForm();
      onClose();
      return true;
    } finally {
      closingRef.current = false;
    }
  };
  useBackToClose(open, handleClose);

  const handleDiscard = async () => {
    await deleteDraft();
    resetForm();
    onClose();
  };

  if (!open) return null;

  const panelClasses = "flex flex-col bg-white shadow-2xl border border-[#dadce0]" +
    (isMobile ? "" : expanded ? " rounded-xl" : " rounded-t-xl");

  const panelStyle = isMobile
    ? {
        position: "fixed" as const,
        left: 0,
        right: 0,
        // Set on iPhone only, where the keyboard covers part of the page
        top: "var(--visible-top, 0px)",
        height: "var(--visible-height, 100%)",
        zIndex: 50,
      }
    : expanded
    ? {
        position: "fixed" as const,
        inset: 16,
        zIndex: 50,
      }
    : {
        position: "fixed" as const,
        bottom: 0,
        right: 24,
        zIndex: 50,
        width: "min(600px, calc(100vw - 48px))",
        height: "min(648px, calc(100vh - 24px))",
      };

  return (
    <div
      className={`${panelClasses} relative`}
      style={panelStyle}
      data-testid="compose-panel"
      onDragOver={e => { e.preventDefault(); setIsDragOver(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragOver(false); }}
      onDrop={e => { e.preventDefault(); setIsDragOver(false); if (e.dataTransfer.files.length > 0) processFiles(e.dataTransfer.files); }}
    >
      {isDragOver && (
        <div className="absolute inset-0 z-10 bg-[#e8f0fe]/80 flex items-center justify-center rounded-xl pointer-events-none border-2 border-[#1a73e8]">
          <div className="text-[#1a73e8] font-medium text-sm">Drop files to attach</div>
        </div>
      )}
      <div className="px-3 py-2 bg-[#404040] text-white md:rounded-t-xl flex items-center justify-between cursor-default select-none">
        <h3 className="text-sm font-medium truncate">{subject || "New Message"}</h3>
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => setExpanded(!expanded)}
            className="hidden md:block p-1.5 rounded hover:bg-white/20 transition-colors"
            data-testid="button-compose-expand"
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={handleClose}
            className="p-2.5 md:p-1.5 rounded hover:bg-white/20 transition-colors"
            title="Save draft and close"
            data-testid="button-compose-close"
          >
            <X className="h-5 w-5 md:h-3.5 md:w-3.5" />
          </button>
        </div>
      </div>

      {/* On a phone this window covers the one on the main screen */}
      {isMobile && <UndoSendStrip />}

      <div className="flex-1 flex flex-col overflow-y-auto min-h-0">
        <div className="px-3 space-y-0">
          <div className="flex items-center border-b border-[#e0e0e0] py-1.5">
            <span className="text-sm text-[#5f6368] w-12">From</span>
            {smtpAccounts.length > 0 ? (
              <select
                value={selectedAccountId}
                onChange={(e) => { userHasEditedRef.current = true; setSelectedAccountId(e.target.value); }}
                className="flex-1 text-sm outline-none bg-transparent"
                data-testid="select-compose-account"
              >
                <option value="">Select an account...</option>
                {smtpAccounts.map(a => (
                  <option key={a.id} value={a.id}>{a.name} ({a.email})</option>
                ))}
              </select>
            ) : (
              <span className="flex-1 text-sm text-[#9aa0a6] italic" data-testid="text-no-accounts">No accounts configured</span>
            )}
          </div>

          <div className="flex items-center border-b border-[#e0e0e0] py-1.5 gap-1.5">
            <span className="text-sm text-[#5f6368] w-12 flex-shrink-0">To</span>
            <ChipInput
              value={to}
              onChange={(val) => { userHasEditedRef.current = true; setTo(val); setContactSuggestions([]); }}
              onSearch={(q) => doContactSearch("to", q)}
              onBlurClear={() => { if (activeContactField === "to") setContactSuggestions([]); }}
              suggestions={activeContactField === "to" ? contactSuggestions : []}
              placeholder="Recipients"
              testId="input-compose-to"
              autoFocus={!defaults?.to}
            />
            {!showCcBcc && (
              <button
                onClick={() => setShowCcBcc(true)}
                className="text-xs text-[#5f6368] hover:text-[#202124] ml-2 whitespace-nowrap flex-shrink-0"
                data-testid="button-show-cc-bcc"
              >
                Cc Bcc
              </button>
            )}
          </div>

          {showCcBcc && (
            <>
              <div className="flex items-center border-b border-[#e0e0e0] py-1.5 gap-1.5">
                <span className="text-sm text-[#5f6368] w-12 flex-shrink-0">Cc</span>
                <ChipInput
                  value={cc}
                  onChange={(val) => { userHasEditedRef.current = true; setCc(val); setContactSuggestions([]); }}
                  onSearch={(q) => doContactSearch("cc", q)}
                  onBlurClear={() => { if (activeContactField === "cc") setContactSuggestions([]); }}
                  suggestions={activeContactField === "cc" ? contactSuggestions : []}
                  testId="input-compose-cc"
                />
              </div>
              <div className="flex items-center border-b border-[#e0e0e0] py-1.5 gap-1.5">
                <span className="text-sm text-[#5f6368] w-12 flex-shrink-0">Bcc</span>
                <ChipInput
                  value={bcc}
                  onChange={(val) => { userHasEditedRef.current = true; setBcc(val); setContactSuggestions([]); }}
                  onSearch={(q) => doContactSearch("bcc", q)}
                  onBlurClear={() => { if (activeContactField === "bcc") setContactSuggestions([]); }}
                  suggestions={activeContactField === "bcc" ? contactSuggestions : []}
                  testId="input-compose-bcc"
                />
              </div>
            </>
          )}

          <div className="flex items-center border-b border-[#e0e0e0] py-1.5">
            <input
              value={subject}
              onChange={(e) => { userHasEditedRef.current = true; setSubject(e.target.value); }}
              className="flex-1 text-sm outline-none"
              placeholder="Subject"
              data-testid="input-compose-subject"
            />
          </div>
        </div>

        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={() => { userHasEditedRef.current = true; syncBody(); }}
          onPaste={handlePaste}
          onKeyDown={(e) => { handleAutoList(e); if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); handleSend(); } }}
          className="compose-editor flex-1 px-3 text-sm outline-none py-2 overflow-y-auto min-h-[80px]"
          style={{ wordBreak: "break-word" }}
          data-testid="input-compose-body"
        />

        {quotedContent && (
          <div className="px-3 pb-2">
            <button
              onClick={() => setShowQuotedText(!showQuotedText)}
              className="inline-flex items-center text-[#5f6368] border border-[#dadce0] rounded px-2 py-0.5 hover:bg-[#f1f3f4] transition-colors"
              title={showQuotedText ? "Hide trimmed content" : "Show trimmed content"}
              data-testid="button-toggle-quoted-compose"
              style={{ fontSize: "18px", lineHeight: "1", letterSpacing: "1px" }}
            >
              ···
            </button>
            {showQuotedText && (
              <div
                className="mt-3 border-l-2 border-[#dadce0] pl-3 text-sm text-[#5f6368]"
                dangerouslySetInnerHTML={{ __html: quotedContent }}
              />
            )}
          </div>
        )}

        {attachments.length > 0 && (
          <div className="px-3 py-1 border-t border-[#e0e0e0]">
            <div className="flex flex-wrap gap-1.5">
              {attachments.map((att, i) => (
                <div key={i} className="flex items-center gap-1.5 bg-[#f1f3f4] rounded px-2 py-1 text-xs text-[#3c4043]">
                  <Paperclip className="h-3 w-3 text-[#5f6368]" />
                  <span className="truncate max-w-[150px]">{att.name}</span>
                  <span className="text-[#80868b]">({formatFileSize(att.size)})</span>
                  <button onClick={() => removeAttachment(i)} className="text-[#5f6368] hover:text-[#202124]" data-testid={`button-remove-attachment-${i}`}>
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="relative px-3 py-2 flex items-center justify-between gap-2 border-t border-[#e0e0e0]">
        <div className="flex flex-wrap items-center gap-1">
          <Button
            onClick={handleSend}
            disabled={!to || !subject || sending}
            className="rounded-full px-6 h-9"
            style={{ backgroundColor: "#0b57d0" }}
            data-testid="button-send"
          >
            {sending ? "Sending..." : "Send"}
          </Button>

          {/* Schedule send */}
          <div className="md:relative">
            <button
              onClick={() => setShowScheduleMenu(!showScheduleMenu)}
              className="p-2 rounded-full hover:bg-[#f1f3f4] text-[#5f6368] transition-colors"
              title="Schedule send"
              data-testid="button-schedule-send"
            >
              <Clock className="h-4 w-4" />
            </button>
            {showScheduleMenu && (
              <div className="absolute bottom-full left-3 md:left-0 mb-2 bg-white border border-[#dadce0] rounded-xl shadow-xl p-3 w-64 z-10" data-testid="schedule-menu">
                <div className="text-sm font-medium text-[#202124] mb-2">Schedule send</div>
                <input
                  type="datetime-local"
                  className="w-full text-sm border border-[#dadce0] rounded-lg px-3 py-2 focus:outline-none focus:border-[#0b57d0] bg-white"
                  value={scheduledFor}
                  min={format(new Date(Date.now() + 60000), "yyyy-MM-dd'T'HH:mm")}
                  onChange={e => setScheduledFor(e.target.value)}
                  data-testid="input-schedule-time"
                />
                {scheduledFor && (
                  <div className="mt-2 flex gap-2">
                    <Button
                      onClick={handleScheduleSend}
                      disabled={!to || !subject || sending}
                      className="flex-1 rounded-full h-8 text-xs"
                      style={{ backgroundColor: "#0b57d0" }}
                      data-testid="button-confirm-schedule"
                    >
                      Schedule send
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => { setScheduledFor(""); setShowScheduleMenu(false); }}
                      className="h-8 px-3 text-xs rounded-full"
                      data-testid="button-cancel-schedule"
                    >
                      Cancel
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

          <FollowUpPicker days={followUp.days} onChange={days => { userHasEditedRef.current = true; followUp.setDays(days); }} />

          <div className="hidden md:block h-5 w-px bg-[#dadce0] mx-1" />

          <div className="md:relative">
            <button
              onClick={() => setShowFontMenu(!showFontMenu)}
              className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]"
              title="Font options"
              data-testid="button-font-options"
            >
              <Type className="h-4 w-4" />
            </button>
            {showFontMenu && (
              <div className="absolute bottom-full left-3 md:left-0 mb-1 bg-white border border-[#dadce0] rounded-lg shadow-lg p-2 w-[220px] z-10" data-testid="font-menu">
                <div className="text-xs text-[#5f6368] mb-1 px-1">Font family</div>
                <div className="flex flex-wrap gap-1 mb-2">
                  {["Arial", "Georgia", "Courier New", "Verdana", "Times New Roman"].map(font => (
                    <button
                      key={font}
                      onClick={() => { execCommand("fontName", font); setShowFontMenu(false); }}
                      className="text-xs px-2 py-1 rounded hover:bg-[#f1f3f4] text-[#3c4043]"
                      style={{ fontFamily: font }}
                      data-testid={`button-font-${font.toLowerCase().replace(/\s/g, "-")}`}
                    >
                      {font}
                    </button>
                  ))}
                </div>
                <div className="text-xs text-[#5f6368] mb-1 px-1">Font size</div>
                <div className="flex gap-1">
                  {[{ label: "Small", val: "2" }, { label: "Normal", val: "3" }, { label: "Large", val: "5" }, { label: "Huge", val: "7" }].map(s => (
                    <button
                      key={s.label}
                      onClick={() => { execCommand("fontSize", s.val); setShowFontMenu(false); }}
                      className="text-xs px-2 py-1 rounded hover:bg-[#f1f3f4] text-[#3c4043]"
                      data-testid={`button-fontsize-${s.label.toLowerCase()}`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button onMouseDown={(e) => { e.preventDefault(); execCommand("bold"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Bold" data-testid="button-bold">
            <Bold className="h-4 w-4" />
          </button>
          <button onMouseDown={(e) => { e.preventDefault(); execCommand("italic"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Italic" data-testid="button-italic">
            <Italic className="h-4 w-4" />
          </button>
          <button onMouseDown={(e) => { e.preventDefault(); execCommand("underline"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Underline" data-testid="button-underline">
            <Underline className="h-4 w-4" />
          </button>

          <div className="hidden md:block h-5 w-px bg-[#dadce0] mx-1" />

          <button onMouseDown={(e) => { e.preventDefault(); toggleList("ul"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Bullet list" data-testid="button-bullet-list">
            <List className="h-4 w-4" />
          </button>
          <button onMouseDown={(e) => { e.preventDefault(); toggleList("ol"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Numbered list" data-testid="button-numbered-list">
            <ListOrdered className="h-4 w-4" />
          </button>

          <div className="hidden md:block h-5 w-px bg-[#dadce0] mx-1" />

          <button onMouseDown={(e) => { e.preventDefault(); execCommand("undo"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Undo (Ctrl+Z)" data-testid="button-undo"><Undo2 className="h-4 w-4" /></button>
          <button onMouseDown={(e) => { e.preventDefault(); execCommand("redo"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Redo (Ctrl+Y)" data-testid="button-redo"><Redo2 className="h-4 w-4" /></button>

          <div className="hidden md:block h-5 w-px bg-[#dadce0] mx-1" />

          <div className="md:relative">
            <button
              onMouseDown={(e) => { e.preventDefault(); editorRef.current?.focus(); setShowLinkDialog(v => !v); setLinkDialogUrl(""); }}
              className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]"
              title="Insert link"
              data-testid="button-insert-link"
            >
              <LinkIcon className="h-4 w-4" />
            </button>
            {showLinkDialog && (
              <div className="absolute bottom-full left-3 md:left-auto md:right-0 mb-2 bg-white border border-[#dadce0] rounded-xl shadow-xl p-3 w-72 z-20" data-testid="link-dialog-compose">
                <div className="text-xs font-medium text-[#202124] mb-2">Insert link</div>
                <input
                  type="url"
                  placeholder="https://"
                  value={linkDialogUrl}
                  onChange={e => setLinkDialogUrl(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && linkDialogUrl) { execCommand("createLink", linkDialogUrl.startsWith("http") ? linkDialogUrl : "https://" + linkDialogUrl); setShowLinkDialog(false); setLinkDialogUrl(""); }
                    if (e.key === "Escape") { setShowLinkDialog(false); setLinkDialogUrl(""); }
                  }}
                  className="w-full text-sm border border-[#dadce0] rounded-lg px-3 py-1.5 focus:outline-none focus:border-[#0b57d0] mb-2"
                  autoFocus
                  data-testid="input-link-url-compose"
                />
                <div className="flex gap-2 justify-end">
                  <button onClick={() => { setShowLinkDialog(false); setLinkDialogUrl(""); }} className="text-xs px-3 py-1.5 text-[#5f6368] hover:bg-[#f1f3f4] rounded-lg">Cancel</button>
                  <button
                    onClick={() => { if (linkDialogUrl) execCommand("createLink", linkDialogUrl.startsWith("http") ? linkDialogUrl : "https://" + linkDialogUrl); setShowLinkDialog(false); setLinkDialogUrl(""); }}
                    disabled={!linkDialogUrl}
                    className="text-xs px-3 py-1.5 bg-[#0b57d0] text-white rounded-lg hover:bg-[#0842a0] disabled:opacity-50"
                    data-testid="button-apply-link-compose"
                  >Apply</button>
                </div>
              </div>
            )}
          </div>

          <label
            htmlFor="file-input-compose"
            className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368] cursor-pointer"
            title="Attach file"
            data-testid="button-attach-file"
          >
            <Paperclip className="h-4 w-4" />
          </label>
          <input
            id="file-input-compose"
            ref={fileInputRef}
            type="file"
            multiple
            className="sr-only"
            onChange={handleFileAttach}
            data-testid="input-file-attachment"
          />
        </div>

        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 rounded-full"
          onClick={handleDiscard}
          data-testid="button-discard-draft"
        >
          <Trash2 className="h-4 w-4 text-[#5f6368]" />
        </Button>
      </div>
    </div>
  );
}
