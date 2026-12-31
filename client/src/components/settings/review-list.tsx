import { useId, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmRemove } from "@/components/settings/shared";

/** Lists up to this long are quicker to read than to search. */
export const SEARCH_FROM = 9;

export function ListSearch({ value, onChange, label, testId }: { value: string; onChange: (value: string) => void; label: string; testId: string }) {
  return (
    <div className="relative">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#5f6368]" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={label}
        aria-label={label}
        className="w-full pl-9 pr-9 py-2 text-sm border border-[#dadce0] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1a73e8] focus:border-transparent"
        data-testid={testId}
      />
      {value && (
        <button onClick={() => onChange("")} className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-[#5f6368]" aria-label="Clear search">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/**
 * A list of addresses or domains that may get long. It stays one line until opened,
 * and then scrolls in a box of its own, with a search and removal of several at once.
 */
export function ReviewList({ title, noun, items, empty, placeholder, addLabel, onAdd, onRemove, removeNote, testId }: {
  title: string;
  /** One item and several, as in ["domain", "domains"]. */
  noun: [string, string];
  items: string[];
  empty: string;
  placeholder: string;
  addLabel: string;
  /** Answers false when the text can't be added, to keep it in the box. */
  onAdd: (text: string) => boolean;
  onRemove: (items: string[]) => void;
  removeNote: string;
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState("");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const bodyId = useId();

  const sorted = [...items].sort((a, b) => a.localeCompare(b));
  const query = items.length < SEARCH_FROM ? "" : search.trim().toLowerCase();
  const shown = sorted.filter(i => i.toLowerCase().includes(query));
  // Only what is on screen is ever removed, so a search can't hide something about to go
  const chosen = shown.filter(i => ticked.has(i));
  const count = (n: number) => `${n} ${noun[n === 1 ? 0 : 1]}`;

  const toggle = (item: string) => setTicked(prev => {
    const next = new Set(prev);
    if (!next.delete(item)) next.add(item);
    return next;
  });
  const remove = () => { onRemove(chosen); setTicked(new Set()); if (chosen.length === shown.length) setSearch(""); };
  const add = () => { if (adding.trim() && onAdd(adding.trim())) { setAdding(""); setSearch(""); } };

  return (
    <div className="border border-[#dadce0] rounded-lg bg-white overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-[#f1f3f4] transition-colors"
        data-testid={`${testId}-toggle`}
      >
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium text-[#202124]">{title}</span>
          <span className="block text-xs text-[#5f6368] truncate">
            {items.length === 0 ? "None yet" : sorted.slice(0, 3).join(", ") + (items.length > 3 ? ", …" : "")}
          </span>
        </span>
        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[#e8f0fe] text-[#0b57d0]" data-testid={`${testId}-count`}>{items.length}</span>
        <ChevronDown className={`h-4 w-4 flex-shrink-0 text-[#5f6368] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div id={bodyId} className="border-t border-[#e0e0e0] p-3 space-y-3">
          <div className="flex gap-2">
            <input
              type="text"
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") add(); }}
              placeholder={placeholder}
              aria-label={placeholder}
              autoCapitalize="none"
              autoCorrect="off"
              className="flex-1 min-w-0 px-3 py-2 text-sm border border-[#dadce0] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1a73e8] focus:border-transparent"
              data-testid={`${testId}-input`}
            />
            <Button size="sm" className="h-auto" onClick={add} disabled={!adding.trim()} data-testid={`${testId}-add`}>{addLabel}</Button>
          </div>

          {items.length === 0 && <p className="text-sm text-[#5f6368]">{empty}</p>}
          {items.length >= SEARCH_FROM && <ListSearch value={search} onChange={setSearch} label={`Search ${count(items.length)}`} testId={`${testId}-search`} />}

          {items.length > 0 && (
            <>
              <div className="flex items-center justify-between gap-3 min-h-8 pl-2">
                <label className="flex items-center gap-3 text-xs text-[#5f6368] cursor-pointer">
                  <Checkbox
                    checked={chosen.length > 0 && (chosen.length === shown.length || "indeterminate")}
                    onCheckedChange={() => setTicked(new Set(chosen.length === shown.length ? [] : shown))}
                    disabled={shown.length === 0}
                    data-testid={`${testId}-all`}
                  />
                  {chosen.length > 0 ? `${chosen.length} selected` : query ? `Select all ${shown.length} found` : "Select all"}
                </label>
                {chosen.length > 0 && (
                  <Button size="sm" variant="destructive" onClick={() => chosen.length > 1 ? setConfirming(true) : remove()} data-testid={`${testId}-remove`}>
                    Remove {chosen.length}
                  </Button>
                )}
              </div>
              <ul className="max-h-[40vh] overflow-y-auto border border-[#e0e0e0] rounded-lg" data-testid={`${testId}-items`}>
                {shown.map(item => (
                  <li key={item} className="border-t border-[#e0e0e0] first:border-t-0">
                    <label className="flex items-center gap-3 px-2 py-2.5 text-sm text-[#202124] cursor-pointer hover:bg-[#f1f3f4]">
                      <Checkbox checked={ticked.has(item)} onCheckedChange={() => toggle(item)} />
                      <span className="min-w-0 break-all">{item}</span>
                    </label>
                  </li>
                ))}
                {shown.length === 0 && <li className="px-3 py-4 text-sm text-center text-[#5f6368]">Nothing matches "{search.trim()}"</li>}
              </ul>
            </>
          )}
        </div>
      )}

      <ConfirmRemove
        title={confirming ? `Remove ${count(chosen.length)}?` : null}
        description={removeNote}
        action={`Remove ${chosen.length}`}
        onConfirm={remove}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}
