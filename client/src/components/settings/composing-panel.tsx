import { useState, useRef, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import DOMPurify from "dompurify";
import { X, Bold, Italic, Underline, List, Link as LinkIcon } from "lucide-react";
import type { Pop3Account, MailAccount } from "@shared/schema";
import { Separator } from "@/components/ui/separator";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { isBlankSignature } from "@/lib/signature";
import { PILL, useSettingsPanel, PanelHeader, SettingSection } from "@/components/settings/shared";

function DefaultSendAccountSetting({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const accountsQuery = useQuery<Pop3Account[]>({
    queryKey: ["/api/accounts"],
  });
  const smtpAccounts = (accountsQuery.data || []).filter(a => a.smtpHost);

  if (smtpAccounts.length === 0) {
    return (
      <div className="space-y-1.5">
        <Label className="text-xs text-[#5f6368]">Default send account</Label>
        <p className="text-xs text-[#5f6368]">No accounts with SMTP configured. Add SMTP details to an account to send emails.</p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-[#5f6368]">Default send account</Label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full border border-[#dadce0] rounded-lg p-2.5 text-sm outline-none focus:border-[#0b57d0] bg-white"
        data-testid="select-default-send-account"
      >
        <option value="__smart__">Smart match — reply from the account the email was received on</option>
        <option value="">None — choose each time</option>
        {smtpAccounts.map(a => (
          <option key={a.id} value={a.id}>{a.name} ({a.email})</option>
        ))}
      </select>
      <p className="text-xs text-[#5f6368]">
        {value === "__smart__"
          ? "When replying, LocalMail will automatically send from whichever of your accounts received the original email."
          : value
          ? "This account will be pre-selected when composing new emails."
          : "You'll be prompted to choose an account each time you compose."}
      </p>
    </div>
  );
}

// ─── Composing panel ──────────────────────────────────────────────────────────

function SignatureEditor({ value, onChange }: { value: string; onChange: (html: string) => void }) {
  const editorRef = useRef<HTMLDivElement>(null);
  const initialised = useRef(false);

  useEffect(() => {
    if (editorRef.current && !initialised.current) {
      editorRef.current.innerHTML = value || "";
      initialised.current = true;
    }
  }, [value]);

  const exec = (cmd: string, val?: string) => {
    // Save the current selection before focus() resets it (critical for list commands)
    const sel = window.getSelection();
    const savedRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;
    editorRef.current?.focus();
    if (savedRange && sel) { sel.removeAllRanges(); sel.addRange(savedRange); }
    document.execCommand(cmd, false, val);
  };

  const toggleList = (tag: "ul" | "ol") => {
    const editor = editorRef.current;
    if (!editor) return;
    const sel3 = window.getSelection();
    if (!sel3) return;
    if (sel3.rangeCount === 0 || !editor.contains(sel3.anchorNode)) {
      editor.focus();
      const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false);
      sel3.removeAllRanges(); sel3.addRange(r);
    }
    const range = sel3.getRangeAt(0);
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
      sel3.removeAllRanges(); sel3.addRange(nr);
    }
    if (editorRef.current) onChange(editorRef.current.innerHTML);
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

  const handleLink = () => {
    const url = prompt("Enter URL:");
    if (url) exec("createLink", url.startsWith("http") ? url : `https://${url}`);
  };

  const handleInput = () => {
    if (editorRef.current) onChange(editorRef.current.innerHTML);
  };

  return (
    <div className="border border-[#dadce0] rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-[#1a73e8] focus-within:border-transparent bg-white">
      {/* Mini toolbar */}
      <div className="flex items-center gap-0.5 px-2 py-1.5 border-b border-[#e8eaed] bg-[#f8f9fa]">
        <button onMouseDown={e => { e.preventDefault(); exec("bold"); }} className="p-1.5 rounded hover:bg-[#e8eaed] text-[#5f6368]" title="Bold">
          <Bold className="w-3.5 h-3.5" />
        </button>
        <button onMouseDown={e => { e.preventDefault(); exec("italic"); }} className="p-1.5 rounded hover:bg-[#e8eaed] text-[#5f6368]" title="Italic">
          <Italic className="w-3.5 h-3.5" />
        </button>
        <button onMouseDown={e => { e.preventDefault(); exec("underline"); }} className="p-1.5 rounded hover:bg-[#e8eaed] text-[#5f6368]" title="Underline">
          <Underline className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-[#dadce0] mx-1" />
        <button onMouseDown={e => { e.preventDefault(); toggleList("ul"); }} className="p-1.5 rounded hover:bg-[#e8eaed] text-[#5f6368]" title="Bullet list">
          <List className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-[#dadce0] mx-1" />
        <button onMouseDown={e => { e.preventDefault(); handleLink(); }} className="p-1.5 rounded hover:bg-[#e8eaed] text-[#5f6368]" title="Insert link">
          <LinkIcon className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-[#dadce0] mx-1" />
        <button onMouseDown={e => { e.preventDefault(); if (editorRef.current) { editorRef.current.innerHTML = ""; onChange(""); } }} className="p-1.5 rounded hover:bg-[#e8eaed] text-[#9aa0a6]" title="Clear signature">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {/* Editable area */}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        onInput={handleInput}
        onKeyDown={handleAutoList}
        data-testid="editor-signature"
        data-placeholder="Best regards,&#10;Your Name"
        className="compose-editor min-h-[110px] px-3 py-2.5 text-sm text-[#202124] outline-none empty:before:content-[attr(data-placeholder)] empty:before:text-[#9aa0a6] empty:before:whitespace-pre"
      />
    </div>
  );
}

function SignatureSettings({ defaultSignature, onDefaultChange }: { defaultSignature: string; onDefaultChange: (html: string) => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [accountId, setAccountId] = useState("");
  const saveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // Lets "Use its own" bring back what "Use the default" replaced
  const replacedRef = useRef<Record<string, string>>({});

  const accountsQuery = useQuery<MailAccount[]>({ queryKey: ["/api/accounts"] });
  const accounts = (accountsQuery.data || []).filter(a => a.smtpHost);
  const account = accounts.find(a => a.id === accountId);

  const save = (id: string, signature: string | undefined) => {
    queryClient.setQueryData<MailAccount[]>(["/api/accounts"], old => old?.map(a => a.id === id ? { ...a, signature } : a));
    clearTimeout(saveTimersRef.current[id]);
    saveTimersRef.current[id] = setTimeout(async () => {
      try {
        await apiRequest("PUT", `/api/accounts/${id}/signature`, { signature: signature ?? null });
      } catch (err: any) {
        toast({ title: "Failed to save signature", description: err.message, variant: "destructive" });
      }
    }, 300);
  };

  const summary = (a: MailAccount) =>
    a.signature === undefined ? "" : isBlankSignature(a.signature) ? " — no signature" : " — own signature";

  return (
    <div className="space-y-3">
      {accounts.length > 0 && (
        <select
          value={account ? accountId : ""}
          onChange={(e) => setAccountId(e.target.value)}
          className="w-full border border-[#dadce0] rounded-lg p-2.5 text-sm outline-none focus:border-[#0b57d0] bg-white"
          aria-label="Signature to edit"
          data-testid="select-signature-account"
        >
          <option value="">Default signature</option>
          {accounts.map(a => (
            <option key={a.id} value={a.id}>{a.name} ({a.email}){summary(a)}</option>
          ))}
        </select>
      )}

      {!account ? (
        <>
          <SignatureEditor key="default" value={defaultSignature} onChange={onDefaultChange} />
          {accounts.length > 0 && (
            <p className="text-xs text-[#5f6368]">Used by every account that doesn't have its own signature. Pick an account above to give it one.</p>
          )}
        </>
      ) : (
        <>
          <div className="flex gap-3 flex-wrap">
            <button
              onClick={() => {
                if (account.signature === undefined) return;
                replacedRef.current[account.id] = account.signature;
                save(account.id, undefined);
              }}
              className={PILL(account.signature === undefined)}
              data-testid="button-signature-use-default"
            >
              Use the default
            </button>
            <button
              onClick={() => {
                if (account.signature === undefined) save(account.id, replacedRef.current[account.id] ?? defaultSignature);
              }}
              className={PILL(account.signature !== undefined)}
              data-testid="button-signature-use-own"
            >
              Use its own
            </button>
          </div>
          {account.signature !== undefined ? (
            <>
              <SignatureEditor key={account.id} value={account.signature} onChange={(html) => save(account.id, html)} />
              <p className="text-xs text-[#5f6368]">Leave this empty to send from {account.email} without a signature.</p>
            </>
          ) : isBlankSignature(defaultSignature) ? (
            <p className="text-xs text-[#5f6368]">There is no default signature, so emails from {account.email} have none.</p>
          ) : (
            <div
              className="compose-editor border border-[#e8eaed] rounded-lg bg-[#f8f9fa] px-3 py-2.5 text-sm text-[#5f6368] break-words"
              data-testid="preview-default-signature"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(defaultSignature) }}
            />
          )}
        </>
      )}
    </div>
  );
}

export function ComposingPanel() {
  const { s, update, isPending } = useSettingsPanel();
  if (!s) return <div className="p-8 text-sm text-[#5f6368]">Loading…</div>;

  return (
    <div className="p-8 max-w-[700px] space-y-7">
      <PanelHeader title="Composing" subtitle="Customise how you write and send emails" isPending={isPending} />

      <SettingSection label="Default send account" description="Pre-selected when you open a new compose window">
        <DefaultSendAccountSetting value={s.defaultSendAccountId || ""} onChange={(id) => update({ defaultSendAccountId: id })} />
      </SettingSection>

      <Separator />

      <SettingSection label="Reply compose style" description="Choose how the compose window opens when you reply or forward an email">
        <div className="flex gap-3 flex-wrap">
          <button onClick={() => update({ replyStyle: "popout" })} className={PILL((s.replyStyle || "popout") === "popout")} data-testid="button-reply-style-popout">
            Floating window
          </button>
          <button onClick={() => update({ replyStyle: "inline" })} className={PILL((s.replyStyle || "popout") === "inline")} data-testid="button-reply-style-inline">
            Inline (below email)
          </button>
        </div>
      </SettingSection>

      <Separator />

      <SettingSection label="Undo send" description="How long you can take an email back after you press Send. It goes out once this time is up, even if you close LocalMail.">
        <div className="flex gap-3 flex-wrap">
          {([0, 5, 10, 30] as const).map(secs => (
            <button key={secs} onClick={() => update({ undoSendSeconds: secs })} className={PILL((s.undoSendSeconds ?? 10) === secs)} data-testid={`button-send-cancel-${secs}`}>
              {secs === 0 ? "Off" : `${secs}s`}
            </button>
          ))}
        </div>
      </SettingSection>

      <Separator />

      <SettingSection label="Follow-up reminders" description="Remind me when nobody has replied to a new email I sent. You can change this for each email with the bell in the compose window; replies start with it off.">
        <div className="flex gap-3 flex-wrap">
          {([0, 3, 5, 7] as const).map(days => (
            <button key={days} onClick={() => update({ followUpDays: days })} className={PILL((s.followUpDays ?? 0) === days)} data-testid={`button-follow-up-${days}`}>
              {days === 0 ? "Off" : `After ${days} days`}
            </button>
          ))}
        </div>
      </SettingSection>

      <Separator />

      <SettingSection label="Email signatures" description="Added to new emails, replies and forwards. Changing the From account while you write swaps the signature too.">
        <SignatureSettings defaultSignature={s.signature || ""} onDefaultChange={(html) => update({ signature: html })} />
      </SettingSection>
    </div>
  );
}
