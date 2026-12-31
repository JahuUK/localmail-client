import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { EmailRule, InsertEmailRule } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { ReviewList } from "@/components/settings/review-list";

/** Whether a rule is what "Block sender" makes: anything from one sender goes to Spam. */
export function isBlockedSender(rule: EmailRule): boolean {
  return rule.enabled && rule.action === "move" && rule.targetFolder === "spam"
    && rule.conditions.length === 1 && rule.conditions[0].field === "from" && rule.conditions[0].match === "contains";
}

const senderOf = (rule: EmailRule) => rule.conditions[0].value.trim().toLowerCase();

export function BlockedSenders() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const blocked = (useQuery<EmailRule[]>({ queryKey: ["/api/rules"] }).data || []).filter(isBlockedSender);
  // The same sender can have been blocked twice
  const senders = Array.from(new Set(blocked.map(senderOf)));
  const onSettled = () => queryClient.invalidateQueries({ queryKey: ["/api/rules"] });

  const block = useMutation({
    mutationFn: async (sender: string) => {
      const rule: InsertEmailRule = {
        name: `Block ${sender}`, enabled: true, conditionLogic: "all", action: "move", targetFolder: "spam",
        conditions: [{ field: "from", match: "contains", value: sender }],
      };
      await apiRequest("POST", "/api/rules", rule);
    },
    onError: (err: Error) => toast({ title: "Could not block the sender", description: err.message, variant: "destructive" }),
    onSettled,
  });

  const unblock = useMutation({
    mutationFn: async (list: string[]) => {
      for (const rule of blocked.filter(r => list.includes(senderOf(r)))) await apiRequest("DELETE", `/api/rules/${rule.id}`);
    },
    onSuccess: (_data, list) => toast({ title: list.length === 1 ? `${list[0]} is no longer blocked` : `${list.length} senders are no longer blocked` }),
    onError: (err: Error) => toast({ title: "Could not unblock every sender", description: err.message, variant: "destructive" }),
    onSettled,
  });

  const add = (text: string): boolean => {
    const sender = text.toLowerCase();
    // The text is looked for anywhere in the sender, so a short word would block far too much
    if (!/^[^\s@]*@?[^\s@]+\.[^\s@]+$/.test(sender)) {
      toast({ title: "Enter an email address or a domain", description: "For example news@example.com, or example.com for everyone there.", variant: "destructive" });
      return false;
    }
    if (!senders.includes(sender)) block.mutate(sender);
    return true;
  };

  return (
    <ReviewList
      title="Blocked senders"
      noun={["sender", "senders"]}
      items={senders}
      empty="Nobody is blocked. You can also choose Block sender in an email's menu."
      placeholder="name@example.com or example.com"
      addLabel="Block"
      onAdd={add}
      onRemove={(list) => unblock.mutate(list)}
      removeNote="Their new emails will no longer go to Spam. Emails already in Spam stay there."
      testId="blocked-senders"
    />
  );
}
