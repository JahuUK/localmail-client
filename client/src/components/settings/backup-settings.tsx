import { useState, useRef, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { saveBlob } from "@/lib/ios";
import { Clock, Loader2, Download, CloudUpload, RotateCcw, Play } from "lucide-react";
import { format } from "date-fns";
import type { BackupConfig } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { BackupRecovery, RestoreDialog, useRecovery } from "@/components/settings/backup-recovery";
import { SettingsPage } from "@/components/settings/shared";

export function BackupSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [provider, setProvider] = useState<"s3" | "azure" | "gcp">("s3");
  const [enabled, setEnabled] = useState(false);
  const [schedule, setSchedule] = useState<"manual" | "daily" | "weekly" | "monthly">("manual");
  const [s3Bucket, setS3Bucket] = useState("");
  const [s3Region, setS3Region] = useState("us-east-1");
  const [s3AccessKeyId, setS3AccessKeyId] = useState("");
  const [s3SecretAccessKey, setS3SecretAccessKey] = useState("");
  const [s3Prefix, setS3Prefix] = useState("localmail-backups/");
  const [azureConnectionString, setAzureConnectionString] = useState("");
  const [azureContainerName, setAzureContainerName] = useState("");
  const [azurePrefix, setAzurePrefix] = useState("localmail-backups/");
  const [gcpBucket, setGcpBucket] = useState("");
  const [gcpProjectId, setGcpProjectId] = useState("");
  const [gcpKeyJson, setGcpKeyJson] = useState("");
  const [gcpPrefix, setGcpPrefix] = useState("localmail-backups/");
  const [testing, setTesting] = useState(false);
  const [backing, setBacking] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [localDownloading, setLocalDownloading] = useState(false);
  /** The cloud backup's name or the chosen file, while the restore dialog is open */
  const [restoreSource, setRestoreSource] = useState<string | File | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const recovery = useRecovery();
  const localFileRef = useRef<HTMLInputElement>(null);

  const configQuery = useQuery<BackupConfig | null>({
    queryKey: ["/api/backup/config"],
  });

  const statusQuery = useQuery<{ nextBackupAt: string | null; active: boolean }>({
    queryKey: ["/api/backup/status"],
    refetchInterval: 60000,
  });

  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  const backupsQuery = useQuery<{ name: string; size: number; lastModified: string }[]>({
    queryKey: ["/api/backup/list"],
    enabled: loaded,
  });

  useEffect(() => {
    if (configQuery.data && !loaded) {
      const c = configQuery.data;
      setProvider(c.provider);
      setEnabled(c.enabled);
      setSchedule(c.schedule);
      if (c.s3) {
        setS3Bucket(c.s3.bucket);
        setS3Region(c.s3.region);
        setS3AccessKeyId(c.s3.accessKeyId);
        setS3Prefix(c.s3.prefix);
      }
      if (c.azure) {
        setAzureContainerName(c.azure.containerName);
        setAzurePrefix(c.azure.prefix);
      }
      if (c.gcp) {
        setGcpBucket(c.gcp.bucket);
        setGcpProjectId(c.gcp.projectId);
        setGcpPrefix(c.gcp.prefix);
      }
      setLoaded(true);
    } else if (configQuery.data === null && !loaded) {
      setLoaded(true);
    }
  }, [configQuery.data, loaded]);

  const buildConfig = (): any => {
    const config: any = { provider, enabled, schedule };
    if (provider === "s3") {
      config.s3 = { bucket: s3Bucket, region: s3Region, accessKeyId: s3AccessKeyId, secretAccessKey: s3SecretAccessKey || "UNCHANGED", prefix: s3Prefix };
    } else if (provider === "azure") {
      config.azure = { connectionString: azureConnectionString || "UNCHANGED", containerName: azureContainerName, prefix: azurePrefix };
    } else if (provider === "gcp") {
      config.gcp = { bucket: gcpBucket, projectId: gcpProjectId, keyJson: gcpKeyJson || "UNCHANGED", prefix: gcpPrefix };
    }
    return config;
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiRequest("POST", "/api/backup/config", buildConfig());
      toast({ title: "Backup configuration saved" });
      queryClient.invalidateQueries({ queryKey: ["/api/backup/config"] });
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ["/api/backup/status"] }), 500);
    } catch (err: any) {
      toast({ title: "Failed to save", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await apiRequest("POST", "/api/backup/test");
      const data = await res.json();
      toast({ title: data.success ? "Connection successful" : "Connection failed", description: data.message, variant: data.success ? "default" : "destructive" });
    } catch (err: any) {
      toast({ title: "Test failed", description: err.message, variant: "destructive" });
    } finally {
      setTesting(false);
    }
  };

  const handleBackupNow = async () => {
    setBacking(true);
    try {
      const res = await apiRequest("POST", "/api/backup/run");
      const data = await res.json();
      toast({ title: data.success ? "Backup completed" : "Backup failed", description: data.message, variant: data.success ? "default" : "destructive" });
      if (data.success) {
        queryClient.invalidateQueries({ queryKey: ["/api/backup/list"] });
        queryClient.invalidateQueries({ queryKey: ["/api/backup/config"] });
        queryClient.invalidateQueries({ queryKey: ["/api/backup/status"] });
      }
    } catch (err: any) {
      toast({ title: "Backup failed", description: err.message, variant: "destructive" });
    } finally {
      setBacking(false);
    }
  };

  const closeRestore = () => {
    setRestoreSource(null);
    setRestoreError("");
    setNeedsPassword(false);
    if (localFileRef.current) localFileRef.current.value = "";
  };

  const handleRestore = async (password?: string) => {
    if (!restoreSource) return;
    setRestoring(true);
    setRestoreError("");
    try {
      let res: Response;
      if (typeof restoreSource === "string") {
        res = await fetch("/api/backup/restore", {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName: restoreSource, password }),
        });
      } else {
        const formData = new FormData();
        if (password) formData.append("password", password);
        formData.append("backup", restoreSource);
        res = await fetch("/api/backup/local/restore", { method: "POST", body: formData, credentials: "include" });
      }
      const data = await res.json();
      if (data.needsPassword) {
        // The first time, the question itself says what is needed.
        if (password) setRestoreError(data.message);
        setNeedsPassword(true);
        return;
      }
      if (data.success) queryClient.invalidateQueries();
      toast({ title: data.success ? "Restore completed" : "Restore failed", description: data.message, variant: data.success ? "default" : "destructive" });
      closeRestore();
    } catch (err: any) {
      setRestoreError(`Restore failed: ${err.message}`);
    } finally {
      setRestoring(false);
    }
  };

  const handleLocalDownload = async () => {
    setLocalDownloading(true);
    try {
      const res = await fetch("/api/backup/local/download", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to download backup");
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition");
      const match = disposition?.match(/filename="(.+)"/);
      if (saveBlob(blob, match?.[1] || "localmail-backup.zip")) toast({ title: "Backup downloaded successfully" });
    } catch (err: any) {
      toast({ title: "Download failed", description: err.message, variant: "destructive" });
    } finally {
      setLocalDownloading(false);
    }
  };

  const lastBackup = configQuery.data?.lastBackup;
  const lastStatus = configQuery.data?.lastBackupStatus;

  return (
    <SettingsPage title="Backup" subtitle="Keep a copy of your mail and settings, and bring it back if you need to">
      <BackupRecovery />

      <Separator />

      <div>
        <h3 className="text-base font-medium text-[#202124] mb-1">Local Backup</h3>
        <p className="text-sm text-[#5f6368]">Download a backup file to your computer or restore from a local file</p>
        {recovery?.state === "off" && (
          <p className="text-sm text-[#5f6368] mt-2" data-testid="text-backup-key-note">
            Until you turn that on, a new server needs the same ENCRYPTION_KEY to restore a backup, so keep a copy of it somewhere safe.
          </p>
        )}
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <Button onClick={handleLocalDownload} disabled={localDownloading} className="bg-[#1a73e8] text-white hover:bg-[#1557b0]" data-testid="button-local-download">
          {localDownloading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Download className="w-4 h-4 mr-2" />}
          Download Backup
        </Button>
        <div className="relative">
          <input
            ref={localFileRef}
            type="file"
            accept=".zip"
            className="hidden"
            data-testid="input-local-restore-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) setRestoreSource(file);
            }}
          />
          <Button
            onClick={() => localFileRef.current?.click()}
            disabled={restoring}
            variant="outline"
            data-testid="button-local-restore"
          >
            {restoring ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <RotateCcw className="w-4 h-4 mr-2" />}
            Restore from File
          </Button>
        </div>
      </div>

      <Separator />

      <div>
        <h3 className="text-base font-medium text-[#202124] mb-1">Cloud Backup</h3>
        <p className="text-sm text-[#5f6368]">Back up your encrypted emails to cloud storage</p>
      </div>

      <div className="space-y-4">
        <div>
          <Label className="text-sm font-medium">Cloud Provider</Label>
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as any)}
            className="w-full mt-1 h-9 rounded-md border border-[#dadce0] bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1a73e8]"
            data-testid="select-backup-provider"
          >
            <option value="s3">Amazon S3</option>
            <option value="azure">Azure Blob Storage</option>
            <option value="gcp">Google Cloud Storage</option>
          </select>
        </div>

        {provider === "s3" && (
          <div className="space-y-3 p-4 bg-[#f6f8fc] rounded-lg border border-[#e0e0e0]">
            <h4 className="text-sm font-medium text-[#202124]">Amazon S3 Configuration</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Bucket Name</Label>
                <Input value={s3Bucket} onChange={(e) => setS3Bucket(e.target.value)} placeholder="my-backup-bucket" className="mt-1" data-testid="input-s3-bucket" />
              </div>
              <div>
                <Label className="text-xs">Region</Label>
                <Input value={s3Region} onChange={(e) => setS3Region(e.target.value)} placeholder="us-east-1" className="mt-1" data-testid="input-s3-region" />
              </div>
            </div>
            <div>
              <Label className="text-xs">Access Key ID</Label>
              <Input value={s3AccessKeyId} onChange={(e) => setS3AccessKeyId(e.target.value)} placeholder="AKIAIOSFODNN7EXAMPLE" autoComplete="off" className="mt-1" data-testid="input-s3-access-key" />
            </div>
            <div>
              <Label className="text-xs">Secret Access Key</Label>
              <Input type="password" value={s3SecretAccessKey} onChange={(e) => setS3SecretAccessKey(e.target.value)} placeholder="Enter secret access key" autoComplete="new-password" className="mt-1" data-testid="input-s3-secret-key" />
            </div>
            <div>
              <Label className="text-xs">Path Prefix</Label>
              <Input value={s3Prefix} onChange={(e) => setS3Prefix(e.target.value)} placeholder="localmail-backups/" className="mt-1" data-testid="input-s3-prefix" />
            </div>
          </div>
        )}

        {provider === "azure" && (
          <div className="space-y-3 p-4 bg-[#f6f8fc] rounded-lg border border-[#e0e0e0]">
            <h4 className="text-sm font-medium text-[#202124]">Azure Blob Storage Configuration</h4>
            <div>
              <Label className="text-xs">Connection String</Label>
              <Input type="password" value={azureConnectionString} onChange={(e) => setAzureConnectionString(e.target.value)} placeholder="DefaultEndpointsProtocol=https;..." autoComplete="new-password" className="mt-1" data-testid="input-azure-connection" />
            </div>
            <div>
              <Label className="text-xs">Container Name</Label>
              <Input value={azureContainerName} onChange={(e) => setAzureContainerName(e.target.value)} placeholder="localmail-backups" className="mt-1" data-testid="input-azure-container" />
            </div>
            <div>
              <Label className="text-xs">Path Prefix</Label>
              <Input value={azurePrefix} onChange={(e) => setAzurePrefix(e.target.value)} placeholder="localmail-backups/" className="mt-1" data-testid="input-azure-prefix" />
            </div>
          </div>
        )}

        {provider === "gcp" && (
          <div className="space-y-3 p-4 bg-[#f6f8fc] rounded-lg border border-[#e0e0e0]">
            <h4 className="text-sm font-medium text-[#202124]">Google Cloud Storage Configuration</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Bucket Name</Label>
                <Input value={gcpBucket} onChange={(e) => setGcpBucket(e.target.value)} placeholder="my-backup-bucket" className="mt-1" data-testid="input-gcp-bucket" />
              </div>
              <div>
                <Label className="text-xs">Project ID</Label>
                <Input value={gcpProjectId} onChange={(e) => setGcpProjectId(e.target.value)} placeholder="my-project-123" className="mt-1" data-testid="input-gcp-project" />
              </div>
            </div>
            <div>
              <Label className="text-xs">Service Account Key (JSON)</Label>
              <Textarea value={gcpKeyJson} onChange={(e) => setGcpKeyJson(e.target.value)} placeholder='Paste service account JSON key...' className="mt-1 font-mono text-xs" rows={4} data-testid="input-gcp-key" />
            </div>
            <div>
              <Label className="text-xs">Path Prefix</Label>
              <Input value={gcpPrefix} onChange={(e) => setGcpPrefix(e.target.value)} placeholder="localmail-backups/" className="mt-1" data-testid="input-gcp-prefix" />
            </div>
          </div>
        )}

        <div className="flex items-center gap-3 pt-2">
          <div className="flex items-center gap-2">
            <input type="checkbox" checked={enabled} onChange={(e) => { setEnabled(e.target.checked); if (e.target.checked && schedule === "manual") setSchedule("daily"); }} className="w-4 h-4 accent-[#1a73e8]" data-testid="checkbox-backup-enabled" />
            <Label className="text-sm">Enable scheduled backups</Label>
          </div>
          {enabled && (
            <select
              value={schedule}
              onChange={(e) => setSchedule(e.target.value as any)}
              className="h-8 rounded-md border border-[#dadce0] bg-white px-2 text-sm"
              data-testid="select-backup-schedule"
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          )}
        </div>

        {statusQuery.data?.active && statusQuery.data.nextBackupAt && (() => {
          const nextMs = new Date(statusQuery.data!.nextBackupAt!).getTime();
          const msLeft = nextMs - nowTick;
          const hoursLeft = Math.floor(msLeft / 3600000);
          const minsLeft = Math.floor((msLeft % 3600000) / 60000);
          const timeLabel = msLeft < 60000
            ? "less than a minute"
            : hoursLeft > 0
              ? `${hoursLeft}h ${minsLeft}m`
              : `${minsLeft}m`;
          return (
            <div className="flex items-center gap-2 px-3 py-2 bg-[#e8f0fe] border border-[#c5d8fd] rounded-lg text-xs text-[#1a73e8]" data-testid="next-backup-timer">
              <Clock className="h-3.5 w-3.5 flex-shrink-0" />
              <span>
                Next scheduled backup in <strong>{timeLabel}</strong>
                <span className="text-[#5f6368] ml-1">({format(new Date(statusQuery.data!.nextBackupAt!), "MMM d 'at' h:mm a")})</span>
              </span>
            </div>
          );
        })()}

        <div className="flex items-center gap-2 pt-2">
          <Button onClick={handleSave} disabled={saving} className="bg-[#1a73e8] text-white hover:bg-[#1557b0]" data-testid="button-backup-save">
            {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
            Save Configuration
          </Button>
          <Button onClick={handleTest} disabled={testing} variant="outline" data-testid="button-backup-test">
            {testing ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Play className="w-4 h-4 mr-2" />}
            Test Connection
          </Button>
        </div>
      </div>

      <Separator />

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="text-sm font-medium text-[#202124]">Manual Backup</h4>
            {lastBackup && (
              <p className="text-xs text-[#5f6368] mt-0.5">
                Last backup: {format(new Date(lastBackup), "MMM d, yyyy h:mm a")}
              </p>
            )}
            {lastStatus === "failed" && (
              <p className="text-xs text-red-600 mt-0.5" data-testid="text-backup-failed">
                The latest attempt failed: {configQuery.data?.lastBackupMessage || "unknown error"}
              </p>
            )}
          </div>
          <Button onClick={handleBackupNow} disabled={backing} className="bg-[#1a73e8] text-white hover:bg-[#1557b0]" data-testid="button-backup-now">
            {backing ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <CloudUpload className="w-4 h-4 mr-2" />}
            Backup Now
          </Button>
        </div>
      </div>

      <Separator />

      <div className="space-y-3">
        <h4 className="text-sm font-medium text-[#202124]">Backup History & Restore</h4>
        {backupsQuery.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-[#5f6368]">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading backups...
          </div>
        ) : (backupsQuery.data || []).length === 0 ? (
          <p className="text-sm text-[#5f6368]">No backups found. Run a backup first or check your configuration.</p>
        ) : (
          <div className="space-y-2 max-h-[200px] overflow-y-auto">
            {(backupsQuery.data || []).map((backup) => (
              <div key={backup.name} className="flex items-center justify-between p-3 bg-[#f6f8fc] rounded-lg border border-[#e0e0e0]">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-[#202124] truncate">{backup.name}</p>
                  <p className="text-xs text-[#5f6368]">
                    {(backup.size / 1024 / 1024).toFixed(2)} MB — {backup.lastModified ? format(new Date(backup.lastModified), "MMM d, yyyy h:mm a") : ""}
                  </p>
                </div>
                <Button
                  onClick={() => setRestoreSource(backup.name)}
                  disabled={restoring}
                  variant="outline"
                  size="sm"
                  className="ml-3 flex-shrink-0"
                  data-testid={`button-restore-${backup.name}`}
                >
                  {restoring ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <RotateCcw className="w-3 h-3 mr-1" />}
                  Restore
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      <RestoreDialog
        name={restoreSource === null ? null : typeof restoreSource === "string" ? restoreSource : restoreSource.name}
        busy={restoring} needsPassword={needsPassword} error={restoreError} onRestore={handleRestore} onClose={closeRestore}
      />
    </SettingsPage>
  );
}
