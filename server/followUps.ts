/** The parts of an email that decide whether it answers another one. */
export interface AnswerableEmail {
  id: string;
  sender: { email: string };
  dateMs: number;
  folder: string;
  refs?: string[];
  sendStatus?: string;
  sentMessageId?: string;
  isAutoReply?: boolean;
}

/**
 * Whether an email settles the reminder on a sent one: a real answer to it, or
 * the user's own follow-up. Out-of-office messages and bounces are not answers.
 */
export function settlesFollowUp(
  sent: AnswerableEmail,
  email: AnswerableEmail,
  threadIds: Map<string, string>,
  ownAddresses: Set<string>,
): boolean {
  if (email.id === sent.id || email.isAutoReply) return false;
  if (email.folder === "drafts" || email.folder === "scheduled") return false;
  const answersIt = !!sent.sentMessageId && !!email.refs?.includes(sent.sentMessageId);
  if (email.folder === "sent") return answersIt && email.sendStatus === "sent";
  const from = email.sender.email.toLowerCase();
  if (answersIt) return from !== sent.sender.email.toLowerCase();
  // Some mail servers replace the id we gave it, so later mail in the conversation counts too
  return email.dateMs >= sent.dateMs && !ownAddresses.has(from) && threadIds.get(email.id) === threadIds.get(sent.id);
}

export function daysFromNow(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString();
}
