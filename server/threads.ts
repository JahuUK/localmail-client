/** The parts of an email that decide which conversation it belongs to. */
export interface ThreadableEmail {
  id: string;
  subject: string;
  sender: { email: string };
  to: { email: string }[];
  dateMs: number;
  folder: string;
  messageId?: string;
  sentMessageId?: string;
  inReplyTo?: string;
  /** Message ids from the In-Reply-To and References headers */
  refs?: string[];
  sendStatus?: string;
}

const FALLBACK_WINDOW_MS = 90 * 24 * 3_600_000;
const REPLY_PREFIX = /^\s*(?:re|fwd?|aw|wg|sv|vs|antw|tr|rv)(?:\[\d+\])?\s*:\s*/i;
const TAG_PREFIX = /^\s*\[[^\]]*\]\s*/;

export function parseMessageIds(...headers: (string | undefined)[]): string[] | undefined {
  const ids = headers.flatMap(header => header?.match(/<[^<>\s]+>/g) || []);
  return ids.length > 0 ? Array.from(new Set(ids)).slice(-50) : undefined;
}

function stripPrefixes(subject: string, prefixes: RegExp[]): string {
  let rest = subject.slice(0, 500);
  for (;;) {
    const match = prefixes.map(p => p.exec(rest)).find(Boolean);
    if (!match) return rest.trim().toLowerCase();
    rest = rest.slice(match[0].length);
  }
}

/**
 * Works out which conversation each email belongs to, as a map from email id to
 * a conversation id.
 *
 * Emails belong together when their headers say one answers the other and the
 * subject is still the same. Mail stored before those headers were kept has
 * none, and sent mail is stored without its message id. Where that leaves a
 * "Re:" without a link, it joins the latest earlier email with the same subject
 * and somebody in common. The same subject alone is never enough.
 */
export function groupIntoThreads(emails: ThreadableEmail[], ownAddresses: string[]): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    let root = key;
    while (parent.has(root)) root = parent.get(root)!;
    while (key !== root) {
      const next = parent.get(key)!;
      parent.set(key, root);
      key = next;
    }
    return root;
  };
  const join = (a: string, b: string) => {
    const rootA = find(a), rootB = find(b);
    if (rootA !== rootB) parent.set(rootA, rootB);
  };

  // Unsent mail is always listed by itself, so that nothing done to a
  // conversation can delete a draft or stop a scheduled message. The same goes
  // for a reply that is still waiting to be sent or retried.
  const groupable = emails
    .filter(e => e.folder !== "drafts" && e.folder !== "scheduled" && e.sendStatus !== "sending")
    .sort((a, b) => a.dateMs - b.dateMs);

  const own = new Set(ownAddresses.map(a => a.toLowerCase()));
  const othersIn = (email: ThreadableEmail) => new Set(
    [email.sender, ...(email.to || [])].map(p => (p?.email || "").toLowerCase()).filter(a => a && !own.has(a)),
  );
  const bySubject = new Map<string, { email: ThreadableEmail; others: Set<string> }[]>();

  for (const email of groupable) {
    const subject = email.subject || "";
    // Mailing lists and mail filters add tags such as [EXTERNAL] along the way
    const linkSubject = stripPrefixes(subject, [REPLY_PREFIX, TAG_PREFIX]);
    for (const messageId of [email.messageId, email.sentMessageId, ...(email.refs || [])]) {
      if (messageId) join(email.id, `${messageId}\n${linkSubject}`);
    }

    const plainSubject = stripPrefixes(subject, [REPLY_PREFIX]);
    if (!plainSubject || plainSubject === "(no subject)") continue;
    const others = othersIn(email);
    const earlier = bySubject.get(plainSubject) || [];
    if (REPLY_PREFIX.test(subject)) {
      for (let i = earlier.length - 1; i >= 0 && email.dateMs - earlier[i].email.dateMs <= FALLBACK_WINDOW_MS; i--) {
        const candidate = earlier[i];
        if (email.refs && candidate.email.messageId) continue; // the headers would have said so
        const shared = others.size === 0 ? candidate.others.size === 0 : Array.from(others).some(a => candidate.others.has(a));
        if (shared) {
          join(email.id, candidate.email.id);
          break;
        }
      }
    }
    earlier.push({ email, others });
    bySubject.set(plainSubject, earlier);
  }

  return new Map(emails.map(e => [e.id, find(e.id)]));
}

/** When the user last replied to each email, as a map from its message id to a time in milliseconds. */
export function findReplies(emails: ThreadableEmail[], ownAddresses: string[]): Map<string, number> {
  const own = new Set(ownAddresses.map(a => a.toLowerCase()));
  const replies = new Map<string, number>();
  for (const email of emails) {
    if (!email.inReplyTo || email.folder === "drafts" || email.folder === "scheduled") continue;
    if (email.sendStatus === "sending" || email.sendStatus === "failed") continue;
    if (email.folder !== "sent" && !own.has((email.sender?.email || "").toLowerCase())) continue;
    for (const messageId of parseMessageIds(email.inReplyTo) || []) {
      replies.set(messageId, Math.max(email.dateMs, replies.get(messageId) || 0));
    }
  }
  return replies;
}
