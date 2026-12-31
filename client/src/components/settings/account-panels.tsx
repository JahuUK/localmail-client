import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { AlertCircle, ArrowLeft, Plus, Trash2, RefreshCw, Mail, Pencil, CheckCircle, Loader2, XCircle } from "lucide-react";
import { format } from "date-fns";
import type { MailAccount } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useToast } from "@/hooks/use-toast";
import { ConfirmRemove, SettingsPage } from "@/components/settings/shared";
import { explainProblem, useCollectionProblems } from "@/lib/collection";

function TestResultBadge({ result }: { result: { success: boolean; message: string } | null }) {
  if (!result) return null;
  return (
    <div className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs mt-2 ${
      result.success ? "bg-green-50 text-green-700 border border-green-200" : "bg-red-50 text-red-700 border border-red-200"
    }`}>
      {result.success ? <CheckCircle className="h-3.5 w-3.5 flex-shrink-0" /> : <XCircle className="h-3.5 w-3.5 flex-shrink-0" />}
      <span>{result.message}</span>
    </div>
  );
}

export function AccountsPanel() {
  const [adding, setAdding] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  useBackToClose(adding, () => setAdding(false));

  const [testingAccountIds, setTestingAccountIds] = useState<Set<string>>(new Set());
  const [accountTestResults, setAccountTestResults] = useState<Map<string, { success: boolean; message: string }>>(new Map());

  const queryClient = useQueryClient();
  const { toast } = useToast();

  const testSavedAccount = async (account: MailAccount) => {
    setTestingAccountIds(prev => { const s = new Set(Array.from(prev)); s.add(account.id); return s; });
    setAccountTestResults(prev => { const m = new Map(Array.from(prev)); m.delete(account.id); return m; });
    try {
      const res = await apiRequest("POST", `/api/accounts/${account.id}/test`, {});
      const data = await res.json();
      const incoming = data.incoming as { success: boolean; message: string };
      const smtp = data.smtp as { success: boolean; message: string } | undefined;
      const overallSuccess = incoming.success && (smtp ? smtp.success : true);
      const smtpPart = smtp ? ` · SMTP: ${smtp.success ? "OK" : smtp.message}` : "";
      setAccountTestResults(prev => {
        const m = new Map(Array.from(prev));
        m.set(account.id, { success: overallSuccess, message: `${incoming.success ? "OK" : incoming.message}${smtpPart}` });
        return m;
      });
    } catch (e: any) {
      setAccountTestResults(prev => { const m = new Map(Array.from(prev)); m.set(account.id, { success: false, message: e.message || "Connection failed" }); return m; });
    } finally {
      setTestingAccountIds(prev => { const s = new Set(Array.from(prev)); s.delete(account.id); return s; });
    }
  };

  const accountsQuery = useQuery<MailAccount[]>({
    queryKey: ["/api/accounts"],
    refetchInterval: 30000,
  });

  const accounts = accountsQuery.data || [];
  const removing = accounts.find(a => a.id === removingId);

  const problems = useCollectionProblems();

  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{
    name: string; email: string; protocol: "pop3" | "imap"; host: string; port: string;
    username: string; password: string; tls: boolean; deleteOnFetch: boolean;
    smtpHost: string; smtpPort: string; smtpTls: boolean;
  }>({ name: "", email: "", protocol: "pop3", host: "", port: "995", username: "", password: "", tls: true, deleteOnFetch: false, smtpHost: "", smtpPort: "587", smtpTls: true });
  const [editIncomingTestResult, setEditIncomingTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [editSmtpTestResult, setEditSmtpTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [editTestingIncoming, setEditTestingIncoming] = useState(false);
  const [editTestingSmtp, setEditTestingSmtp] = useState(false);

  const startEditing = (account: MailAccount) => {
    setEditingAccountId(account.id);
    setEditForm({
      name: account.name, email: account.email, protocol: (account.protocol as "pop3" | "imap") || "pop3",
      host: account.host, port: String(account.port), username: account.username, password: "",
      tls: account.tls !== false, deleteOnFetch: account.deleteOnFetch || false,
      smtpHost: account.smtpHost || "", smtpPort: String(account.smtpPort || 587), smtpTls: account.smtpTls !== false,
    });
    setEditIncomingTestResult(null);
    setEditSmtpTestResult(null);
  };

  const saveEdit = async () => {
    if (!editingAccountId) return;
    const updates: any = {
      name: editForm.name, email: editForm.email, protocol: editForm.protocol,
      host: editForm.host, port: parseInt(editForm.port), username: editForm.username,
      tls: editForm.tls, deleteOnFetch: editForm.protocol === "pop3" ? editForm.deleteOnFetch : undefined,
      smtpHost: editForm.smtpHost || undefined, smtpPort: editForm.smtpPort ? parseInt(editForm.smtpPort) : undefined,
      smtpTls: editForm.smtpTls,
    };
    if (editForm.password) updates.password = editForm.password;
    updateAccountMutation.mutate({ id: editingAccountId, updates }, {
      onSuccess: () => {
        toast({ title: "Account updated" });
        setEditingAccountId(null);
      },
    });
  };

  const testEditIncoming = async () => {
    setEditTestingIncoming(true);
    setEditIncomingTestResult(null);
    try {
      const res = await apiRequest("POST", "/api/accounts/test-incoming", {
        protocol: editForm.protocol, host: editForm.host, port: parseInt(editForm.port),
        username: editForm.username, password: editForm.password, tls: editForm.tls,
      });
      const data = await res.json();
      setEditIncomingTestResult(data);
    } catch (err: any) {
      setEditIncomingTestResult({ success: false, message: err.message });
    } finally {
      setEditTestingIncoming(false);
    }
  };

  const testEditSmtp = async () => {
    setEditTestingSmtp(true);
    setEditSmtpTestResult(null);
    try {
      const res = await apiRequest("POST", "/api/accounts/test-smtp", {
        host: editForm.smtpHost, port: parseInt(editForm.smtpPort),
        username: editForm.username, password: editForm.password, tls: editForm.smtpTls,
      });
      const data = await res.json();
      setEditSmtpTestResult(data);
    } catch (err: any) {
      setEditSmtpTestResult({ success: false, message: err.message });
    } finally {
      setEditTestingSmtp(false);
    }
  };

  const [fetchingAccounts, setFetchingAccounts] = useState<Set<string>>(new Set());

  const fetchAccount = async (id: string) => {
    setFetchingAccounts(prev => new Set(prev).add(id));
    try {
      const res = await apiRequest("POST", `/api/accounts/${id}/fetch`);
      const { jobId } = await res.json();
      await new Promise<void>((resolve) => {
        const poll = setInterval(async () => {
          try {
            const statusRes = await apiRequest("GET", `/api/jobs/${jobId}`);
            const job = await statusRes.json();
            if (job.status === "done") {
              clearInterval(poll);
              queryClient.invalidateQueries();
              toast({ title: job.message || "Emails fetched" });
              resolve();
            } else if (job.status === "error") {
              clearInterval(poll);
              queryClient.invalidateQueries({ queryKey: ["/api/accounts/problems"] });
              toast({ title: "Fetch failed", description: job.message, variant: "destructive" });
              resolve();
            }
          } catch {
            clearInterval(poll);
            resolve();
          }
        }, 750);
      });
    } catch (err: any) {
      toast({ title: "Fetch failed", description: err.message, variant: "destructive" });
    } finally {
      setFetchingAccounts(prev => { const next = new Set(prev); next.delete(id); return next; });
    }
  };

  const fetchAllAccounts = async () => {
    if (accounts.length === 0) return;
    await Promise.all(accounts.map(a => fetchAccount(a.id)));
  };

  const updateAccountMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<MailAccount> }) => {
      const res = await apiRequest("PATCH", `/api/accounts/${id}`, updates);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/accounts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/accounts/problems"] });
    },
    onError: (err: Error) => {
      toast({ title: "Failed to update account", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/accounts/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/accounts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/accounts/problems"] });
      toast({ title: "Account removed" });
    },
  });

  if (adding) return <AddAccount onClose={() => setAdding(false)} />;

  return (
    <SettingsPage
      title="Accounts"
      subtitle="The email accounts LocalMail collects from and sends with"
      action={
        <>
          {accounts.length > 0 && (
            <Button variant="outline" size="sm" onClick={fetchAllAccounts} disabled={fetchingAccounts.size > 0} data-testid="button-fetch-all">
              <RefreshCw className={`h-3 w-3 mr-1 ${fetchingAccounts.size > 0 ? "animate-spin" : ""}`} /> Fetch all
            </Button>
          )}
          <Button size="sm" onClick={() => setAdding(true)} className="bg-[#0b57d0] hover:bg-[#0842a0] text-white" data-testid="button-show-add-account">
            <Plus className="h-3 w-3 mr-1" /> Add account
          </Button>
        </>
      }
    >
      {accounts.length > 0 && (
        <div className="space-y-3">
          {accounts.map(account => (
            <div key={account.id} className="p-3 border border-[#dadce0] rounded-lg bg-white space-y-2">
              {editingAccountId === account.id ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h5 className="text-sm font-medium text-[#202124]">Edit Account</h5>
                    <Button variant="ghost" size="sm" onClick={() => setEditingAccountId(null)} data-testid="button-cancel-edit">Cancel</Button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-[#5f6368]">Display Name</Label>
                      <Input value={editForm.name} onChange={(e) => setEditForm(f => ({ ...f, name: e.target.value }))} data-testid="input-edit-name" />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-[#5f6368]">Email Address</Label>
                      <Input value={editForm.email} onChange={(e) => setEditForm(f => ({ ...f, email: e.target.value }))} data-testid="input-edit-email" />
                    </div>
                  </div>

                  <div className="border border-[#dadce0] rounded-lg p-3 space-y-3 bg-[#fafbfd]">
                    <div className="flex items-center justify-between">
                      <h5 className="text-xs font-medium text-[#202124]">Incoming Mail Server</h5>
                      <div className="flex rounded-full border border-[#dadce0] overflow-hidden">
                        <button onClick={() => setEditForm(f => ({ ...f, protocol: "pop3", port: "995" }))}
                          className={`px-2.5 py-0.5 text-xs font-medium transition-colors ${editForm.protocol === "pop3" ? "bg-[#0b57d0] text-white" : "text-[#5f6368] hover:bg-[#e8eaed]"}`}
                          data-testid="button-edit-protocol-pop3">POP3</button>
                        <button onClick={() => setEditForm(f => ({ ...f, protocol: "imap", port: "993" }))}
                          className={`px-2.5 py-0.5 text-xs font-medium transition-colors ${editForm.protocol === "imap" ? "bg-[#0b57d0] text-white" : "text-[#5f6368] hover:bg-[#e8eaed]"}`}
                          data-testid="button-edit-protocol-imap">IMAP</button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2 space-y-1.5">
                        <Label className="text-xs text-[#5f6368]">{editForm.protocol === "pop3" ? "POP3" : "IMAP"} Host</Label>
                        <Input value={editForm.host} onChange={(e) => { setEditForm(f => ({ ...f, host: e.target.value })); setEditIncomingTestResult(null); }} data-testid="input-edit-host" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-[#5f6368]">Port</Label>
                        <Input value={editForm.port} onChange={(e) => { setEditForm(f => ({ ...f, port: e.target.value })); setEditIncomingTestResult(null); }} data-testid="input-edit-port" />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs text-[#5f6368]">Username</Label>
                        <Input value={editForm.username} onChange={(e) => { setEditForm(f => ({ ...f, username: e.target.value })); setEditIncomingTestResult(null); setEditSmtpTestResult(null); }} autoComplete="off" data-testid="input-edit-username" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-[#5f6368]">Password</Label>
                        <Input type="password" value={editForm.password} onChange={(e) => { setEditForm(f => ({ ...f, password: e.target.value })); setEditIncomingTestResult(null); setEditSmtpTestResult(null); }} placeholder="Leave blank to keep current" autoComplete="new-password" data-testid="input-edit-password" />
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input type="checkbox" checked={editForm.tls} onChange={(e) => setEditForm(f => ({ ...f, tls: e.target.checked }))} id={`edit-tls-${account.id}`} className="accent-[#1a73e8]" />
                      <Label htmlFor={`edit-tls-${account.id}`} className="text-xs text-[#5f6368]">Use TLS/SSL encryption</Label>
                    </div>
                    {editForm.protocol === "pop3" && (
                      <div className="flex items-center gap-2">
                        <input type="checkbox" checked={editForm.deleteOnFetch} onChange={(e) => setEditForm(f => ({ ...f, deleteOnFetch: e.target.checked }))} id={`edit-delete-${account.id}`} className="accent-[#1a73e8]" />
                        <Label htmlFor={`edit-delete-${account.id}`} className="text-xs text-[#5f6368]">Delete from server after fetch</Label>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" onClick={testEditIncoming}
                        disabled={editTestingIncoming || !editForm.host || !editForm.port || !editForm.username || !editForm.password}
                        data-testid="button-test-edit-incoming">
                        {editTestingIncoming ? <><RefreshCw className="h-3 w-3 mr-1 animate-spin" /> Testing...</> : "Test Incoming"}
                      </Button>
                      {editIncomingTestResult && (
                        <span className={`text-xs ${editIncomingTestResult.success ? "text-green-600" : "text-red-600"}`}>
                          {editIncomingTestResult.success ? "Connected" : editIncomingTestResult.message}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="border border-[#dadce0] rounded-lg p-3 space-y-3 bg-[#fafbfd]">
                    <h5 className="text-xs font-medium text-[#202124]">Outgoing Mail Server (SMTP)</h5>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2 space-y-1.5">
                        <Label className="text-xs text-[#5f6368]">SMTP Host</Label>
                        <Input value={editForm.smtpHost} onChange={(e) => { setEditForm(f => ({ ...f, smtpHost: e.target.value })); setEditSmtpTestResult(null); }} data-testid="input-edit-smtp-host" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-[#5f6368]">Port</Label>
                        <Input value={editForm.smtpPort} onChange={(e) => { setEditForm(f => ({ ...f, smtpPort: e.target.value })); setEditSmtpTestResult(null); }} data-testid="input-edit-smtp-port" />
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input type="checkbox" checked={editForm.smtpTls} onChange={(e) => setEditForm(f => ({ ...f, smtpTls: e.target.checked }))} id={`edit-smtp-tls-${account.id}`} className="accent-[#1a73e8]" />
                      <Label htmlFor={`edit-smtp-tls-${account.id}`} className="text-xs text-[#5f6368]">Use TLS/SSL</Label>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" onClick={testEditSmtp}
                        disabled={editTestingSmtp || !editForm.smtpHost || !editForm.smtpPort || !editForm.username || !editForm.password}
                        data-testid="button-test-edit-smtp">
                        {editTestingSmtp ? <><RefreshCw className="h-3 w-3 mr-1 animate-spin" /> Testing...</> : "Test SMTP"}
                      </Button>
                      {editSmtpTestResult && (
                        <span className={`text-xs ${editSmtpTestResult.success ? "text-green-600" : "text-red-600"}`}>
                          {editSmtpTestResult.success ? "Connected" : editSmtpTestResult.message}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <Button variant="outline" size="sm" onClick={() => setEditingAccountId(null)} data-testid="button-edit-cancel">Cancel</Button>
                    <Button size="sm" onClick={saveEdit} className="bg-[#0b57d0] hover:bg-[#0842a0] text-white" data-testid="button-edit-save">Save Changes</Button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Account header: name/email + delete icon */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-sm text-[#202124]">{account.name}</div>
                      <div className="text-xs text-[#5f6368] break-all">{account.email}</div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 flex-shrink-0 text-red-400 hover:text-red-600 hover:bg-red-50"
                      onClick={() => setRemovingId(account.id)}
                      aria-label={`Remove ${account.name}`}
                      data-testid={`button-delete-account-${account.id}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  {/* Server info */}
                  <div className="text-xs text-[#5f6368] leading-relaxed">
                    <span>{account.host}:{account.port} ({(account.protocol || "pop3").toUpperCase()}{account.tls ? "/TLS" : ""})</span>
                    {account.smtpHost && <span className="block sm:inline sm:before:content-['·'] sm:before:mx-1">SMTP: {account.smtpHost}:{account.smtpPort}</span>}
                  </div>
                  {(account.protocol || "pop3") === "pop3" && (
                    <div className="text-xs text-[#9aa0a6]">
                      {account.deleteOnFetch ? "Delete from server after fetch" : "Keep messages on server"}
                    </div>
                  )}
                  {account.lastFetched && (
                    <div className="text-xs text-[#9aa0a6]">Last fetched: {format(new Date(account.lastFetched), "MMM d, h:mm a")}</div>
                  )}
                  {problems.filter(p => p.accountId === account.id).map(problem => (
                    <div key={problem.accountId} className="flex items-start gap-2 px-3 py-2 rounded-lg text-xs bg-[#fce8e6] border border-[#f5c6c2] text-[#c5221f]" data-testid={`account-problem-${account.id}`}>
                      <AlertCircle className="h-3.5 w-3.5 flex-shrink-0 mt-px" />
                      <span className="min-w-0 break-words">Not collecting mail. {explainProblem(problem)}</span>
                    </div>
                  ))}
                  {/* Action buttons row */}
                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => startEditing(account)}
                      data-testid={`button-edit-${account.id}`}
                    >
                      <Pencil className="h-3 w-3 mr-1" /> Edit
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => fetchAccount(account.id)}
                      disabled={fetchingAccounts.has(account.id)}
                      data-testid={`button-fetch-${account.id}`}
                    >
                      <RefreshCw className={`h-3 w-3 mr-1 ${fetchingAccounts.has(account.id) ? "animate-spin" : ""}`} /> Fetch
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => testSavedAccount(account)}
                      disabled={testingAccountIds.has(account.id)}
                      data-testid={`button-test-account-${account.id}`}
                    >
                      {testingAccountIds.has(account.id) ? (
                        <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                      ) : (
                        <CheckCircle className="h-3 w-3 mr-1" />
                      )}
                      Test
                    </Button>
                  </div>

                  <div className="border-t border-[#e8eaed] pt-2 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-[#5f6368]">Auto-fetch:</span>
                        <button
                          onClick={() => updateAccountMutation.mutate({
                            id: account.id,
                            updates: { autoFetchEnabled: !(account.autoFetchEnabled !== false) }
                          })}
                          className={`w-8 h-5 rounded-full transition-colors relative ${
                            account.autoFetchEnabled !== false ? "bg-[#0b57d0]" : "bg-[#dadce0]"
                          }`}
                          data-testid={`toggle-auto-fetch-${account.id}`}
                        >
                          <div className={`w-3.5 h-3.5 bg-white rounded-full absolute top-[3px] transition-all ${
                            account.autoFetchEnabled !== false ? "left-[14px]" : "left-[3px]"
                          }`} />
                        </button>
                      </div>
                      {account.autoFetchEnabled !== false && (
                        <div className="flex items-center gap-1">
                          <span className="text-xs text-[#5f6368]">every</span>
                          <select
                            value={account.autoFetchInterval || 30}
                            onChange={(e) => updateAccountMutation.mutate({
                              id: account.id,
                              updates: { autoFetchInterval: parseInt(e.target.value) }
                            })}
                            className="text-xs border border-[#dadce0] rounded px-1.5 py-0.5 bg-white"
                            data-testid={`select-fetch-interval-${account.id}`}
                          >
                            <option value="5">5 min</option>
                            <option value="10">10 min</option>
                            <option value="15">15 min</option>
                            <option value="30">30 min</option>
                            <option value="60">60 min</option>
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                  {accountTestResults.has(account.id) && (
                    <TestResultBadge result={accountTestResults.get(account.id)!} />
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {accountsQuery.data?.length === 0 && (
        <div className="text-center py-12 text-[#5f6368]">
          <Mail className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p className="text-sm font-medium">No accounts yet</p>
          <p className="text-xs mt-1">Choose "Add account" above to connect your first one.</p>
        </div>
      )}

      <ConfirmRemove
        title={removing ? `Remove ${removing.name}?` : null}
        description={`LocalMail will stop collecting and sending mail for ${removing?.email} and forget its password. Emails already collected are kept.`}
        action="Remove account"
        onConfirm={() => { if (removing) deleteMutation.mutate(removing.id); }}
        onClose={() => setRemovingId(null)}
      />
    </SettingsPage>
  );
}

function AddAccount({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [incomingProtocol, setIncomingProtocol] = useState<"pop3" | "imap">("pop3");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("995");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [tls, setTls] = useState(true);
  const [deleteOnFetch, setDeleteOnFetch] = useState(false);
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("587");
  const [smtpTls, setSmtpTls] = useState(true);
  const [incomingTestResult, setIncomingTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [smtpTestResult, setSmtpTestResult] = useState<{ success: boolean; message: string } | null>(null);

  const queryClient = useQueryClient();
  const { toast } = useToast();

  const addMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/accounts", {
        name, email, protocol: incomingProtocol, host, port: parseInt(port), username, password, tls,
        deleteOnFetch: incomingProtocol === "pop3" ? deleteOnFetch : undefined,
        smtpHost: smtpHost || undefined,
        smtpPort: smtpPort ? parseInt(smtpPort) : undefined,
        smtpTls,
        autoFetchEnabled: true,
        autoFetchInterval: 30,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/accounts"] });
      toast({ title: "Account added successfully" });
      onClose();
    },
    onError: (err: Error) => {
      toast({ title: "Failed to add account", description: err.message, variant: "destructive" });
    },
  });

  const testIncomingMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/accounts/test-incoming", {
        protocol: incomingProtocol, host, port: parseInt(port), username, password, tls,
      });
      return res.json();
    },
    onSuccess: (data: { success: boolean; message: string }) => setIncomingTestResult(data),
    onError: (err: Error) => setIncomingTestResult({ success: false, message: err.message }),
  });

  const testSmtpMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/accounts/test-smtp", {
        host: smtpHost, port: parseInt(smtpPort), username, password, tls: smtpTls,
      });
      return res.json();
    },
    onSuccess: (data: { success: boolean; message: string }) => setSmtpTestResult(data),
    onError: (err: Error) => setSmtpTestResult({ success: false, message: err.message }),
  });

  const handleProtocolChange = (protocol: "pop3" | "imap") => {
    setIncomingProtocol(protocol);
    if (protocol === "pop3") setPort("995");
    else setPort("993");
    setIncomingTestResult(null);
  };

  const canTestIncoming = host && port && username && password;
  const canTestSmtp = smtpHost && smtpPort && username && password;

  return (
    <SettingsPage
      title="Add account"
      subtitle="Use POP3 or IMAP for incoming mail, and SMTP for sending"
      action={<Button variant="outline" size="sm" onClick={onClose} data-testid="button-cancel-add-account"><ArrowLeft className="h-3 w-3 mr-1" /> All accounts</Button>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs text-[#5f6368]">Display Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Work Gmail" data-testid="input-account-name" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-[#5f6368]">Email Address</Label>
            <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@example.com" data-testid="input-account-email" />
          </div>
        </div>

        {/* Incoming mail */}
        <div className="border border-[#dadce0] rounded-lg p-4 space-y-3 bg-[#fafbfd]">
          <div className="flex items-center justify-between">
            <h5 className="text-sm font-medium text-[#202124]">Incoming Mail Server</h5>
            <div className="flex rounded-full border border-[#dadce0] overflow-hidden">
              <button
                onClick={() => handleProtocolChange("pop3")}
                className={`px-3 py-1 text-xs font-medium transition-colors ${
                  incomingProtocol === "pop3" ? "bg-[#0b57d0] text-white" : "text-[#5f6368] hover:bg-[#e8eaed]"
                }`}
                data-testid="button-protocol-pop3"
              >
                POP3
              </button>
              <button
                onClick={() => handleProtocolChange("imap")}
                className={`px-3 py-1 text-xs font-medium transition-colors ${
                  incomingProtocol === "imap" ? "bg-[#0b57d0] text-white" : "text-[#5f6368] hover:bg-[#e8eaed]"
                }`}
                data-testid="button-protocol-imap"
              >
                IMAP
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1.5">
              <Label className="text-xs text-[#5f6368]">{incomingProtocol === "pop3" ? "POP3" : "IMAP"} Host</Label>
              <Input value={host} onChange={(e) => { setHost(e.target.value); setIncomingTestResult(null); }} placeholder={incomingProtocol === "pop3" ? "pop.gmail.com" : "imap.gmail.com"} data-testid="input-incoming-host" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-[#5f6368]">Port</Label>
              <Input value={port} onChange={(e) => { setPort(e.target.value); setIncomingTestResult(null); }} placeholder={incomingProtocol === "pop3" ? "995" : "993"} data-testid="input-incoming-port" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-[#5f6368]">Username</Label>
              <Input value={username} onChange={(e) => { setUsername(e.target.value); setIncomingTestResult(null); setSmtpTestResult(null); }} placeholder="user@gmail.com" autoComplete="off" data-testid="input-incoming-username" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-[#5f6368]">Password</Label>
              <Input type="password" value={password} onChange={(e) => { setPassword(e.target.value); setIncomingTestResult(null); setSmtpTestResult(null); }} placeholder="App password" autoComplete="new-password" data-testid="input-incoming-password" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input type="checkbox" checked={tls} onChange={(e) => { setTls(e.target.checked); setIncomingTestResult(null); }} id="incoming-tls" className="accent-[#1a73e8]" />
            <Label htmlFor="incoming-tls" className="text-xs text-[#5f6368]">Use TLS/SSL encryption</Label>
          </div>

          {incomingProtocol === "pop3" && (
            <div className="border-t border-[#e0e0e0] pt-3 space-y-2">
              <Label className="text-xs text-[#5f6368] font-medium">When messages are retrieved via POP3:</Label>
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="deleteOnFetch"
                    checked={!deleteOnFetch}
                    onChange={() => setDeleteOnFetch(false)}
                    className="accent-[#1a73e8]"
                  />
                  <span className="text-xs text-[#202124]">Keep a copy on the server</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="deleteOnFetch"
                    checked={deleteOnFetch}
                    onChange={() => setDeleteOnFetch(true)}
                    className="accent-[#1a73e8]"
                  />
                  <span className="text-xs text-[#202124]">Delete from server after fetching</span>
                </label>
              </div>
              {deleteOnFetch && (
                <p className="text-xs text-amber-600 bg-amber-50 px-3 py-1.5 rounded">
                  Messages will be permanently removed from the server after download. They will only exist in LocalMail.
                </p>
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <button
              onClick={() => testIncomingMutation.mutate()}
              disabled={!canTestIncoming || testIncomingMutation.isPending}
              className="flex items-center gap-1.5 text-xs font-medium text-[#0b57d0] hover:text-[#1a73e8] disabled:text-[#dadce0] disabled:cursor-not-allowed transition-colors"
              data-testid="button-test-incoming"
            >
              {testIncomingMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle className="h-3.5 w-3.5" />
              )}
              {testIncomingMutation.isPending ? "Testing..." : `Test ${incomingProtocol.toUpperCase()} Connection`}
            </button>
          </div>
          <TestResultBadge result={incomingTestResult} />
        </div>

        {/* Outgoing mail */}
        <div className="border border-[#dadce0] rounded-lg p-4 space-y-3 bg-[#fafbfd]">
          <h5 className="text-sm font-medium text-[#202124]">Outgoing Mail Server (SMTP)</h5>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1.5">
              <Label className="text-xs text-[#5f6368]">SMTP Host</Label>
              <Input value={smtpHost} onChange={(e) => { setSmtpHost(e.target.value); setSmtpTestResult(null); }} placeholder="smtp.gmail.com" data-testid="input-smtp-host" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-[#5f6368]">SMTP Port</Label>
              <Input value={smtpPort} onChange={(e) => { setSmtpPort(e.target.value); setSmtpTestResult(null); }} placeholder="587" data-testid="input-smtp-port" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input type="checkbox" checked={smtpTls} onChange={(e) => { setSmtpTls(e.target.checked); setSmtpTestResult(null); }} id="smtp-tls" className="accent-[#1a73e8]" />
            <Label htmlFor="smtp-tls" className="text-xs text-[#5f6368]">Use TLS/SSL encryption</Label>
          </div>
          <p className="text-xs text-[#5f6368]">Uses same credentials as incoming server. Port 587 uses STARTTLS, port 465 uses SSL.</p>

          <div className="flex items-center justify-between pt-1">
            <button
              onClick={() => testSmtpMutation.mutate()}
              disabled={!canTestSmtp || testSmtpMutation.isPending}
              className="flex items-center gap-1.5 text-xs font-medium text-[#0b57d0] hover:text-[#1a73e8] disabled:text-[#dadce0] disabled:cursor-not-allowed transition-colors"
              data-testid="button-test-smtp"
            >
              {testSmtpMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle className="h-3.5 w-3.5" />
              )}
              {testSmtpMutation.isPending ? "Testing..." : "Test SMTP Connection"}
            </button>
          </div>
          <TestResultBadge result={smtpTestResult} />
        </div>

        <div className="flex justify-end">
          <Button
            onClick={() => addMutation.mutate()}
            disabled={!name || !email || !host || !username || !password || addMutation.isPending}
            className="rounded-full px-6"
            style={{ backgroundColor: "#0b57d0" }}
            data-testid="button-add-account"
          >
            {addMutation.isPending ? "Adding..." : "Add account"}
          </Button>
        </div>
      </div>
    </SettingsPage>
  );
}
