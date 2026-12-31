import { AtSign, Download, Loader2 } from "lucide-react";
import type { MailAccount } from "@shared/schema";

const itemClass = "w-full text-left px-4 h-11 md:h-9 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3 disabled:opacity-50";

/** The part of the toolbar menu that collects new mail, from every account or from one. */
export function CheckMailMenu({ accounts, checkingIds, colorOf, onCheck }: {
  accounts: MailAccount[];
  checkingIds: ReadonlySet<string>;
  colorOf: (email: string) => string;
  /** Without ids, every account is checked. */
  onCheck: (accountIds?: string[]) => void;
}) {
  const allBusy = accounts.length > 0 && accounts.every(a => checkingIds.has(a.id));

  if (accounts.length < 2) {
    return (
      <button onClick={() => onCheck()} disabled={allBusy} className={itemClass} data-testid="menu-check-mail">
        <Download className="w-4 h-4 text-[#5f6368]" />
        {allBusy ? "Checking for new mail..." : "Check for new mail now"}
      </button>
    );
  }

  return (
    <div role="group" aria-label="Check for new mail">
      <div className="px-4 pt-1.5 pb-1 text-xs font-medium text-[#5f6368]">Check for new mail</div>
      <button onClick={() => onCheck()} disabled={allBusy} className={itemClass} data-testid="menu-check-mail">
        <Download className="w-4 h-4 flex-shrink-0 text-[#5f6368]" />
        All accounts
      </button>
      <div className="max-h-[45dvh] overflow-y-auto">
        {accounts.map(account => {
          const busy = checkingIds.has(account.id);
          return (
            <button key={account.id} onClick={() => onCheck([account.id])} disabled={busy} title={account.email} className={itemClass} data-testid={`menu-check-mail-${account.id}`}>
              {busy
                ? <Loader2 className="w-4 h-4 flex-shrink-0 text-[#5f6368] animate-spin" aria-label="Checking" />
                : <AtSign className="w-4 h-4 flex-shrink-0" style={{ color: colorOf(account.email) }} />}
              <span className="truncate">{account.email}</span>
            </button>
          );
        })}
      </div>
      <div className="my-1 border-t border-[#e0e0e0]" />
    </div>
  );
}
