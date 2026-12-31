import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Trash2, Plus, Pencil } from "lucide-react";
import type { EmailLabel } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { ListSearch, SEARCH_FROM } from "@/components/settings/review-list";
import { ConfirmRemove } from "@/components/settings/shared";

function LabelRow({ label, colors, onUpdate, onDelete }: { label: EmailLabel; colors: string[]; onUpdate: (id: string, updates: Partial<EmailLabel>) => void; onDelete: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(label.name);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const customColorRef = useRef<HTMLInputElement>(null);

  const handleSave = () => {
    if (editName.trim() && editName !== label.name) {
      onUpdate(label.id, { name: editName.trim() });
    }
    setEditing(false);
  };

  const handleColorChange = (color: string) => {
    onUpdate(label.id, { color });
    setShowColorPicker(false);
  };

  return (
    <div className="flex items-center justify-between p-2.5 border border-[#dadce0] rounded-lg bg-white">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <div className="relative">
          <button
            onClick={() => setShowColorPicker(!showColorPicker)}
            className="w-5 h-5 rounded-sm flex-shrink-0 cursor-pointer hover:ring-2 hover:ring-offset-1 hover:ring-[#1a73e8] transition-all"
            style={{ backgroundColor: label.color }}
            title="Change colour"
            data-testid={`button-label-color-${label.id}`}
          />
          {showColorPicker && (
            <div className="absolute left-0 top-7 z-20 bg-white border border-[#dadce0] rounded-lg shadow-lg p-2 w-[210px]">
              <div className="flex flex-wrap gap-1.5">
                {colors.map(c => (
                  <button
                    key={c}
                    onClick={() => handleColorChange(c)}
                    className={`w-6 h-6 rounded-full transition-all ${label.color === c ? "ring-2 ring-offset-1 ring-[#1a73e8]" : "hover:scale-110"}`}
                    style={{ backgroundColor: c }}
                    data-testid={`button-label-pick-color-${c}`}
                  />
                ))}
              </div>
              <div className="mt-2 pt-2 border-t border-[#e0e0e0] flex items-center gap-2">
                <div
                  className="w-6 h-6 rounded-full border-2 border-dashed border-[#dadce0] flex items-center justify-center cursor-pointer hover:border-[#1a73e8] transition-colors overflow-hidden relative"
                  onClick={() => customColorRef.current?.click()}
                  title="Pick custom colour"
                  data-testid="button-label-custom-color"
                >
                  <Plus className="h-3 w-3 text-[#5f6368]" />
                  <input
                    ref={customColorRef}
                    type="color"
                    defaultValue={label.color}
                    onChange={(e) => {
                      onUpdate(label.id, { color: e.target.value });
                    }}
                    onBlur={() => setShowColorPicker(false)}
                    className="absolute inset-0 opacity-0 cursor-pointer"
                  />
                </div>
                <span className="text-xs text-[#5f6368]">Custom colour</span>
              </div>
            </div>
          )}
        </div>
        {editing ? (
          <input
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            onBlur={handleSave}
            onKeyDown={(e) => { if (e.key === "Enter") handleSave(); if (e.key === "Escape") { setEditName(label.name); setEditing(false); } }}
            className="text-sm text-[#202124] outline-none border-b border-[#0b57d0] bg-transparent flex-1 min-w-0"
            autoFocus
            data-testid={`input-label-rename-${label.id}`}
          />
        ) : (
          <span
            className="text-sm text-[#202124] cursor-pointer hover:text-[#0b57d0] truncate"
            onClick={() => { setEditName(label.name); setEditing(true); }}
            title="Click to rename"
            data-testid={`text-label-name-${label.id}`}
          >
            {label.name}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1">
        <button
          onClick={() => { setEditName(label.name); setEditing(true); }}
          className="p-2 rounded hover:bg-[#f1f3f4] text-[#5f6368] transition-all"
          title="Rename" aria-label="Rename"
          data-testid={`button-rename-label-${label.id}`}
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => onDelete(label.id)}
          className="p-2 rounded hover:bg-[#f1f3f4] text-[#5f6368] hover:text-red-500 transition-all"
          title="Delete" aria-label="Delete"
          data-testid={`button-delete-label-${label.id}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function LabelsSettings() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const labelsQuery = useQuery<EmailLabel[]>({
    queryKey: ["/api/labels"],
  });

  const labels = labelsQuery.data || [];

  const COLORS = ["#1a73e8", "#16a765", "#f5a623", "#a142f4", "#e37400", "#e91e63", "#4caf50", "#00bcd4", "#795548", "#607d8b"];

  const [search, setSearch] = useState("");
  const query = labels.length < SEARCH_FROM ? "" : search.trim().toLowerCase();
  const shown = labels.filter(x => x.name.toLowerCase().includes(query));
  const [removingId, setRemovingId] = useState<string | null>(null);
  const removing = labels.find(x => x.id === removingId);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState("#1a73e8");

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/labels", { name: newName, color: newColor });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labels"] });
      toast({ title: "Label created" });
      setNewName(""); setNewColor("#1a73e8");
    },
    onError: (err: Error) => {
      toast({ title: "Failed to create label", description: err.message, variant: "destructive" });
    },
  });

  const updateLabelMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<EmailLabel> }) => {
      const res = await apiRequest("PATCH", `/api/labels/${id}`, updates);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labels"] });
      toast({ title: "Label updated" });
    },
    onError: (err: Error) => {
      toast({ title: "Failed to update label", description: err.message, variant: "destructive" });
    },
  });

  const deleteLabelMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/labels/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labels"] });
      toast({ title: "Label deleted" });
    },
  });

  const handleUpdate = (id: string, updates: Partial<EmailLabel>) => {
    updateLabelMutation.mutate({ id, updates });
  };

  return (
    <div className="space-y-6">
      <p className="text-xs text-[#5f6368]">An email can have several labels. Click a label&apos;s name to rename it, or its colour to change it.</p>

      {/* Existing labels */}
      {labels.length >= SEARCH_FROM && <ListSearch value={search} onChange={setSearch} label={`Search ${labels.length} labels`} testId="input-labels-search" />}
      <div className="space-y-2">
        {labels.length > 0 && shown.length === 0 && <p className="text-sm text-[#5f6368] py-4 text-center">No labels match "{search.trim()}"</p>}
        {shown.map(label => (
          <LabelRow
            key={label.id}
            label={label}
            colors={COLORS}
            onUpdate={handleUpdate}
            onDelete={setRemovingId}
          />
        ))}
      </div>

      <Separator />

      {/* Create new label */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium text-[#202124]">Create new label</h4>
        <div className="space-y-1.5">
          <Label className="text-xs text-[#5f6368]">Name</Label>
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Label name" data-testid="input-settings-label-name" />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs text-[#5f6368]">Colour</Label>
          <div className="flex flex-wrap gap-2 items-center">
            {COLORS.map(c => (
              <button
                key={c}
                onClick={() => setNewColor(c)}
                className={`w-7 h-7 rounded-full transition-all ${newColor === c ? "ring-2 ring-offset-2 ring-[#1a73e8]" : ""}`}
                style={{ backgroundColor: c }}
              />
            ))}
            <div className="relative w-7 h-7 rounded-full border-2 border-dashed border-[#dadce0] flex items-center justify-center cursor-pointer hover:border-[#1a73e8] transition-colors overflow-hidden" title="Pick custom colour" data-testid="button-create-label-custom-color">
              <Plus className="h-3.5 w-3.5 text-[#5f6368]" />
              <input
                type="color"
                value={newColor}
                onChange={(e) => setNewColor(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
            </div>
            {!COLORS.includes(newColor) && (
              <div className={`w-7 h-7 rounded-full ring-2 ring-offset-2 ring-[#1a73e8]`} style={{ backgroundColor: newColor }} title={`Custom: ${newColor}`} />
            )}
          </div>
        </div>
        <Button
          onClick={() => createMutation.mutate()}
          disabled={!newName || createMutation.isPending}
          className="rounded-full px-6"
          style={{ backgroundColor: "#0b57d0" }}
          data-testid="button-settings-create-label"
        >
          {createMutation.isPending ? "Creating..." : "Create Label"}
        </Button>
      </div>

      <ConfirmRemove
        title={removing ? `Delete the label "${removing.name}"?` : null}
        description="Emails keep their place but lose this label."
        action="Delete label"
        onConfirm={() => { if (removing) deleteLabelMutation.mutate(removing.id); }}
        onClose={() => setRemovingId(null)}
      />
    </div>
  );
}
