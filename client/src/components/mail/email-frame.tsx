import { useLayoutEffect, useRef } from "react";

/** Mail made for a wide screen is shrunk to fit, but not so far that it can't be read; past this it scrolls sideways. */
const smallestZoom = (width: number) => (width < 640 ? 0.5 : 0.75);

/** How much of the width goes to padding and borders around an image. */
function insetsOf(img: HTMLElement, view: Window): number {
  let insets = 0;
  for (let el = img.parentElement; el; el = el.parentElement) {
    const s = view.getComputedStyle(el);
    for (const side of [s.paddingLeft, s.paddingRight, s.borderLeftWidth, s.borderRightWidth]) insets += parseFloat(side) || 0;
  }
  return insets;
}

function fitWidth(doc: Document, width: number) {
  const root = doc.documentElement;
  root.classList.remove("lm-narrow");
  doc.body.style.setProperty("zoom", "1");
  for (const img of Array.from(doc.images)) {
    if (img.dataset.lmStyle === undefined) continue;
    img.setAttribute("style", img.dataset.lmStyle);
    delete img.dataset.lmStyle;
  }

  const large = Array.from(doc.images)
    // Shrinking a picture with clickable areas would move it away from them
    .filter(img => !img.useMap && img.offsetWidth > width / 2)
    .map(img => {
      const hasHeight = img.hasAttribute("height") || !!img.style.height;
      return { img, width: img.offsetWidth, height: hasHeight ? img.offsetHeight : 0, insets: insetsOf(img, doc.defaultView!) };
    });
  /** Lays the message out as if there were this much room. */
  const layOut = (room: number) => {
    root.style.setProperty("--lm-width", `${room}px`);
    for (const { img, width, height, insets } of large) {
      img.dataset.lmStyle ??= img.getAttribute("style") || "";
      img.setAttribute("style", img.dataset.lmStyle);
      const available = Math.max(room - insets, room / 2);
      if (width <= available) continue;
      img.style.setProperty("max-width", `${available}px`, "important");
      img.style.setProperty("min-width", "0", "important");
      img.style.setProperty("height", height ? `${height * available / width}px` : "auto", "important");
    }
  };

  layOut(width);
  if (root.scrollWidth <= width + 1) return;
  root.classList.add("lm-narrow");
  let zoom = 1;
  for (let i = 0; i < 3 && root.scrollWidth > width + 1 && zoom > smallestZoom(width); i++) {
    zoom = Math.max(smallestZoom(width), zoom * width / root.scrollWidth);
    doc.body.style.setProperty("zoom", String(zoom));
    layOut(width / zoom);
  }
}

/**
 * Shows an email's page in a frame that is as tall as the message. Scripts are off
 * in the frame; everything below runs in LocalMail and reaches in from outside.
 * `onLink` answers true if it has dealt with the link itself.
 */
export function EmailFrame({ html, onLink }: { html: string; onLink: (href: string) => boolean }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const onLinkRef = useRef(onLink);
  onLinkRef.current = onLink;

  useLayoutEffect(() => {
    const frame = frameRef.current!;
    const doc = frame.contentDocument!;
    // Written rather than set as srcdoc, which would add a step for the Back button and ignore the doctype
    doc.open();
    doc.write(html);
    doc.close();

    let fittedWidth = 0;
    const setHeight = () => {
      const root = doc.documentElement;
      const scrollbar = root.scrollWidth > root.clientWidth ? doc.defaultView!.innerHeight - root.clientHeight : 0;
      const height = `${Math.ceil(root.getBoundingClientRect().height) + scrollbar}px`;
      if (frame.style.height !== height) frame.style.height = height;
    };
    const fit = () => {
      if (!frame.clientWidth || !doc.body) return;
      fittedWidth = frame.clientWidth;
      fitWidth(doc, fittedWidth);
      setHeight();
    };
    fit();

    let queued = 0;
    const queueFit = () => {
      cancelAnimationFrame(queued);
      queued = requestAnimationFrame(fit);
    };
    const resized = new ResizeObserver(() => {
      if (frame.clientWidth !== fittedWidth) queueFit();
      else setHeight();
    });
    resized.observe(frame);
    if (doc.body) resized.observe(doc.body);
    // Pictures report loading and failing without telling their parents, so listen on the way down
    doc.addEventListener("load", queueFit, true);
    doc.addEventListener("error", queueFit, true);
    doc.fonts?.ready.then(queueFit);

    doc.addEventListener("click", e => {
      const link = (e.target as Element).closest?.("a, area");
      const href = link?.getAttribute("href");
      if (!href) return;
      if (href.startsWith("#")) {
        e.preventDefault();
        let id = href.slice(1);
        try { id = decodeURIComponent(id); } catch { /* use it as written */ }
        const target = doc.getElementById(id) || doc.getElementsByName(id)[0];
        target?.scrollIntoView({ block: "start" });
      } else if (onLinkRef.current(href)) {
        e.preventDefault();
      }
    });
    // Menus close when something else is pressed, but don't hear about it inside a frame
    for (const type of ["pointerdown", "mousedown", "click"]) {
      doc.addEventListener(type, () => frame.dispatchEvent(new MouseEvent(type, { bubbles: true })));
    }
    doc.addEventListener("keydown", e => {
      if (e.key === "Escape") frame.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    return () => {
      cancelAnimationFrame(queued);
      resized.disconnect();
    };
  }, [html]);

  return (
    <iframe
      ref={frameRef}
      title="Message"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      className="block w-full border-0"
      data-testid="email-frame"
    />
  );
}
