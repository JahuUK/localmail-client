import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ArrowLeft, AtSign, ChevronRight, Download, Loader2 } from "lucide-react";
import type { MailAccount } from "@shared/schema";
import { useBackToClose } from "@/hooks/use-back-to-close";

const itemClass = "w-full text-left px-4 h-11 md:h-9 text-sm text-[#3c4043] hover:bg-[#f1f3f4] flex items-center gap-3 disabled:opacity-50";
const boxClass = "bg-white border border-[#dadce0] rounded-lg shadow-lg py-1";
/** Below this width there is no room for a submenu beside the menu, so it takes the menu's place. */
const BESIDE_MIN_WIDTH = 1024;
/** Always ends half-way through a row (44px on phones, 36px otherwise), which shows that there are more to scroll to. */
const listClass = "overflow-y-auto max-h-[calc(round(down,42dvh,44px)+22px)] md:max-h-[calc(round(down,50dvh,36px)+18px)]";
/** Lets the pointer cut a corner on its way to the submenu. */
const CLOSE_DELAY_MS = 250;

/** The toolbar's menu: collecting new mail, from every account or from one, and then the other items. */
export function CheckMailMenu({ accounts, checkingIds, colorOf, onCheck, children }: {
  accounts: MailAccount[];
  checkingIds: ReadonlySet<string>;
  colorOf: (email: string) => string;
  /** Without ids, every account is checked. */
  onCheck: (accountIds?: string[]) => void;
  children: ReactNode;
}) {
  const [submenuOpen, setSubmenuOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const isBeside = window.innerWidth >= BESIDE_MIN_WIDTH;
  useBackToClose(submenuOpen && !isBeside, () => setSubmenuOpen(false));

  const allBusy = accounts.length > 0 && accounts.every(a => checkingIds.has(a.id));

  const show = () => {
    clearTimeout(closeTimer.current);
    setSubmenuOpen(true);
  };
  const onHover = (e: PointerEvent) => { if (isBeside && e.pointerType === "mouse") show(); };
  const onLeave = (e: PointerEvent) => {
    if (!isBeside || e.pointerType !== "mouse") return;
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setSubmenuOpen(false), CLOSE_DELAY_MS);
  };

  const accountItems = (
    <>
      <button onClick={() => onCheck()} disabled={allBusy} className={itemClass} data-testid="menu-check-mail">
        <Download className="w-4 h-4 flex-shrink-0 text-[#5f6368]" />
        All accounts
      </button>
      <div className="my-1 border-t border-[#e0e0e0]" />
      <div className={listClass}>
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
    </>
  );

  if (submenuOpen && !isBeside) {
    return (
      <div className={`${boxClass} w-72`} role="group" aria-label="Check for new mail" data-testid="check-mail-submenu">
        <button onClick={e => { e.stopPropagation(); setSubmenuOpen(false); }} className={itemClass} data-testid="menu-check-mail-back">
          <ArrowLeft className="w-4 h-4 flex-shrink-0 text-[#5f6368]" />
          Back
        </button>
        {accountItems}
      </div>
    );
  }

  return (
    <div className={`${boxClass} w-60`}>
      {accounts.length < 2 ? (
        <button onClick={() => onCheck()} disabled={allBusy} className={itemClass} data-testid="menu-check-mail">
          <Download className="w-4 h-4 text-[#5f6368]" />
          {allBusy ? "Checking for new mail..." : "Check for new mail now"}
        </button>
      ) : (
        <div className="relative" onPointerEnter={onHover} onPointerLeave={onLeave}>
          <button
            onClick={e => { e.stopPropagation(); show(); }}
            aria-haspopup="true"
            aria-expanded={submenuOpen}
            className={`${itemClass} ${submenuOpen ? "bg-[#f1f3f4]" : ""}`}
            data-testid="menu-check-mail-open"
          >
            <Download className="w-4 h-4 text-[#5f6368]" />
            Check for new mail
            <ChevronRight className="w-4 h-4 ml-auto text-[#5f6368]" />
          </button>
          {submenuOpen && (
            <div className={`${boxClass} absolute left-full -top-[5px] w-72`} role="group" aria-label="Check for new mail" data-testid="check-mail-submenu">
              {accountItems}
            </div>
          )}
        </div>
      )}
      {children}
    </div>
  );
}
