import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Trash2, Plus, Pencil, Folder } from "lucide-react";
import type { CustomFolder } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { ListSearch, SEARCH_FROM } from "@/components/settings/review-list";
import { ConfirmRemove } from "@/components/settings/shared";

const FOLDER_COLORS = ["#5f6368", "#1a73e8", "#16a765", "#f5a623", "#a142f4", "#e37400", "#e91e63", "#4caf50", "#00bcd4", "#795548"];

function FolderRow({ folder, onUpdate, onDelete }: { folder: CustomFolder; onUpdate: (id: string, updates: Partial<CustomFolder>) => void; onDelete: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(folder.name);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const customColorRef = useRef<HTMLInputElement>(null);

  const handleSave = () => {
    if (editName.trim() && editName !== folder.name) {
      onUpdate(folder.id, { name: editName.trim() });
    }
    setEditing(false);
  };

  const handleColorChange = (color: string) => {
    onUpdate(folder.id, { color });
    setShowColorPicker(false);
  };

  return (
    <div className="flex items-center justify-between p-2.5 border border-[#dadce0] rounded-lg bg-white">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <div className="relative">
          <button
            onClick={() => setShowColorPicker(!showColorPicker)}
            className="w-5 h-5 rounded-sm flex-shrink-0 cursor-pointer hover:ring-2 hover:ring-offset-1 hover:ring-[#1a73e8] transition-all flex items-center justify-center"
            style={{ backgroundColor: folder.color }}
            title="Change colour"
            data-testid={`button-folder-color-${folder.id}`}
          >
            <Folder className="w-3 h-3 text-white opacity-70" />
          </button>
          {showColorPicker && (
            <div className="absolute left-0 top-7 z-20 bg-white border border-[#dadce0] rounded-lg shadow-lg p-2 w-[210px]">
              <div className="flex flex-wrap gap-1.5">
                {FOLDER_COLORS.map(c => (
                  <button
                    key={c}
                    onClick={() => handleColorChange(c)}
                    className={`w-6 h-6 rounded-full transition-all ${folder.color === c ? "ring-2 ring-offset-1 ring-[#1a73e8]" : "hover:scale-110"}`}
                    style={{ backgroundColor: c }}
                    data-testid={`button-folder-pick-color-${c}`}
                  />
                ))}
              </div>
              <div className="mt-2 pt-2 border-t border-[#e0e0e0] flex items-center gap-2">
                <div
                  className="w-6 h-6 rounded-full border-2 border-dashed border-[#dadce0] flex items-center justify-center cursor-pointer hover:border-[#1a73e8] transition-colors overflow-hidden relative"
                  onClick={() => customColorRef.current?.click()}
                  title="Pick custom colour"
                  data-testid="button-folder-custom-color"
                >
                  <Plus className="h-3 w-3 text-[#5f6368]" />
                  <input
                    ref={customColorRef}
                    type="color"
                    defaultValue={folder.color}
                    onChange={(e) => onUpdate(folder.id, { color: e.target.value })}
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
            onKeyDown={(e) => { if (e.key === "Enter") handleSave(); if (e.key === "Escape") { setEditName(folder.name); setEditing(false); } }}
            className="text-sm text-[#202124] outline-none border-b border-[#0b57d0] bg-transparent flex-1 min-w-0"
            autoFocus
            data-testid={`input-folder-rename-${folder.id}`}
          />
        ) : (
          <span
            className="text-sm text-[#202124] cursor-pointer hover:text-[#0b57d0] truncate"
            onClick={() => { setEditName(folder.name); setEditing(true); }}
            data-testid={`text-folder-name-${folder.id}`}
          >
            {folder.name}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1 ml-2">
        {!editing && (
          <>
            <button onClick={() => { setEditName(folder.name); setEditing(true); }} className="p-2 rounded hover:bg-[#f1f3f4] text-[#5f6368]" title="Rename" aria-label="Rename"><Pencil className="h-3.5 w-3.5" /></button>
            <button onClick={() => onDelete(folder.id)} className="p-2 rounded hover:bg-[#f1f3f4] text-[#5f6368] hover:text-red-500" title="Delete" aria-label="Delete" data-testid={`button-delete-folder-${folder.id}`}><Trash2 className="h-3.5 w-3.5" /></button>
          </>
        )}
      </div>
    </div>
  );
}

export function FoldersSettings() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const foldersQuery = useQuery<CustomFolder[]>({ queryKey: ["/api/custom-folders"] });
  const folders = foldersQuery.data || [];

  const [search, setSearch] = useState("");
  const query = folders.length < SEARCH_FROM ? "" : search.trim().toLowerCase();
  const shown = folders.filter(x => x.name.toLowerCase().includes(query));
  const [removingId, setRemovingId] = useState<string | null>(null);
  const removing = folders.find(x => x.id === removingId);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState("#1a73e8");
  const [showNewColorPicker, setShowNewColorPicker] = useState(false);
  const newCustomColorRef = useRef<HTMLInputElement>(null);

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/custom-folders", { name: newName, color: newColor });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-folders"] });
      toast({ title: "Folder created" });
      setNewName(""); setNewColor("#1a73e8");
    },
    onError: (err: Error) => {
      toast({ title: "Failed to create folder", description: err.message, variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<CustomFolder> }) => {
      const res = await apiRequest("PATCH", `/api/custom-folders/${id}`, updates);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-folders"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/custom-folders/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-folders"] });
      toast({ title: "Folder deleted" });
    },
  });

  return (
    <div className="space-y-6">
      <p className="text-xs text-[#5f6368]">An email sits in one folder. Click a folder&apos;s name to rename it, or its colour to change it. On a computer you can drag emails onto folders in the sidebar.</p>

      {folders.length >= SEARCH_FROM && <ListSearch value={search} onChange={setSearch} label={`Search ${folders.length} folders`} testId="input-folders-search" />}
      <div className="space-y-2">
        {folders.length > 0 && shown.length === 0 && <p className="text-sm text-[#5f6368] py-4 text-center">No folders match "{search.trim()}"</p>}
        {shown.map(f => (
          <FolderRow
            key={f.id}
            folder={f}
            onUpdate={(id, updates) => updateMutation.mutate({ id, updates })}
            onDelete={setRemovingId}
          />
        ))}
        {folders.length === 0 && (
          <p className="text-sm text-[#5f6368] py-4 text-center">No custom folders yet. Create one below.</p>
        )}
      </div>

      <Separator />

      <div className="space-y-3">
        <h4 className="text-sm font-medium text-[#202124]">Create new folder</h4>
        <div className="space-y-1.5">
          <Label className="text-xs text-[#5f6368]">Name</Label>
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Folder name" onKeyDown={(e) => { if (e.key === "Enter" && newName.trim()) createMutation.mutate(); }} data-testid="input-folder-name" />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs text-[#5f6368]">Colour</Label>
          <div className="flex items-center gap-2 flex-wrap">
            {FOLDER_COLORS.map(c => (
              <button
                key={c}
                onClick={() => { setNewColor(c); setShowNewColorPicker(false); }}
                className={`w-7 h-7 rounded-full transition-all ${newColor === c ? "ring-2 ring-offset-2 ring-[#1a73e8]" : "hover:scale-110"}`}
                style={{ backgroundColor: c }}
                data-testid={`button-new-folder-color-${c}`}
              />
            ))}
            <div className="relative">
              <div
                className="w-7 h-7 rounded-full border-2 border-dashed border-[#dadce0] flex items-center justify-center cursor-pointer hover:border-[#1a73e8] transition-colors overflow-hidden relative"
                onClick={() => newCustomColorRef.current?.click()}
                title="Pick custom colour"
                data-testid="button-new-folder-custom-color"
                style={!FOLDER_COLORS.includes(newColor) ? { backgroundColor: newColor, borderStyle: "solid" } : {}}
              >
                {FOLDER_COLORS.includes(newColor) ? <Plus className="h-3.5 w-3.5 text-[#5f6368]" /> : null}
                <input
                  ref={newCustomColorRef}
                  type="color"
                  value={newColor}
                  onChange={(e) => setNewColor(e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="w-7 h-7 rounded-sm flex items-center justify-center" style={{ backgroundColor: newColor }}>
            <Folder className="w-4 h-4 text-white opacity-80" />
          </div>
          <Button onClick={() => createMutation.mutate()} disabled={!newName.trim() || createMutation.isPending} className="rounded-full px-6" style={{ backgroundColor: "#0b57d0" }} data-testid="button-create-folder">
            {createMutation.isPending ? "Creating..." : "Create Folder"}
          </Button>
        </div>
      </div>

      <ConfirmRemove
        title={removing ? `Delete the folder "${removing.name}"?` : null}
        description="Its emails are kept. You can find them in All Mail."
        action="Delete folder"
        onConfirm={() => { if (removing) deleteMutation.mutate(removing.id); }}
        onClose={() => setRemovingId(null)}
      />
    </div>
  );
}
