import { useState } from "react";
import { Mail, ChevronDown, CheckCircle, Info, ListChecks } from "lucide-react";
import { Separator } from "@/components/ui/separator";

interface Version {
  version: string;
  label: string;
  date: string;
  summary: string;
  /** A big release is split into groups; the others are one list. */
  groups?: { title: string; items: string[] }[];
  items?: string[];
}

function ChangeList({ items }: { items: string[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((item, i) => (
        <li key={i} className="flex items-start gap-2 text-xs text-[#3c4043]">
          <CheckCircle className="w-3 h-3 text-[#34a853] flex-shrink-0 mt-0.5" />
          {item}
        </li>
      ))}
    </ul>
  );
}

export function AboutPanel() {
  const [openVersions, setOpenVersions] = useState<Set<string>>(new Set(["v0.9.1"]));

  const toggleVersion = (v: string) => {
    setOpenVersions(prev => {
      const next = new Set(Array.from(prev));
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return next;
    });
  };

  const versions: Version[] = [
    {
      version: "v0.9.1",
      label: "Latest",
      date: "January 2027",
      summary: "Recover your mail with just your password, open emails without the sender knowing, and logs that help find problems",
      groups: [
        {
          title: "Added",
          items: [
            "Backups can be opened with your LocalMail password if you lose the server and its encryption key. Turn it on under Backup",
            "Pictures are saved when mail arrives, so opening an email no longer tells the sender. You can switch this off under Privacy & security",
            "Check one account for new mail, or all of them, from the menu above the message list",
            "A troubleshooting report to share when you need help, with addresses, names and subjects taken out",
          ],
        },
        {
          title: "Improved",
          items: [
            "Logs are kept for 30 days and survive updates, with starts and stops, sign-ins by device, and lost connections from your phone",
          ],
        },
        {
          title: "Fixed",
          items: [
            "After a long time offline, only the newest 20 to 50 emails of each account were collected. Now everything since the last check is",
            "An email that could not be read or downloaded was skipped without a word. It is now logged, and tried again",
            "The browser tab could keep showing an unread email after you had read it",
            "A very long link pushed the buttons of the link warning off the screen",
          ],
        },
      ],
    },
    {
      version: "v0.9.0",
      label: "",
      date: "December 2026",
      summary: "The biggest update so far: a phone app with notifications, snooze and reminders, undo send, better search, and mail collection and sending you can rely on",
      groups: [
        {
          title: "Added",
          items: [
            "Phone app: install LocalMail on Android or iPhone and get new-mail notifications while it is closed (needs an HTTPS address)",
            "Snooze: hide an email or conversation until later, and it comes back unread at the top of the inbox",
            "Follow-up reminders: be told when nobody has replied to an email you sent",
            "Undo send: 10 seconds to change your mind, or up to 2 minutes if you choose so in Settings",
            "Undo for archive, delete, spam and move",
            "A signature for each account, which follows the From address",
            "Remember me: stay signed in until you have been away for 30 days, including after updates",
            "A warning when an account stops collecting mail, with the reason and a Check now button",
            "A blue arrow on emails you have replied to",
            "On phones: swipe to archive or delete, and pull down to check for new mail",
          ],
        },
        {
          title: "Improved",
          items: [
            "Search covers the whole email, including recipients, attachment names and labels, with words in any order",
            "Emails look the way their senders designed them, and are readable in dark mode",
            "Conversations are grouped by their actual replies, and actions in the list apply to every message in them",
            "Phone layout: messages and compose fit the screen, and Back closes what is open instead of leaving the app",
            "Drafts keep their attachments and reopen in the compose window",
            "Settings has fewer pages in clear groups, search for long lists, and a list of blocked senders",
            "Faster start-up, searching and first visit, especially with a large mailbox",
            "LocalMail says when it can't be reached, and recovers by itself when the connection returns",
            "Updates are tested and published automatically, on a newer Node.js with security updates installed",
          ],
        },
        {
          title: "Fixed",
          items: [
            "One stalled mail check could stop an account collecting on schedule until LocalMail was restarted",
            "A dropped connection during a mail check could stop the whole app",
            "Scheduled emails were never sent",
            "\"Message sent\" could appear when nothing had been sent",
            "Monthly cloud backups ran constantly instead of once a month",
            "Restoring a backup did not bring everything back, and failed on a new installation",
            "Some pictures and links in emails were broken, and some mail lost its £ signs and accents",
            "The container log included the contents of emails",
            "Several kinds of tracking pixel got past the blocking, and the notice promised more privacy than it could",
          ],
        },
      ],
    },
    {
      version: "v0.8.7",
      label: "",
      date: "May 2026",
      summary: "IMAP IDLE push delivery, send retry queue, chip recipient inputs, link dialog, undo/redo, mobile search",
      items: [
        "IMAP IDLE: IMAP accounts now maintain a persistent connection — new mail is delivered instantly rather than waiting for the next polling interval",
        "Send retry queue: if an SMTP send fails, LocalMail automatically retries at 1-minute, 5-minute, and 15-minute intervals before marking the email as permanently failed",
        "Chip-style recipient inputs: To, Cc and Bcc fields now use pill chips — press comma, Enter or Tab to commit an address; Backspace removes the last chip; chips can be drag-to-reordered",
        "Contact autocomplete is shown inline within the ChipInput dropdown — no separate suggestion overlay",
        "Link dialog: the Insert Link toolbar button now opens an inline popover with a URL field instead of a browser prompt",
        "Undo / Redo buttons added to both the inline reply composer and the compose panel toolbars",
        "Mobile: search bar now expands to full width on small screens (sm:w-[40%] on wider viewports)",
      ],
    },
    {
      version: "v0.8.5.5",
      label: "",
      date: "May 2026",
      summary: "Performance: server-side pagination, O(1) message-ID lookups, faster sorting",
      items: [
        "Server-side pagination: the email list API now returns only the current page (e.g. 20 items) instead of all emails in a folder — folders with 500+ items no longer flood the client on every 30-second refresh",
        "O(1) message-ID deduplication: replaced O(n) full-index scan with a dedicated Map, making fetch deduplication instant regardless of mailbox size",
        "Pre-computed sort timestamps: email index now stores a numeric dateMs field — sorts no longer create Date objects on every comparison",
        "Page and limit params added to all email listing endpoints; X-Total-Count header carries the true total for accurate pagination controls",
      ],
    },
    {
      version: "v0.8.5.4",
      label: "",
      date: "May 2026",
      summary: "Label ownership fix — emails fetched via Gmail Mail Fetcher now labelled with the correct receiving account",
      items: [
        "Fixed: emails addressed to account A but fetched via account B (e.g. Gmail's built-in 'Check mail from other accounts') were incorrectly labelled with account B",
        "At fetch time, LocalMail now inspects the To/Cc recipients; if any match a configured account, that account becomes the owner (accountEmail) and primary label",
        "Same fix applied to both auto-fetch and manual-fetch paths",
      ],
    },
    {
      version: "v0.8.5.3",
      label: "",
      date: "April 2026",
      summary: "Sent email display fix — recipient address now shown correctly in message header",
      items: [
        "Fixed: opening a sent email showed your own sending account address in the 'to' line instead of the actual recipient",
        "Root cause: the header used accountEmail (the sending account) with higher priority than the actual to recipients — reversed so actual recipients always display first",
        "Added autoComplete=\"off\" to all To, Cc and Bcc inputs to prevent browser autofill interfering with manually typed addresses",
        "Removed 'This is your own account' warnings from compose (unnecessary for experienced users)",
      ],
    },
    {
      version: "v0.8.5.2",
      label: "",
      date: "April 2026",
      summary: "Attachment detection fix — Outlook-style CID stamps no longer hide file attachments",
      items: [
        "Fixed: .pdf, .docx and other file attachments were invisible when sent from Outlook, which stamps a Content-ID on every MIME part including real attachments",
        "Parser now checks whether a CID is actually referenced in the HTML body before treating it as an inline image — unreferenced CIDs are correctly shown as file attachments",
        "Re-download from server now immediately updates the email view without a page reload",
        "Added a visible progress banner while a re-download is in progress",
        "Re-download toast now accurately reports file attachments vs inline-only images",
      ],
    },
    {
      version: "v0.8.5.1",
      label: "",
      date: "April 2026",
      summary: "Settings polish — dismissible tracking pixel notice, cleaner Security panel",
      items: [
        "Tracking pixel notice can now be permanently dismissed via a toggle in Security settings — it stays off across sessions",
        "Removed the 'Incoming email protection' section header from Security settings; defences are listed directly",
      ],
    },
    {
      version: "v0.8.5",
      label: "",
      date: "April 2026",
      summary: "Performance and security — virtualised email list, strict settings validation",
      items: [
        "Virtualised email list: only visible rows are rendered regardless of inbox size, keeping scrolling smooth with thousands of emails",
        "Row heights are measured dynamically so compact, default, and comfortable density — and mobile cards — all work correctly",
        "Settings API now uses strict schema validation: unknown or misspelled fields are rejected with a clear error instead of being silently ignored",
        "Settings endpoint now accepts both PUT and PATCH, so trusted-domain updates from the link-confirmation dialog are correctly saved",
      ],
    },
    {
      version: "v0.8.4",
      label: "",
      date: "April 2026",
      summary: "Security hardening — tracking pixels, link interception, dangerous attachments, login audit",
      items: [
        "Tracking pixel blocking: invisible 1×1 spy images stripped server-side on email open; blocked count shown as a green badge; logged in Activity Log",
        "External link confirmation: clicking any link in an HTML email shows a dialog with the full URL before opening — tick 'Don't warn me again' to trust a domain permanently",
        "Trusted domains list in Settings → Security: domains bypass the link dialog; add or remove entries manually",
        "Dangerous attachment warnings: .exe, .bat, .ps1, .js, .vbs, .scr, .lnk, .jar and 20+ other risky types flagged with a red warning badge and tinted border; double-extension tricks (e.g. report.pdf.exe) detected",
        "Login events now record the client IP address — user logins, admin logins, and failed attempts all captured in the Activity Log",
        "Security panel expanded: three new toggles (block tracking pixels, confirm external links, warn on dangerous attachments) plus trusted domain manager",
        "New Security and Mobile tabs under System settings; Mobile settings extracted from Appearance",
        "Browser tab favicon badge shows unread email count as a red dot; page title updated to '(N) LocalMail'",
        "Red dot overlay on sidebar folder icons when the sidebar is collapsed and the folder has unread mail",
      ],
    },
    {
      version: "v0.8.3",
      label: "",
      date: "April 2026",
      summary: "Folder and label filtering improvements",
      items: [
        "Starred view no longer shows emails that have been moved to Trash or Spam",
        "Label views now exclude emails in Trash or Spam",
        "Account filter views now exclude emails in Trash or Spam",
      ],
    },
    {
      version: "v0.8.2",
      label: "",
      date: "April 2026",
      summary: "Compose window bug fix and improvements",
      items: [
        "Compose window now floats correctly over the inbox on all screen sizes",
        "Compose window enlarged for a more comfortable writing experience",
        "Expand button now reliably fills the viewport without disappearing",
      ],
    },
    {
      version: "v0.8.1",
      label: "",
      date: "April 2026",
      summary: "Security hardening and stability improvements",
      items: [
        "Several internal security improvements applied across the application",
        "Hardened server-side input handling in multiple areas",
        "Improved resilience of backup and restore operations",
      ],
    },
    {
      version: "v0.8",
      label: "",
      date: "April 2026",
      summary: "Search improvements, drag-and-drop attachments, account UX overhaul",
      items: [
        "From / Sender filter input added to the search filter panel",
        "Drag-and-drop file attachment in the compose window and inline reply",
        "Quick connection test button on each saved account card",
        "Account settings split into separate 'My Accounts' and 'Add Account' tabs",
        "About page added with version history",
      ],
    },
    {
      version: "v0.7",
      label: "",
      date: "April 2026",
      summary: "Compose polish, reply style setting, hover states",
      items: [
        "Reply style preference: pop-out window or inline composer",
        "Draft saving fixed — no phantom drafts created on reply pre-fill",
        "Compose panel focuses the message body (not To) when replying",
        "All 28 toolbar icon buttons given consistent hover highlight",
        "More Actions (⋮) menu fixed — no longer closes immediately on open",
        "Print redesigned as a dedicated popup showing only email content",
      ],
    },
    {
      version: "v0.6",
      label: "",
      date: "April 2026",
      summary: "Multiple accounts, auto-fetch, smart send routing",
      items: [
        "Multiple POP3 / IMAP mail accounts in a single inbox",
        "Per-account auto-fetch with configurable intervals (5 – 60 min)",
        "Smart send-account matching: replies route through the receiving account",
        "Inline account editing without re-entering the full password",
        "POP3 delete-on-fetch vs keep-on-server toggle",
        "Connection test for both incoming and outgoing servers",
      ],
    },
    {
      version: "v0.5",
      label: "",
      date: "March 2026",
      summary: "Advanced search and filter panel",
      items: [
        "Filter panel with scope (current folder / all mail)",
        "Date range filter: last 7 days, 30 days, 3 months, or 1 year",
        "Toggle filters: unread only, starred only, has attachment",
        "Search in email body toggle",
        "Search operator hints: from:, subject:, has:attachment",
        "Active filter count badge on the filter button",
      ],
    },
    {
      version: "v0.4",
      label: "",
      date: "March 2026",
      summary: "Automation, notifications, backup, and spam tools",
      items: [
        "Vacation / out-of-office auto-reply with date range scheduling",
        "Spam detection and spam folder management",
        "Unsubscribe link detection with one-click unsubscribe prompt",
        "Desktop and in-app notifications for new mail",
        "Cloud backup engine with configurable provider and schedule",
        "Trash and spam auto-purge with configurable retention period",
      ],
    },
    {
      version: "v0.3",
      label: "",
      date: "March 2026",
      summary: "Interface enhancements and attachment preview",
      items: [
        "Dark mode across the full application",
        "Collapsible sidebar for a wider reading area",
        "Attachment preview: images, PDFs, spreadsheets, and archives",
        "Print-friendly email view",
        "Real-time activity logs panel (pop-out window supported)",
        "Configurable email density and conversation view",
      ],
    },
    {
      version: "v0.2",
      label: "",
      date: "March 2026",
      summary: "Labels, folders, and email rules",
      items: [
        "Custom labels with colour coding — apply multiple per email",
        "Custom folders with drag-and-drop email organisation",
        "Email rules engine: auto-label, move, star, or delete on arrival",
        "Drag emails from the list to sidebar folders",
        "Star and archive shortcuts from the email list",
        "Sent, Drafts, Spam, Trash folder views",
      ],
    },
    {
      version: "v0.1",
      label: "Initial release",
      date: "March 2026",
      summary: "Core foundation: compose, encryption, multi-user, POP3/IMAP/SMTP",
      items: [
        "POP3 and IMAP support for receiving mail",
        "SMTP for sending email with CC and BCC fields",
        "AES-256 encrypted file-based email and settings storage",
        "Multi-user login with session management",
        "Admin panel for user and system management",
        "Docker, Linux, and Windows deployment support",
        "Full compose window with expand to fullscreen",
        "Inline reply composer embedded in the email view",
        "Reply, Reply All, and Forward with collapsible quoted text",
        "Auto-saving drafts while composing",
        "Rich text formatting: bold, italic, underline, lists, and hyperlinks",
        "HTML email rendering with DOMPurify sanitisation",
      ],
    },
  ];

  return (
    <div className="px-4 py-5 md:p-8 space-y-6">
      {/* Header */}
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-xl bg-[#1a73e8] flex items-center justify-center flex-shrink-0">
          <Mail className="w-6 h-6 text-white" />
        </div>
        <div>
          <h2 className="text-xl font-semibold text-[#202124]">LocalMail</h2>
          <p className="text-xs text-[#5f6368] mt-0.5">Current version: {versions[0].version}</p>
          <p className="text-sm text-[#3c4043] mt-2 leading-relaxed max-w-[560px]">
            A locally-hosted email client, inspired by Gmail, with POP3/IMAP/SMTP support. Emails and saved passwords are encrypted on disk; attachments, saved pictures and other settings are not.
          </p>
        </div>
      </div>

      <Separator />

      {/* Version history */}
      <div>
        <div className="flex items-center gap-2 mb-3">
          <ListChecks className="w-4 h-4 text-[#1a73e8]" />
          <h3 className="text-sm font-semibold text-[#202124]">Version History</h3>
        </div>
        <div className="space-y-2">
          {versions.map(v => {
            const isOpen = openVersions.has(v.version);
            return (
              <div
                key={v.version}
                className={`border rounded-lg overflow-hidden transition-colors ${isOpen ? "border-[#1a73e8]/40 bg-white" : "border-[#e8eaed] bg-[#fafbfd]"}`}
              >
                <button
                  className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-[#f1f3f4] transition-colors"
                  onClick={() => toggleVersion(v.version)}
                  data-testid={`version-toggle-${v.version}`}
                >
                  <span className={`text-xs font-mono font-semibold px-1.5 py-0.5 rounded ${isOpen ? "bg-[#1a73e8] text-white" : "bg-[#e8eaed] text-[#5f6368]"}`}>
                    {v.version}
                  </span>
                  {v.label && (
                    <span className="text-[10px] font-medium bg-[#e6f4ea] text-[#137333] px-1.5 py-0.5 rounded-full">
                      {v.label}
                    </span>
                  )}
                  <span className="text-xs text-[#5f6368] flex-shrink-0">{v.date}</span>
                  <span className="text-xs text-[#3c4043] flex-1 ml-1 truncate">{v.summary}</span>
                  <ChevronDown className={`w-3.5 h-3.5 text-[#5f6368] flex-shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                </button>
                {isOpen && (
                  <div className="px-4 pb-3 border-t border-[#e8eaed]">
                    {v.groups ? (
                      <div className="space-y-4 pt-3">
                        <p className="text-sm text-[#3c4043] leading-relaxed">{v.summary}.</p>
                        {v.groups.map(group => (
                          <div key={group.title}>
                            <h4 className="text-xs font-semibold text-[#202124] mb-1.5">{group.title}</h4>
                            <ChangeList items={group.items} />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="pt-3">
                        <ChangeList items={v.items ?? []} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <Separator />

      {/* Deployment info */}
      <div className="flex items-start gap-3 bg-[#e8f0fe] rounded-lg px-4 py-3">
        <Info className="w-4 h-4 text-[#1a73e8] flex-shrink-0 mt-0.5" />
        <div className="text-xs text-[#202124] space-y-0.5">
          <p className="font-medium">Deployment</p>
          <p className="text-[#5f6368]">LocalMail runs on Linux, Windows, and macOS. A Docker image (<span className="font-mono">jahuuk/localmail-app</span>) is available for containerised deployment with a named volume that keeps your mail and settings.</p>
        </div>
      </div>
    </div>
  );
}
