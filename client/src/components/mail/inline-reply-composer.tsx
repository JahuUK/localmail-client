import { useState, useRef, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { NO_ACCOUNT_TOAST, reportSendResult, submitEmail } from "@/lib/sendEmail";
import {
  Trash2, Reply, ReplyAll, Forward, X, Paperclip, Maximize2, Bold, Italic, Underline, Type, List,
  ListOrdered, Link as LinkIcon, Undo2, Redo2,
} from "lucide-react";
import type { Email, Pop3Account } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { applySignature, resolveSignature, type AppliedSignature } from "@/lib/signature";
import { useFileReading } from "@/hooks/use-file-reading";
import { formatFileSize } from "@/components/mail/attachments";
import { FollowUpPicker, useFollowUpChoice } from "@/components/mail/follow-ups";
import { ChipInput } from "@/components/mail/chip-input";
import { type ComposeAttachment, type ComposeDefaults, SIGNATURE_KEPT_TOAST, whyFileDoesNotFit } from "@/lib/mail";

export function InlineReplyComposer({
  mode,
  defaults,
  email,
  smtpAccounts,
  defaultSendAccountId,
  signature: defaultSignature,
  onClose,
  onPopOut,
}: {
  mode: "reply" | "replyAll" | "forward";
  defaults: ComposeDefaults;
  email: Email;
  smtpAccounts: Pop3Account[];
  defaultSendAccountId: string;
  signature: string;
  onClose: () => void;
  onPopOut: (state: ComposeDefaults) => void;
}) {
  const [to, setTo] = useState(defaults.to || "");
  const [cc, setCc] = useState(defaults.cc || "");
  const [bcc, setBcc] = useState("");
  const [showCcBcc, setShowCcBcc] = useState(!!defaults.cc);
  const [subject, setSubject] = useState(defaults.subject || "");
  const [body, setBody] = useState(defaults.body || "");

  const [attachments, setAttachments] = useState<ComposeAttachment[]>(defaults.attachments || []);
  const attachmentsRef = useRef<ComposeAttachment[]>(attachments);
  const [showFontMenu, setShowFontMenu] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [sending, setSending] = useState(false);
  const [contactSuggestions, setContactSuggestions] = useState<{name: string; email: string}[]>([]);
  const [activeContactField, setActiveContactField] = useState<"to" | "cc" | "bcc" | null>(null);
  const [contactQuery, setContactQuery] = useState("");
  const [showQuotedText, setShowQuotedText] = useState(false);
  const [showLinkDialog, setShowLinkDialog] = useState(false);
  const [linkDialogUrl, setLinkDialogUrl] = useState("");
  const contactDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const doContactSearch = (field: "to" | "cc" | "bcc", query: string) => {
    setActiveContactField(field);
    if (contactDebounceRef.current) clearTimeout(contactDebounceRef.current);
    if (!query || query.length < 2) { setContactSuggestions([]); return; }
    contactDebounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/contacts?q=${encodeURIComponent(query)}`, { credentials: "include" });
        setContactSuggestions((await res.json()).slice(0, 8));
      } catch { setContactSuggestions([]); }
    }, 200);
  };

  const addAttachment = (file: ComposeAttachment): boolean => {
    const problem = whyFileDoesNotFit(file, attachmentsRef.current);
    if (problem) {
      toast(problem);
      return false;
    }
    attachmentsRef.current = [...attachmentsRef.current, file];
    setAttachments(attachmentsRef.current);
    return true;
  };
  const { readFiles, filesRead, filesReadyToSend } = useFileReading(addAttachment);

  // Pre-select once: the accounts are refreshed regularly, which must not undo the user's choice
  const accountChosenRef = useRef(false);
  useEffect(() => {
    if (smtpAccounts.length > 0 && !accountChosenRef.current) {
      accountChosenRef.current = true;
      const onlyAccountId = smtpAccounts.length === 1 ? smtpAccounts[0].id : "";
      if (defaultSendAccountId === "__smart__" && defaults.accountEmail) {
        const match = smtpAccounts.find(a => a.email.toLowerCase() === defaults.accountEmail!.toLowerCase());
        setSelectedAccountId(match?.id || onlyAccountId);
      } else {
        const defaultExists = smtpAccounts.some(a => a.id === defaultSendAccountId);
        setSelectedAccountId(defaultExists ? defaultSendAccountId : onlyAccountId);
      }
    }
  }, [smtpAccounts, defaultSendAccountId]);

  useEffect(() => {
    if (editorRef.current && defaults.body) {
      const quoteDiv = defaults.body.indexOf('<div class="gmail_quote">');
      if (quoteDiv > -1) {
        const before = defaults.body.substring(0, quoteDiv);
        editorRef.current.innerHTML = before;
      } else {
        editorRef.current.innerHTML = defaults.body;
      }
    }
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
  }, []);

  const signature = resolveSignature(smtpAccounts, selectedAccountId, defaultSignature);
  const appliedSignatureRef = useRef<AppliedSignature | null>(null);
  useEffect(() => {
    if (!editorRef.current) return;
    const { applied, kept } = applySignature(editorRef.current, appliedSignatureRef.current, signature);
    appliedSignatureRef.current = applied;
    syncBody();
    if (kept) toast(SIGNATURE_KEPT_TOAST);
  }, [signature]);

  const syncBody = () => {
    if (editorRef.current) {
      const editorContent = editorRef.current.innerHTML;
      const quoteDiv = defaults.body?.indexOf('<div class="gmail_quote">') ?? -1;
      const quotedPart = quoteDiv > -1 ? defaults.body!.substring(quoteDiv) : "";
      setBody(editorContent + quotedPart);
    }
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
    // Only call focus if the selection has drifted outside the editor.
    // Calling focus() unconditionally resets the caret position in Chrome.
    const sel = window.getSelection();
    if (!sel) return;
    if (sel.rangeCount === 0 || !editor.contains(sel.anchorNode)) {
      editor.focus();
      const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false);
      sel.removeAllRanges(); sel.addRange(r);
    }
    const range = sel.getRangeAt(0);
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
      // Find the direct child of the editor that contains the cursor.
      // Guard against starting AT the editor itself (empty editor case).
      let directChild: Node | null = range.startContainer === editor
        ? null
        : range.startContainer;
      if (directChild) {
        while (directChild && directChild.parentNode !== editor) directChild = directChild.parentNode;
      }
      const list = document.createElement(tag);
      const li = document.createElement("li");
      if (directChild && directChild !== editor) {
        li.innerHTML = directChild.nodeType === Node.TEXT_NODE
          ? (directChild.textContent || "")
          : ((directChild as HTMLElement).innerHTML || "<br>");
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
      sel.removeAllRanges(); sel.addRange(nr);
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
          if (!editorRef.current) return;
          const img = document.createElement("img");
          img.src = dataUrl;
          img.style.maxWidth = "100%";
          img.style.borderRadius = "4px";
          img.style.margin = "4px 0";
          img.alt = file.name || "pasted-image";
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
        };
        reader.readAsDataURL(file);
        return;
      }
    }
  };

  const handleFileAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) readFiles(e.target.files);
    e.target.value = "";
  };

  const removeAttachment = (index: number) => {
    attachmentsRef.current = attachmentsRef.current.filter((_, i) => i !== index);
    setAttachments(attachmentsRef.current);
  };

  const handleContactFieldChange = (field: "to" | "cc" | "bcc", value: string) => {
    if (field === "to") setTo(value);
    else if (field === "cc") setCc(value);
    else setBcc(value);
    setActiveContactField(field);
    if (contactDebounceRef.current) clearTimeout(contactDebounceRef.current);
    const parts = value.split(",");
    const lastPart = parts[parts.length - 1].trim();
    if (lastPart.length >= 2) {
      setContactQuery(lastPart);
      contactDebounceRef.current = setTimeout(async () => {
        try {
          const res = await fetch(`/api/contacts?q=${encodeURIComponent(lastPart)}`, { credentials: "include" });
          const data = await res.json();
          setContactSuggestions(data);
        } catch { setContactSuggestions([]); }
      }, 200);
    } else {
      setContactSuggestions([]);
    }
  };

  const selectContact = (contact: {name: string; email: string}) => {
    const field = activeContactField;
    if (!field) return;
    const setter = field === "to" ? setTo : field === "cc" ? setCc : setBcc;
    const current = field === "to" ? to : field === "cc" ? cc : bcc;
    const parts = current.split(",").map(p => p.trim()).filter(Boolean);
    parts.pop();
    parts.push(contact.email);
    setter(parts.join(", ") + ", ");
    setContactSuggestions([]);
  };

  const followUp = useFollowUpChoice(!!defaults.inReplyTo, defaults.followUpDays);

  const handleSend = async () => {
    if (!to || !subject || sending) return;
    if (!selectedAccountId) {
      toast(NO_ACCOUNT_TOAST);
      return;
    }
    setSending(true);
    try {
      await filesReadyToSend();
      const saved = await submitEmail({
        accountId: selectedAccountId,
        to,
        cc: cc || undefined,
        bcc: bcc || undefined,
        subject,
        body,
        inReplyTo: defaults.inReplyTo || undefined,
        references: defaults.references || undefined,
        followUpDays: followUp.days,
        attachments: attachmentsRef.current.length > 0 ? attachmentsRef.current : undefined,
      });
      reportSendResult(saved.id, saved.undoSeconds);
      onClose();
    } catch (err: any) {
      toast({ title: "Not sent", description: err.message, variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  const getCurrentState = () => ({
    to, cc, bcc, subject, body,
    // The text may have been changed here, so closing the new window has to keep a draft
    attachments: attachmentsRef.current.map(({ forwarded, ...file }) => file),
    inReplyTo: defaults.inReplyTo,
    references: defaults.references,
    accountEmail: defaults.accountEmail,
    accountId: selectedAccountId,
    followUpDays: followUp.days,
    hasSignature: true,
  });

  const modeLabel = mode === "reply" ? "Reply" : mode === "replyAll" ? "Reply All" : "Forward";
  const ModeIcon = mode === "reply" ? Reply : mode === "replyAll" ? ReplyAll : Forward;

  return (
    <div
      className={`mt-6 border rounded-2xl overflow-hidden no-print relative ${isDragOver ? "border-[#1a73e8] border-2" : "border-[#dadce0]"}`}
      data-testid="inline-reply-composer"
      onDragOver={e => { e.preventDefault(); setIsDragOver(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragOver(false); }}
      onDrop={e => { e.preventDefault(); setIsDragOver(false); if (e.dataTransfer.files.length > 0) readFiles(e.dataTransfer.files); }}
    >
      {isDragOver && (
        <div className="absolute inset-0 z-10 bg-[#e8f0fe]/80 flex items-center justify-center rounded-2xl pointer-events-none">
          <div className="text-[#1a73e8] font-medium text-sm">Drop files to attach</div>
        </div>
      )}
      <div className="flex items-center gap-2 px-4 py-2 bg-[#f6f8fc] border-b border-[#e0e0e0]">
        <ModeIcon className="h-4 w-4 text-[#5f6368]" />
        <span className="text-sm text-[#5f6368] flex-1">
          {mode === "forward" ? "" : `${email.sender.name || email.sender.email}`}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            onClick={async () => { await filesRead(); onPopOut(getCurrentState()); }}
            className="p-1.5 rounded hover:bg-[#e0e0e0] transition-colors"
            title="Pop out reply"
            data-testid="button-inline-popout"
          >
            <Maximize2 className="h-3.5 w-3.5 text-[#5f6368]" />
          </button>
          <button
            onClick={onClose}
            className="p-1.5 rounded hover:bg-[#e0e0e0] transition-colors"
            title="Discard"
            data-testid="button-inline-close"
          >
            <X className="h-3.5 w-3.5 text-[#5f6368]" />
          </button>
        </div>
      </div>

      <div className="bg-white">
        <div className="px-4 space-y-0">
          <div className="flex items-center border-b border-[#e0e0e0] py-1.5">
            <span className="text-sm text-[#5f6368] w-12">From</span>
            {smtpAccounts.length > 0 ? (
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="flex-1 text-sm outline-none bg-transparent"
                data-testid="select-inline-account"
              >
                <option value="">Select an account...</option>
                {smtpAccounts.map(a => (
                  <option key={a.id} value={a.id}>{a.name} ({a.email})</option>
                ))}
              </select>
            ) : (
              <span className="flex-1 text-sm text-[#9aa0a6] italic">No accounts configured</span>
            )}
          </div>

          <div className="flex items-center border-b border-[#e0e0e0] py-1.5 gap-1.5">
            <span className="text-sm text-[#5f6368] w-12 flex-shrink-0">To</span>
            <ChipInput
              value={to}
              onChange={(val) => { setTo(val); setContactSuggestions([]); }}
              onSearch={(q) => doContactSearch("to", q)}
              onBlurClear={() => { if (activeContactField === "to") setContactSuggestions([]); }}
              suggestions={activeContactField === "to" ? contactSuggestions : []}
              placeholder="Recipients"
              testId="input-inline-to"
              autoFocus
            />
            {!showCcBcc && (
              <button onClick={() => setShowCcBcc(true)} className="text-xs text-[#5f6368] hover:text-[#202124] ml-2 whitespace-nowrap flex-shrink-0" data-testid="button-inline-cc-bcc">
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
                  onChange={(val) => { setCc(val); setContactSuggestions([]); }}
                  onSearch={(q) => doContactSearch("cc", q)}
                  onBlurClear={() => { if (activeContactField === "cc") setContactSuggestions([]); }}
                  suggestions={activeContactField === "cc" ? contactSuggestions : []}
                  testId="input-inline-cc"
                />
              </div>
              <div className="flex items-center border-b border-[#e0e0e0] py-1.5 gap-1.5">
                <span className="text-sm text-[#5f6368] w-12 flex-shrink-0">Bcc</span>
                <ChipInput
                  value={bcc}
                  onChange={(val) => { setBcc(val); setContactSuggestions([]); }}
                  onSearch={(q) => doContactSearch("bcc", q)}
                  onBlurClear={() => { if (activeContactField === "bcc") setContactSuggestions([]); }}
                  suggestions={activeContactField === "bcc" ? contactSuggestions : []}
                  testId="input-inline-bcc"
                />
              </div>
            </>
          )}
        </div>

        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={syncBody}
          onPaste={handlePaste}
          onKeyDown={(e) => { handleAutoList(e); if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); handleSend(); } }}
          className="compose-editor px-4 text-sm outline-none py-3 min-h-[120px]"
          style={{ wordBreak: "break-word" }}
          data-testid="input-inline-body"
        />

        {defaults.body && defaults.body.includes('gmail_quote') && (
          <div className="px-4 pb-2">
            <button
              onClick={() => setShowQuotedText(!showQuotedText)}
              className="inline-flex items-center text-[#5f6368] border border-[#dadce0] rounded px-2 py-0.5 hover:bg-[#f1f3f4] transition-colors"
              title={showQuotedText ? "Hide trimmed content" : "Show trimmed content"}
              data-testid="button-toggle-quoted"
              style={{ fontSize: "18px", lineHeight: "1", letterSpacing: "1px" }}
            >
              ···
            </button>
            {showQuotedText && (
              <div
                className="mt-3 border-l-2 border-[#dadce0] pl-3 text-sm text-[#5f6368]"
                dangerouslySetInnerHTML={{ __html: defaults.body.substring(defaults.body.indexOf('<div class="gmail_quote">')) }}
              />
            )}
          </div>
        )}

        {attachments.length > 0 && (
          <div className="px-4 py-1 border-t border-[#e0e0e0]">
            <div className="flex flex-wrap gap-1.5">
              {attachments.map((att, i) => (
                <div key={i} className="flex items-center gap-1.5 bg-[#f1f3f4] rounded px-2 py-1 text-xs text-[#3c4043]">
                  <Paperclip className="h-3 w-3 text-[#5f6368]" />
                  <span className="truncate max-w-[150px]">{att.name}</span>
                  <span className="text-[#80868b]">({formatFileSize(att.size)})</span>
                  <button onClick={() => removeAttachment(i)} className="text-[#5f6368] hover:text-[#202124]" title="Remove" data-testid={`button-inline-remove-attachment-${i}`}>
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="relative px-4 py-2 flex items-center justify-between gap-2 border-t border-[#e0e0e0] bg-white">
        <div className="flex flex-wrap items-center gap-1">
          <Button
            onClick={handleSend}
            disabled={!to || !subject || sending}
            className="rounded-full px-6 h-9"
            style={{ backgroundColor: "#0b57d0" }}
            data-testid="button-inline-send"
          >
            {sending ? "Sending..." : "Send"}
          </Button>

          <FollowUpPicker days={followUp.days} onChange={followUp.setDays} />

          <div className="hidden md:block h-5 w-px bg-[#dadce0] mx-1" />

          <div className="md:relative">
            <button onClick={() => setShowFontMenu(!showFontMenu)} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Font options" data-testid="button-inline-font">
              <Type className="h-4 w-4" />
            </button>
            {showFontMenu && (
              <div className="absolute bottom-full left-3 md:left-0 mb-1 bg-white border border-[#dadce0] rounded-lg shadow-lg p-2 w-[220px] z-10">
                <div className="text-xs text-[#5f6368] mb-1 px-1">Font family</div>
                <div className="flex flex-wrap gap-1 mb-2">
                  {["Arial", "Georgia", "Courier New", "Verdana", "Times New Roman"].map(font => (
                    <button key={font} onClick={() => { execCommand("fontName", font); setShowFontMenu(false); }} className="text-xs px-2 py-1 rounded hover:bg-[#f1f3f4] text-[#3c4043]" style={{ fontFamily: font }}>
                      {font}
                    </button>
                  ))}
                </div>
                <div className="text-xs text-[#5f6368] mb-1 px-1">Font size</div>
                <div className="flex gap-1">
                  {[{ label: "Small", val: "2" }, { label: "Normal", val: "3" }, { label: "Large", val: "5" }, { label: "Huge", val: "7" }].map(s => (
                    <button key={s.label} onClick={() => { execCommand("fontSize", s.val); setShowFontMenu(false); }} className="text-xs px-2 py-1 rounded hover:bg-[#f1f3f4] text-[#3c4043]">
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button onMouseDown={(e) => { e.preventDefault(); execCommand("bold"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Bold"><Bold className="h-4 w-4" /></button>
          <button onMouseDown={(e) => { e.preventDefault(); execCommand("italic"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Italic"><Italic className="h-4 w-4" /></button>
          <button onMouseDown={(e) => { e.preventDefault(); execCommand("underline"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Underline"><Underline className="h-4 w-4" /></button>

          <div className="hidden md:block h-5 w-px bg-[#dadce0] mx-1" />

          <button onMouseDown={(e) => { e.preventDefault(); toggleList("ul"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Bullet list"><List className="h-4 w-4" /></button>
          <button onMouseDown={(e) => { e.preventDefault(); toggleList("ol"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Numbered list"><ListOrdered className="h-4 w-4" /></button>

          <div className="hidden md:block h-5 w-px bg-[#dadce0] mx-1" />

          <button onMouseDown={(e) => { e.preventDefault(); execCommand("undo"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Undo (Ctrl+Z)" data-testid="button-inline-undo"><Undo2 className="h-4 w-4" /></button>
          <button onMouseDown={(e) => { e.preventDefault(); execCommand("redo"); }} className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Redo (Ctrl+Y)" data-testid="button-inline-redo"><Redo2 className="h-4 w-4" /></button>

          <div className="hidden md:block h-5 w-px bg-[#dadce0] mx-1" />

          <div className="md:relative">
            <button
              onMouseDown={(e) => { e.preventDefault(); editorRef.current?.focus(); setShowLinkDialog(v => !v); setLinkDialogUrl(""); }}
              className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368]"
              title="Insert link"
              data-testid="button-inline-link"
            >
              <LinkIcon className="h-4 w-4" />
            </button>
            {showLinkDialog && (
              <div className="absolute bottom-full left-3 md:left-auto md:right-0 mb-2 bg-white border border-[#dadce0] rounded-xl shadow-xl p-3 w-72 z-20" data-testid="link-dialog-inline">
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
                  data-testid="input-link-url-inline"
                />
                <div className="flex gap-2 justify-end">
                  <button onClick={() => { setShowLinkDialog(false); setLinkDialogUrl(""); }} className="text-xs px-3 py-1.5 text-[#5f6368] hover:bg-[#f1f3f4] rounded-lg">Cancel</button>
                  <button
                    onClick={() => { if (linkDialogUrl) execCommand("createLink", linkDialogUrl.startsWith("http") ? linkDialogUrl : "https://" + linkDialogUrl); setShowLinkDialog(false); setLinkDialogUrl(""); }}
                    disabled={!linkDialogUrl}
                    className="text-xs px-3 py-1.5 bg-[#0b57d0] text-white rounded-lg hover:bg-[#0842a0] disabled:opacity-50"
                    data-testid="button-apply-link-inline"
                  >Apply</button>
                </div>
              </div>
            )}
          </div>
          <label htmlFor="file-input-inline" className="p-2 md:p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368] cursor-pointer" title="Attach file">
            <Paperclip className="h-4 w-4" />
          </label>
          <input id="file-input-inline" ref={fileInputRef} type="file" multiple className="sr-only" onChange={handleFileAttach} />
        </div>

        <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-[#f1f3f4] transition-colors" onClick={onClose} data-testid="button-inline-discard">
          <Trash2 className="h-4 w-4 text-[#5f6368]" />
        </Button>
      </div>
    </div>
  );
}
