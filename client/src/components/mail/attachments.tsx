import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  FileText, Paperclip, Download, Image, FileIcon, FileSpreadsheet, FileArchive, Eye, ZoomIn,
  AlertTriangle,
} from "lucide-react";
import type { Email, GeneralSettings, EmailAttachment } from "@shared/schema";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { separateAttachments } from "@/lib/emailHtml";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { openPdfOnIos } from "@/lib/ios";

function getAttachmentIcon(contentType: string) {
  if (contentType.startsWith("image/")) return Image;
  if (contentType === "application/pdf") return FileText;
  if (contentType.includes("spreadsheet") || contentType.includes("excel") || contentType.includes("csv")) return FileSpreadsheet;
  if (contentType.includes("zip") || contentType.includes("tar") || contentType.includes("gzip") || contentType.includes("compressed")) return FileArchive;
  return FileIcon;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ─── Dangerous extension detection ───────────────────────────────────────────

const DANGEROUS_EXTENSIONS = new Set([
  "exe", "bat", "cmd", "com", "msi", "ps1", "psm1", "psd1",
  "vbs", "vbe", "js", "jse", "wsf", "wsh", "scr", "pif",
  "lnk", "hta", "jar", "reg", "inf", "dll", "cpl", "drv",
  "sys", "apk", "dmg", "ade", "adp", "msp", "mst",
]);

function isDangerousFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  const ext = lower.split(".").pop() ?? "";
  if (DANGEROUS_EXTENSIONS.has(ext)) return true;
  // Double-extension trick: e.g. "report.pdf.exe"
  const parts = lower.split(".");
  if (parts.length > 2 && DANGEROUS_EXTENSIONS.has(parts[parts.length - 1])) return true;
  return false;
}

