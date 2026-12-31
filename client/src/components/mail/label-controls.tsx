import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Plus, Tag, Check } from "lucide-react";
import type { Email, EmailLabel } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";

export function LabelPopover({
  email,
  labels,
  onAddLabel,
  onRemoveLabel,
}: {
  email: Email;
  labels: EmailLabel[];
  onAddLabel: (labelId: string) => void;
  onRemoveLabel: (labelId: string) => void;
}) {
  const currentLabels = email.labels || [];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-[#f1f3f4] transition-colors" data-testid="button-label">
          <Tag className="h-[18px] w-[18px] text-[#5f6368]" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-52 p-1" align="start">
        <div className="text-xs font-medium text-[#5f6368] px-2 py-1.5">Label as:</div>
        {labels.map(label => {
          const isApplied = currentLabels.includes(label.id);
          return (
            <button
              key={label.id}
              onClick={() => isApplied ? onRemoveLabel(label.id) : onAddLabel(label.id)}
              className="w-full flex items-center gap-2 px-2 py-1.5 text-sm hover:bg-[#f1f3f4] rounded transition-colors"
              data-testid={`label-option-${label.id}`}
            >
              <div className="w-3 h-3 rounded-sm flex-shrink-0" style={{ backgroundColor: label.color }} />
              <span className="flex-1 text-left truncate">{label.name}</span>
              {isApplied && <Check className="h-3.5 w-3.5 text-[#0b57d0]" />}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

export function CreateLabelButton() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/labels", { name, color: "#1a73e8" });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labels"] });
      setName(""); setOpen(false);
      toast({ title: "Label created" });
    },
    onError: (err: Error) => toast({ title: "Failed to create label", description: err.message, variant: "destructive" }),
  });

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="w-full flex items-center gap-4 pl-6 pr-3 h-8 text-sm rounded-r-full text-[#444746] hover:bg-[#e8eaed]/60"
        data-testid="button-create-label"
      >
        <Plus className="w-[18px] h-[18px]" />
        <span>Create new label</span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[340px]" aria-describedby="create-label-desc">
          <span id="create-label-desc" className="sr-only">Create a new label to organize your emails</span>
          <DialogHeader>
            <DialogTitle>New label</DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <Input
              placeholder="Label name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              data-testid="input-new-label-name"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              onClick={() => createMutation.mutate()}
              disabled={!name || createMutation.isPending}
              style={{ backgroundColor: "#0b57d0" }}
              data-testid="button-create-label-submit"
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
