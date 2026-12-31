import type { ComposeEmail, Email } from "@shared/schema";
import { toast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "./queryClient";

export const NO_ACCOUNT_TOAST = {
  title: "Choose an account to send from",
  description: "Pick one in the From field. Nothing was sent.",
  variant: "destructive" as const,
};

/** Hands an email to the server to send or schedule. Throws with a readable message if it is refused. */
export async function submitEmail(email: ComposeEmail): Promise<Email> {
  let res: Response;
  try {
    res = await fetch("/api/emails/compose", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(email),
    });
  } catch {
    throw new Error("LocalMail could not be reached. Check Sent before you try again.");
  }
  if (!res.ok) {
    const error = await res.json().catch(() => null);
    throw new Error(error?.message || `The server answered with an error (${res.status})`);
  }
  queryClient.invalidateQueries();
  return res.json();
}

const POLL_MS = 1000;
const MAX_POLLS = 150;

/** Follows an email that is being sent, and says "Message sent" only once the mail server took it. */
export async function reportSendResult(emailId: string): Promise<void> {
  const progress = toast({ title: "Sending message..." });
  for (let i = 0; i < MAX_POLLS; i++) {
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
    let email: Email;
    try {
      email = await (await apiRequest("GET", `/api/emails/${emailId}`)).json();
    } catch {
      continue;
    }
    if (email.sendStatus === "sending" && !email.nextSendAt) continue;

    progress.dismiss();
    if (email.sendStatus === "sent") {
      toast({ title: "Message sent" });
    } else {
      const next = email.nextSendAt ? "LocalMail will keep trying." : "Open it in Sent to retry.";
      toast({ title: "Not sent yet", description: `${email.sendError}. ${next}`, variant: "destructive" });
    }
    break;
  }
  queryClient.invalidateQueries();
}
