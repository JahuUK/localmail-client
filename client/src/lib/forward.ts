import { format } from "date-fns";
import type { Email } from "@shared/schema";
import { toast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { emailHtml, escapeHtml, quotableHtml, separateAttachments } from "@/lib/emailHtml";
import { type ComposeAttachment, type ComposeDefaults, readAsDataUrl, whyFileDoesNotFit } from "@/lib/mail";
import { wrapForwarded } from "@/lib/signature";

/** Downloads the files of an email to attach them to a new message. Says so if one has to be left out. */
async function filesToForward(email: Email): Promise<ComposeAttachment[]> {
  // Without their mark for the text (cid), pictures that the text couldn't take in are attached too
  const files = separateAttachments((email.attachments || []).map(({ cid, ...file }) => file), emailHtml(email));
  if (files.length === 0) return [];

  const progress = toast({ title: `Attaching ${files.length === 1 ? "1 file" : `${files.length} files`}...` });
  const attached: ComposeAttachment[] = [];
  const leftOut: string[] = [];
  for (const { id, filename: name, contentType: type, size } of files) {
    if (whyFileDoesNotFit({ name, size }, attached)) {
      leftOut.push(`"${name}" (too large)`);
      continue;
    }
    try {
      const blob = await (await apiRequest("GET", `/api/emails/${email.id}/attachments/${id}`)).blob();
      attached.push({ name, type, size: blob.size, dataUrl: await readAsDataUrl(blob), forwarded: true });
    } catch {
      leftOut.push(`"${name}" (could not be loaded)`);
    }
  }
  progress.dismiss();
  if (leftOut.length > 0) {
    toast({ title: "Not everything is attached", description: `Left out: ${leftOut.join(", ")}.`, variant: "destructive" });
  }
  return attached;
}

/** What the compose window starts with when this email, with its full contents, is forwarded. */
export async function forwardDefaults(email: Email): Promise<ComposeDefaults> {
  const date = escapeHtml(format(new Date(email.date), "EEE, MMM d, yyyy 'at' h:mm a"));
  const address = (p: { name: string; email: string }) => `${escapeHtml(p.name)} &lt;${escapeHtml(p.email)}&gt;`;
  const header = `<br><br>---------- Forwarded message ---------<br>From: ${address(email.sender)}<br>Date: ${date}<br>Subject: ${escapeHtml(email.subject)}<br>To: ${(email.to || []).map(address).join(", ")}<br><br>`;
  return {
    subject: email.subject.startsWith("Fwd:") ? email.subject : `Fwd: ${email.subject}`,
    body: wrapForwarded(header + quotableHtml(email)),
    attachments: await filesToForward(email),
  };
}
