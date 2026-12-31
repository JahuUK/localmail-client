import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Email, GeneralSettings } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { buildEmailDocument, emailHtml, escapeHtml } from "@/lib/emailHtml";
import { parseMailto, splitLinks } from "@/lib/emailText";
import type { ComposeDefaults } from "@/lib/mail";
import { EmailFrame } from "@/components/mail/email-frame";
import { PicturesNotice } from "@/components/mail/pictures-notice";
import { LinkConfirmDialog } from "@/components/mail/link-confirm-dialog";

/** The contents of an email, as its sender designed it or as plain text. */
export function EmailBody({ email, asText = false, onCompose }: {
  email: Email;
  asText?: boolean;
  /** Called for a link to an email address. */
  onCompose: (defaults: ComposeDefaults) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { data: settings } = useQuery<GeneralSettings>({ queryKey: ["/api/settings"] });
  const trustedDomains = settings?.trustedDomains || [];

  const trustDomain = useMutation({
    mutationFn: async (domain: string) => {
      if (!trustedDomains.includes(domain)) await apiRequest("PATCH", "/api/settings", { trustedDomains: [...trustedDomains, domain] });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/settings"] }),
  });

  const html = emailHtml(email);
  const page = useMemo(
    () => (html && !asText ? buildEmailDocument(html, email.id, email.attachments, email.pictures) : ""),
    [html, asText, email.id, email.attachments, email.pictures],
  );

  const openLink = (href: string): boolean => {
    if (/^mailto:/i.test(href)) {
      const { body, ...fields } = parseMailto(href);
      onCompose({ ...fields, body: escapeHtml(body).replace(/\r?\n/g, "<br>"), accountEmail: email.accountEmail });
      return true;
    }
    if (!/^https?:/i.test(href) || settings?.confirmExternalLinks === false) return false;
    try {
      if (trustedDomains.includes(new URL(href).hostname)) return false;
    } catch { /* let the user look at it */ }
    setConfirming(href);
    return true;
  };

  return (
    <>
      {page && <PicturesNotice email={email} />}
      {page ? (
        // Senders design HTML mail for a white page, often with dark text and no background of their own
        <div className="email-page" data-testid="email-page">
          <EmailFrame html={page} onLink={openLink} />
        </div>
      ) : (
        <pre className="text-sm text-[#202124] whitespace-pre-wrap break-words font-sans leading-relaxed" data-testid="email-text">
          {splitLinks(email.body || "").map(({ text, href }, i) => href ? (
            <a key={i} href={href} target="_blank" rel="noopener noreferrer" className="text-[#1a73e8] underline break-words"
              onClick={e => { if (openLink(href)) e.preventDefault(); }}>{text}</a>
          ) : text)}
        </pre>
      )}
      {confirming && (
        <LinkConfirmDialog
          url={confirming}
          onConfirm={() => { window.open(confirming, "_blank", "noopener,noreferrer"); setConfirming(null); }}
          onCancel={() => setConfirming(null)}
          onTrust={domain => trustDomain.mutate(domain)}
        />
      )}
    </>
  );
}
