import { useEffect, useRef } from "react";

/**
 * Makes the browser's (or Android's) Back button close whatever is open on top,
 * such as a message, the compose window or a menu, instead of leaving the app.
 *
 * Each open item is a "layer". The history depth is kept equal to the number of
 * layers, and is recorded in history.state so it can always be read back.
 */
type Close = () => unknown;
type Layer = { close: Close; active: boolean };

const layers: Layer[] = [];
let listening = false;
let syncQueued = false;
let traversing: ReturnType<typeof setTimeout> | null = null;

const currentDepth = (): number => history.state?.layerDepth ?? 0;

function queueSync() {
  if (syncQueued) return;
  syncQueued = true;
  // Wait for the current batch of changes, so that closing one thing and opening
  // another at the same moment does not move through history twice.
  setTimeout(() => {
    syncQueued = false;
    sync();
  }, 0);
}

function sync() {
  if (traversing) return;
  const depth = currentDepth();
  for (let d = depth + 1; d <= layers.length; d++) {
    history.pushState({ layerDepth: d }, "");
  }
  if (depth > layers.length) {
    // The timeout covers a traversal that never reports back.
    traversing = setTimeout(() => { traversing = null; }, 1000);
    history.go(layers.length - depth);
  }
}

function onPopState() {
  if (traversing) {
    clearTimeout(traversing);
    traversing = null;
    queueSync();
    return;
  }
  while (layers.length > currentDepth()) {
    const layer = layers.pop()!;
    Promise.resolve(layer.close()).then(result => {
      // close() can answer false to say that it is staying open.
      if (result === false && layer.active) {
        layers.push(layer);
        queueSync();
      }
    });
  }
  queueSync();
}

export function useBackToClose(open: boolean, close: Close) {
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!listening) {
      listening = true;
      window.addEventListener("popstate", onPopState);
      queueSync(); // clears any depth left over from before a reload
    }
    if (!open) return;
    const layer: Layer = { close: () => closeRef.current(), active: true };
    layers.push(layer);
    queueSync();
    return () => {
      layer.active = false;
      const i = layers.indexOf(layer);
      if (i !== -1) layers.splice(i, 1);
      queueSync();
    };
  }, [open]);
}
