import { toast } from "@/hooks/use-toast";

/**
 * What iPhones and iPads do differently. Every browser there uses Safari's engine,
 * and only an app on the Home Screen may show notifications.
 */

/** iPads say they are Macs, but no Mac has a touch screen. */
export const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

export const isInstalledApp = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

// ─── Files ────────────────────────────────────────────────────────────────────

/**
 * Opens the iPhone's own sheet for a file: preview, save to Files, or send to an app.
 * Following a download link inside the installed app can replace LocalMail with the
 * file, and there is no Back button to return.
 */
async function shareFile(url: string, name: string): Promise<void> {
  const waiting = toast({ title: "Getting the file…", duration: 60_000 });
  let file: File;
  try {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new Error(`The server answered with error ${res.status}`);
    const blob = await res.blob();
    file = new File([blob], name, { type: blob.type || "application/octet-stream" });
  } catch (err: any) {
    waiting.dismiss();
    toast({ title: "Could not get the file", description: err.message, variant: "destructive" });
    return;
  }
  waiting.dismiss();
  await share(file, true);
}

async function share(file: File, mayAskAgain: boolean): Promise<void> {
  try {
    await navigator.share({ files: [file] });
  } catch (err: any) {
    if (err.name === "AbortError") return; // closed by the person
    if (err.name === "NotAllowedError" && mayAskAgain) {
      // A big file took so long that Safari wants a new tap
      const ready = toast({
        title: `${file.name} is ready`,
        description: "Tap here to open or save it.",
        duration: 60_000,
        className: "cursor-pointer",
        onClick: () => { ready.dismiss(); share(file, false); },
      });
      return;
    }
    toast({ title: "Could not open the file", description: err.message, variant: "destructive" });
  }
}

/** Whether files go through shareFile here. Elsewhere, normal downloads work. */
export const sharesFiles = () => isIos && isInstalledApp() && typeof navigator.share === "function";

/** Opens a file from the server that has no link of its own. */
export function downloadUrl(url: string, name: string): void {
  if (sharesFiles()) shareFile(url, name);
  else window.open(url, "_blank");
}

/** Saves something LocalMail made itself, such as a backup. Answers false if the person still has to choose where. */
export function saveBlob(blob: Blob, name: string): boolean {
  if (sharesFiles()) {
    share(new File([blob], name, { type: blob.type || "application/octet-stream" }), true);
    return false;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return true;
}

function onLinkClick(event: MouseEvent) {
  const link = (event.target as Element).closest?.<HTMLAnchorElement>("a[download]");
  if (!link || event.defaultPrevented || !sharesFiles() || link.protocol === "blob:") return;
  event.preventDefault();
  shareFile(link.href, link.download || "file");
}

/** Shows a PDF. Safari on iPhone shows only its first page inside another page, so it gets the file itself. */
export function openPdfOnIos(url: string, name: string): boolean {
  if (!isIos) return false;
  if (sharesFiles()) shareFile(url, name);
  else window.open(`${url}?preview`, "_blank");
  return true;
}

// ─── Holding a finger on something ────────────────────────────────────────────

const HOLD_MS = 500;
const HOLD_MOVE_PX = 10;

/** Safari on iPhone never sends "contextmenu", which other phones do when a finger is held down. */
function sendContextMenuOnHold() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start: { x: number; y: number } | null = null;
  let opened = false;
  const cancel = () => { clearTimeout(timer); start = null; };

  document.addEventListener("touchstart", e => {
    cancel();
    opened = false;
    const target = e.target as Element;
    if (e.touches.length !== 1 || target.closest("input, textarea, select, [contenteditable=true]")) return;
    const { clientX: x, clientY: y } = e.touches[0];
    start = { x, y };
    timer = setTimeout(() => {
      const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y });
      opened = !target.dispatchEvent(menu); // cancelled means that something opened its own menu
    }, HOLD_MS);
  }, { passive: true });
  document.addEventListener("touchmove", e => {
    if (start && Math.hypot(e.touches[0].clientX - start.x, e.touches[0].clientY - start.y) > HOLD_MOVE_PX) cancel();
  }, { passive: true });
  document.addEventListener("touchend", e => {
    cancel();
    // Lifting the finger must not also count as a tap, which would close the menu again
    if (opened && e.cancelable) e.preventDefault();
    opened = false;
  }, { passive: false });
  document.addEventListener("touchcancel", cancel);
}

/**
 * The keyboard on iPhone covers the page instead of making it smaller, which would
 * hide the Send button. These follow the part that can still be seen.
 */
function trackVisibleArea() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    document.documentElement.style.setProperty("--visible-height", `${viewport.height}px`);
    document.documentElement.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  update();
}

export function startIosSupport() {
  if (!isIos) return;
  document.documentElement.classList.add("ios");
  document.addEventListener("click", onLinkClick);
  sendContextMenuOnHold();
  trackVisibleArea();
}
