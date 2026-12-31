import type { ComposeEmail, Email } from "@shared/schema";
import { toast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "./queryClient";

export const NO_ACCOUNT_TOAST = {
  title: "Choose an account to send from",
  description: "Pick one in the From field. Nothing was sent.",
  variant: "destructive" as const,
};

async function post(url: string, body: unknown, unreachable: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(unreachable);
  }
  if (!res.ok) {
    const error = await res.json().catch(() => null);
    throw new Error(error?.message || `The server answered with an error (${res.status})`);
  }
  return res;
}

/** undoSeconds: how long the server waits before it sends the email. */
export type SubmittedEmail = Email & { undoSeconds: number };

/** Hands an email to the server to send or schedule. Throws with a readable message if it is refused. */
export async function submitEmail(email: ComposeEmail): Promise<SubmittedEmail> {
  const res = await post("/api/emails/compose", email, "LocalMail could not be reached. Check Sent before you try again.");
  queryClient.invalidateQueries();
  return res.json();
}

/** Fired with the id of an email that was taken back and is now a draft. */
export const SEND_UNDONE_EVENT = "send-undone";

/** Emails that were taken back, here or from the message itself, and need no more following. */
const undoneIds = new Set<string>();

/** Takes an email back before it is sent, and opens it again. Answers false if that failed. */
export async function undoSend(emailId: string): Promise<boolean> {
  try {
    await post(`/api/emails/${emailId}/undo-send`, {}, "LocalMail could not be reached, so the message may still be sent.");
  } catch (err: any) {
    toast({ title: "Could not undo", description: err.message, variant: "destructive" });
    return false;
  }
  undoneIds.add(emailId);
  queryClient.invalidateQueries();
  window.dispatchEvent(new CustomEvent(SEND_UNDONE_EVENT, { detail: emailId }));
  return true;
}

const POLL_MS = 1000;
const MAX_POLLS = 150;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Which call is following each email, so that sending one early doesn't report it twice. */
const followers = new Map<string, symbol>();

/**
 * Follows an email that is being sent, and says "Message sent" only once the
 * mail server took it. Until undoSeconds have passed, UndoSendStrip shows it.
 */
export async function reportSendResult(emailId: string, undoSeconds = 0): Promise<void> {
  const me = Symbol();
  followers.set(emailId, me);
  const isOver = () => undoneIds.has(emailId) || followers.get(emailId) !== me;

  if (undoSeconds > 0) {
    const endsAt = Date.now() + undoSeconds * 1000;
    while (Date.now() < endsAt && !isOver()) await wait(250);
    if (isOver()) return;
  } else {
    queryClient.invalidateQueries();
  }
  const progress = toast({ title: "Sending message..." });

  for (let i = 0; i < MAX_POLLS; i++) {
    await wait(POLL_MS);
    if (isOver()) break;
    let email: Email;
    try {
      email = await (await apiRequest("GET", `/api/emails/${emailId}`)).json();
    } catch (err: any) {
      if (undoneIds.has(emailId) || err.message.startsWith("404")) break; // taken back or deleted
      continue;
    }
    const retrying = email.nextSendAt && email.sendError;
    if (email.sendStatus === "sending" && !retrying) continue;

    progress.dismiss();
    if (email.sendStatus === "sent") {
      toast({ title: "Message sent" });
    } else if (email.sendStatus) {
      const next = email.nextSendAt ? "LocalMail will keep trying." : "Open it in Sent to retry.";
      toast({ title: "Not sent yet", description: `${email.sendError}. ${next}`, variant: "destructive" });
    }
    break;
  }
  queryClient.invalidateQueries();
}
