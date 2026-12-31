import { useEffect } from "react";

const SIZE = 32;
const BADGE = 13;

let iconVersion = 0;

function setTabTitle(unread: number) {
  // Chrome ignores a title that the page already has, so clear it first.
  document.title = "";
  document.title = unread > 0 ? `(${unread}) LocalMail` : "LocalMail";
}

function setTabIcon(plain: HTMLImageElement, unread: number) {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(plain, 0, 0, SIZE, SIZE);

  if (unread > 0) {
    const cx = SIZE - BADGE / 2 - 1;
    const cy = BADGE / 2 + 1;
    // Red circle
    ctx.beginPath();
    ctx.arc(cx, cy, BADGE / 2, 0, 2 * Math.PI);
    ctx.fillStyle = "#d93025";
    ctx.fill();
    // White count
    const label = unread > 99 ? "99+" : String(unread);
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${label.length > 2 ? 6 : label.length > 1 ? 7 : 9}px Arial`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, cx, cy + 0.5);
  }

  let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.type = "image/png";
  // The number on the end makes the address new, so that the browser never skips it.
  link.href = `${canvas.toDataURL("image/png")}#${++iconVersion}`;
}

/**
 * Shows the unread count in the browser tab, in the title and on the icon.
 *
 * Chrome remembers a title and icon for each step in the history. Closing a message
 * goes back a step (see use-back-to-close.ts), and Chrome then shows the count from
 * before the message was read, so both are set again after every such move.
 */
export function useTabUnread(unread: number) {
  useEffect(() => {
    let current = true;
    const img = new Image();
    const show = () => {
      if (!current) return;
      setTabTitle(unread);
      if (img.complete && img.naturalWidth > 0) setTabIcon(img, unread);
    };
    // Wait until the browser has finished putting the old title back.
    const onPopState = () => { setTimeout(show, 0); };

    img.onload = show;
    img.src = "/favicon.ico";
    show();
    window.addEventListener("popstate", onPopState);
    return () => {
      current = false;
      window.removeEventListener("popstate", onPopState);
    };
  }, [unread]);
}
