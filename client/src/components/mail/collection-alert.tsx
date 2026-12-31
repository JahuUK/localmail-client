import { useState } from "react";
import { AlertCircle, Loader2, X } from "lucide-react";
import type { CollectionProblem } from "@shared/schema";
import { explainProblem } from "@/lib/collection";

const STORAGE_KEY = "hiddenCollectionProblems";
/** A hidden warning comes back after this long if the problem is still there. */
const HIDE_MS = 24 * 60 * 60_000;

/** When each problem was hidden. The key changes when an account recovers and fails again. */
type Hidden = Record<string, number>;
const keyOf = (p: CollectionProblem) => `${p.accountId} ${p.since}`;

function readHidden(): Hidden {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); } catch { return {}; }
}

export function CollectionAlert({ problems, clockFormat, checkingIds, onCheck, onOpenAccounts }: {
  problems: CollectionProblem[];
  clockFormat?: "12h" | "24h";
  checkingIds: ReadonlySet<string>;
  onCheck: (accountIds: string[]) => void;
  onOpenAccounts: () => void;
}) {
  const [hidden, setHidden] = useState(readHidden);
  const shown = problems.filter(p => !(Date.now() - hidden[keyOf(p)] < HIDE_MS));
  if (shown.length === 0) return null;

  const hide = () => {
    const now = Date.now();
    const next: Hidden = {};
    for (const p of problems) next[keyOf(p)] = hidden[keyOf(p)] ?? now;
    for (const p of shown) next[keyOf(p)] = now;
    setHidden(next);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch {}
  };

  const checking = shown.every(p => checkingIds.has(p.accountId));
  const single = shown.length === 1 ? shown[0] : null;
  const button = "h-9 md:h-7 px-3 rounded-full text-xs font-medium border border-[#c5221f] text-[#c5221f] hover:bg-[#c5221f]/10 disabled:opacity-60 flex items-center gap-1.5";
  return (
    <div role="alert" className="flex items-start gap-3 pl-4 pr-2 py-2.5 bg-[#fce8e6] border-b border-[#f5c6c2] text-sm" data-testid="collection-alert">
      <AlertCircle className="h-5 w-5 flex-shrink-0 text-[#c5221f]" />
      <div className="flex-1 min-w-0 md:flex md:items-center md:gap-4">
        <div className="flex-1 min-w-0 break-words">
          <div className="font-medium text-[#202124]">
            {single ? `${single.email} is not collecting mail` : `${shown.length} accounts are not collecting mail`}
          </div>
          <div className="text-xs text-[#3c4043] mt-0.5">
            {single ? explainProblem(single, clockFormat) : shown.map(p => p.email).join(", ")}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-2 md:mt-0">
          <button className={button} disabled={checking} onClick={() => onCheck(shown.map(p => p.accountId))} data-testid="button-collection-check">
            {checking && <Loader2 className="h-3 w-3 animate-spin" />} Check now
          </button>
          <button className={button} onClick={onOpenAccounts} data-testid="button-collection-accounts">Account settings</button>
        </div>
      </div>
      <button onClick={hide} className="p-1.5 rounded-full hover:bg-[#c5221f]/10 text-[#5f6368] flex-shrink-0" title="Hide for a day" aria-label="Hide this warning for a day" data-testid="button-collection-hide">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
