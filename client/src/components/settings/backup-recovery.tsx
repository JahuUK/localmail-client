import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useToast } from "@/hooks/use-toast";

interface Recovery {
  state: "off" | "on" | "outdated";
  since: string | null;
  minLength: number;
}

export const useRecovery = () => useQuery<Recovery>({ queryKey: ["/api/backup/recovery"] }).data;

/** Lets backups be opened with the LocalMail password, so that losing the server's key doesn't lose the mail. */
export function BackupRecovery() {
  const recovery = useRecovery();
  const [open, setOpen] = useState(false);
  if (!recovery) return null;
  const { state, since, minLength } = recovery;

  return (
    <div data-testid={`recovery-${state}`}>
      <h3 className="text-base font-medium text-[#202124] mb-1">Open backups with your password</h3>
      {state === "on" ? (
        <div className="flex items-start gap-2 text-sm text-[#5f6368]">
          <ShieldCheck className="w-4 h-4 mt-0.5 flex-shrink-0 text-[#188038]" />
          <p>
            On. If you lose this server, install LocalMail on a new one, restore a backup and enter your LocalMail password.
            {since && ` Works for backups made since ${format(new Date(since), "MMM d, yyyy 'at' h:mm a")}.`}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {state === "outdated" ? (
            <div className="flex items-start gap-2 text-sm text-[#5f6368]">
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0 text-[#b06000]" />
              <p>
                Your password has changed, but new backups still open with the previous one.
                Confirm your current password to use that instead. It needs at least {minLength} characters.
              </p>
            </div>
          ) : (
            <p className="text-sm text-[#5f6368]">
              If you lose this server and its encryption key, your backups can't be read. Turn this on to open them with your LocalMail password instead.
            </p>
          )}
          <Button onClick={() => setOpen(true)} className="bg-[#1a73e8] text-white hover:bg-[#1557b0]" data-testid="button-recovery-setup">
            {state === "outdated" ? "Confirm password" : "Turn on"}
          </Button>
        </div>
      )}
      <SetupDialog open={open} minLength={minLength} onClose={() => setOpen(false)} />
    </div>
  );
}

function SetupDialog({ open, minLength, onClose }: { open: boolean; minLength: number; onClose: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (password: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/backup/recovery", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) return setError(data.message);
      queryClient.invalidateQueries({ queryKey: ["/api/backup/recovery"] });
      toast({
        title: "Your password now opens new backups",
        description: data.cloudBackup ? "A new cloud backup is being made now." : "Download a new backup now. Older ones still need the encryption key.",
      });
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PasswordDialog
      open={open} busy={busy} error={error} action="Turn on" onSubmit={submit}
      onClose={() => { setError(""); onClose(); }}
      title="Open backups with your password"
      description="Enter the password you sign in to LocalMail with. It is used to lock your backups and is not stored."
      label="LocalMail password" askPassword
      hint={`At least ${minLength} characters, and not used anywhere else. Anyone who gets hold of a backup could try to guess it.`}
    />
  );
}

/** Asks before a restore, and for the password if the backup turns out to need one. */
export function RestoreDialog({ name, busy, needsPassword, error, onRestore, onClose }: {
  name: string | null; busy: boolean; needsPassword: boolean; error: string; onRestore: (password?: string) => void; onClose: () => void;
}) {
  return (
    <PasswordDialog
      open={name !== null} busy={busy} error={error} action="Restore" askPassword={needsPassword}
      onSubmit={password => onRestore(password || undefined)} onClose={onClose}
      title={needsPassword ? "Enter the backup's password" : "Restore this backup?"}
      description={needsPassword
        ? "This backup was made on another server. Enter the LocalMail password you had when it was made, which may not be the one you use here."
        : `Your emails and settings here will be replaced with the ones in ${name ?? "the backup"}.`}
      label="Password when the backup was made"
    />
  );
}

function PasswordDialog({ open, busy, error, title, description, label, hint, action, askPassword, onSubmit, onClose }: {
  open: boolean; busy: boolean; error: string; title: string; description: string; label: string; hint?: string; action: string;
  askPassword: boolean; onSubmit: (password: string) => void; onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  useEffect(() => { if (!open) setPassword(""); }, [open]);
  const close = () => {
    if (busy) return false;
    onClose();
  };
  useBackToClose(open, close);
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) close(); }}>
      <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-[420px] rounded-lg" data-testid="dialog-backup-password">
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); onSubmit(password); }}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="break-words">{description}</DialogDescription>
          </DialogHeader>
          {askPassword && (
            <div>
              <Label htmlFor="backup-password" className="text-sm font-medium">{label}</Label>
              <Input id="backup-password" type="password" autoComplete="current-password" autoFocus value={password}
                onChange={e => setPassword(e.target.value)} className="mt-1" data-testid="input-backup-password" />
              {hint && <p className="text-xs text-[#5f6368] mt-1.5">{hint}</p>}
            </div>
          )}
          {error && <p className="text-sm text-red-600" role="alert" data-testid="text-backup-password-error">{error}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || (askPassword && !password)} className="bg-[#1a73e8] text-white hover:bg-[#1557b0]" data-testid="button-backup-password-submit">
              {busy && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
