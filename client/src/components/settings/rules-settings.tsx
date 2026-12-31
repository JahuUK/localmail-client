import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Trash2, Plus, X, RefreshCw, Pencil, Loader2, XCircle, Eye } from "lucide-react";
import type { EmailLabel, CustomFolder, EmailRule, EmailRuleCondition } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { isBlockedSender } from "@/components/settings/blocked-senders";
import { ListSearch, SEARCH_FROM } from "@/components/settings/review-list";
import { ConfirmRemove, SettingsPage } from "@/components/settings/shared";

export function RulesSettings() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const rulesQuery = useQuery<EmailRule[]>({ queryKey: ["/api/rules"] });
  const labelsQuery = useQuery<EmailLabel[]>({ queryKey: ["/api/labels"] });
  const foldersQuery = useQuery<CustomFolder[]>({ queryKey: ["/api/custom-folders"] });
  const blockedCount = (rulesQuery.data || []).filter(isBlockedSender).length;
  const rules = (rulesQuery.data || []).filter(r => !isBlockedSender(r));
  const [search, setSearch] = useState("");
  const query = rules.length < SEARCH_FROM ? "" : search.trim().toLowerCase();
  const shownRules = rules.filter(r => [r.name, ...r.conditions.map(c => c.value)].some(t => t.toLowerCase().includes(query)));
  const labels = labelsQuery.data || [];
  const customFolders = foldersQuery.data || [];

  const SYSTEM_FOLDERS = [
    { id: "inbox", name: "Inbox" },
    { id: "archive", name: "Archive" },
    { id: "spam", name: "Spam" },
    { id: "trash", name: "Trash" },
  ];
  const allFolders = [...SYSTEM_FOLDERS, ...customFolders.map(f => ({ id: `custom:${f.id}`, name: f.name }))];

  const [removingId, setRemovingId] = useState<string | null>(null);
  const removing = rules.find(r => r.id === removingId);
  const [showForm, setShowForm] = useState(false);
  const [editingRule, setEditingRule] = useState<EmailRule | null>(null);
  const [ruleName, setRuleName] = useState("");
  const [conditions, setConditions] = useState<EmailRuleCondition[]>([{ field: "from", match: "contains", value: "" }]);
  const [conditionLogic, setConditionLogic] = useState<"all" | "any">("all");
  const [action, setAction] = useState<"move" | "label" | "star" | "markRead">("move");
  const [targetFolder, setTargetFolder] = useState("inbox");
  const [targetLabel, setTargetLabel] = useState("");

  const resetForm = () => {
    setRuleName(""); setConditions([{ field: "from", match: "contains", value: "" }]); setConditionLogic("all"); setAction("move"); setTargetFolder("inbox"); setTargetLabel(""); setEditingRule(null); setShowForm(false);
  };

  const openEdit = (rule: EmailRule) => {
    setEditingRule(rule);
    setRuleName(rule.name);
    setConditions(rule.conditions);
    setConditionLogic(rule.conditionLogic || "all");
    setAction(rule.action);
    setTargetFolder(rule.targetFolder || "inbox");
    setTargetLabel(rule.targetLabel || "");
    setShowForm(true);
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const body = { name: ruleName, enabled: true, conditions, conditionLogic, action, targetFolder: action === "move" ? targetFolder : undefined, targetLabel: action === "label" ? targetLabel : undefined };
      const res = await apiRequest("POST", "/api/rules", body);
      return res.json();
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/rules"] }); toast({ title: "Rule created" }); resetForm(); },
    onError: (err: Error) => { toast({ title: "Failed to create rule", description: err.message, variant: "destructive" }); },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<EmailRule> }) => {
      const res = await apiRequest("PATCH", `/api/rules/${id}`, updates);
      return res.json();
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/rules"] }); },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/rules/${id}`);
      return res.json();
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/rules"] }); toast({ title: "Rule deleted" }); },
  });

  const runAllMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/rules/run-all");
      return res.json();
    },
    onSuccess: (data: { matched: number; total: number }) => {
      queryClient.invalidateQueries({ predicate: (query) => (query.queryKey[0] as string)?.startsWith("/api/emails") });
      toast({ title: "Rules applied", description: `${data.matched} of ${data.total} emails matched and updated` });
    },
    onError: (err: Error) => {
      toast({ title: "Failed to run rules", description: err.message, variant: "destructive" });
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const body = { name: ruleName, enabled: editingRule?.enabled ?? true, conditions, conditionLogic, action, targetFolder: action === "move" ? targetFolder : undefined, targetLabel: action === "label" ? targetLabel : undefined };
      const res = await apiRequest("PATCH", `/api/rules/${editingRule!.id}`, body);
      return res.json();
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/rules"] }); toast({ title: "Rule updated" }); resetForm(); },
  });

  const addCondition = () => setConditions([...conditions, { field: "from", match: "contains", value: "" }]);
  const removeCondition = (i: number) => setConditions(conditions.filter((_, idx) => idx !== i));
  const updateCondition = (i: number, updates: Partial<EmailRuleCondition>) => setConditions(conditions.map((c, idx) => idx === i ? { ...c, ...updates } : c));

  const canSave = ruleName.trim() && conditions.every(c => c.value.trim()) && (action !== "move" || targetFolder) && (action !== "label" || targetLabel);

  return (
    <SettingsPage
      title="Rules"
      subtitle="Sort incoming emails automatically by sender, subject or recipient. Rules run when new mail is collected."
      action={!showForm && (
        <>
          <Button onClick={() => runAllMutation.mutate()} disabled={runAllMutation.isPending || !rulesQuery.data?.length} variant="outline" className="rounded-full px-4 text-sm" data-testid="button-run-rules">
            {runAllMutation.isPending ? <><Loader2 className="w-4 h-4 mr-1 animate-spin" /> Running...</> : <><RefreshCw className="w-4 h-4 mr-1" /> Run rules now</>}
          </Button>
          <Button onClick={() => setShowForm(true)} className="rounded-full px-4 text-sm" style={{ backgroundColor: "#0b57d0" }} data-testid="button-create-rule">
            <Plus className="w-4 h-4 mr-1" /> New rule
          </Button>
        </>
      )}
    >
      {showForm && (
        <div className="border border-[#dadce0] rounded-lg p-4 space-y-4 bg-[#fafbfd]">
          <h4 className="text-sm font-medium text-[#202124]">{editingRule ? "Edit Rule" : "New Rule"}</h4>
          <div className="space-y-1.5">
            <Label className="text-xs text-[#5f6368]">Rule name</Label>
            <Input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="e.g. Amazon orders to Shopping" data-testid="input-rule-name" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Label className="text-xs text-[#5f6368]">When</Label>
              <select value={conditionLogic} onChange={(e) => setConditionLogic(e.target.value as "all" | "any")} className="text-xs border border-[#dadce0] rounded px-2 py-1">
                <option value="all">ALL conditions match</option>
                <option value="any">ANY condition matches</option>
              </select>
            </div>
            {conditions.map((c, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select value={c.field} onChange={(e) => updateCondition(i, { field: e.target.value as "from" | "subject" | "to" })} className="text-sm border border-[#dadce0] rounded px-2 py-1.5 bg-white" data-testid={`select-rule-field-${i}`}>
                  <option value="from">From</option>
                  <option value="subject">Subject</option>
                  <option value="to">To</option>
                </select>
                <select value={c.match} onChange={(e) => updateCondition(i, { match: e.target.value as "contains" | "equals" | "startsWith" | "endsWith" })} className="text-sm border border-[#dadce0] rounded px-2 py-1.5 bg-white" data-testid={`select-rule-match-${i}`}>
                  <option value="contains">contains</option>
                  <option value="equals">equals</option>
                  <option value="startsWith">starts with</option>
                  <option value="endsWith">ends with</option>
                </select>
                <Input value={c.value} onChange={(e) => updateCondition(i, { value: e.target.value })} placeholder="Value..." className="flex-1 basis-[140px] h-8 text-sm" data-testid={`input-rule-value-${i}`} />
                {conditions.length > 1 && (
                  <button onClick={() => removeCondition(i)} className="p-1 rounded hover:bg-[#f1f3f4] text-[#5f6368]"><X className="h-3.5 w-3.5" /></button>
                )}
              </div>
            ))}
            <button onClick={addCondition} className="text-xs text-[#0b57d0] hover:underline flex items-center gap-1"><Plus className="w-3 h-3" /> Add condition</button>
          </div>

          <div className="space-y-2">
            <Label className="text-xs text-[#5f6368]">Then</Label>
            <div className="flex flex-wrap items-center gap-2">
              <select value={action} onChange={(e) => setAction(e.target.value as "move" | "label" | "star" | "markRead")} className="text-sm border border-[#dadce0] rounded px-2 py-1.5 bg-white" data-testid="select-rule-action">
                <option value="move">Move to folder</option>
                <option value="label">Apply label</option>
                <option value="star">Star it</option>
                <option value="markRead">Mark as read</option>
              </select>
              {action === "move" && (
                <select value={targetFolder} onChange={(e) => setTargetFolder(e.target.value)} className="text-sm border border-[#dadce0] rounded px-2 py-1.5 bg-white" data-testid="select-rule-target-folder">
                  {allFolders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              )}
              {action === "label" && (
                <select value={targetLabel} onChange={(e) => setTargetLabel(e.target.value)} className="text-sm border border-[#dadce0] rounded px-2 py-1.5 bg-white" data-testid="select-rule-target-label">
                  <option value="">Select label...</option>
                  {labels.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              )}
            </div>
          </div>

          <div className="flex gap-2">
            <Button onClick={() => editingRule ? saveMutation.mutate() : createMutation.mutate()} disabled={!canSave} className="rounded-full px-6" style={{ backgroundColor: "#0b57d0" }} data-testid="button-save-rule">
              {editingRule ? "Save Changes" : "Create Rule"}
            </Button>
            <Button onClick={resetForm} variant="outline" className="rounded-full px-4">Cancel</Button>
          </div>
        </div>
      )}

      {blockedCount > 0 && (
        <p className="text-xs text-[#5f6368]" data-testid="text-blocked-elsewhere">
          {blockedCount === 1 ? "1 blocked sender is" : `${blockedCount} blocked senders are`} listed under Trash &amp; spam instead.
        </p>
      )}
      {rules.length >= SEARCH_FROM && <ListSearch value={search} onChange={setSearch} label={`Search ${rules.length} rules`} testId="input-rule-search" />}

      <div className="space-y-2">
        {shownRules.map(rule => (
          <div key={rule.id} className="flex items-center justify-between p-3 border border-[#dadce0] rounded-lg bg-white">
            <div className="flex-1 min-w-0 break-words">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-[#202124]">{rule.name}</span>
                <span className={`text-xs px-1.5 py-0.5 rounded ${rule.enabled ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"}`}>
                  {rule.enabled ? "Active" : "Disabled"}
                </span>
              </div>
              <div className="text-xs text-[#5f6368] mt-0.5">
                {rule.conditions.map((c, i) => (
                  <span key={i}>
                    {i > 0 && <span className="mx-1 text-[#9aa0a6]">{rule.conditionLogic === "all" ? "AND" : "OR"}</span>}
                    <span className="font-medium">{c.field}</span> {c.match} "<span className="text-[#1a73e8]">{c.value}</span>"
                  </span>
                ))}
                <span className="mx-1">&rarr;</span>
                <span className="font-medium">
                  {rule.action === "move" && `Move to ${allFolders.find(f => f.id === rule.targetFolder)?.name || rule.targetFolder}`}
                  {rule.action === "label" && `Label: ${labels.find(l => l.id === rule.targetLabel)?.name || rule.targetLabel}`}
                  {rule.action === "star" && "Star"}
                  {rule.action === "markRead" && "Mark as read"}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => updateMutation.mutate({ id: rule.id, updates: { enabled: !rule.enabled } })} className="p-1.5 rounded hover:bg-[#f1f3f4] text-[#5f6368] transition-colors" title={rule.enabled ? "Disable" : "Enable"}>
                {rule.enabled ? <Eye className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
              </button>
              <button onClick={() => openEdit(rule)} className="p-2 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Edit" aria-label="Edit"><Pencil className="h-3.5 w-3.5" /></button>
              <button onClick={() => setRemovingId(rule.id)} className="p-2 rounded hover:bg-[#f1f3f4] text-[#5f6368] hover:text-red-500" title="Delete" aria-label="Delete" data-testid={`button-delete-rule-${rule.id}`}><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          </div>
        ))}
        {rules.length > 0 && shownRules.length === 0 && <p className="text-sm text-[#5f6368] py-4 text-center">No rules match "{search.trim()}"</p>}
        {rules.length === 0 && !showForm && (
          <p className="text-sm text-[#5f6368] py-4 text-center">No rules yet. Create one to automatically sort your incoming emails.</p>
        )}
      </div>

      <ConfirmRemove
        title={removing ? `Delete the rule "${removing.name}"?` : null}
        description="Emails it has already sorted stay where they are."
        action="Delete rule"
        onConfirm={() => { if (removing) deleteMutation.mutate(removing.id); }}
        onClose={() => setRemovingId(null)}
      />
    </SettingsPage>
  );
}