export function AttachmentPreview({ attachments, html, emailId }: { attachments: EmailAttachment[]; html: string; emailId: string }) {
  const [previewAtt, setPreviewAtt] = useState<EmailAttachment | null>(null);
  useBackToClose(!!previewAtt, () => setPreviewAtt(null));
  const settingsQuery = useQuery<GeneralSettings>({ queryKey: ["/api/settings"] });
  const warnDangerous = settingsQuery.data?.warnDangerousAttachments !== false;

  const visibleAttachments = useMemo(() => separateAttachments(attachments, html), [attachments, html]);
  if (visibleAttachments.length === 0) return null;

  const imageAtts = visibleAttachments.filter(att => att.contentType.startsWith("image/"));
  const pdfAtts = visibleAttachments.filter(att => att.contentType === "application/pdf");
  const otherAtts = visibleAttachments.filter(att => !att.contentType.startsWith("image/") && att.contentType !== "application/pdf");

  return (
    <div className="mt-8 border-t border-[#e0e0e0] dark:border-[#3c4043] pt-6">
      <div className="flex items-center gap-2 mb-3">
        <Paperclip className="h-4 w-4 text-[#5f6368]" />
        <span className="text-sm font-medium text-[#202124] dark:text-[#e8eaed]">
          {visibleAttachments.length} attachment{visibleAttachments.length > 1 ? "s" : ""}
        </span>
      </div>

      {imageAtts.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2 mb-3">
          {imageAtts.map(att => (
            <div key={att.id} className="relative group cursor-pointer rounded-lg overflow-hidden border border-[#dadce0] dark:border-[#3c4043]" onClick={() => setPreviewAtt(att)} data-testid={`attachment-preview-${att.id}`}>
              <img src={`/api/emails/${emailId}/attachments/${att.id}`} alt={att.filename} className="w-full h-32 object-cover" />
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                <ZoomIn className="w-6 h-6 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
              <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/60 to-transparent px-2 py-1">
                <div className="text-xs text-white truncate">{att.filename}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {pdfAtts.length > 0 && (
        <div className="space-y-2 mb-3">
          {pdfAtts.map(att => (
            <div key={att.id} className="border border-[#dadce0] dark:border-[#3c4043] rounded-lg overflow-hidden">
              <div className="flex items-center justify-between p-3 bg-[#f6f8fc] dark:bg-[#2d2e30]">
                <div className="flex items-center gap-3">
                  <FileText className="w-5 h-5 text-red-500" />
                  <div>
                    <div className="text-sm text-[#202124] dark:text-[#e8eaed]">{att.filename}</div>
                    <div className="text-xs text-[#5f6368]">{formatFileSize(att.size)}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button onClick={() => { if (!openPdfOnIos(`/api/emails/${emailId}/attachments/${att.id}`, att.filename)) setPreviewAtt(att); }} className="p-1.5 rounded hover:bg-[#e8eaed] dark:hover:bg-[#3c4043] text-[#5f6368]" title="Preview"><Eye className="w-4 h-4" /></button>
                  <a href={`/api/emails/${emailId}/attachments/${att.id}`} download={att.filename} className="p-1.5 rounded hover:bg-[#e8eaed] dark:hover:bg-[#3c4043] text-[#5f6368]" title="Download"><Download className="w-4 h-4" /></a>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {otherAtts.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {otherAtts.map(att => {
            const Icon = getAttachmentIcon(att.contentType);
            const dangerous = warnDangerous && isDangerousFilename(att.filename);
            return (
              <div key={att.id} className="flex flex-col gap-1">
                {dangerous && (
                  <div className="flex items-center gap-1.5 px-2 py-1 bg-[#fce8e6] border border-[#f5c6c2] rounded text-xs text-[#c5221f] font-medium">
                    <AlertTriangle className="h-3 w-3 flex-shrink-0" />
                    Potentially dangerous file type
                  </div>
                )}
              <a href={`/api/emails/${emailId}/attachments/${att.id}`} download={att.filename} className={`flex items-center gap-3 p-3 border rounded-lg hover:bg-[#f6f8fc] dark:hover:bg-[#2d2e30] transition-colors group ${dangerous ? "border-[#f5c6c2] bg-[#fce8e6]/30" : "border-[#dadce0] dark:border-[#3c4043]"}`} data-testid={`attachment-${att.id}`}>
                <Icon className={`w-8 h-8 ${dangerous ? "text-[#c5221f]" : "text-[#5f6368]"}`} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-[#202124] dark:text-[#e8eaed] truncate">{att.filename}</div>
                  <div className="text-xs text-[#5f6368]">{formatFileSize(att.size)}</div>
                </div>
                <Download className="w-4 h-4 text-[#5f6368] opacity-0 group-hover:opacity-100 transition-opacity" />
              </a>
              </div>
            );
          })}
        </div>
      )}

      {previewAtt && (
        <Dialog open={true} onOpenChange={() => setPreviewAtt(null)}>
          <DialogContent className="flex flex-col gap-0 sm:max-w-[90vw] max-h-[90dvh] p-0 overflow-hidden" aria-describedby="preview-desc">
            <span id="preview-desc" className="sr-only">Attachment preview</span>
            <div className="flex flex-shrink-0 items-center justify-between gap-2 p-3 pr-12 border-b border-[#e0e0e0] dark:border-[#3c4043]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-medium text-[#202124] dark:text-[#e8eaed] truncate" title={previewAtt.filename}>{previewAtt.filename}</span>
                <span className="text-xs text-[#5f6368] flex-shrink-0">{formatFileSize(previewAtt.size)}</span>
              </div>
              <div className="flex items-center gap-1">
                <a href={`/api/emails/${emailId}/attachments/${previewAtt.id}`} download={previewAtt.filename} className="p-2 rounded hover:bg-[#f1f3f4] dark:hover:bg-[#3c4043] text-[#5f6368]" title="Download"><Download className="w-4 h-4" /></a>
              </div>
            </div>
            <div className="flex items-center justify-center bg-[#202124] min-h-[min(400px,60dvh)] overflow-auto">
              {previewAtt.contentType.startsWith("image/") ? (
                <img src={`/api/emails/${emailId}/attachments/${previewAtt.id}`} alt={previewAtt.filename} className="max-w-full max-h-[calc(90dvh-4rem)] object-contain" />
              ) : previewAtt.contentType === "application/pdf" ? (
                <iframe src={`/api/emails/${emailId}/attachments/${previewAtt.id}?preview`} className="w-full h-[calc(90dvh-4rem)]" title={previewAtt.filename} />
              ) : null}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/**
 * Explains why an email sent by an old version shows no files. Those versions sent
 * the files but stored no copy. Emails they sent have neither of these two ids.
 */
export function FilesNotKeptNote({ email }: { email: Email }) {
  if (email.sendStatus !== "sent" || email.sendAccountId || email.sentMessageId || email.attachments?.length) return null;
  return (
    <p className="mt-6 text-xs text-[#5f6368]" data-testid="note-files-not-kept">
      This email was sent before LocalMail kept copies of sent files. Any files attached to it went out with it, but can't be shown here.
    </p>
  );
}
