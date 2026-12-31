import { useState, useRef, useMemo, useEffect } from "react";
import { X } from "lucide-react";

export function ChipInput({
  value,
  onChange,
  onSearch,
  onBlurClear,
  placeholder,
  testId,
  autoFocus,
  suggestions,
}: {
  value: string;
  onChange: (val: string) => void;
  onSearch?: (q: string) => void;
  onBlurClear?: () => void;
  placeholder?: string;
  testId?: string;
  autoFocus?: boolean;
  suggestions?: { name: string; email: string }[];
}) {
  const [inputVal, setInputVal] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const chips = useMemo(() => value.split(",").map(s => s.trim()).filter(Boolean), [value]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  useEffect(() => { if (!value) setInputVal(""); }, [value]);

  const commit = (text: string = inputVal) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onChange([...chips, trimmed].join(", "));
    setInputVal("");
    onSearch?.("");
  };

  const removeChip = (idx: number) => {
    onChange(chips.filter((_, i) => i !== idx).join(", "));
    inputRef.current?.focus();
  };

  const handleSelectSuggestion = (contact: { name: string; email: string }) => {
    onChange([...chips, contact.email].join(", "));
    setInputVal("");
    onSearch?.("");
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === "," || e.key === "Enter" || e.key === "Tab") && inputVal.trim()) {
      e.preventDefault();
      commit();
    } else if (e.key === "Backspace" && !inputVal && chips.length > 0) {
      removeChip(chips.length - 1);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (val.endsWith(",")) {
      const trimmed = val.slice(0, -1).trim();
      if (trimmed) { commit(trimmed); return; }
    }
    setInputVal(val);
    onSearch?.(val);
  };

  const handleDrop = (toIdx: number) => {
    if (dragIdx === null || dragIdx === toIdx) { setDragIdx(null); return; }
    const next = [...chips];
    const [moved] = next.splice(dragIdx, 1);
    next.splice(toIdx, 0, moved);
    onChange(next.join(", "));
    setDragIdx(null);
  };

  return (
    <div
      className="flex flex-wrap items-center gap-1 flex-1 cursor-text min-h-[28px]"
      onClick={() => inputRef.current?.focus()}
    >
      {chips.map((chip, i) => (
        <span
          key={i}
          draggable
          onDragStart={() => setDragIdx(i)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => handleDrop(i)}
          className="flex items-center gap-1 bg-[#e8eaed] rounded-full px-2.5 py-0.5 text-xs text-[#202124] cursor-grab select-none"
          data-testid={`chip-recipient-${i}`}
        >
          {chip}
          <button
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); removeChip(i); }}
            className="text-[#5f6368] hover:text-[#d93025] ml-0.5"
            data-testid={`button-remove-chip-${i}`}
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      ))}
      <div className="relative flex-1 min-w-[80px]">
        <input
          ref={inputRef}
          value={inputVal}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (inputVal.trim()) commit();
            setTimeout(() => onBlurClear?.(), 200);
          }}
          placeholder={chips.length === 0 ? placeholder : ""}
          autoFocus={autoFocus}
          autoComplete="off"
          className="w-full text-sm outline-none bg-transparent"
          data-testid={testId}
        />
        {suggestions && suggestions.length > 0 && (
          <div className="absolute left-0 top-full mt-1 bg-white border border-[#dadce0] rounded-lg shadow-lg py-1 w-[360px] z-30 max-h-[320px] overflow-y-auto">
            {suggestions.map((c, i) => (
              <button
                key={i}
                onMouseDown={(e) => { e.preventDefault(); handleSelectSuggestion(c); }}
                className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-[#f1f3f4] transition-colors"
              >
                <div className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-medium flex-shrink-0" style={{ backgroundColor: ["#1a73e8", "#e8710a", "#137333", "#a142f4", "#e52592"][i % 5] }}>
                  {(c.name || c.email).charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-[#202124] truncate">{c.name || c.email}</div>
                  <div className="text-xs text-[#5f6368] truncate">{c.email}</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
