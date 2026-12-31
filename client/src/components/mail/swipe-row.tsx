import { useEffect, useRef, type ReactNode, type TouchEvent } from "react";
import type { LucideIcon } from "lucide-react";
import { isIos } from "@/lib/ios";

export type SwipeAction = {
  label: string;
  icon: LucideIcon;
  color: string;
  run: () => void;
  /** The action asks before doing anything, so the row slides back instead of away */
  asksFirst?: boolean;
};

const START_PX = 10;
const COMMIT_SHARE = 0.3;
/** iPhones go back or forward when a swipe starts at the edge of the screen */
const IOS_EDGE_PX = 24;
/** If the row is still here after this long, the action did not go through */
const GIVE_UP_MS = 4000;

/** Lets a finger slide a row aside to act on it. Give it a key, so another email never starts out slid aside. */
export function SwipeRow({ right, left, children }: { right?: SwipeAction; left?: SwipeAction; children: ReactNode }) {
  const contentRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const offset = useRef(0);
  const swiping = useRef(false);
  const done = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const slideTo = (x: number, animate: boolean) => {
    const content = contentRef.current;
    if (!content) return;
    offset.current = x;
    content.style.transition = animate ? "transform 160ms ease-out" : "none";
    content.style.transform = x ? `translateX(${x}px)` : "";
    if (x) {
      const isFar = Math.abs(x) >= content.offsetWidth * COMMIT_SHARE;
      for (const [ref, shown] of [[rightRef, x > 0], [leftRef, x < 0]] as const) {
        if (!ref.current) continue;
        ref.current.style.visibility = shown ? "visible" : "hidden";
        ref.current.style.opacity = isFar ? "1" : "0.6";
      }
    }
  };

  const slideBack = () => {
    start.current = null;
    slideTo(0, true);
    timer.current = setTimeout(() => {
      done.current = false;
      for (const ref of [rightRef, leftRef]) if (ref.current) ref.current.style.visibility = "hidden";
    }, 170);
  };

  const onTouchStart = (e: TouchEvent) => {
    swiping.current = false;
    if (done.current || e.touches.length !== 1) { start.current = null; return; }
    const fromEdge = Math.min(e.touches[0].clientX, window.innerWidth - e.touches[0].clientX);
    if (isIos && fromEdge < IOS_EDGE_PX) { start.current = null; return; }
    clearTimeout(timer.current);
    start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!start.current) return;
    if (e.touches.length !== 1) { slideBack(); return; }
    const dx = e.touches[0].clientX - start.current.x;
    const dy = e.touches[0].clientY - start.current.y;
    if (!swiping.current) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < START_PX) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.5) { start.current = null; return; }
      swiping.current = true;
    }
    slideTo((dx > 0 ? right : left) ? dx : 0, false);
  };

  const onTouchEnd = () => {
    if (!start.current || !swiping.current) { start.current = null; return; }
    const width = contentRef.current?.offsetWidth || 1;
    const action = offset.current > 0 ? right : left;
    if (!action || Math.abs(offset.current) < width * COMMIT_SHARE) { slideBack(); return; }
    start.current = null;
    if (action.asksFirst) { slideBack(); action.run(); return; }
    done.current = true;
    slideTo(offset.current > 0 ? width : -width, true);
    timer.current = setTimeout(() => {
      action.run();
      timer.current = setTimeout(slideBack, GIVE_UP_MS);
    }, 160);
  };

  const background = (action: SwipeAction | undefined, ref: typeof rightRef, side: string, testId: string) => action && (
    <div ref={ref} className={`absolute inset-0 flex items-center gap-2 px-6 text-white text-sm font-medium ${side}`} style={{ backgroundColor: action.color, visibility: "hidden" }} aria-hidden="true" data-testid={testId}>
      <action.icon className="h-5 w-5" />{action.label}
    </div>
  );

  return (
    <div
      className="relative overflow-hidden md:hidden bg-inherit"
      style={{ touchAction: "pan-y" }}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={slideBack}
      onContextMenu={slideBack}
      onClickCapture={(e) => { if (swiping.current) { e.stopPropagation(); swiping.current = false; } }}
    >
      {background(right, rightRef, "justify-start", "swipe-right-action")}
      {background(left, leftRef, "justify-end", "swipe-left-action")}
      <div ref={contentRef} className="relative bg-inherit">{children}</div>
    </div>
  );
}
