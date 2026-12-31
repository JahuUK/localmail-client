import { useEffect, useRef, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";

const START_PX = 10;
const TRIGGER_PX = 64;
const MAX_PX = 90;

/** Pulling the list down from its top runs onRefresh. The list marks its scrolling element with data-scroller. */
export function PullToRefresh({ onRefresh, children }: { onRefresh: () => void; children: ReactNode }) {
  const areaRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    let start: { x: number; y: number } | null = null;
    let pulled = 0;
    let pulling = false;

    const show = (distance: number, animate: boolean) => {
      pulled = distance;
      const badge = badgeRef.current;
      if (!badge) return;
      badge.style.transition = animate ? "transform 160ms ease-out, opacity 160ms" : "none";
      badge.style.transform = `translate(-50%, ${distance - 44}px) rotate(${distance * 4}deg)`;
      badge.style.opacity = distance > 0 ? "1" : "0";
      badge.style.color = distance >= TRIGGER_PX ? "#0b57d0" : "#80868b";
    };
    const cancel = () => {
      start = null;
      pulling = false;
      show(0, true);
    };
    const onStart = (e: TouchEvent) => {
      const target = e.target as Element;
      const scroller = area.querySelector("[data-scroller]");
      const atTop = !scroller || scroller.scrollTop <= 0;
      start = e.touches.length === 1 && atTop && !target.closest("[data-testid=context-menu]")
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
        : null;
      pulling = false;
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      if (e.touches.length !== 1) { cancel(); return; }
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (!pulling) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < START_PX) return;
        if (dy <= 0 || Math.abs(dx) > dy) { start = null; return; }
        pulling = true;
      }
      if (e.cancelable) e.preventDefault();
      show(Math.max(0, Math.min(MAX_PX, dy * 0.5)), false);
    };
    const onEnd = () => {
      const isFarEnough = pulling && pulled >= TRIGGER_PX;
      if (start) cancel();
      if (isFarEnough) onRefreshRef.current();
    };

    area.addEventListener("touchstart", onStart, { passive: true });
    area.addEventListener("touchmove", onMove, { passive: false });
    area.addEventListener("touchend", onEnd);
    area.addEventListener("touchcancel", cancel);
    area.addEventListener("contextmenu", cancel);
    return () => {
      area.removeEventListener("touchstart", onStart);
      area.removeEventListener("touchmove", onMove);
      area.removeEventListener("touchend", onEnd);
      area.removeEventListener("touchcancel", cancel);
      area.removeEventListener("contextmenu", cancel);
    };
  }, []);

  return (
    <div ref={areaRef} className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
      {children}
      <div ref={badgeRef} className="absolute top-0 left-1/2 z-20 h-9 w-9 rounded-full bg-white shadow-md border border-[#dadce0] flex items-center justify-center pointer-events-none opacity-0" style={{ transform: "translate(-50%, -44px)" }} aria-hidden="true" data-testid="pull-indicator">
        <RefreshCw className="h-[18px] w-[18px]" />
      </div>
    </div>
  );
}
